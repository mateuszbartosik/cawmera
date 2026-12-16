<div align="center">

<img src=".github/assets/icon.png" width="128" height="128" alt="Cawmera icon: a raven holding up a camera">

# Cawmera

**Puts screenshots and screen recordings into a frame.**<br>
Every image and video gets the same background and shows the UI at the same scale, at any size you pick.

[![Download for Windows](https://img.shields.io/github/v/release/mateuszbartosik/cawmera?style=for-the-badge&label=Download%20for%20Windows&labelColor=26262F&color=66DCC2)](https://github.com/mateuszbartosik/cawmera/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-66DCC2?style=for-the-badge&labelColor=26262F)](LICENSE)

</div>

<br>

<p align="center">
  <img src=".github/assets/hero.webp" alt="Cawmera's own window, framed by Cawmera on a dark background with a soft grey light. On its canvas, a dashboard screenshot named quick-gazelle-blueberry is being framed at 1600 × 1000, with the Capture and Background sections open beside it.">
</p>
<p align="center"><sub>Cawmera, framed by Cawmera.</sub></p>

## What it does

- **One scale for the UI.** Cawmera never shrinks a screenshot to fit. Its scale comes from how it was captured, so text reads the same in every image.
- **One look for a product.** Background, light, frame and shadow come from a house style that a team shares as a single file.
- **Recordings too.** Record a window or a screen and get an MP4 in the same frame. Cawmera zooms in on your clicks and redraws the cursor smoothly. On the timeline you can trim, cut, speed up and blur.
- **Any size.** 1600 × 1000 by default, Article (OG) for link previews, presets for slides and social posts, or your own width and height.
- **For AI agents too.** As an MCP server, Cawmera lets an agent like Claude Code capture a window or frame an image in the same style. See [Use from an AI agent](#use-from-an-ai-agent).
- **Private.** Screenshots and recordings stay on your computer, and Cawmera makes no network requests. It never persists them unless you save a draft.

## Download

Get the Windows zip from the [latest release](https://github.com/mateuszbartosik/cawmera/releases/latest), unzip it and run `Cawmera.exe`. The app isn't code-signed, so Windows may warn the first time you open it. Recording needs Windows 10 version 2004 or newer. For macOS or Linux, [build it from source](#develop).

## Use

On Windows and Linux, the ≡ button at the top-left, or `Alt`, opens Cawmera's menu with File, Edit, View and Help.

1. **Add a screenshot**: paste, drop, open, or click **Screenshot** in **Capture** and pick a window or screen. A countdown runs first: 3 seconds, or 5 or 10 if you set **Capture delay**. Or open a [draft](#drafts) to pick up where you left off.
2. **Size**: pick a preset in Export, like **Article (OG)** for 1200 × 630, or type a width and height. The screenshot keeps its scale, so a smaller image shows less of it.
3. **Crop** (`C`) to choose what shows, and pick the **Edge** it comes in from.
4. **Captured at** should match your screen's scaling. A smaller **UI zoom** shows more of the screenshot.
5. **Background**: drag the light around the pad and change its colour or intensity, or set **Fill** to **Image** to put the house background image behind the screenshot.
6. **Shuffle** (`R`) for a new edge and light direction. The part of the screenshot that shows stays.
7. **Redact** private details with blur boxes. **Spotlight** dims everything but one area.
8. **Export** (`Ctrl+S`), **Export all** or **Copy**, as lossless WebP or PNG.

Shots sit side by side on the canvas. `Shift`- or `Ctrl`-click them, or drag a box on empty canvas, to select several; `Delete` removes them and Undo brings them back.

## Record

**Record** a window or screen and Cawmera turns it into an MP4 with the same framing as a screenshot. The capture delay's countdown comes first, 3 seconds unless you set it longer. Cawmera zooms in on your clicks, redraws the cursor smoothly, adds click effects and motion blur, and trims the quiet ends. Check the result in the preview, edit it on the timeline, then export.

Press `Ctrl+Shift+2` to stop, or click Cawmera on the taskbar. Clicking it during the countdown cancels the recording. If you close Cawmera while recording, it stops and keeps the take. Recordings live in your temp folder and are cleared when Cawmera quits, so export what you want to keep, or save a draft. Export is MP4 without sound.

### Edit a recording

- **Timeline.** `Space` plays and pauses. Zoom and scroll the timeline to edit closely, and drag the trim handles to change where the video starts and ends.
- **Clip row.** **Split** (`S`) cuts a clip at the playhead. Select a range and press `Delete` to cut it out. **Speed** runs a range from 1× to 8×, and **Restore** brings a cut back.
- **Zooms.** Select a zoom to move or stretch it, add one, or delete it. In the Zoom section, **Depth** sets how close it gets and **Aim** where it looks. You can also drag the zoom area on the shot. **Back to automatic zooms** drops your edits.
- **Crop** (`C`) works on recordings too.
- **Blur boxes.** Redact private details for as long as you need: add a box with **+** in **Redact**, or `Alt` + drag on the recording. Move and stretch it on the **Blur** row.
- **Motion.** **Cursor blur**, **Camera blur** and **Zoom speed** set how the motion feels.

Recording limits: monitors wider than 4096 px may fail to record, because of H.264 encoder limits. Windows N editions need the Media Feature Pack.

Recording follows Windows' "Let desktop apps take screenshots and record the screen" switch, in Settings › Privacy & security › Screenshots and screen recording: while it's off, Record says Windows blocked the recording.

## Drafts

A draft is a `.cawmera` file that keeps your shots and recordings with their edits, so you can come back later. **Save draft** (`Ctrl+Shift+D`, the toolbar button, or when you close Cawmera with unsaved work) writes one. Open it with **Open draft…** in the File menu, with **Open image…** (`Ctrl+O`), whose picker also takes drafts, or by dropping it onto Cawmera. Nothing is kept unless you save a draft.

## House styles

The background, light, frame and scale come from a house style, and so does the background image that **Fill: Image** uses. Open it with `Ctrl+Alt+H`, adjust it, give it a name and **Export style**. Others load the `.json` with **Import style**, or by dropping it onto Cawmera.

## Use from an AI agent

Cawmera is also an MCP server, so an agent can take and frame screenshots for you. The agent's app starts `Cawmera.exe --mcp` from the unzipped folder and talks to it over stdio. Apart from the countdown before a capture, it shows nothing on screen. It opens no port and leaves an open Cawmera alone.

For Claude Code:

```powershell
claude mcp add --scope user cawmera -- "C:\path\to\Cawmera\Cawmera.exe" --mcp
```

Other apps take the same command in their MCP settings, often like this:

```json
{
  "mcpServers": {
    "cawmera": { "command": "C:\\path\\to\\Cawmera\\Cawmera.exe", "args": ["--mcp"] }
  }
}
```

It has three tools:

- **list_capture_sources** lists the windows and screens Cawmera can capture, by name, without thumbnails.
- **capture_screenshot** captures a window or screen and frames it. Cawmera's countdown always shows on screen first, and its **Cancel** button stops the capture.
- **frame_image** frames a PNG, JPEG, WebP, GIF or BMP the agent already has.

Both framing tools take the app's settings: a size or preset, UI zoom, crop, edge, light direction, and a house style `.json`. They write a lossless WebP or a PNG and return a small preview. A capture goes to your Pictures folder and a framed image next to the original, unless the agent names a path. Neither ever overwrites a file.

Previews and window names go to the agent and its model. Cawmera itself still makes no network requests. The tools don't record, and they can't capture minimized windows.

## Shortcuts

<details>
<summary>Show all shortcuts</summary>

| Action | Keys |
| --- | --- |
| Open the menu | `Alt` |
| Open images or a draft | `Ctrl+O` |
| Save draft | `Ctrl+Shift+D` |
| Screenshot | `Ctrl+Shift+2` |
| Stop recording | `Ctrl+Shift+2` or click Cawmera on the taskbar |
| New shot / next / previous | `Ctrl+N` / `Ctrl+PageDown` / `Ctrl+PageUp` |
| Crop on / off | `C` or double-click the shot (`Enter` or `Esc` to finish) |
| Shuffle the edge and light | `R` |
| Draw a blur box | `Alt` + drag |
| Play / pause a recording | tap `Space` |
| Split a recording at the playhead | `S` |
| Select several shots or boxes | `Shift`/`Ctrl` + click, drag on empty canvas (shots), `Ctrl+A` |
| Delete / nudge what's selected | `Delete` / arrow keys for boxes (`Shift` for 10 px); on a recording, `Delete` cuts a range or removes a zoom |
| Undo / redo (per shot) | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Export / export all / copy | `Ctrl+S` / `Ctrl+Shift+S` / `Ctrl+Shift+C` |
| Zoom in / out / 100% | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| Fit all shots / fit this shot | `Shift+1` / `Shift+2` |
| Pan the canvas | drag inside a shot, hold `Space` and drag, or scroll |
| Light / dark | `Ctrl+Shift+L` |
| House style | `Ctrl+Alt+H` |

</details>

## Develop

```bash
npm install
npm run dev          # run with hot reload
npm test             # unit tests
npm run check:mcp -- --stage all  # the MCP server end to end, after npm run build
npm run build:recorder  # the recording helper, Windows only
npm run dist:win     # Windows .exe and zip in release/
npm run build:web    # the same UI as a single HTML file
```

`npm run build:recorder` needs Visual Studio Build Tools with the C++ workload and Windows SDK 10.0.20348 or newer. `npm run dist:win` runs it first.

## License

MIT, see [LICENSE](LICENSE). The MP4 muxer, [mediabunny](https://mediabunny.dev), is bundled under MPL-2.0.
