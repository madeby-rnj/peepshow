# Security and privacy

PeepShow is designed for one trusted user. The Node server listens on 127.0.0.1 port 4784. Keep this listener private. For an HTTPS installation, enforce authentication at the proxy and isolate the worker from private networks, metadata endpoints and credentials. The origin check alone provides no user authentication. Public multi-user hosting needs separate access controls, per-user job limits and worker isolation.

Server analysis processes the selected public post on the worker machine. The worker returns the video and facial coordinates to the browser. Local file and camera modes stay in the browser. A remote server and its network providers can observe retrieval activity.

## Data flow

- In the local app, **Paste link** sends the URL to the loopback server. It validates the post address and invokes yt-dlp, which contacts the platform and media hosts. The importer uses memory and sends the clip to the browser with caching disabled. The local process arguments include the normalized post URL. Use public links only. Keep yt-dlp updated. The initial URL checks do not sandbox third-party extractors or their downstream requests.
- In the hosted app, **Paste link** fetches a direct HTTPS video URL from the browser with credentials omitted. The video host receives the request. Vercel does not receive or process the video.

- npm installation, model setup and dependency audits require network access. Setup checks a pinned SHA-256 digest before saving the model and before reusing it.
- The player reads local files via browser object URLs. Camera mode requests video only. The app does not send footage, face boxes, landmarks or calibration data to a backend.
- A clip named `sample.mp4` in the project root is a special case. The local server makes it available to clients on the same machine. Keep sensitive footage outside the repo and select it with **Open video**.
- Exports go to your browser's download destination. The last export stays in memory for saving or sharing until dismissed, replaced, or the page closes. An explicit Share action opens the OS chooser on supported browsers. A share destination, synced downloads folder, browser extension or device security product is outside the app's control.
- A line is an estimate or manual annotation. Do not use it as evidence of attention or intent. Obtain permission before processing and distributing identifiable footage.

## Checks

The [OWASP HTTP Headers Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html) informed the response header review.

The server permits GET and HEAD on specific resources. The local import endpoint requires a same-origin POST with a custom header and allows six starts per minute. The server checks host and origin, limits cross-site access, rejects framing, disables microphone access and restricts page connections. The content policy permits inline styling for the controls and WebAssembly compilation for local inference.

Run `npm run check` for unit tests, server regression checks and the npm advisory audit. Run `npm run test:browser` after installing Playwright Chromium for browser tests. These checks cannot detect every vulnerability. No independent security certification or penetration test is claimed.

## Private reporting

If the repository offers private vulnerability reporting, use that channel. Otherwise request a private contact from the maintainer without posting sensitive details. Include the affected version, OS, browser, expected behavior and minimal reproduction using synthetic media. Do not attach private videos, keys or personal information.
