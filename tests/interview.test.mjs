import { test } from "node:test";
import assert from "node:assert/strict";
import { angles, filterAngles, interviewProjection } from "../interview.mjs";

const face = (x) => ({
  irises: [
    [x - 20, 300],
    [x + 20, 300],
  ],
  span: 100,
  outline: Array.from({ length: 17 }, (_, i) => [x, 225 + i * 10]),
  face: { forward: [0, 0], depthAxis: 1, roll: 0 },
});
const people = [face(400), face(1400)];
const settings = {
  spacing: 0.76,
  depth: 0,
  reach: 0,
  gain: 1,
  yaw: 0,
  pitch: 0,
};
const project = (yaw, pitch, depth = 0) =>
  interviewProjection(people, [yaw, pitch], 1920, 1080, { ...settings, depth });
test("3D projection distinguishes a face hit from a pass in front on the same horizontal line", () => {
  const direct = project(90, 0);
  assert.equal(direct.kind, "face");
  assert.ok(direct.miss < 1e-6);
  assert.equal(project(50, 0).kind, "free");
  assert.equal(project(90, 0, 0.3).kind, "free");
  assert.equal(project(90, 0, 0.3).label, "PASSING BEHIND");
});
test("downward ray meets a bounded upper body zone, without moving the ray to the eyes", () => {
  const below = project(87, -12);
  assert.equal(below.kind, "body");
  assert.ok(below.end[1] > 500);
  assert.equal(project(88, -45).kind, "free");
  assert.equal(project(85, 20).kind, "free");
});
test("reverse observer, single person and camera-facing estimates", () => {
  assert.equal(
    interviewProjection([...people].reverse(), [-87, 0], 1920, 1080, settings)
      .kind,
    "face",
  );
  assert.equal(
    interviewProjection([people[1]], [-70, 0], 1920, 1080, settings).edge[0],
    0,
  );
  assert.equal(project(0, 0).end, null);
  assert.equal(project(-75, 0).label, "OFF-CAMERA LEFT");
});
test("iris and head angles respond separately and corrections are additive", () => {
  const eye = { x: 0, y: 0, cornerY: -0.04, aperture: 0.28 };
  const raw = angles(people[0], [eye], settings);
  assert.ok(Math.hypot(...raw) < 1e-6);
  assert.ok(angles(people[0], [{ ...eye, x: 0.1 }], settings)[0] > 10);
  assert.ok(angles(people[0], [{ ...eye, y: 0.06 }], settings)[1] < -5);
  assert.equal(angles(people[0], [eye], { ...settings, pitch: 7 })[1], 7);
  assert.equal(
    angles(people[0], [eye, { ...eye, x: -0.21 }], settings),
    "Eyes disagree",
  );
});
test("adaptive filter damps jitter but releases on seeks and subject changes", () => {
  const a = filterAngles(null, [40, 1], [60, 40], 50, 1, 85);
  const next = filterAngles(a, [42, 3], [60, 40], 50, 1.03, 85);
  assert.ok(next.angles[0] > 40 && next.angles[0] < 41);
  assert.deepEqual(
    filterAngles(a, [-20, 1], [160, 90], 50, 1.04, 85).angles,
    [-20, 1],
  );
  assert.deepEqual(
    filterAngles(a, [42, 3], [60, 40], 50, 0.2, 85).angles,
    [42, 3],
  );
});
