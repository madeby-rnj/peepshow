# Contributing to PeepShow

Start with the [local setup](README.md). Use Node 22 or newer with the committed lockfile. Do not commit model files, personal footage, exports, generated app.js or credentials.

1. Keep each change focused. For gaze changes, describe what the algorithm measures, when it abstains and how you evaluated it.
2. Run `npm run format`, `npm run check`, and `npm run test:browser`. Install Playwright Chromium with `npx playwright install chromium` first, or set BROWSER_CHANNEL to msedge for installed Edge.
3. Check portrait and landscape controls, keyboard navigation, camera shutdown and the no-video state. For tracking changes, include a deterministic regression test and consult [Precision](PRECISION.md).
4. Submit a concise description and test results. Use only approved, non-sensitive examples.

Read [Security](SECURITY.md) before reporting a vulnerability. Document new dependencies and licenses in [Third-party notes](THIRD_PARTY.md).
