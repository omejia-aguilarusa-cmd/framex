"""Frame X entry points for separately installed MotionClone and MoCha runtimes."""

import argparse
import csv
import importlib
import json
import math
import mmap
import os
import struct
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZIP_STORED, ZipFile, is_zipfile


def progress(text):
    print(f"FRAME_X_PROGRESS {text}", flush=True)


def decode_tensor_index(handle, storage):
    from torch import _weights_only_unpickler as weights

    decoder = weights.Unpickler(handle)
    decoder.persistent_load = storage
    return decoder.load()


def mapped_tensor(mapping, dtype, count, offset):
    import torch

    if offset < 0 or count < 0 or offset + count * dtype.itemsize > len(mapping):
        raise ValueError("Checkpoint tensor lies outside its file.")
    if not count:
        return torch.empty(0, dtype=dtype)
    return torch.frombuffer(mapping, dtype=dtype, count=count, offset=offset)


def read_zip_weights(filename):
    import torch

    # A read-only mapping avoids the large Windows commit reservation of a
    # private copy-on-write mapping. Torch's ZIP stores raw tensor records.
    with open(filename, "rb") as handle, ZipFile(handle) as archive:
        index, = (name for name in archive.namelist() if name.endswith("/data.pkl"))
        root = index.removesuffix("data.pkl")
        byteorder = root + "byteorder"
        if byteorder in archive.namelist() and archive.read(byteorder) != b"little":
            raise ValueError("Expected a little-endian PyTorch checkpoint.")
        mapping = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)
        tensors = {}

        def storage(saved):
            tag, storage_type, key, _device, count = saved
            if tag != "storage":
                raise ValueError("Expected a PyTorch tensor storage record.")
            if key not in tensors:
                entry = archive.getinfo(root + "data/" + key)
                dtype = storage_type.dtype
                signature, name_size, extra_size = struct.unpack_from("<I22xHH", mapping, entry.header_offset)
                if signature != 0x04034B50 or entry.compress_type != ZIP_STORED or entry.file_size != count * dtype.itemsize:
                    raise ValueError("Expected an uncompressed PyTorch tensor storage record.")
                offset = entry.header_offset + 30 + name_size + extra_size
                raw = mapped_tensor(mapping, dtype, count, offset).untyped_storage()
                tensors[key] = torch.storage.TypedStorage(wrap_storage=raw, dtype=dtype, _internal=True)
            return tensors[key]

        with archive.open(index) as index_file:
            return decode_tensor_index(index_file, storage)


def read_weights(filename):
    import torch
    from torch import _weights_only_unpickler as weights

    if is_zipfile(filename):
        return read_zip_weights(filename)

    # The released MoCha file uses the pre-ZIP PyTorch format. Read its tensor
    # index on the meta device, then point the CPU tensors at the stored bytes.
    # Inference reads this mapping, so it does not need a full RAM copy.
    stores, offsets = {}, {}

    def decode(handle, mapping=None):
        tensors = {}

        def storage(saved):
            tag, storage_type, key, _device, count, view = saved
            if tag != "storage" or view is not None:
                raise ValueError("Expected a legacy checkpoint with ordinary tensor storages.")
            if key not in tensors:
                dtype = storage_type.dtype
                size = count * dtype.itemsize
                if mapping is None:
                    stores[key] = (count, size)
                    raw = torch.UntypedStorage(size, device="meta")
                else:
                    raw = mapped_tensor(mapping, dtype, count, offsets[key]).untyped_storage()
                tensors[key] = torch.storage.TypedStorage(wrap_storage=raw, dtype=dtype, _internal=True)
            return tensors[key]

        return decode_tensor_index(handle, storage)

    with open(filename, "rb") as handle:
        if weights.load(handle) != torch.serialization.MAGIC_NUMBER or weights.load(handle) != torch.serialization.PROTOCOL_VERSION:
            raise ValueError("Invalid legacy PyTorch checkpoint.")
        if not weights.load(handle).get("little_endian"):
            raise ValueError("Expected a little-endian PyTorch checkpoint.")
        index_start = handle.tell()
        decode(handle)
        keys = weights.load(handle)
        end = os.fstat(handle.fileno()).st_size
        for key in keys:
            count, size = stores[key]
            header = handle.read(8)
            if len(header) != 8 or struct.unpack("<q", header)[0] != count or handle.tell() + size > end:
                raise ValueError("The legacy checkpoint is incomplete or has an invalid storage record.")
            offsets[key] = handle.tell()
            handle.seek(size, os.SEEK_CUR)
        mapping = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)
        handle.seek(index_start)
        return decode(handle, mapping)


def read_safetensors_weights(filename):
    import torch

    dtypes = {"BF16": torch.bfloat16, "F8_E4M3": torch.float8_e4m3fn, "F16": torch.float16, "F32": torch.float32}
    with open(filename, "rb") as handle:
        size, = struct.unpack("<Q", handle.read(8))
        if size > 100_000_000 or size > os.fstat(handle.fileno()).st_size - 8:
            raise ValueError("Invalid Safetensors header size.")
        header = json.loads(handle.read(size))
        mapping = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)
        state = {}
        for name, entry in header.items():
            if name in ("__metadata__", "scaled_fp8"):
                continue
            dtype = dtypes.get(entry["dtype"])
            start, end = entry["data_offsets"]
            count = math.prod(entry["shape"])
            if dtype is None or not 0 <= start <= end <= len(mapping) - 8 - size or end - start != count * dtype.itemsize:
                raise ValueError(f"Invalid MoCha Safetensors record: {name}.")
            state[name] = mapped_tensor(mapping, dtype, count, 8 + size + start).reshape(entry["shape"])
        return state


def read_mocha_dit(filename):
    if Path(filename).suffix.lower() != ".safetensors":
        return read_weights(filename), {}

    import torch
    state = read_safetensors_weights(filename)
    scales = {key.removesuffix(".scale_weight"): state.pop(key).float().item()
              for key in list(state) if key.endswith(".scale_weight")}
    quantized = {key for key, tensor in state.items() if tensor.dtype == torch.float8_e4m3fn}
    if quantized != {name + ".weight" for name in scales}:
        raise ValueError("The MoCha FP8 weights and their scales do not match.")
    return state, scales


def use_scaled_linears(model, scales):
    import torch

    class ScaledLinear(torch.nn.Module):
        def __init__(self, linear, scale):
            super().__init__()
            self.weight = linear.weight
            self.bias = linear.bias
            self.scale = scale

        def forward(self, values):
            # Keep FP8 in host storage and expand just this weight on the compute device.
            weight = self.weight.to(device=values.device).to(dtype=values.dtype).mul_(self.scale)
            bias = None if self.bias is None else self.bias.to(device=values.device, dtype=values.dtype)
            return torch.nn.functional.linear(values, weight, bias)

    for name, scale in scales.items():
        layer = model.get_submodule(name)
        if not isinstance(layer, torch.nn.Linear) or not math.isfinite(scale) or scale <= 0:
            raise ValueError(f"Invalid scaled MoCha weight: {name}.")
        model.set_submodule(name, ScaledLinear(layer, scale))


def motionclone(job):
    import imageio
    import torch
    from omegaconf import OmegaConf

    if not torch.cuda.is_available():
        raise RuntimeError("MotionClone requires CUDA in its Python environment.")
    config = job["config"]
    presets = {"clone-camera": "t2v_camera", "clone-object": "t2v_object",
               "clone-image": "i2v_rgb", "clone-sketch": "i2v_sketch"}
    preset = presets[job["mode"]]
    upstream = importlib.import_module(preset[:3] + "_video_sample")
    if torch.cuda.get_device_capability()[0] >= 12:
        from xformers import ops

        # The legacy xFormers call embeds heads in the batch dimension. PyTorch
        # SDPA takes a separate head dimension and supports Blackwell kernels.
        def sdpa(query, key, value, attn_bias=None, p=0., *, scale=None, op=None):
            mask = attn_bias.unsqueeze(1) if attn_bias is not None and attn_bias.ndim == 3 else attn_bias
            return torch.nn.functional.scaled_dot_product_attention(
                query.unsqueeze(1), key.unsqueeze(1), value.unsqueeze(1),
                attn_mask=mask, dropout_p=p, scale=scale,
            ).squeeze(1)

        ops.memory_efficient_attention = sdpa
    folder = Path(job["output"]).parent
    recipe = OmegaConf.load(f"configs/{preset}.yaml")
    recipe.motion_module = config["motionModule"]
    recipe.dreambooth_path = config.get("dreambooth", "")
    recipe.W = job["width"]
    recipe.H = job["height"]
    if job["steps"] != recipe.inference_steps:
        fraction = job["steps"] / recipe.inference_steps
        recipe.inference_steps = job["steps"]
        recipe.guidance_steps = min(recipe.inference_steps - 1, max(1, round(recipe.guidance_steps * fraction)))
        recipe.warm_up_steps = round(recipe.warm_up_steps * fraction)
        recipe.cool_up_steps = round(recipe.cool_up_steps * fraction)
    if job["image"]:
        recipe.adapter_lora_path = config["adapter"]
        recipe.controlnet_path = config["controlnet"]
    recipe_path, examples = folder / "recipe.yaml", folder / "examples.jsonl"
    OmegaConf.save(recipe, recipe_path)
    entry = {"video_path": job["reference"], "new_prompt": job["prompt"], "seed": job["seed"]}
    if job["image"]:
        entry["condition_image_paths"] = [job["image"]]
    examples.write_text(json.dumps(entry) + "\n", encoding="utf-8")

    # Upstream uses the literal prompt in the generated filename. Use the job's fixed MP4 path.
    def save_video(_upstream_name, frames, **options):
        imageio.mimwrite(job["output"], frames, **options)

    class ReportingPipeline(upstream.AnimationPipeline):
        @contextmanager
        def progress_bar(self, iterable=None, total=None):
            step = 0

            def update():
                nonlocal step
                step += 1
                progress(f"MotionClone denoising step {step} of {total}")

            yield SimpleNamespace(update=update)

    upstream.imageio = SimpleNamespace(mimwrite=save_video)
    upstream.AnimationPipeline = ReportingPipeline
    progress("Running MotionClone attention guidance…")
    upstream.main(argparse.Namespace(
        visible_gpu=None, inference_config=str(recipe_path), pretrained_model_path=config["stableDiffusion"],
        W=job["width"], H=job["height"], L=16, without_xformers=False, examples=str(examples),
        motion_representation_save_dir=str(folder / "attention"), generated_videos_save_dir=str(folder),
        default_seed=job["seed"],
    ))


def mocha(job):
    import torch
    from diffsynth import ModelManager, WanVideoMoChaPipeline, save_video
    from diffsynth.models.wan_video_dit import WanModel
    from diffsynth.models.wan_video_text_encoder import WanTextEncoder
    from diffsynth.models.utils import init_weights_on_device
    from inference_mocha import VideoRefDataset

    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("MoCha requires a CUDA GPU and BF16 support in its Python environment.")
    torch.set_num_threads(min(4, torch.get_num_threads()))
    folder = Path(job["output"]).parent
    data = folder / "input.csv"
    with data.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["source_video", "source_mask", "reference_1", "reference_2"])
        writer.writerow([job["reference"], job["mask"], job["image"], job["secondImage"] or "None"])
    count = job["frames"]
    dataset = VideoRefDataset(str(data), None, max_num_frames=count, num_frames=count,
                              height=job["height"], width=job["width"])
    sample = dataset[0]
    mask = sample["mask"]
    if mask.min().item() >= 0 or mask.max().item() <= 0:
        raise ValueError("Use a white first-frame subject mask with a black background.")
    if sample["video"].shape[1] != count:
        raise ValueError("MoCha could not decode the required source frame count.")

    progress("Loading the Wan2.1 text encoder and VAE…")
    config = job["config"]
    wan = Path(config["wan"])

    manager = ModelManager(torch_dtype=torch.bfloat16, device="cpu")
    encoder = str(wan / "models_t5_umt5-xxl-enc-bf16.pth")
    manager.load_model_from_single_file(file_path=encoder, state_dict=read_weights(encoder),
                                        model_names=["wan_video_text_encoder"], model_classes=[WanTextEncoder],
                                        model_resource="civitai")
    manager.load_models([str(wan / "Wan2.1_VAE.pth")])
    pipe = WanVideoMoChaPipeline.from_model_manager(manager, device="cuda")
    # The release replaces every DiT parameter. Initialize the architecture from that
    # state dictionary without downloading or allocating the original DiT shards.
    progress("Loading MoCha weights…")
    state, scales = read_mocha_dit(config["checkpoint"])
    state, architecture = WanModel.state_dict_converter().from_civitai(state)
    if not architecture or architecture.get("has_image_input"):
        raise ValueError("Expected the full Wan2.1 text-to-video DiT in the published MoCha checkpoint.")
    with init_weights_on_device():
        pipe.dit = WanModel(**architecture).eval()
    pipe.dit.load_state_dict(state, strict=True, assign=True)
    del state
    use_scaled_linears(pipe.dit, scales)
    pipe.enable_vram_management(num_persistent_param_in_dit=0)
    progress("Encoding the MoCha source and reference frames…")

    def steps(timesteps):
        for index, step in enumerate(timesteps, start=1):
            progress(f"MoCha denoising step {index} of {len(timesteps)}")
            yield step

    reference = sample["second_ref"]
    frames = pipe(prompt=" ", negative_prompt="blurry, oversaturated, low quality, distorted anatomy, flicker",
                  source_video=sample["video"].unsqueeze(0), source_mask=mask.unsqueeze(0),
                  first_ref=sample["first_ref"].unsqueeze(0),
                  second_ref=None if isinstance(reference, str) else reference.unsqueeze(0),
                  width=job["width"], height=job["height"], num_frames=count,
                  cfg_scale=job["guidance"], num_inference_steps=job["steps"], seed=job["seed"], tiled=True,
                  progress_bar_cmd=steps)
    save_video(frames, job["output"], fps=job["fps"], quality=7)


if __name__ == "__main__":
    os.environ.setdefault("MPLBACKEND", "Agg")
    job = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    checkout = job["config"]["checkout"]
    sys.path.insert(0, checkout)
    os.chdir(checkout)
    if job["mode"] == "replace-character":
        mocha(job)
    else:
        motionclone(job)
