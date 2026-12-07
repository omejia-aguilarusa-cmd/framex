---
name: orx-video-editor
description: Edit and export ORX music teasers, footage cuts and narrated videos from English or Spanish briefs. Use for requests like “edita estas tomas”, “haz un teaser con esta canción” or “arma el video con mi nota de voz”, including revisions to an existing ORX edit.
---

# ORX video editor

Work from the ORX video workspace. Answer in the language of the brief. Preserve the requested on-screen language, spelling, accents and artist credit.

## Open the edit

Read the project instructions and locate the material named in the brief. For new edits and projects with `Proyecto/frame-x.json`, follow the [Frame X skill](../frame-x/SKILL.md). Codex edits the native timeline, and Frame X renders locally. For an existing HyperFrames composition or an explicitly requested HTML/GSAP edit, use the official project-local [HyperFrames authoring skill](../hyperframes/SKILL.md) and [CLI skill](../hyperframes-cli/SKILL.md) for composition, timeline editing, checks and local rendering. The [media skill](../media-use/SKILL.md) covers trimming, transcription and audio mixing. In Windows PowerShell, `npx.cmd` works when script policy blocks `npx.ps1`.

Honor an existing project's layout. For a new edit in this workspace use `Video Projects/<project>/`. Put incoming footage, song masters and voice notes in `Video en crudo/`, and art, example clips, briefs and supplied lyric sheets in `Referencias/`. Keep the native Frame X manifest at `Proyecto/frame-x.json` or the HyperFrames composition at `Proyecto/index.html`, its mounted scenes and project-relative asset copies under `Proyecto/`, and completed MP4s in `Exports/`. Reopen the existing composition for revisions.

The workspace's `README.md`, `fonts/` and `lyrics/` document the earlier lyric visualizers. Reuse the licensed Playfair Display fonts or matching verified line timings when they fit the brief. `output/` holds completed catalog videos. The legacy `make_video.ps1` derives its output name from the title and can overwrite a previous render. Keep originals, artwork, music masters and earlier exports intact. Do trims, normalization, crops and generated graphics on the timeline or on working copies.

## Decide what drives the cut

- **Footage.** Probe and view the takes. Pick the performance or action that serves the brief, mark source in/out points, and trim false starts or repeated action. Frame the subject for the target aspect ratio and decide which production sound carries across each cut.
- **Voice note.** Listen or transcribe in the spoken language. Use the actual narration as the timing track. Map phrases, pauses and emphasis to shots or original graphics. Keep the voice intelligible over music and preserve its wording through trims.
- **Music teaser.** Use the specified recording and source time range. If the choice is delegated, audition the hook and record the chosen timecodes in the project. Map pickups, downbeats, lyric phrases or a change in harmony to visual cues. For ambient music, a held shot or a slow reveal can follow a swell. Include clean audio edges.
- **Art direction.** Distinguish artwork intended to appear from examples supplied for style. Translate the examples' typography, color, pacing and framing into an original edit. For extra visuals use original motion graphics or footage licensed for the intended platform and use. Keep any required credit and license with the working assets.
- **Text.** When requested, align captions or lyrics to the actual performance and compare each line with supplied text and audio. Verify accents, repeated lines, sung pickups and end times. When using full-song timestamps for an excerpt, subtract the source in-point and trim crossing lines to the cut. Flag unresolved words precisely. Check legibility inside the platform's safe area.

## Render and deliver

Set the composition's duration, dimensions and frame rate for the brief. Keep titles and media editable, with local assets and relative paths. For a revision, check the current timeline and any user changes first. Give each export the next unused version, such as `ORX - After Dark - v002.mp4`. Render to a new temporary filename, then promote the verified file without overwriting an existing version. For local MP4 use H.264 and AAC when audio is part of the brief.

For Frame X, apply the versioned manifest edit and run the native render command. For existing HTML compositions, run the HyperFrames check and renderer. Inspect representative frames around the cuts in the actual export. Use `ffprobe -v error -show_streams -show_format -of json "<export.mp4>"` to compare duration, dimensions, aspect ratio and streams with the brief. Decode frames from the MP4 at the opening, main changes and ending. Check motion, crops, text and the audio content or levels, then fix and rerender if needed. Return the versioned MP4 and its editable project path.
