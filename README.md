# PeepShow

![How PeepShow works: open a video or camera, estimate gaze or place a line, and export a PNG or clip.](docs/how-peepshow-works.svg)

PeepShow turns a glance into a replay. Open a video or use your webcam, choose whose eyes to follow, and record an estimated gaze overlay in your browser. It also supports hand-placed lines for frames where automatic estimation is unreliable. Video, camera frames, and exports stay on your device.

[Open PeepShow](https://peepshow.vercel.app/) · [Run locally](#run-locally) · [Fork and reuse](#fork-and-reuse) · [Overlay modes](#choose-the-right-overlay)

## Fork and reuse

![Fork the repository, run and customize it locally, then publish your own static build.](docs/fork-and-reuse.svg)

<details>
<summary>Fork and run your copy</summary>

1. Choose **Fork** on GitHub, then clone your fork and open its directory.
2. Run `npm ci` and `npm start` with Node.js 22 or newer.
3. Try your own clip or camera at [localhost](http://127.0.0.1:4784), then run `npm test` after making changes.

</details>

<details>
<summary>Customize and deploy on Vercel</summary>

Edit `style.css` and `index.html` for presentation, or start with `studio.mjs` for controls and `gaze.mjs` for calibration. Import your fork in Vercel and deploy `main`. The checked-in configuration runs `npm ci` and `npm run build:vercel`, which produces the static `dist/` directory. The hosted app fetches its face model from Google's upstream endpoint. See [third-party notices](THIRD_PARTY.md).

</details>

<details>
<summary>Reuse the code and assets</summary>

The [ISC license](LICENSE) permits reuse and modification of the original code with its copyright and permission notice retained. Review the separate [third-party terms](THIRD_PARTY.md) for dependencies, fonts, and model weights. Use footage you have permission to process.

</details>

## Run locally

Install Node.js 22 or newer. Use a current Chrome or Edge browser. From the project directory, run the following commands.

```sh
npm ci
npm run setup
npm start
```

Open [PeepShow](http://127.0.0.1:4784). After setup, Windows users can also double-click `PeepShow.cmd`. Keep the terminal open and press Ctrl+C there to stop the server.

Installation downloads dependencies and the pinned MediaPipe model. Setup verifies the model checksum and builds the client. Normal use works offline. A fresh checkout opens with an empty player. Choose **Open video** or **Camera**. An optional local `sample.mp4` in the project root loads at startup.

The interface adapts to small screens. The local address belongs to the machine running the server. Opening the address on a separate phone does not connect to your computer. No LAN or public hosting is enabled. See [Security](SECURITY.md) for the boundaries of local processing.

## Import a public video locally

Install an up-to-date Python with yt-dlp in the environment used by the server. On Windows run `python -m pip install -U yt-dlp` in a virtual environment. On macOS or Linux use `python3 -m pip install -U yt-dlp` in a virtual environment. Start PeepShow from that environment with `npm start`.

Choose **Paste link**, enter a public post URL and press **Open video**. PeepShow automatically prefers 720p and tracks faces during playback. Draw a face box with **Track A**. The importer recognizes X, YouTube, Instagram, TikTok, Facebook, Reddit, Vimeo, Twitch Clips, Pinterest, Bluesky and Dailymotion post links. Use footage you have permission to process. The platform must offer an accessible MP4 over HTTPS. Some posts provide video only. Sign-in requirements, platform restrictions and stream formats can prevent import.

On Vercel, **Paste link** opens direct HTTPS video URLs from hosts that allow cross-origin browser requests. The browser downloads the video directly, up to 100 MiB and 10 minutes. Social-post imports use the local app.

The local server retrieves one clip at a time, up to 100 MiB and 10 minutes, with a two-minute retrieval timeout. Cancel stops the request. Local file playback works offline. The static Vercel build omits the importer.

## Select missed faces

PeepShow checks overlapping regions in portrait and landscape clips. **Tracking face** means the box can follow the person while the tracker waits for a reliable eye measurement. The line resumes when the eyes pass the tracking checks. **Lost** means the selected face could not be located.

1. Choose **Track A** above the player. The clip pauses. Drag a rectangle around the whole face of the person whose eyes to follow. Include forehead, eyes and chin. Keep other faces outside the box.
2. Optionally choose **Target B** and draw around the other person. Unassigned roles use automatic detection. With two boxes, the arrow button swaps their roles. Press Play to continue.
3. Solid boxes indicate detected faces. A dashed box means the detector is searching. Redraw a box if the person leaves it. Escape cancels drawing. **Boxes** hides the guides while preserving tracking. **Clear** returns to automatic detection.

The boxes appear only in the editor. They are excluded from PNG and video exports. Selections persist across automatic tracking modes on the current clip. Manual keyframes use separate controls. Switching clips or resetting clears the boxes. Changing a selection clears gaze calibration, so select faces before calibrating.

Face boxes guide detection. They cannot recover hidden eyes. PeepShow checks cropped views at multiple scales and rotations, then follows detected facial landmarks. On a miss, local image matching can move the search area without generating a gaze prediction. A seek can reset the search to your original selection. Check the boxes after cuts and crossings because the tracker does not verify identity.

## Choose the right overlay

| Mode | What the line means |
| --- | --- |
| Interview · 3D estimate | Default mode. Combines eye motion and head pose with an approximate two-person scene. Amber indicates a possible face intersection, gold marks an upper-body zone and cyan indicates a free ray. |
| Live ray · estimate | Red crosshair with a single-frame head and iris bearing. Auto length uses the horizontal distance to another face in the direction of travel or a display length for one person. Adjust Ray length to override. |
| Strict gaze direction | A projected iris shift. Line length is for display only. |
| Face hit · one way | The projected ray intersects the other face’s outline. The target can look away. |
| Mutual gaze | Two independent rays pass near the opposite eyes. This cannot establish eye contact. |
| Calibrated point | Two fitted maps estimate an in-frame point from the irises of a single person in a fixed shot. |
| Manual keyframes | You choose both endpoints. Intermediate lines are interpolated for gaps of one second or less. |

### Match an interview shot

1. Select **Interview · 3D estimate** and set **Follow** to the person doing the looking. Face selection uses screen position. The tool can lose track if subjects cross, move out of view or change seats.
2. Expand **Projection settings**. The starting geometry assumes a horizontal spacing of 0.76 m and a target 0.06 m closer to the camera than the observer. Replace these values with measurements when available. Fixed camera scales spacing with changes in apparent separation. Turn it off for zooms or camera moves.
3. Optional alignment uses a moment of known eye contact. Pause and click **Align to other eyes** to calculate constant yaw and pitch corrections. Use a different frame for checking the result. Selecting a new observer or opening another video resets these offsets.
4. Adjust iris sensitivity, smoothing, beam glow or the diagram and readout toggles. Select a color swatch to override the automatic colors. Ray length affects the free beam only. Eye markers also show the tracked nose tip in Interview mode.
5. See [Precision and evaluation](PRECISION.md) before interpreting labels or distances. A reported intersection is a prediction under the chosen geometry.

For the separate **Strict gaze direction**, **Face hit · one way** and **Mutual gaze** modes, set **Follow** before calibration. Use **Set straight-ahead gaze** only when the selected person faces the camera with a steady neutral gaze. In mutual mode both subjects should do this together. The tracker samples eight clear frames. Changing modes or subjects clears calibration. Subjects are ordered by horizontal position. Recalibrate after cuts, crossings or camera movement.

### Calibrate an in-frame point

Choose **Calibrated point** when you know the true target locations for several moments of the video. Use a stable camera and a subject with very little head movement.

1. Pause at a known look. Choose **Mark target** and click the location in the video that the subject was looking at. The magnifier helps position the crosshair.
2. Repeat on three other frames. Spread the known locations across both axes, ideally around the corners of the area of interest.
3. Use **Check target** on a fifth, separate look inside that area. The panel shows the error in output pixels for that one check. Clear and retry if the error is too large.
4. Play the clip. The tracker needs a short run of stable frames. It withholds predictions beyond the calibrated eye positions, when the eyes disagree or when the head moves too far.

A check on one frame cannot predict accuracy on the rest of a video. See [Precision and evaluation](PRECISION.md) for the assumptions and a repeatable evaluation procedure.

### Annotate and export

For small eyes or side views, pause on a clear frame, choose **Manual keyframes**, then **Place line**. Click the iris and then the target. Repeat at intervals of one second or less for continuous interpolation. Click a timestamp to revisit a key, or use **Remove nearest**. The comma and period keys move by 1/30 second, independent of source frame rate. Escape cancels placement.

Use the camera icon under the player for a PNG, or **Record MP4** and **Stop & save MP4** for a real-time recording with the overlay. MP4 recording requires a browser and device that support MP4 encoding. If your device can share the file, the **Share** button opens its share menu. Dismiss the export to clear it from the interface. Playback speed affects the recording. Keep the tab active. Long recordings use memory. Audio is included only for supported, unmuted file playback. Camera mode requests video only. Output is limited to 1920 pixels on the longest side.

Keys and calibration are in memory. Changing video or reloading clears them. Exports contain the rendered overlay. Identify hand annotations and estimates when sharing exported media. Use footage you have permission to process.

## Development

### Render a local Gaze-LLE preview

Run `npm run setup` once to obtain the face landmark model. In a separate Python environment, install PyTorch and Torchvision using the [PyTorch installation selector](https://pytorch.org/get-started/locally/), then run:

```sh
python -m pip install av==19.1.0 mediapipe==1.5.0 pillow timm matplotlib
git clone --branch v1.0.0 --depth 1 https://github.com/fkryan/gazelle.git .venv/gazelle-source
```

Download `gazelle_dinov2_vitb14_inout.pt` from the [official Gaze-LLE release](https://github.com/fkryan/gazelle/releases/tag/v1.0.0) to a folder outside source control. The model initializes its DINOv2 backbone from PyTorch Hub on first use. Render a five-second preview with:

```sh
python gazelle_video.py input.mp4 preview.mp4 --gazelle-source .venv/gazelle-source --checkpoint path/to/gazelle_dinov2_vitb14_inout.pt --seconds 5
```

Open the resulting MP4 in PeepShow or a video player. The preview draws estimates for up to two faces and omits predictions below the in-frame threshold. It is video-only and runs locally outside the browser. Remove `--seconds 5` for the full clip. See [Precision and evaluation](PRECISION.md) before relying on its estimates.

- Edit `studio.mjs` for browser integration, drawing and controls, `gaze.mjs` for eye measurements and calibration, `interview.mjs` for viewing geometry, and `overlay.mjs` for the interview graphics.
- `npm run build` regenerates `app.js`. Refresh the browser after rebuilding.
- `npm test` runs deterministic tests without a camera or model.
- `npx playwright install chromium` followed by `npm run test:browser` exercises a temporary loopback server. Set `BROWSER_CHANNEL=msedge` to use installed Edge. The test blocks external HTTP requests and creates its own portrait video. An optional local demo with one clear frontal face at the start enables additional checks.
- `npm run format` applies Prettier. Include a regression test for changes to the tracking rules.

See [Contributing](CONTRIBUTING.md) for review and test expectations.

Original project code uses the [ISC license](LICENSE). Read [third-party notes](THIRD_PARTY.md) before sharing a build. The package is private in npm to prevent accidental registry publication.
