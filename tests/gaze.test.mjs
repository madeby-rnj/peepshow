import { test } from "node:test";
import assert from "node:assert/strict";
import {
  liveProjection,
  liveBearing,
  measureEyes,
  annotatedLine,
  visibleIris,
  direction,
  project,
  rayHit,
  Stability,
  train,
  validate,
  distance,
} from "../gaze.mjs";

const rect = (x, y) => [
  [x - 50, y - 70],
  [x + 50, y - 70],
  [x + 50, y + 70],
  [x - 50, y + 70],
];
const face = (x, y) => ({
  widths: [20, 20],
  outline: rect(x, y),
  irises: [
    [x - 20, y],
    [x + 20, y],
  ],
});
const people = [face(200, 250), face(800, 250)];
const aim = (a, b) => project("pair", people, [a, b], 1000, 600);
const eye = (x, y = 0) => ({ x, y, u: 1, q: 0 });
test("direction rejects ambiguous shifts and removes each eye’s own resting bias", () => {
  assert.equal(direction([eye(0.08), eye(-0.08)]), "Eyes disagree");
  assert.equal(direction([eye(0), eye(0.001)]), "No clear gaze shift");
  assert.equal(direction([eye(0.09), eye(0.01)]), "No clear gaze shift");
  assert.deepEqual(
    direction(
      [eye(0.08), eye(0.19)],
      [
        [0, 0],
        [0.11, 0],
      ],
    ),
    [1, 0],
  );
});
test("ray returns nearest boundary, including a vertex, and never goes backwards", () => {
  assert.deepEqual(rayHit([0, 0], [1, 1], rect(150, 170)), [100, 100]);
  assert.equal(rayHit([0, 0], [-1, 0], rect(150, 0)), null);
  assert.equal(rayHit([0, 0], [0, 0], rect(150, 0)), null);
});
test("one-way hit follows the iris ray to the forehead without snapping to the eye", () => {
  const result = project("hit", people, [[1, -0.1]], 1000, 600);
  assert.deepEqual(result.start, [220, 250]);
  assert.deepEqual(result.end, [750, 197]);
  assert.equal(
    project("hit", people, [[1, 0.2]], 1000, 600),
    "Ray misses the other face",
  );
  assert.deepEqual(
    project("hit", [...people].reverse(), [[-1, 0]], 1000, 600).start,
    [780, 250],
  );
});
test("mutual mode requires an independent return ray near the eyes", () => {
  assert.equal(aim([1, 0], [1, 0]), "Mutual gaze unclear");
  assert.equal(aim([1, 0.1], [-1, 0]), "Mutual gaze unclear");
  assert.equal(aim([1, 0], [-1, 0]).label, "Possible mutual gaze");
});
test("a pause, a gap or a sudden direction change cannot satisfy the time gate", () => {
  const filter = new Stability();
  const feed = (t, x = 1) => filter.push(t, [[x, 0]], 0.18);
  assert.equal(feed(0), null);
  assert.equal(feed(0), null);
  assert.equal(feed(0.04), null);
  assert.deepEqual(feed(0.09), [[1, 0]]);
  assert.equal(feed(0.1, -1), null);
  assert.equal(feed(0.6, -1), null);
  filter.reset();
  assert.equal(feed(0.64, -1), null);
});
const sample = (x, y) => ({
  eyes: [
    [x, y],
    [x + 0.02, y - 0.01],
  ],
  target: [500 + x * 2400, 300 + y * 1900],
});
const refs = [
  sample(-0.12, -0.1),
  sample(0.12, -0.1),
  sample(-0.12, 0.1),
  sample(0.12, 0.1),
];
test("held-out synthetic targets interpolate to subpixel tolerance with ideal inputs", () => {
  const predict = train(refs, 1000, 600);
  for (let x = -0.1; x <= 0.1; x += 0.025)
    for (let y = -0.08; y <= 0.08; y += 0.02) {
      const ref = sample(x, y);
      assert.ok(distance(predict(ref.eyes), ref.target) < 1e-8);
    }
  const check = sample(0, 0);
  check.target[0] += 12;
  assert.equal(Math.round(validate(predict, check, 1000, 600)), 12);
  check.target[0] += 70;
  assert.throws(() => validate(predict, check, 1000, 600), /missed/);
});
test("no extrapolation, conflicting eyes or degenerate calibration", () => {
  const predict = train(refs, 1000, 600);
  assert.equal(predict(sample(0.16, 0).eyes), "Outside calibrated range");
  assert.equal(
    predict([
      [0.09, 0.02],
      [-0.08, 0.02],
    ]),
    "Eye estimates disagree",
  );
  assert.throws(
    () =>
      train(
        refs.map((r) => ({
          ...r,
          eyes: [
            [0, 0],
            [0, 0],
          ],
        })),
        1000,
        600,
      ),
    /distinct/,
  );
  assert.throws(
    () => train([...refs.slice(0, 3), refs[0]], 1000, 600),
    /Spread/,
  );
});
test("profile uses the more visible iris", () => {
  const p = { ...people[0], widths: [24, 16] };
  assert.deepEqual(visibleIris(p, 1), p.irises[0]);
});
test("manual lines interpolate only inside a short marked interval", () => {
  const a = { time: 1, start: [10, 20], end: [120, 160] };
  const b = { time: 1.5, start: [20, 30], end: [100, 140] };
  assert.deepEqual(annotatedLine([a, b], 1.25).end, [110, 150]);
  assert.equal(annotatedLine([a, b], 2), null);
  assert.equal(annotatedLine([a, { ...b, time: 3 }], 1.5), null);
});
test("measurements reject closed lids, insufficient detail and poor iris contrast", () => {
  const face = [];
  function draw(gap, width = 40) {
    for (const [i, j, t, b, r, cx] of [
      [33, 133, 159, 145, 468, 80],
      [362, 263, 386, 374, 473, 160],
    ]) {
      for (const [id, x, y] of [
        [i, -width / 2, 0],
        [j, width / 2, 0],
        [t, 0, -gap / 2],
        [b, 0, gap / 2],
        [r, 0, 0],
        [r + 1, 6, 0],
        [r + 3, -6, 0],
      ]) {
        face[id] = { x: (cx + x) / 300, y: (70 + y) / 150 };
      }
    }
  }
  draw(14);
  assert.equal(measureEyes(face, 300, 150, () => 20).length, 2);
  assert.match(
    measureEyes(face, 300, 150, () => 8),
    /contrast/,
  );
  draw(1);
  assert.match(
    measureEyes(face, 300, 150, () => 20),
    /closed/,
  );
  draw(4, 11);
  assert.match(
    measureEyes(face, 300, 150, () => 20),
    /small/,
  );
});
test("live ray works in both directions and can pass below a face", () => {
  const d = liveBearing([eye(0.1), eye(0.1)], [0.4, 0.24]);
  const right = liveProjection(people, d, 1000, 600, 0);
  assert.deepEqual(right.start, [220, 250]);
  assert.ok(Math.abs(right.end[0] - 800) < 0.01 && right.end[1] > 400);
  const left = liveProjection(
    [...people].reverse(),
    [-d[0], d[1]],
    1000,
    600,
    0,
  );
  assert.ok(Math.abs(left.end[0] - 200) < 0.01 && left.end[1] > 400);
  assert.equal(
    typeof liveBearing([eye(0.01), eye(0.01)], [0.01, 0.02]),
    "string",
  );
  assert.equal(
    typeof liveBearing([eye(-0.14), eye(0.14)], [0.4, 0.1]),
    "string",
  );
  const short = liveProjection(people, d, 1000, 600, 0.2);
  assert.ok(Math.abs(distance(short.start, short.end) - 200) < 0.001);
});
