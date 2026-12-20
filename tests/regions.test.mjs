import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rectangle,
  fitVideo,
  containsFace,
  coincident,
  followBox,
  cropFace,
  findBoxes,
  faceCenterX,
  recoverEyes,
} from "../regions.mjs";

test("profile fallback maps square crops and rejects weak detections", () => {
  const video = { videoWidth: 320, videoHeight: 570 };
  const context = { canvas: { width: 448 }, fillRect() {}, drawImage() {} };
  const detector = {
    detect: () => ({
      detections: [0.8, 0.35].map((score) => ({
        categories: [{ score }],
        boundingBox: { originX: 112, originY: 112, width: 224, height: 224 },
      })),
    }),
  };
  const region = { x: 0, y: 70 / 570, w: 1, h: 320 / 570 };
  const matches = findBoxes(video, detector, context, region);
  assert.equal(matches.length, 1);
  assert.equal(faceCenterX(matches[0]), 0.5);
  assert.ok(containsFace(region, matches[0]));
  assert.ok(
    coincident(matches[0], [
      { x: 0.25, y: 150 / 570 },
      { x: 0.75, y: 310 / 570 },
    ]),
  );
});

test("portrait video coordinates exclude pillarboxing in a wide player", () => {
  assert.deepEqual(fitVideo(1080, 1920, 1080, 640), {
    left: 360,
    top: 0,
    width: 360,
    height: 640,
  });
  assert.deepEqual(rectangle([0.75, 0.5], [0.5, 0.25]), {
    x: 0.5,
    y: 0.25,
    w: 0.25,
    h: 0.25,
  });
});
test("region assignment rejects an outside face and recognizes duplicates", () => {
  const region = { x: 0.25, y: 0.2, w: 0.25, h: 0.23 };
  const selected = [
    { x: 0.29, y: 0.24 },
    { x: 0.45, y: 0.38 },
  ];
  const other = [
    { x: 0.65, y: 0.25 },
    { x: 0.8, y: 0.38 },
  ];
  assert.ok(containsFace(region, selected));
  assert.ok(!containsFace(region, other));
  assert.ok(coincident(selected, selected));
  assert.ok(!coincident(selected, other));
  const followed = followBox(region, selected);
  assert.ok(containsFace(followed, selected));
});
test("rotated crop maps landmarks and pose back into source coordinates", () => {
  const video = { videoWidth: 1000, videoHeight: 500 };
  const region = { x: 0.3, y: 0.3, w: 0.2, h: 0.4 };
  const ctx = {
    canvas: { width: 448 },
    save() {},
    fillRect() {},
    translate() {},
    rotate() {},
    drawImage() {},
    restore() {},
  };
  const detector = {
    detect: () => ({
      faceLandmarks: [
        [
          { x: 0.3, y: 0.3, z: 0 },
          { x: 0.7, y: 0.7, z: 0 },
          { x: 0.5, y: 0.5, z: 0 },
        ],
      ],
    }),
  };
  const f = cropFace(
    video,
    region,
    detector,
    ctx,
    (face) => {
      face.roll = (28 * Math.PI) / 180;
      face.forward = [1, 0];
    },
    4,
  );
  assert.ok(Math.abs(f[2].x - 0.4) < 1e-7);
  assert.ok(Math.abs(f[2].y - 0.5) < 1e-7);
  assert.ok(Math.abs(f.roll) < 1e-7);
  assert.ok(f.forward[1] < 0);
  const detection = { bounds: region };
  const recovered = recoverEyes(video, detection, detector, ctx, () => {});
  assert.ok(Array.isArray(recovered));
  const missed = { detect: () => ({ faceLandmarks: [] }) };
  assert.equal(
    recoverEyes(video, detection, missed, ctx, () => {}),
    detection,
  );
  const outside = {
    detect: () => ({
      faceLandmarks: [
        [
          { x: 0.97, y: 0.9 },
          { x: 1, y: 1 },
        ],
      ],
    }),
  };
  assert.equal(
    recoverEyes(video, detection, outside, ctx, () => {}),
    detection,
  );
});
