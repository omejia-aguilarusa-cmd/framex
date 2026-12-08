# Frame X

Frame X is a local-first Windows video editor. Edit the same timeline from a desktop interface, a terminal, or a connected AI assistant. Select a clip and describe a change, review or automatically apply it, and export a versioned MP4. OpenMotion adds editable motion graphics, a local Studio and visual references. [Watch a live Codex title edit](docs/edit-cursors.mp4)

![Frame X desktop editor with the media bin, preview, inspector and timeline](docs/editor.png)

## Quick start on Windows

Install Git with Git LFS, Node.js 26 with npm, Python 3 with Pillow, FFmpeg with ffprobe, and Edge or Chrome. Make `node`, `ffmpeg` and `ffprobe` available on your PATH. To install Pillow, use `python -m pip install Pillow`. For the Codex assistant, sign into the Codex CLI. If it is installed in a custom location, set `FRAME_X_CODEX` to its executable.

```powershell
git clone https://github.com/omejia-aguilarusa-cmd/framex.git
cd framex
$env:Path = "$PWD;$env:Path"
framex open
```

To install OpenMotion's full production library, local Studio and renderer, run the following from the checkout. Setup installs both pinned runtimes and downloads several gigabytes of media. Use `-SkipReferenceFilms` to defer the viewing gallery.

```powershell
powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\setup-openmotion.ps1
framex motion templates
```

The desktop and CLI launchers ship alongside their [C# source](launcher). The Node entry point is `node frame-x.mjs`. To make `framex` available in future terminals, add the checkout directory to your user PATH. The first launch creates **First edit** under your Videos folder, or opens an existing ORX demo when available. Set `FRAME_X_PROJECTS` to choose another projects directory.

Colored cursors follow active edits in the editor. They mark the affected timeline clips after a save, an assistant edit, an undo or a terminal revision. A changed title also gets a caret in the draft monitor when the title is visible. The effect is editor-only and respects the system’s reduced-motion setting. Motion inspiration comes from [Swarm Cursors](https://github.com/DhvanilPatel/swarm-cursors) and [Joel Califa’s Swarm](https://califa.github.io/swarm-site/).

Double-click [Frame X.exe](<Frame X.exe>) to open the local app window. Later launches reopen the selected project. Use the project selector to open another edit or create one.

Run `framex --version` to see the application build, or open **Project tools → Installation** to see which build the editor started with. Every commit, including a merge commit, gets its UTC commit date and time followed by its short Git ID. In a checkout, local edits and new files add a `-dev.` fingerprint that changes with their contents. Ignored files are excluded. The launcher checks this number before reusing a running editor.

Full and shallow clones produce the same committed build number. Use `git archive` to preserve it when distributing a source snapshot. A plain folder copy without Git metadata shows `0.0.0-local.` followed by a fingerprint of its installed runtime.

**Comment on a clip.** Click it on the timeline or in the draft preview. For overlapping layers or a rendered preview, use **Select clip** above the monitor. The Assistant panel shows the target and playhead time. Type your comment and press **Ctrl+Enter**. Use **×** beside the target for a whole-timeline edit. English and Spanish are supported.

**Edit on the timeline.** Drag a card from Media or Sounds onto a track. Drag a clip body to move it or an edge to trim it. The magnet toggles snapping to nearby clip edges and the playhead. Use **+**, **−** and **Fit** to zoom. **Ctrl+D** duplicates the selected clip immediately after the original and extends the project when needed. **Ctrl+Z** undoes and **Ctrl+Shift+Z** redoes a saved edit. The terminal equivalents are `framex undo` and `framex redo`.

**Titles, captions and effects.** Choose a preset under **Text**, or open **Captions → Import SRT** to add timed subtitles as editable clips. **Download SRT** includes caption edits and trims. Select a picture clip and open **Effects** to change its look. The inspector controls opacity. [OpenCut feature and interface comparison](docs/opencut-comparison.md)

For example, select the music stem and write **Baja el volumen al 65 %.** To align a clip, select it, move the playhead to the desired frame, and write **Sync this clip’s start to the playhead.** **Auto-apply** (YOLO mode) saves the edit immediately. Turn it off to review a proposal before applying. **Undo** restores the prior timeline. **Export MP4** renders the current revision into the project’s Exports folder.

## Connect an assistant

**Produce MP4 from brief** applies your request and renders a versioned export. With Auto-apply off, review the proposal and choose **Apply and export MP4**. Open **Project tools → Exports** to watch or download previous versions. **Timeline JSON** lets you download the project snapshot or apply a revision-checked plan.

Use the project selector’s **Open existing project…** to browse for a manifest or enter a project folder. **New project** lets you choose a destination folder. In **Connections**, open an interactive Codex terminal or copy the active project’s MCP settings. A pending Grok Bot chat request also offers **View or reply to bot request**.

- **Codex · my account** uses the installed Codex CLI and its sign-in. Open **Connections → Sign in to Codex** or run `codex login`. Codex receives the comment, timeline and paths to the local media catalog. It can inspect footage, analyze audio and create derived media with FFmpeg. Frame X validates the returned operations and checks the timeline revision before saving them. Generated media used in a valid proposal appears in the project media bin, including when you choose to review the edit first.
- **Grok Bot** uses your primary Bot by default. To choose another Bot, open **Connections** and paste the ID at the end of its share link. Send a comment in Frame X, click **Open Grok Bot**, then press **Send** in the Bot’s chat. The Bot needs local Windows command access under your Grok Bot settings to read the comment and return the edit. Frame X waits up to 15 minutes. [Grok Bot deep links](https://docs.grok.com/grok-bot/deep-links)
- **Automatic Grok Bot delivery** uses a routine webhook. Ask your Bot to create a webhook routine that follows the supplied instructions on your local Windows computer. Paste the routine URL and bearer key into **Connections → Automatic delivery by webhook**. Frame X sends the request ID to that routine, then waits for its actual edit. Windows protects the saved key using your user account. [Routine webhooks](https://docs.grok.com/grok-bot/routine-triggers)
- **Offline editor** uses local Ollama inference when available, with a bilingual interpreter for common edits. Set `FRAME_X_AGENT=rules` to select the interpreter explicitly.

## Run locally

This installation uses Node, Python with Pillow, FFmpeg, ffprobe and the installed Edge or Chrome browser. Frame X ships its UI files and fonts in this folder and listens on loopback. The Windows launcher can start Ollama for the offline editor. Its local Codex adapter uses the registered `frame-x-editor:latest` model in a temporary credential-free Codex home.

The editor supports video, stills, transparent PNG layers, text with local fonts, independent audio tracks, source trims, fades, image push/pull moves, change review and versioned H.264/AAC export. Imported footage is centered and cropped to fill the canvas. Add an audio clip for production sound. The project retains the original dimensions of the source media.

## OpenMotion production

Open **Motion → Motion transfer** to apply tracked camera movement to a still, guide a generated shot with MotionClone, or replace a character with MoCha. Clips come back to project media and can also be placed at the playhead as an undoable edit. The camera tool runs locally with OpenCV. The two generative engines use separately installed CUDA runtimes and model weights. [Motion transfer setup and commands](docs/motion-transfer.md)

Under **Motion library & Studio → Project scenes**, create a named template or import your own HyperFrames HTML with project media. **Render to media** creates a reusable clip. **Render to timeline** places it at the playhead. Open **Inspect frames** on a reference film or in a media preview to view sample times and download the contact sheet. **Manage installation** installs the optional motion tools or refreshes the viewing gallery.

Open **Motion library & Studio** in the Assistant panel to search guides, production skills, design systems, brand references, components and examples. Choose **Use in brief** to attach a resource, or **Create editable scene** on an entry that includes runnable source. Under **Project scenes**, open the scene in Studio or choose **Render to timeline**. The HTML, scripts, media and notices stay in the project for subsequent edits. Rendering the same scene again updates its existing timeline clips and preserves their trims.

Choose **Reference** in the library to watch a downloaded reference film. **Use in brief** attaches its sampled frames so Codex can study its pacing, camera movement or typography.

To recreate a shot from your own footage, import the file under **Media**, open its preview and choose **Use as visual reference**. Codex receives sampled frames, their source times and your brief. Run a complete brief through `framex produce active "Make and export a five-second animated title for ORX"`. The terminal and desktop can combine native Frame X edits, FFmpeg effects and rendered OpenMotion scenes in one project. [OpenMotion tools and source inventory](OPENMOTION.md)

## Terminal commands

Run the installed `framex` command from any PowerShell directory. The `active` argument refers to the last project opened in the desktop editor. For repeatable scripts, specify the project folder.

```powershell
framex open
framex inspect active
framex do active "Add an opening title that says ORX for two seconds"
framex render active
```

`do` applies a signed-in Codex edit. Append `--clip <id> --at <seconds>` to anchor a comment. Use `--provider grokbot` to route it to your Bot. The existing `ask` command previews offline edits by default and accepts `--provider codex` or `--apply`. Run `framex codex active` for an interactive Codex session in the project workspace, including import, edit and render. Run `framex mode yolo` or `framex mode review` to change the desktop preference.

For exact scripted changes, `edit` accepts a JSON file with the observed revision and an operations array. Frame X refreshes an idle editor after terminal edits. Earlier states are kept under `Proyecto/.frame-x/history/`. [Workspace editing skill](.agents/skills/frame-x/SKILL.md)

## Media and implementation

The repository includes the Frame X and ORX editing skills plus six upstream HyperFrames skills at the revision in [the skills lockfile](skills-lock.json). The HyperFrames skills carry their [upstream license](.agents/skills/HyperFrames-LICENSE.txt). Two Git submodules pin OpenMotion’s current renderer and local Studio to their respective upstream revisions. Licenses, credits and asset-specific terms travel with those checkouts.

The offline library contains 606 audio assets, 192 particle graphics, 15 surface textures, 36 photographs and 12 animated location shots. The location shots are five-second camera moves derived from Poly Haven panoramic photographs. Selected library files are copied into a project so its export inputs travel with it. [Asset sources and licenses](library/sources.json)

The project manifest, local server, Codex adapter and renderer are independent Frame X implementations. The migrated ORX demo uses its original recordings, artwork and lyric timings, with the closing cassette artwork retained as a rendered shot. Its HTML source is in the new project's Referencias folder. The desktop and live editor investigation, including the compatibility boundary, is in [DESKTOP-ANALYSIS.md](DESKTOP-ANALYSIS.md).
