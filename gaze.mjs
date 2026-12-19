// Geometry is in canvas pixels, with positive y pointing down.
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const pointOn = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t];
const unit = (a) => a.map((x) => x / Math.hypot(...a));
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const average = (points) => [0, 1].map((i) => mean(points.map((p) => p[i])));
export const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
export const centroid = (points) =>
  [0, 1].map((i) => median(points.map((p) => p[i])));

export function rayHit(origin, direction, polygon) {
  let nearest = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      edge = sub(polygon[(i + 1) % polygon.length], a);
    const denominator = cross(direction, edge);
    if (Math.abs(denominator) < 1e-9) continue;
    const offset = sub(a, origin),
      t = cross(offset, edge) / denominator,
      u = cross(offset, direction) / denominator;
    if (t > 0 && u >= 0 && u <= 1) nearest = Math.min(nearest, t);
  }
  return Number.isFinite(nearest) ? pointOn(origin, direction, nearest) : null;
}

// Per-eye neutral offsets remove a persistent bias caused by asymmetric eye corners.
export function direction(eyes, neutral) {
  const offsets = eyes.map(({ x, y, u, q }, i) => {
    const dx = x - (neutral?.[i]?.[0] ?? 0),
      dy = (y - (neutral?.[i]?.[1] ?? 0)) * 1.6;
    return [dx * u - dy * q, dx * q + dy * u];
  });
  if (distance(...offsets) > 0.095) return "Eyes disagree";
  const vector = average(offsets);
  if (Math.hypot(...vector) < (neutral?.length ? 0.038 : 0.06))
    return "No clear gaze shift";
  const d = unit(vector);
  if (
    offsets.some((v) => dot(v, d) < 0.018) ||
    dot(unit(offsets[0]), unit(offsets[1])) < 0.82
  )
    return "Eyes disagree";
  return d;
}

export function project(mode, people, vectors, W, H) {
  const first = people[0];
  const origin = (p, d) => visibleIris(p, d[0]);
  const d = vectors[0],
    start = origin(first, d);
  if (mode === "gaze") {
    const margin = Math.min(W, H) * 0.015;
    const edge = rayHit(start, d, [
      [margin, margin],
      [W - margin, margin],
      [W - margin, H - margin],
      [margin, H - margin],
    ]);
    if (!edge) return "Gaze outside frame";
    return {
      start,
      end: pointOn(start, d, Math.min(distance(start, edge), W * 0.45)),
      label: "Estimated direction",
    };
  }
  const target = people[1];
  if (!target) return "Waiting for second face";
  const hit = rayHit(start, d, target.outline);
  if (!hit) return "Ray misses the other face";
  if (mode === "pair") {
    // Each ray must independently pass within a local eye radius of the other subject.
    for (let i = 0; i < 2; i++) {
      const p = people[i],
        other = people[1 - i],
        dir = vectors[i],
        from = origin(p, dir);
      const tolerance = distance(...other.irises) * 0.24;
      if (
        !other.irises.some((iris) => {
          const delta = sub(iris, from);
          return (
            dot(dir, delta) > 0 && Math.abs(cross(dir, delta)) <= tolerance
          );
        })
      )
        return "Mutual gaze unclear";
    }
  }
  return {
    start,
    end: hit,
    label: mode === "pair" ? "Possible mutual gaze" : "Ray intersects face",
  };
}

// A run consists of distinct decoded frames. Any rejected frame breaks the run.
export class Stability {
  frames = [];
  reset() {
    this.frames = [];
  }
  push(time, values, tolerance) {
    const last = this.frames.at(-1);
    if (
      last &&
      (time <= last.time ||
        time - last.time > 0.32 ||
        this.frames.some((frame) =>
          frame.values.some((v, i) => distance(v, values[i]) > tolerance),
        ))
    )
      this.reset();
    this.frames.push({ time, values });
    this.frames = this.frames.filter((f) => time - f.time <= 0.24);
    if (this.frames.length < 3 || time - this.frames[0].time < 0.08)
      return null;
    return values.map((_, i) => average(this.frames.map((f) => f.values[i])));
  }
}

// Reject extrapolation. In 2D a point in the convex hull belongs to at least
// one triangle formed by the calibration inputs.
function supported(p, points) {
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      for (let k = j + 1; k < points.length; k++) {
        const a = points[i],
          b = sub(points[j], a),
          c = sub(points[k], a),
          v = sub(p, a),
          det = cross(b, c);
        if (Math.abs(det) < 1e-7) continue;
        const s = cross(v, c) / det,
          t = cross(b, v) / det;
        if (s >= -1e-6 && t >= -1e-6 && s + t <= 1.000001) return true;
      }
  return false;
}

// Least-squares affine mapping for a fixed subject, pose and shot. Fit the
// two eyes independently, so disagreement is detectable after calibration.
function fit(inputs, targets) {
  const center = average(inputs),
    base = average(targets);
  const x = inputs.map((p) => sub(p, center)),
    y = targets.map((p) => sub(p, base));
  const xx = mean(x.map((p) => p[0] ** 2)),
    yy = mean(x.map((p) => p[1] ** 2)),
    xy = mean(x.map((p) => p[0] * p[1]));
  const det = xx * yy - xy * xy;
  if (det < 1e-7 || det < 0.015 * (xx + yy) ** 2)
    throw Error("Use more distinct horizontal and vertical looks.");
  const weights = base.map((_, i) => {
    const a = mean(x.map((p, j) => p[0] * y[j][i])),
      b = mean(x.map((p, j) => p[1] * y[j][i]));
    return [(yy * a - xy * b) / det, (xx * b - xy * a) / det];
  });
  return (p) =>
    supported(p, inputs)
      ? weights.map((w, i) => base[i] + dot(w, sub(p, center)))
      : null;
}

export function train(samples, width, height) {
  if (samples.length !== 4) throw Error("Four reference points required.");
  const targets = samples.map((s) => s.target),
    diag = Math.hypot(width, height);
  if (
    targets.some((p, i) =>
      targets.slice(i + 1).some((q) => distance(p, q) < 0.08 * diag),
    ) ||
    !targets.some((p, i) =>
      targets.some((q) =>
        targets.some(
          (r) => Math.abs(cross(sub(q, p), sub(r, p))) > 0.04 * width * height,
        ),
      ),
    )
  )
    throw Error("Spread targets across the image in both directions.");
  const models = [0, 1].map((i) =>
    fit(
      samples.map((s) => s.eyes[i]),
      targets,
    ),
  );
  const predict = (eyes) => {
    const points = models.map((fn, i) => fn(eyes[i]));
    if (points.some((p) => !p)) return "Outside calibrated range";
    if (distance(...points) > 0.045 * diag) return "Eye estimates disagree";
    const end = average(points);
    if (end[0] < 0 || end[1] < 0 || end[0] > width || end[1] > height)
      return "Outside video";
    return end;
  };
  for (const sample of samples) {
    const p = predict(sample.eyes);
    if (!Array.isArray(p) || distance(p, sample.target) > 0.04 * diag)
      throw Error("Reference points disagree. Retry with a steady head.");
  }
  return predict;
}
export function validate(predict, sample, width, height) {
  const p = predict(sample.eyes);
  if (!Array.isArray(p))
    throw Error(p + ". Check with a point inside the four references.");
  const error = distance(p, sample.target);
  if (error > 0.04 * Math.hypot(width, height))
    throw Error("Check missed by " + Math.round(error) + " px. Recalibrate.");
  return error;
}

// Manual lines never enter the detector or the calibration data.
export function annotatedLine(keys, time) {
  const label = "Manual keyframe";
  const exact = keys.find((k) => Math.abs(time - k.time) < 0.001);
  if (exact) return { ...exact, label };
  const index = keys.findIndex((k) => k.time > time);
  if (index < 1) return null;
  const a = keys[index - 1],
    b = keys[index];
  if (b.time - a.time > 1) return null;
  const t = (time - a.time) / (b.time - a.time);
  const interpolate = (key) => pointOn(a[key], sub(b[key], a[key]), t);
  return {
    start: interpolate("start"),
    end: interpolate("end"),
    label: "Manual interpolation",
  };
}

export function visibleIris(person, dx) {
  const [a, b] = person.widths;
  // In a three-quarter view prefer the less foreshortened eye.
  const index =
    Math.max(a, b) > 1.12 * Math.min(a, b) ? Number(b > a) : Number(dx >= 0);
  return person.irises[index];
}

export function measureEyes(face, W, H, contrast, preview = false) {
  const p = (i) => [face[i].x * W, face[i].y * H];

  const eyes = [];
  const widths = [distance(p(33), p(133)), distance(p(362), p(263))];
  const profile = preview && Math.min(...widths) < Math.max(...widths) * 0.74;

  for (const [i, j, t, b, r] of [
    [33, 133, 159, 145, 468],
    [362, 263, 386, 374, 473],
  ]) {
    const l = p(i),
      h = p(j),
      iris = p(r),
      w = distance(l, h),
      gap = distance(p(t), p(b));
    if (profile && w < Math.max(...widths)) continue;
    if (preview && w < 10) return "Visible eye too small";
    if (!Number.isFinite(w + gap) || (!preview && w < 15))
      return "Eyes too small · need 15 px per eye";
    if (gap / w < 0.17) return "Eyes closed or partly hidden";
    const u = (h[0] - l[0]) / w,
      q = (h[1] - l[1]) / w;
    const x = ((iris[0] - l[0]) * u + (iris[1] - l[1]) * q) / w - 0.5;
    const y =
      ((iris[1] - (p(t)[1] + p(b)[1]) / 2) * u -
        (iris[0] - (p(t)[0] + p(b)[0]) / 2) * q) /
      w;
    if (
      !Number.isFinite(x + y) ||
      Math.abs(x) > 0.34 ||
      Math.abs(y) > (gap / w) * 0.49 ||
      distance(p(r + 1), p(r + 3)) / w < 0.19
    )
      return "Iris obscured";
    if (contrast(iris, w, u, q) < 12) return "Iris contrast too low";
    const cornerY = ((iris[1] - l[1]) * u - (iris[0] - l[0]) * q) / w;
    eyes.push({ x, y, w, u, q, cornerY, aperture: gap / w });
  }
  if (
    Math.min(...eyes.map((e) => e.w)) / Math.max(...eyes.map((e) => e.w)) <
    0.62
  )
    return "Face turned too far";
  return eyes;
}
// Preview a projected bearing, never a fixation. In a profile view the
// near eye can be usable even when the other iris is foreshortened.
export function liveBearing(eyes, forward) {
  if (!forward || forward.length !== 2 || !forward.every(Number.isFinite))
    return "Head orientation unavailable";
  const offsets = eyes.map(({ x, y, u, q }) => [x * u - y * q, y * u + x * q]);
  if (offsets.length === 2 && distance(...offsets) > 0.16)
    return "Eyes disagree";
  const [x, y] = average(offsets);
  const signal = [forward[0] + 2 * x, forward[1] + 2.8 * y];
  if (Math.hypot(...signal) < 0.19) return "Facing camera · no clear bearing";
  return unit(signal);
}

export function liveProjection(people, d, W, H, reach) {
  const start = visibleIris(people[0], d[0]),
    margin = Math.min(W, H) * 0.045;
  const edge = rayHit(start, d, [
    [margin, margin],
    [W - margin, margin],
    [W - margin, H - margin],
    [margin, H - margin],
  ]);
  if (!edge) return "Outside frame";
  // The other face provides a horizontal reference only. Never snap the height.
  const gap = people.length > 1 ? average(people[1].irises)[0] - start[0] : 0;
  const auto = gap * d[0] > 0 && Math.abs(d[0]) > 0.4 ? gap / d[0] : W * 0.39;
  const length = Math.min(distance(start, edge), reach ? W * reach : auto);
  return {
    start,
    end: pointOn(start, d, length),
    label: "Live ray · estimated direction",
  };
}
