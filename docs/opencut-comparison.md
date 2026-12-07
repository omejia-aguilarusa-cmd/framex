# OpenCut and Frame X

The OpenCut repository describes a rewrite, and its web editor route at the reviewed commit contains a placeholder. The project points to OpenCut Classic as the working editor. Frame X uses Classic’s asset rail, panel arrangement, timeline controls and track colors as the interface reference. [OpenCut overview](https://github.com/OpenCut-app/OpenCut/tree/e668010778568641babef2cc40be4703ae6916d6) · [Web editor route](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/apps/web/src/routes/editor.tsx) · [Classic asset panels](https://github.com/OpenCut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/components/editor/panels/assets)

| Editing task | What Frame X already had | What this change adds |
| --- | --- | --- |
| Find and place media | Local import, offline search, audition and add at playhead | Thumbnail cards, a dedicated Sounds view, and drag from the bin to a track at a chosen time |
| Work on a cut | Multi-track timeline, numeric timing, frame stepping and audio/video split | Drag to move or trim, snap to the playhead or clip edges, zoom to edit and fit to return, duplicate, and split titles and still pictures |
| Read a timeline | Clip names, type colors and a single still thumbnail | Repeated still thumbnails, four sampled video frames and audio waveforms from the trimmed source interval |
| Recover an edit | Project-scoped undo and revision checks | Persistent redo from both the editor and CLI. A new edit after undo starts a new history branch |
| Create text and subtitles | Editable text clips and local typefaces | Title, subtitle and lower-third presets. SRT import creates editable timed captions. SRT download uses the current caption text and timing |
| Change the picture | Image motion, fades and assistant-generated effects | Grayscale, invert, horizontal and vertical flip on individual picture clips. Opacity on pictures and text. The draft monitor and MP4 renderer both apply these settings |

The Classic timeline also includes ripple editing, multi-selection, keyframe curves and track controls. Classic has separate subsystems for masks, retiming and speech transcription. Frame X still needs dedicated implementations for those workflows. Its Captions tool accepts a timed SRT file, and its motion authoring runs through OpenMotion. [Classic timeline controls](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/components/timeline-toolbar.tsx) · [Classic editor subsystems](https://github.com/OpenCut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src)

Frame X implements these controls with its local server, versioned project manifest and FFmpeg renderer. The adapted palette and interface references are credited under OpenCut’s MIT license. [Classic track theme](https://github.com/OpenCut-app/opencut-classic/blob/cf5e79e919144200294fb9fed22a222592a0aeea/apps/web/src/timeline/components/theme.ts) · [OpenCut license](OpenCut-LICENSE.txt)
