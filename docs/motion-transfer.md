# Motion transfer in Frame X

Open **Motion → Motion transfer**, choose a method and an imported source video, and set the source start and duration in seconds. Generate to project media to review a take, or enable **Place at playhead** to add an undoable timeline edit. If the timeline changes during generation, the clip remains in project media. Generation runs in a temporary directory and imports a new MP4 once it has been encoded.

| Method | Inputs and result |
|---|---|
| Transfer camera motion | A continuous source shot and a target still. Tracks camera translation, roll and zoom and renders them on the still. Reports the tracked and interpolated frame counts, final transform and crop zoom. |
| MotionClone · Camera or Object motion | A reference shot and a target prompt. Generates a new shot using the reference's camera or subject movement. |
| MotionClone · Image or Sketch to video | A reference shot, a target prompt and a still or sketch for first-frame conditioning. |
| MoCha · Replace character | A source shot, a first-frame subject mask, and one or two images of the replacement character. The source soundtrack is kept by default and placed as a separate audio clip when adding to the timeline. |

Camera tracking works best with a textured background and a shot without cuts. Frame X tracks features in both directions and fits the dominant similarity transform with RANSAC. It interpolates short tracking gaps and rejects shots with too few reliable matches. The output fits the project aspect ratio. Fixed extra crop keeps the image filled during pans and rotation. Use a smaller strength if the crop is too tight. This mode models 2D camera motion and cannot synthesize depth, parallax or articulated subject motion.

MotionClone extracts sparse temporal attention in a single reference denoising pass, then uses it to guide generation in an AnimateDiff-based pipeline. Frame X uses the four published presets from revision `8b3d937f005a90c2950c2ec96332fa5c34190c70` and writes each take to an isolated working directory with a fixed output filename. The pretrained pipeline produces 16 frames at 8 fps. The selected source range controls which movement those frames represent. [MotionClone repository](https://github.com/LPengYang/MotionClone/tree/8b3d937f005a90c2950c2ec96332fa5c34190c70) · [MotionClone paper](https://arxiv.org/abs/2406.05338)

MoCha conditions Wan2.1 on source-video latents, the first-frame designation mask and one or two identity references. Condition-aware rotary positions help distinguish video, mask and identity tokens without a per-frame pose or depth pipeline. Frame X uses revision `aa503085c3b985e1c44ae4f7786c2a9402df53c1`, loads the released full DiT checkpoint directly, uses the upstream offload hooks and adapts the frame count to the selected shot. Frame X samples at 30 fps, pads to the model's `4n+1` grid and trims the generated tail. The default selection is up to 81 frames. The maximum is 161 frames. [MoCha repository](https://github.com/Orange-3DV-Team/MoCha/tree/aa503085c3b985e1c44ae4f7786c2a9402df53c1) · [MoCha paper](https://arxiv.org/abs/2601.08587)

## First-frame mask

In MoCha mode choose **Paint mask** after selecting the source video and its start time. Cover the character with the brush, erase overspill, then save the mask into project media. You can also import an aligned image with a white subject and black background. If the start time changes, make a mask for the new frame. A clear front-facing portrait can serve as the optional second reference.

## Local setup

For camera transfer, install OpenCV in the local Frame X environment. FFmpeg and FFprobe are shared with the editor.

```powershell
$motionPython = Join-Path $env:LOCALAPPDATA 'Frame X\motion-python'
python -m venv $motionPython
& (Join-Path $motionPython 'Scripts\python.exe') -m pip install opencv-python-headless
framex motion doctor
```

MotionClone and MoCha use separate Python environments. Check out the pinned source revisions outside Frame X and install the dependencies in the corresponding repository. For MotionClone, use Python 3.11 with Diffusers 0.16, Transformers 4.28.1, `huggingface-hub<0.26` and Matplotlib. Match PyTorch, Torchvision and xFormers to the CUDA version and GPU. For MoCha, use its Python dependencies with a CUDA PyTorch build that supports BF16, `torch.load(weights_only=True)` and `load_state_dict(assign=True)`. Frame X ships its own adapters and keeps upstream source, demo assets and checkpoints separate.

Both models accept a reduced **Long edge** in multiples of 64 to fit available memory. The defaults are 512 px for MotionClone and 832 px for MoCha. Start at 256 px with a short source segment to check inference on a new machine. Lower **Denoising steps** to preview a take faster. The defaults use the upstream presets for MotionClone and 50 steps for MoCha. MoCha's **Guidance scale** defaults to 5. Set it to 1 to run one model pass per step for a faster preview.

Place `motion-models.json` under `%LOCALAPPDATA%\Frame X` on Windows, or set `FRAME_X_MOTION_MODELS` to the path of a machine-local JSON file before starting Frame X. `framex motion doctor` prints the active settings path and reports file availability for each method. Relative paths are resolved from the settings file's directory. You can configure the engines independently.

```json
{
  "motionclone": {
    "checkout": "C:/VideoModels/MotionClone",
    "python": "C:/VideoModels/envs/motionclone/python.exe",
    "stableDiffusion": "C:/VideoModels/sd15",
    "motionModule": "C:/VideoModels/AnimateDiff/v3_sd15_mm.ckpt",
    "adapter": "C:/VideoModels/AnimateDiff/v3_sd15_adapter.ckpt",
    "rgb": "C:/VideoModels/AnimateDiff/v3_sd15_sparsectrl_rgb.ckpt",
    "sketch": "C:/VideoModels/AnimateDiff/v3_sd15_sparsectrl_scribble.ckpt"
  },
  "mocha": {
    "checkout": "C:/VideoModels/MoCha",
    "python": "C:/VideoModels/envs/mocha/python.exe",
    "wan": "C:/VideoModels/Wan2.1-T2V-14B",
    "checkpoint": "C:/VideoModels/MoCha/step18500.ckpt"
  }
}
```

- **MotionClone** needs the Diffusers-format Stable Diffusion 1.5 model and AnimateDiff v3 motion module. Use `unet/diffusion_pytorch_model.bin` for the upstream UNet loader. Image and sketch modes also use the v3 adapter and their respective SparseCtrl checkpoint. The corresponding paths default to the upstream `models/` layout. An optional `dreambooth` path selects separate compatible style weights. [Stable Diffusion 1.5](https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5) · [AnimateDiff weights](https://huggingface.co/guoyww/animatediff/tree/main)
- **MoCha** uses `models_t5_umt5-xxl-enc-bf16.pth`, `Wan2.1_VAE.pth` and `google/umt5-xxl` from Wan2.1. `mocha.checkpoint` accepts the original 28.6 GB checkpoint or the 14.3 GB scaled FP8 conversion. Frame X expands each quantized layer on the GPU as it runs. The original model card lists AGPL-3.0. Both formats use host offload and require a BF16-capable GPU. [Wan2.1 files](https://huggingface.co/Wan-AI/Wan2.1-T2V-14B/tree/main) · [Original MoCha checkpoint](https://huggingface.co/Orange-3DV-Team/MoCha) · [Scaled FP8 conversion](https://huggingface.co/Kijai/WanVideo_comfy_fp8_scaled/tree/5890255e5742d12ecf40d159dc01c7d647501c40/MoCha)
- **Camera transfer** can use another local OpenCV installation via `"camera": {"python": "C:/path/to/python.exe"}`.

## Terminal examples

```powershell
framex motion synthesize active camera-transfer assets/reference.mp4 --target assets/landscape.png --from 1 --duration 2 --strength 0.75 --place --at 4
framex motion synthesize active clone-object assets/reference.mp4 --prompt "A paper bird flaps over a river" --seed 42
framex motion mask-frame active assets/shot.mp4 first-frame.png --from 1.25
framex motion synthesize active replace-character assets/shot.mp4 --mask assets/mask.png --image assets/character.png --from 1.25 --duration 2
```

Use `framex motion help` for all modes and options. Existing inputs and exports stay in place. Generated clips are standard video assets and go through the normal Frame X export path.

When running the Frame X test suite, set `FRAME_X_TEST_MOTION_PYTHON` to the MoCha Python executable to also verify read-only tensor mapping for legacy PyTorch, ZIP checkpoints and scaled FP8 Safetensors. This test needs PyTorch and Safetensors and uses small synthetic fixtures.
