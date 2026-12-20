# Third-party components

- The optional local preview tool uses [Gaze-LLE](https://github.com/fkryan/gazelle) by Fiona Ryan and collaborators, with its [MIT-licensed source](https://github.com/fkryan/gazelle/blob/main/LICENSE) and [DINOv2](https://github.com/facebookresearch/dinov2) backbone. Users obtain the official checkpoint separately. PeepShow distributes neither checkpoint.

The ISC license covers original PeepShow code. The source distribution excludes installed dependencies, generated bundles, model weights and demo media.

- MediaPipe Tasks Vision is installed from npm under Apache-2.0. [Project and notices](https://github.com/google-ai-edge/mediapipe).
- Local setup downloads and verifies the [Face Landmarker model](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) against the checksum pinned in `setup.mjs`. The hosted app loads the model directly from the provider. Review the provider's terms before redistributing weights.
- [Lucide](https://github.com/lucide-icons/lucide) supplies icons. Retain its installed license and upstream notices when distributing an assembled application.
- Development dependencies include esbuild, Playwright and Prettier. The exact dependency versions and integrity values are recorded in package-lock.json.
- The optional local demo used during development is a silent cropped and color-adjusted excerpt of [Intel's sample video](https://github.com/intel-iot-devkit/sample-videos/blob/master/head-pose-face-detection-female.mp4). It is excluded from the source package. Use your own cleared footage when distributing examples.
- Plus Jakarta Sans is loaded from the locally installed Fontsource package under the SIL Open Font License 1.1. Keep its license with any redistributed fonts. The share graphic uses this typeface and original PeepShow graphics.
