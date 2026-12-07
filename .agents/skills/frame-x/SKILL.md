---
name: frame-x
description: Edit, preview and export a local Frame X video project with Codex in English or Spanish. Use for Frame X timeline revisions, offline asset selection, titles, sound and versioned MP4 exports in ORX.
---

# Frame X

For a published motion reference, attach its `reference:…` catalog ID with `--resource`. When a film or poster is cached locally, Codex gets its sampled frames automatically. `framex motion analyze <project> <reference-id> <new.jpg>` also works from a connected local bot.

For a goal that needs motion graphics, a reference breakdown, a reusable brand direction or a finished cut, use the installed OpenMotion integration. Search `framex motion search "<brief>"`, inspect matching resources with `framex motion read <id>`, and use `framex motion templates` to distinguish editable source from reference material. Build original graphics with `framex motion author` or copy an editable template with `framex motion create`. The project-scoped MCP connection is available through `framex motion mcp <project>`. `framex produce <project> "<goal>" [--resource <id>] [--reference <asset-src>]` executes a brief through export. For an existing local video reference, `framex motion analyze <project> <asset-src> <new.jpg>` returns actual sampled frames and source times. See [OpenMotion in Frame X](../../../OPENMOTION.md).

Use the native Frame X editor for ORX projects containing `Proyecto/frame-x.json`. For a new ORX video, apply the [ORX editorial guidance](../orx-video-editor/SKILL.md) to source selection, lyrics, narration and creative direction.

Run `framex help` from any terminal or `node frame-x.mjs help` from the Frame X checkout. The terminal and desktop share the manifest, revision history and export ledger. Identify the project by folder, explicit manifest path or `active` for the desktop selection. A Grok Bot request includes a request ID. Use `framex brief <id>` to obtain the user comment, clip, playhead and project. Return the native plan with `framex reply <id> <plan.json>` so Frame X can honor the user's auto-apply or review choice.

1. On a revision, run `inspect <project>` to see current IDs, timing, sources and revision. On a new edit, `init <folder> --width 1080 --height 1920 --fps 30 --duration 15` is one example; use the brief's settings. Import local footage, narration or a music master with `import <project> <path> ...`. Inspect source media before picking in/out points.
2. Use `assets <project>` to select local material. An asset under `assets/library/` is copied into the project the first time an edit uses it. Source attribution for the built-in collections lives in `Frame X/library/sources.json`.
3. In a Codex session, act as the editor directly. Write an edit plan containing the observed `revision` and an `operations` array, and call `edit <project> <plan.json>`. The offline desktop assistant and `ask <project> "<brief>" [--apply]` are alternative ways to generate a plan. Write temporary plans as UTF-8 and keep them out of source-media folders.
4. Each operation is `{"op":"set","id":"...","changes":{...}}`, `{"op":"add","clip":{...}}`, `{"op":"remove","id":"..."}` or `{"op":"project","changes":{...}}`. Preserve existing edits after a revision conflict by re-reading the manifest. `undo <project>` restores the preceding saved edit.
5. Clips use seconds for `start`, `duration` and source `in`. The project's width, height, fps and duration are explicit. Higher tracks draw over lower ones. Place video sound as an explicit audio clip, including when using the same source file. `volume` is linear gain (1 is unity). Time a voice note, song excerpt or captions from the real source. For a text clip supply `text`, normalized top-left `x/y`, `fontSize` in pixels, `color` as RGB hex and optionally `font` (sans, mono, display, italic). `fadeIn/fadeOut` are seconds; an image can have `motion` of still, push-in or pull-out.
6. When the user asks for a finished file, run `render <project>`. Inspect decoded frames, the soundtrack and the chosen edit points. Return the versioned MP4, the editable project, and any meaningful creative assumption. For a browser handoff, open Frame X from its desktop shortcut and select the project; `?t=<seconds>` restores the playhead.

Existing HyperFrames projects use the local HyperFrames workflow for edits to their original HTML or GSAP scenes. The Frame X edition of Tu recuerdo has separate native footage, stems and lyric words. Its custom closing cassette animation is a rendered video clip; the original scene source is retained in Referencias.
