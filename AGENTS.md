# Frame X

Application builds are numbered automatically for each commit, merge commit and local change. Use `node frame-x.mjs --version` to identify the build you tested.

The Windows editor and the `framex` CLI share a versioned video timeline. See [the editing skill](.agents/skills/frame-x/SKILL.md) for project layout and revision-checked edits, and [the editorial skill](.agents/skills/orx-video-editor/SKILL.md) for footage, audio and caption timing. Preserve original footage and earlier exports. Use a disposable project when testing changes.

Run `node --test --test-concurrency=2 "tests/*.test.mjs"` from the repository root after setting up OpenMotion. Set `FRAME_X_TEST_OPENMOTION=1` to include the live Studio and renderer test.
