// Approximate pinhole-free interview geometry in metres. Screen +x is right,
// +y is down, +z is toward the camera. Depth and spacing are user assumptions.
import { distance, rayHit } from "./gaze.mjs";
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
const rad = Math.PI / 180;
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const between = (a, b) => a.map((x, i) => (x + b[i]) / 2);
const plus = (p, v, t) => p.map((x, i) => x + v[i] * t);
const norm = (v) => Math.hypot(...v);

export function angles(subject, eyes, settings) {
  const matrix = subject.face.forward;
  if (!matrix?.every(Number.isFinite) || !eyes.length) return "No head pose";
  const [fx, fy] = matrix;
  const headYaw = Math.atan2(
    fx,
    subject.face.depthAxis ?? Math.sqrt(Math.max(0, 1 - fx * fx - fy * fy)),
  );
  const headPitch = -Math.asin(clamp(fy, -1, 1));
  // Estimate iris excursion in the local eye plane. The upper lid overlaps
  // more of the iris on a turned head. Reduce that vertical bias in profile.
  const shifts = eyes.map((e) => [e.x, e.y]);
  if (shifts.length === 2 && distance(...shifts) > 0.18) return "Eyes disagree";
  const amount = Math.min(1, Math.abs(fx) / 0.72);
  const horizontal = mean(shifts.map((s) => s[0]));
  // The eyelid follows the iris. Blend in displacement from the more
  // stable line through the canthi, especially for a foreshortened eye.
  const vertical = mean(
    eyes.map((e) => {
      const lid = e.y + 0.05 * amount;
      const corner = e.cornerY + 0.04;
      const aperture = clamp(0.23 - e.aperture, -0.08, 0.08);
      return (
        lid * (1 - 0.55 * amount) +
        corner * 0.55 * amount +
        0.5 * amount * aperture
      );
    }),
  );
  const localYaw = Math.asin(clamp(horizontal / 0.36, -0.83, 0.83));
  const localPitch = -Math.asin(clamp(vertical / 0.31, -0.72, 0.72));
  const roll = subject.face.roll ?? Math.asin(clamp(subject.pose[2], -1, 1));
  const yaw =
    headYaw +
    (localYaw * Math.cos(roll) + localPitch * Math.sin(roll)) * settings.gain;
  const pitch =
    headPitch +
    (localPitch * Math.cos(roll) - localYaw * Math.sin(roll)) * settings.gain;
  if (!Number.isFinite(yaw + pitch)) return "Unclear gaze";
  return [
    clamp(yaw / rad + settings.yaw, -105, 105),
    clamp(pitch / rad + settings.pitch, -70, 70),
  ];
}

export function filterAngles(previous, raw, origin, span, time, smoothing) {
  if (
    !previous ||
    time <= previous.time ||
    time - previous.time > 0.24 ||
    distance(origin, previous.origin) > span * 0.42
  )
    return { time, origin, angles: raw };
  const jump = distance(previous.angles, raw);
  const response = smoothing / 1000 / (1 + (jump / 12) ** 2);
  const alpha = response ? 1 - Math.exp(-(time - previous.time) / response) : 1;
  return {
    time,
    origin,
    angles: raw.map(
      (x, i) => previous.angles[i] + alpha * (x - previous.angles[i]),
    ),
  };
}

export function interviewProjection(list, angles, W, H, settings) {
  const [subject, other] = list;
  const [yaw, pitch] = angles;
  const x = Math.sin(yaw * rad) * Math.cos(pitch * rad),
    y = -Math.sin(pitch * rad),
    z = Math.cos(yaw * rad) * Math.cos(pitch * rad);
  const start = between(...subject.irises);
  const edge = rayHit(
    start,
    [x, y],
    [
      [0, 0],
      [W, 0],
      [W, H],
      [0, H],
    ],
  );
  const base = {
    yaw,
    pitch,
    start,
    kind: "free",
    label: x < 0 ? "OFF-CAMERA LEFT" : "OFF-CAMERA RIGHT",
    dir: [x, y, z],
  };
  if (Math.hypot(x, y) < 0.16 || !edge)
    return { ...base, label: "NEAR CAMERA", end: null };
  const edgeDistance = distance(start, edge) / Math.hypot(x, y);
  let length = Math.min(
    edgeDistance,
    settings.reach ? (W * settings.reach) / Math.hypot(x, y) : W * 0.47,
  );
  if (pitch < -28) base.label = "DOWNWARD";
  if (other) {
    const target = between(...other.irises);
    const dx = target[0] - start[0];
    if (Math.abs(dx) < Math.max(40, subject.span * 0.9)) return "Faces overlap";
    const scale = Math.abs(dx) / settings.spacing;
    const relative = [
      dx / scale,
      (target[1] - start[1]) / scale,
      settings.depth,
    ];
    const along = Math.max(
      0,
      relative.reduce((s, a, i) => s + a * base.dir[i], 0),
    );
    const miss = norm(plus(relative, base.dir, -along));
    Object.assign(base, { scale, relative, miss });
    const toward = dx * x > 0;
    if (toward && pitch >= -28)
      base.label =
        z * along < settings.depth ? "PASSING BEHIND" : "PASSING IN FRONT";
    if (toward && miss <= 0.12 && along * scale <= edgeDistance) {
      base.kind = "face";
      base.label = "INTERSECTS FACE";
      length = along * scale;
    } else if (toward && Math.abs(x) > 0.15) {
      // Torso proxy, bounded by the detected chin and shoulder-width estimate.
      const t = dx / x;
      const chin = other.outline[16][1];
      const faceHeight = chin - other.outline[0][1];
      const crossing = start[1] + y * t;
      const depthError = Math.abs((t * z) / scale - settings.depth);
      if (
        t <= edgeDistance &&
        crossing >= chin - 0.05 * faceHeight &&
        crossing <= chin + faceHeight * 1.35 &&
        depthError <= 0.21
      ) {
        base.kind = "body";
        base.label = "UPPER BODY ZONE";
        length = t;
      }
    }
  }
  return { ...base, end: plus(start, [x, y], length), edge };
}
