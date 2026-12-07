# How the installed HyperFrames editor works

On 6 December 2026, the supplied link opened **HyperFrames Studio's browser editor** for the 15-second ORX project “Tu recuerdo.” The separate Windows desktop application hosts projects, agent sessions, preview capture and export. Both surfaces work with local composition files.

## What the linked project does

| Question | Finding | Evidence |
| --- | --- | --- |
| What does the link restore? | A fresh browser context opened `Proyecto` with the Design tab and a playhead of `00:10/00:15`. The hash requested `t=10.447`. The editor loaded project metadata, source HTML, preview, renders and history over loopback. The two sound stems and radio footage returned HTTP 206 media responses. | Local Studio session at 10.447 seconds |
| Where do the edits live? | HTML elements carry the media path, track, source offset, start and duration. Three mounted scenes supply the play indicator, lyrics and cassette artwork. The CLI timeline reported that the radio starts 0.25 seconds into its source and plays at 0–1.3 seconds. The desktop parser derives timeline rows from the composition element. | Local ORX composition `Proyecto/index.html`, ASAR `main/timelineRows.mjs`, CLI timeline output |
| How does seeking work? | The desktop preview code waits for render or timeline readiness, seeks the requested time and waits for the frame to settle. The ORX source registers a paused GSAP timeline. This design supports repeatable inspection of individual frames. | ASAR `main/framePreview.mjs` and `node_modules/@app/studio-contracts/src/frameSeek.mjs` |
| Where does the agent sit? | The Electron preload exposes a desktop bridge with channels for engine selection, starting runs, monitoring jobs and cancellation. The main agent module contains Codex app-server and Claude adapters. The agent render adapter builds a structured request and reports completion. | ASAR `preload.cjs`, `main/agentIpc.mjs`, `main/agent.mjs`, `main/codexAppServer.mjs` and `main/agentRender.mjs` |
| What performs an export? | The desktop adapter builds a CLI command with the project directory, destination, format, frame rate, quality and worker count. It can specify a time range or resolution. Its coordinator launches the render and consumes progress. The ORX session previously produced a local CLI export from this project. | ASAR `main/renderArgs.mjs` and `main/render.mjs`, [original MP4](<../Video Projects/Tu recuerdo - Lado B/Exports/ORX - Tu recuerdo - Lado B - v001.mp4>) |

## How Frame X implements the workflow

Codex and the browser share one editable timeline. Typed operations identify a clip and change its source, timing, text, position, font, gain, fades or image motion. Frame X stores the result in project JSON and sends a snapshot to its renderer. FFmpeg handles video and audio. Pillow prepares still images and text. Frame X checks stream metadata and decodes the finished file before publishing the versioned MP4. [Project model](project.mjs) · [Agent adapter](agent.mjs) · [Independent renderer](render.py)

Frame X's native timeline supports footage, stills, audio and text. Arbitrary HTML components, CSS, SVG drawing commands and GSAP scripts require translation to native edits or a rendered plate. A plate preserves the artwork as pixels. Titles, timings and sources need their own native clips for independent control.

## Identification and scope

- **Desktop.** The Windows executable reports product version `0.1.0`. The installed package is `hyperframes-desktop` with entry `main-bundle/bootstrap.mjs`. The build manifest identifies `b1497` and commit `21ea14caa733b74ef621a264e78b4d80514280f6`. The ASAR SHA-256 is `27be2321f11b25d49e884e8b2e24db8b3cc50477b5bbc208385c8433de884744`. Local installation artifact `resources/build.json`.
- **Static evidence.** REA 7.0.0 inspected the manifest, bootstrap and four preview, skill and export modules. The selected structure-only evidence record is `ev_61652e26b1ce888e122b0294be4205a261441bd79ce91430c9e8b310d81575d7`. Further module references above come from direct reads of the archive and its unpacked companions. REA recorded 15 archive integrity discrepancies, including an executable signed after packing. The analysis describes the observed files and leaves the affected binary contents unauthenticated.
- **CLI and runtime scope.** The installed npm package reports `hyperframes` version `0.10.15`. Its entry-point evidence record is `ev_c4cb45517a8b9f42614e081c4fc3e9592233255dae39c70418f62a5c74ed0e17`. The browser test allowed same-origin reads in a disposable profile. Native desktop editing and cloud rendering were outside the runtime test.
