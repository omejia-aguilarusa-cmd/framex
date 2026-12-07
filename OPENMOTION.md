# OpenMotion in Frame X

Frame X can plan a goal with your signed-in Codex account or connected Grok Bot, consult local production resources, author a HyperFrames composition, render it through Chromium, place it with your other footage and export the final timeline. The editor’s **Auto-apply** setting controls desktop timeline changes. **Undo** restores the preceding timeline revision. Editable composition source and render assets also remain available when reviewing a proposal.

## Build a video

```powershell
framex init ".\Launch film" --width 1080 --height 1920 --fps 30 --duration 6
framex produce ".\Launch film" "Make a six-second launch title for ORX with a rising signal, reveal the name, and hold the final frame." --resource guide:motion-orbit-launch
framex motion list ".\Launch film"
```

Use `framex ask <project> "<brief>" --provider codex` for a proposal. Use `framex do` for an automatic edit. Use `framex produce` to apply the edit and render the final versioned MP4. These commands also accept `--provider grokbot`, repeated `--resource <id>`, `--reference <asset-src>`, `--clip <id>` and `--at <seconds>`. Codex reads a six-frame contact sheet for a video reference or a single frame for a still. Grok Bot gets the reference’s project source and can use the same analysis command on the local computer.

## Work with the tools directly

`framex mode yolo` enables automatic edits in the desktop assistant and starts `framex codex active` with approvals disabled inside the project workspace.

Open a film in **Motion library & Studio → Reference** to watch its local preview. Choose **Use in brief** to give Codex the film’s sampled frames along with its title and timing. From the terminal, attach its ID with `--resource` or pass it to `framex motion analyze`. References can guide timing, movement and composition while the agent authors your own scene.

| Command | Result |
| --- | --- |
| `framex motion search "kinetic typography" --limit 10` | Ranked local resources with stable IDs and categories |
| `framex motion read guide:motion-orbit-launch` | Guide, available files, declared external references and license notices |
| `framex motion templates` | Starting points that can be copied into an editable project |
| `framex motion create active decision-tree` | Independent editable copy of the upstream template |
| `framex motion author active ".\scene.html" --asset "assets/logo.png"` | Original HTML scene with local dependencies and the selected project asset |
| `framex motion analyze active "assets/take.mp4" ".\contact-sheet.jpg"` | Timestamped sample information and a new visual contact sheet |
| `framex motion list active` | Project compositions and IDs |
| `framex motion studio active <id>` | Local Studio URL for that exact composition |
| `framex motion render active <id> --place --at 1.5` | Verified scene MP4 in the media bin and an undoable timeline edit |
| `framex render active` | Versioned MP4 of the whole Frame X timeline |
| `framex motion mcp active` | Project-specific stdio connection settings for an MCP client |

`framex codex active` attaches the local OpenMotion MCP server to that terminal session. The desktop Codex assistant also receives a project-specific connection. Whole-timeline automatic mode can use its editing tools. Clip-scoped requests and review mode receive lookup tools, and Frame X applies their returned plans using the selected clip and revision. Native Studio tools cover source edits, assets, production skills, previews, versions and exports. Provider-backed image, video, music and speech generation uses the accounts that you configure in Studio.

Studio source is stored under `Proyecto/OpenMotion/projects/<id>/`. Frame X renders from a snapshot, verifies the output, and places a separately versioned asset in `Proyecto/assets/`. On first placement the clip fits between the playhead and the end of the timeline. Later renders update the linked clip sources. A render that would invalidate an existing trim requires the trim to be adjusted. MP4 exports of the complete timeline go to the project’s `Exports/` directory.

## Local source and media

- The full current source tree supplies guides, examples, editable template sources, design systems, skills, the registry catalog and current render support. [Pinned upstream source](https://github.com/nexu-io/openmotion/tree/45d5bf3113255a7672aded24a3aeae9878e6d726) · [Local checkout](<third-party/openmotion/README.md>)
- The upstream local distribution provides a loopback Studio and stdio MCP without requiring a hosted backend. All 83 LFS files and 100 release-manifest assets from this revision are hydrated. Both source checkouts retain their licenses and notices. [Pinned local distribution](https://github.com/nexu-io/openmotion/tree/31e50fbf59774d22285b0ff15ead56101d4930ae) · [Local checkout](<third-party/openmotion-local/README.md>)
- The current checkout includes its 272 Git LFS files and 327 release-manifest assets. Frame X also caches all 237 published catalog renditions separately by SHA-256. The catalog identifies a local rendition separately when the bytes differ from the declared original. Use `node tools/sync-openmotion-media.mjs` in the Frame X folder to verify and rehydrate the release files and renditions. [Upstream asset notes](<third-party/openmotion/docs/readme/ASSETS.md>)
- The pinned HyperFrames component registry is available offline with 448 entries and 1,196 declared source and dependency files. Browse **Component** in the Motion library. Entries with a self-contained playable adaptation offer **Create editable scene**. The other components expose their source for agents to adapt in a composition. [Registry source and notices](<third-party/openmotion/library/components/registry/README.md>)
- The viewing library includes 582 reference films, 42 result films and 549 published posters. The host returned HTTP 403 for 64 additional poster URLs. The local manifest records availability, authors, source URLs and file hashes. Run `node tools/sync-openmotion-references.mjs` to verify the cache and retry unavailable files. [Reference catalog provenance](<third-party/openmotion/web/catalog/provenance.json>)
- Brand studies, reference films, likenesses, third-party fonts, music and other materials retain their source-specific rights. Reference cards are useful for analysis and creative direction. Preserve the supplied credits and choose material licensed for the intended output. [Upstream license](third-party/openmotion/LICENSE)

Run `node tools/sync-openmotion-registry.mjs` from the Frame X folder to rebuild and verify the pinned component cache.

The installed library offers 206 editable scene templates. These include 31 projects and examples, 139 GSAP registry animations and 36 WebGPU shader scenes. Shader scenes use a WebGPU-capable Chromium renderer.

To run the integration suite in PowerShell, including the live Studio, MCP connection and export test, use the following commands from the Frame X folder.

```powershell
$env:FRAME_X_TEST_OPENMOTION = '1'
node --test --test-concurrency=2 "tests/*.test.mjs"
```
