"""Render a local Frame X project using FFmpeg. Usage: render.py PROJECT.json NEW.mp4"""

import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
from fractions import Fraction
from pathlib import Path, PureWindowsPath

from PIL import Image, ImageDraw, ImageFont, ImageOps


SAMPLE_RATE = 48000
# Limit media probing to ordinary file demuxers. A local clip is never a playlist or URL.
MEDIA_FORMATS = "mov,matroska,avi,mpegts,mpeg,mpegvideo,h264,hevc,flv,asf,ogg,mp3,aac,ac3,wav,flac,aiff,amr,caf"
FILE_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", MEDIA_FORMATS]


def number(value, label, *, minimum=None, maximum=None, integer=False):
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number")
    if minimum is not None and value < minimum or maximum is not None and value > maximum:
        raise ValueError(f"{label} is out of range: {value}")
    if integer and int(value) != value:
        raise ValueError(f"{label} must be an integer")
    return int(value) if integer else value


def project_asset(base, src):
    if not isinstance(src, str) or not src or ":" in src or PureWindowsPath(src).anchor:
        raise ValueError(f"Expected a project-relative asset path, got {src!r}")
    path = (base / src).resolve(strict=True)
    if not path.is_relative_to(base) or not path.is_file():
        raise ValueError(f"Asset must be a file inside the project: {src}")
    return path


def probe(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", *FILE_INPUT, "-show_streams", "-show_format", "-of", "json", str(path)],
        capture_output=True, encoding="utf-8", errors="replace",
    )
    if result.returncode:
        raise ValueError(f"Cannot probe {path.name}: {result.stderr.strip()}")
    return json.loads(result.stdout)


def choose_stream(info, kind, src):
    for stream in info["streams"]:
        if stream["codec_type"] == kind and not stream.get("disposition", {}).get("attached_pic"):
            return stream
    raise ValueError(f"{src} has no {kind} stream")


def caption_lines(text, font, width):
    for paragraph in text.splitlines():
        line = ""
        for word in paragraph.split():
            candidate = f"{line} {word}" if line else word
            if font.getlength(candidate) <= width:
                line = candidate
                continue
            if line:
                yield line
            line = ""
            for char in word:
                if line and font.getlength(line + char) > width:
                    yield line
                    line = ""
                line += char
        yield line


def render_text(clip, size, path):
    content = clip.get("text")
    if not isinstance(content, str):
        raise ValueError(f"{clip['id']} needs a text string")
    color = clip.get("color", "#ffffff")
    if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise ValueError(f"Invalid RGB hex color on {clip['id']}")
    pixels = round(number(clip.get("fontSize", 64), "fontSize", minimum=1))
    font_dir = Path(__file__).resolve().parent / "fonts"
    faces = {
        "sans": ("arial.ttf", "LiberationSans-Regular.ttf", "DejaVuSans.ttf"),
        "mono": ("consola.ttf", "LiberationMono-Regular.ttf", "DejaVuSansMono.ttf"),
        "display": (str(font_dir / "PlayfairDisplay.ttf"),),
        "italic": (str(font_dir / "PlayfairDisplay-Italic.ttf"),),
    }
    face = clip.get("font", "sans")
    if not isinstance(face, str) or face not in faces:
        raise ValueError(f"Unknown Frame X font: {face!r}")
    for family in faces[face]:
        try:
            font = ImageFont.truetype(family, pixels)
            break
        except OSError:
            continue
    else:
        raise ValueError(f"Cannot locate a font for {face!r}: {', '.join(faces[face])}")
    x = round(number(clip.get("x", .1), "x", minimum=0, maximum=1) * size[0])
    y = round(number(clip.get("y", .65), "y", minimum=0, maximum=1) * size[1])
    with Image.new("RGBA", size) as layer:
        draw = ImageDraw.Draw(layer)
        lines = caption_lines(content, font, max(1, size[0] * .96 - x)) if clip.get("role") == "caption" else content.splitlines()
        for line in lines:
            draw.text((x, y), line, font=font, fill=color, anchor="la")
            y += round(pixels * 1.15)
        layer.save(path)


def first_frame(seconds, fps):
    # Show [start, end) at the output frame's presentation time. Absorb JSON
    # timestamps rounded to six decimals at an intended exact frame boundary.
    return math.ceil((seconds - 0.0000005) * fps)


class Composition:
    def __init__(self, project_file, work):
        project = json.loads(project_file.read_text(encoding="utf-8-sig"))
        self.base = project_file.parent
        self.work = work
        self.width = number(project["width"], "width", minimum=2, integer=True)
        self.height = number(project["height"], "height", minimum=2, integer=True)
        if self.width % 2 or self.height % 2:
            raise ValueError("H.264 output requires even width and height")
        self.fps = number(project["fps"], "fps", minimum=1, maximum=240)
        self.rate = str(Fraction(str(self.fps)).limit_denominator(100000))
        self.duration = number(project["duration"], "duration", minimum=0)
        self.frames = max(1, first_frame(self.duration, self.fps))
        if self.duration <= 0:
            raise ValueError("Project duration must be positive")
        self.inputs = []
        self.filters = [f"color=c=black:s={self.width}x{self.height}:r={self.rate},trim=end_frame={self.frames},setpts=N[canvas]"]
        self.video = "canvas"
        self.audio = []
        self.media_info = {}
        self.temp_images = {}
        self.input_count = 0
        seen_ids = set()
        clips = project["clips"]
        if not isinstance(clips, list) or any(not isinstance(c, dict) for c in clips):
            raise ValueError("clips must be a list of objects")
        for clip in sorted(clips, key=lambda c: number(c.get("track", 0), "track", integer=True)):
            clip_id = clip.get("id")
            if not isinstance(clip_id, str) or not clip_id or clip_id in seen_ids:
                raise ValueError(f"Duplicate or missing clip id: {clip_id!r}")
            seen_ids.add(clip_id)
            self.add_clip(clip)

    def input(self, path, options):
        index = self.input_count
        self.input_count += 1
        self.inputs.extend([*options, "-i", str(path)])
        return index

    def still(self, clip):
        if clip["kind"] == "text":
            path = self.work / f"text-{self.input_count}.png"
            render_text(clip, (self.width, self.height), path)
        else:
            source = project_asset(self.base, clip.get("src"))
            if source not in self.temp_images:
                path = self.work / f"image-{self.input_count}.png"
                with Image.open(source) as image:
                    fitted = ImageOps.fit(ImageOps.exif_transpose(image).convert("RGBA"),
                                          (self.width, self.height), method=Image.Resampling.LANCZOS)
                    fitted.save(path)
                self.temp_images[source] = path
            path = self.temp_images[source]
        index = self.input(path, ["-f", "image2", "-pattern_type", "none", "-framerate", self.rate])
        return index, f"{index}:v:0"

    def add_clip(self, clip):
        kind = clip.get("kind")
        start = number(clip["start"], "clip start", minimum=0)
        duration = number(clip["duration"], "clip duration", minimum=0)
        if duration <= 0 or start + duration > self.duration + .000001:
            raise ValueError(f"Clip {clip['id']} is outside the project duration")
        fade_in = number(clip.get("fadeIn", 0), "fadeIn", minimum=0)
        fade_out = number(clip.get("fadeOut", 0), "fadeOut", minimum=0)
        if fade_in + fade_out > duration + .000001:
            raise ValueError(f"Fades exceed the duration of {clip['id']}")
        motion = clip.get("motion", "still")
        effect = clip.get("effect", "none")
        picture_filters = {"none": "", "grayscale": "hue=s=0,", "invert": "negate,", "flip-horizontal": "hflip,", "flip-vertical": "vflip,"}
        if effect not in picture_filters or effect != "none" and kind not in ("video", "image"):
            raise ValueError(f"Invalid picture effect on {clip['id']}")
        opacity = number(clip.get("opacity", 1), "opacity", minimum=0, maximum=1)
        if motion not in ("still", "push-in", "pull-out") or kind != "image" and motion != "still":
            raise ValueError(f"Invalid motion on {clip['id']}")
        begin = first_frame(start, self.fps)
        end = min(self.frames, first_frame(start + duration, self.fps))
        if kind in ("text", "image"):
            index, src = self.still(clip)
        elif kind in ("audio", "video"):
            path = project_asset(self.base, clip.get("src"))
            if path not in self.media_info:
                self.media_info[path] = probe(path)
            info = self.media_info[path]
            stream = choose_stream(info, kind, path.name)
            offset = number(clip.get("in", 0), "source in", minimum=0)
            available = stream.get("duration", info.get("format", {}).get("duration", "N/A"))
            if available != "N/A" and offset + duration > float(available) + 1 / self.fps + .000001:
                raise ValueError(f"{clip['id']} requests {offset + duration:.3f}s from {path.name} ({available}s)")
            # The first output tick may follow an edit that lands between video frames.
            seek = offset + max(0, begin / self.fps - start) if kind == "video" else offset
            options = [*FILE_INPUT, "-ss", f"{seek:.9f}", "-t", f"{duration + 1 / self.fps:.9f}"]
            index = self.input(path, options)
            src = f"{index}:{stream['index']}"
        else:
            raise ValueError(f"Unsupported clip kind: {kind!r}")
        if kind == "audio":
            volume = number(clip.get("volume", 1), "volume", minimum=0)
            envelope = ""
            if fade_in:
                envelope += f"afade=t=in:d={fade_in:.9f},"
            if fade_out:
                envelope += f"afade=t=out:st={duration-fade_out:.9f}:d={fade_out:.9f},"
            self.filters.append(
                f"[{src}]aresample={SAMPLE_RATE},aformat=channel_layouts=stereo,"
                f"atrim=end_sample={max(1, round(duration * SAMPLE_RATE))},asetpts=PTS-STARTPTS,"
                f"{envelope}volume={volume},adelay={round(start * SAMPLE_RATE)}S:all=1[a{index}]"
            )
            self.audio.append(f"[a{index}]")
            return
        if end <= begin:
            return
        # Still inputs have a single frame. The overlay holds that frame only
        # through its enabled interval; no repeated still-image decoding.
        chain = ""
        if kind == "video":
            chain = (f"fps={self.rate},scale={self.width}:{self.height}:force_original_aspect_ratio=increase:"
                     f"force_divisible_by=2:reset_sar=1,crop={self.width}:{self.height},")
        elif motion != "still":
            count = end - begin
            amount = f".08*on/{max(1, count - 1)}"
            zoom = f"1+{amount}" if motion == "push-in" else f"1.08-{amount}"
            chain = (f"zoompan=z='{zoom}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':"
                     f"d={count}:s={self.width}x{self.height}:fps={self.rate},")
        elif fade_in or fade_out:
            chain = f"loop=loop={end-begin-1}:size=1:start=0,"
        envelope = ""
        if fade_in:
            envelope += f"fade=t=in:d={fade_in:.9f}:alpha=1,"
        if fade_out:
            envelope += f"fade=t=out:st={duration-fade_out:.9f}:d={fade_out:.9f}:alpha=1,"
        opacity_filter = f"colorchannelmixer=aa={opacity},format=yuva420p," if opacity < 1 else ""
        self.filters.append(
            f"[{src}]{chain}{picture_filters[effect]}setsar=1,format=yuva420p,"
            f"{opacity_filter}settb=1/({self.rate}),setpts=N,"
            f"{envelope}setpts=N+{begin}[v{index}]"
        )
        # Test halfway between ticks to avoid decimal comparisons at equality.
        enabled = f"gte(t,{(begin - .5) / self.fps:.9f})*lt(t,{(end - .5) / self.fps:.9f})"
        self.filters.append(f"[{self.video}][v{index}]overlay=enable='{enabled}':eof_action=repeat[layer{index}]")
        self.video = f"layer{index}"

    def encode(self, path):
        # Framesync can emit a secondary input's seek guard frame after the
        # canvas ends. Clamp the composed picture, independently of the audio.
        self.filters.append(f"[{self.video}]trim=end_frame={self.frames},format=yuv420p[vout]")
        streams = ["-map", "[vout]", "-c:v", "libx264", "-crf", "18", "-preset", "veryfast"]
        if self.audio:
            samples = max(1, round(self.duration * SAMPLE_RATE))
            self.filters.append(
                f"{''.join(self.audio)}amix=inputs={len(self.audio)}:normalize=0,"
                f"apad=whole_len={samples},atrim=end_sample={samples},asetpts=N/SR/TB[aout]"
            )
            streams.extend(["-map", "[aout]", "-c:a", "aac", "-b:a", "256k", "-ar", str(SAMPLE_RATE)])
        graph = self.work / "graph.txt"
        graph.write_text(";\n".join(self.filters), encoding="utf-8")
        cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-v", "error", "-xerror", "-n",
               *self.inputs, "-filter_complex_threads", "4", "-/filter_complex", str(graph), *streams,
               "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", str(path)]
        log_path = self.work / "ffmpeg.log"
        with log_path.open("w", encoding="utf-8") as log:
            with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=log, text=True) as process:
                for line in process.stdout:
                    if line.startswith("out_time_us="):
                        units = line.strip().split("=", 1)[1]
                        if units.isdigit():
                            percent = min(99, int(units) / (self.duration * 10_000))
                            print(f"Rendering {percent:.0f}%", flush=True)
                status = process.wait()
        if status:
            raise RuntimeError(log_path.read_text(encoding="utf-8", errors="replace")[-3000:].strip() or "FFmpeg failed")

    def verify(self, path):
        result = probe(path)
        video = choose_stream(result, "video", path.name)
        if (video["codec_name"], video["width"], video["height"], int(video["nb_frames"])) != (
            "h264", self.width, self.height, self.frames
        ) or abs(float(Fraction(video["avg_frame_rate"])) - self.fps) > .001:
            raise ValueError("Encoded video format, frame count or frame rate differs from the timeline")
        if abs(float(result["format"]["duration"]) - self.duration) > 1 / self.fps + .001:
            raise ValueError("Encoded duration differs from the timeline")
        if self.audio:
            stream = choose_stream(result, "audio", path.name)
            if (stream["codec_name"], stream["channels"], int(stream["sample_rate"])) != ("aac", 2, SAMPLE_RATE):
                raise ValueError("Encoded audio format differs from the timeline")
            if abs(float(stream["duration"]) - self.duration) > .025:
                raise ValueError("Encoded audio duration differs from the timeline")
        if len(result["streams"]) != 1 + bool(self.audio):
            raise ValueError("Unexpected streams in output")
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", str(path), "-map", "0",
                        "-f", "null", "-"], check=True)


def render(project, output):
    output = output.absolute()
    if output.suffix.lower() != ".mp4":
        raise ValueError("Choose an MP4 output path")
    if os.path.lexists(output):
        raise FileExistsError(f"Output already exists: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".framex-render-") as directory:
        work = Path(directory)
        composition = Composition(project.resolve(strict=True), work)
        candidate = work / "candidate.mp4"
        composition.encode(candidate)
        print("Verifying decoded video and audio", flush=True)
        composition.verify(candidate)
        # Same-volume, atomic publication. Both operations fail if another
        # render published this filename while ours was running.
        if os.name == "nt":
            os.rename(candidate, output)
        else:
            os.link(candidate, output)
    print(f"Exported {output}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        render(args.project, args.output)
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Frame X: {error}\n")
