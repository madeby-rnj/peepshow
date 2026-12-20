import {
  createPicker,
  containsFace,
  coincident,
  regionFace,
  imageFollower,
  followBox,
  findBoxes,
  faceCenterX,
  recoverEyes,
} from "./regions.mjs";
import { angles, filterAngles, interviewProjection } from "./interview.mjs";
import { readTrack } from "./track.mjs";
import { drawInterview } from "./overlay.mjs";
import {
  FilesetResolver,
  FaceLandmarker,
  FaceDetector,
} from "./node_modules/@mediapipe/tasks-vision/vision_bundle.mjs";
import {
  liveBearing,
  liveProjection,
  measureEyes,
  annotatedLine,
  visibleIris,
  centroid,
  direction,
  distance,
  project,
  Stability,
  train,
  validate,
} from "./gaze.mjs";
const $ = (id) => document.getElementById(id),
  v = $("video"),
  canvas = $("screenView"),
  c = canvas.getContext("2d"),
  eye = $("preview").getContext("2d");
const icons = () => lucide.createIcons();
function icon(id, name, text = "") {
  const glyph = document.createElement("i");
  glyph.dataset.lucide = name;
  $(id).replaceChildren(glyph, document.createTextNode(text));
  if (text) $(id).setAttribute("aria-label", text);
  icons();
}
icons();
let loadingDetector = false;
let model,
  track,
  color,
  faces = [],
  detectedCount = 0,
  observerBoxOnly = false,
  last = -1,
  rec,
  url,
  live = false,
  mode = "ray",
  outcome,
  frameTime = 0;
let neutral = [],
  restPose = [],
  samples = [],
  calibrating = false,
  timer,
  marking = false,
  refs = [],
  predict,
  checked = false;
const history = new Stability();
const error = (e) => ($("notice").textContent = e.message || e);
const two = () => mode === "hit" || mode === "pair";
const info = {
  interview: "Estimates where a glance lands using eye and head movement.",

  ray: "Projects an estimated direction from the iris and head angle. The crosshair shows the end of the line, not a verified target.",
  manual:
    "Pause and click the iris, then the target. Add keys up to one second apart to interpolate. These lines are hand placed.",
  gaze: "Estimates direction from both eyes. Line length is illustrative.",
  hit: "Stops at the first point where the gaze ray crosses the other face. No return look required.",
  pair: "Both rays must pass near the other person’s eyes. This is only a 2D estimate.",
  map: "Use a fixed shot. Pause on four different known looks and mark each target. Check with a fifth look inside that area.",
};
let rayState = null;
$("reach").oninput = () => {
  $("reachLabel").textContent = +$("reach").value
    ? $("reach").value + "%"
    : "Auto";
  outcome = null;
};
let initialGap = null,
  filtered = null,
  lockedSide = false;
function relativeScale() {
  if (!$("fixedCamera").checked || faces.length !== 2) return 1;
  const gap = Math.abs(faces[1][1].x - faces[0][1].x);
  if (gap < 0.1) return 1;
  if (!initialGap || Math.abs(gap / initialGap - 1) > 0.32) initialGap = gap;
  return gap / initialGap;
}
function settings() {
  const number = (name, fallback) => {
    const el = $(name);
    return Number.isFinite(el.valueAsNumber)
      ? Math.max(+el.min, Math.min(+el.max, el.valueAsNumber))
      : fallback;
  };
  return {
    spacing: number("spacing", 0.76) * relativeScale(),
    depth: number("depth", 0.06),
    yaw: +$("yaw").value,
    pitch: +$("pitch").value,
    gain: +$("gain").value,
    smoothing: +$("smooth").value,
    glow: +$("glow").value / 100,
    hud: $("hud").checked,
    chart: $("chart").checked,
    inset: $("inset").checked,
    markers: $("markers").checked,
    auto: $("autoTone").checked,
    reach: +$("reach").value / 100,
    width: +$("weight").value,
    color,
  };
}
$("align").onclick = () => {
  if (v.readyState < 2 || v.seeking)
    return error("Pause on a clear view of the two people.");
  if (faces.length !== 2)
    return error("Two visible faces are needed to align the gaze.");
  v.pause();
  const list = people();
  const eyes = measure(list[0].face, canvas.width, canvas.height);
  if (typeof eyes === "string") return error(eyes);
  const config = settings();
  const raw = angles(list[0], eyes, { ...config, yaw: 0, pitch: 0 });
  if (typeof raw === "string") return error(raw);
  const [a, b] = list.map((p) => centroidOfTwo(...p.irises));
  const dx = b[0] - a[0];
  if (Math.abs(dx) < 40) return error("Faces overlap.");
  const dz = (Math.abs(dx) * config.depth) / config.spacing;
  const yaw = (Math.atan2(dx, dz) * 180) / Math.PI - raw[0];
  const pitch =
    (Math.atan2(a[1] - b[1], Math.hypot(dx, dz)) * 180) / Math.PI - raw[1];
  if (Math.max(Math.abs(yaw), Math.abs(pitch)) > 30)
    return error(
      "Correction exceeds 30°. Check the selected face and reference frame.",
    );
  $("yaw").value = yaw;
  $("pitch").value = pitch;
  error("");
  updateControls();
};
function clearOffsets() {
  $("yaw").value = 0;
  $("pitch").value = 0;
  updateControls();
}
function updateControls() {
  for (const [key, suffix] of Object.entries({
    gain: "×",
    yaw: "°",
    pitch: "°",
    glow: "%",
    smooth: " ms",
  }))
    $(key + "Out").textContent = $(key).value + suffix;
  filtered = null;
  outcome = null;
}
$("interviewSettings").oninput = updateControls;
const keys = [];
let pinStart = null,
  pointer = null;
function updateKeys() {
  $("quality").textContent =
    keys.length + " manual keyframe" + (keys.length === 1 ? "" : "s");
  $("undo").disabled = !keys.length;
  $("keyList").replaceChildren();
  for (const key of keys) {
    const btn = document.createElement("button");
    btn.textContent = key.time.toFixed(3) + " s";
    btn.onclick = () => {
      cancelMark();
      v.pause();
      v.currentTime = key.time;
    };
    $("keyList").append(btn);
  }
}
$("undo").onclick = () => {
  if (!keys.length) return;
  const nearest = keys.reduce((a, b) =>
    Math.abs(a.time - frameTime) < Math.abs(b.time - frameTime) ? a : b,
  );
  keys.splice(keys.indexOf(nearest), 1);
  updateKeys();
  resetMotion();
};
function videoPoint(event) {
  const W = canvas.width,
    H = canvas.height,
    rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  const p = [
    (event.clientX - rect.left - rect.width / 2) / scale + W / 2,
    (event.clientY - rect.top - rect.height / 2) / scale + H / 2,
  ];
  return p.some((v, i) => v < 0 || v > [W, H][i]) ? null : p;
}
canvas.onpointermove = (e) => {
  if (marking) {
    pointer = videoPoint(e);
    dirty = true;
  }
};
canvas.onpointerleave = () => {
  pointer = null;
  dirty = true;
};
function loupe(W, H) {
  if (!pointer) return;
  const [x, y] = pointer,
    side = Math.min(W, H) * 0.32;
  const left = x < W / 2 ? W - side - 10 : 10,
    top = 10;
  c.save();
  c.translate(left, top);
  c.fillStyle = "#101114";
  c.fillRect(0, 0, side, side);
  c.imageSmoothingEnabled = false;
  c.drawImage(
    v,
    ((x - side / 10) * v.videoWidth) / W,
    ((y - side / 10) * v.videoHeight) / H,
    ((side / 5) * v.videoWidth) / W,
    ((side / 5) * v.videoHeight) / H,
    0,
    0,
    side,
    side,
  );
  c.strokeStyle = color;
  c.lineWidth = 1.5;
  c.strokeRect(0, 0, side, side);
  c.translate(side / 2, side / 2);
  c.beginPath();
  c.moveTo(-12, 0);
  c.lineTo(12, 0);
  c.moveTo(0, -12);
  c.lineTo(0, 12);
  c.stroke();
  c.restore();
}
function savePin(target) {
  if (!pinStart) {
    pinStart = target;
    error("");
    return;
  }
  const key = { time: frameTime, start: pinStart, end: target };
  const existing = keys.findIndex((k) => Math.abs(k.time - frameTime) < 0.001);
  if (existing >= 0) keys[existing] = key;
  else keys.push(key);
  keys.sort((a, b) => a.time - b.time);
  updateKeys();
  cancelMark();
  error("");
  outcome = null;
}
$("snapshot").onclick = () => {
  if (v.readyState < 2 || marking || picker.drawing)
    return error("Finish placing the line before saving the frame.");
  canvas.toBlob((blob) => {
    if (blob) saveExport(blob, "png");
    else error("Frame export failed.");
  }, "image/png");
};
let lastFile, exportUrl;
function clearExport() {
  if (exportUrl) URL.revokeObjectURL(exportUrl);
  exportUrl = lastFile = null;
  $("saveAgain").removeAttribute("href");
  $("saved").hidden = true;
}
function saveExport(blob, ext) {
  clearExport();
  if (!blob.size) return error("Empty recording. Try recording a longer clip.");
  const name = "PeepShow-" + Date.now() + "." + ext;
  lastFile = new File([blob], name, { type: blob.type.split(";")[0] });
  exportUrl = URL.createObjectURL(lastFile);
  const link = $("saveAgain");
  link.href = exportUrl;
  link.download = name;
  $("resultName").textContent = ext === "png" ? "Frame ready" : "Clip ready";
  $("share").hidden = !(
    navigator.share && navigator.canShare?.({ files: [lastFile] })
  );
  $("saved").hidden = false;
  link.click();
}
$("dismiss").onclick = clearExport;
$("share").onclick = async () => {
  if (!lastFile) return;
  try {
    await navigator.share({
      files: [lastFile],
      title: "Eyes up here. | PeepShow",
    });
  } catch (e) {
    if (e.name !== "AbortError")
      error("Sharing is unavailable. Use Save again.");
  }
};
$("guideBtn").onclick = () => $("guide").showModal();
const peepers = document.querySelector(".peepers");
if (
  matchMedia("(pointer:fine) and (prefers-reduced-motion:no-preference)")
    .matches
) {
  document.addEventListener("pointermove", (e) => {
    const box = peepers.getBoundingClientRect();
    const dx = e.clientX - box.left - box.width / 2,
      dy = e.clientY - box.top - box.height / 2,
      d = Math.max(90, Math.hypot(dx, dy));
    peepers.style.setProperty("--px", 12 + (22 * dx) / d + "%");
    peepers.style.setProperty("--py", (15 * dy) / d + "%");
  });
}
function resetMotion() {
  filtered = null;
  rayState = null;
  history.reset();
  samples = [];
  outcome = null;
  last = -1;
}
function cancelMark() {
  marking = false;
  pinStart = null;
  pointer = null;
  canvas.classList.remove("aim");
  $("mark").textContent =
    mode === "manual"
      ? "Place line"
      : refs.length === 4
        ? "Check target"
        : "Mark target";
}
function clearGaze() {
  clearTimeout(timer);
  restPose = [];
  neutral = [];
  calibrating = false;
  refs = [];
  predict = null;
  checked = false;
  resetMotion();
  cancelMark();
  $("calibrate").textContent = "Set straight-ahead gaze";
  $("quality").textContent = "0 / 4 reference points";
  $("mark").disabled = false;
  $("readout").textContent = "";
  error("");
  if (mode === "manual") updateKeys();
}
const picker = createPicker(canvas, v, () => {
  initialGap = null;
  lockedSide = false;
  clearOffsets();
  clearGaze();
});
for (const [i, id] of ["pickA", "pickB"].entries()) {
  $(id).onclick = () => {
    if (rec?.state === "recording")
      return error("Stop recording first to draw a face box.");
    cancelMark();
    picker.begin(i);
  };
}
function changeMode(value) {
  mode = value;
  clearGaze();
  $("mode").value = value;
  $("help").textContent = info[value];
  const manual = mode === "manual";
  $("calibrate").hidden = manual || mode === "map" || mode === "ray";
  $("rayControls").hidden = mode !== "ray" && mode !== "interview";
  $("autoPanel").hidden = mode !== "interview";
  $("interviewSettings").hidden = mode !== "interview";
  if (mode === "interview") $("calibrate").hidden = true;
  lockedSide = false;
  $("mapping").hidden = !manual && mode !== "map";
  $("clearMap").hidden = manual;
  $("undo").hidden = !manual;
  $("keyList").hidden = !manual;
  picker.mode(manual);
}
$("mode").onchange = (e) => changeMode(e.target.value);
$("subject").onchange = () => {
  clearOffsets();
  clearGaze();
};
$("clearMap").onclick = clearGaze;
$("calibrate").onclick = () => {
  clearGaze();
  calibrating = true;
  timer = setTimeout(() => {
    if (calibrating) {
      clearGaze();
      error(
        "Calibration timed out. Retry with open, evenly lit eyes facing the camera.",
      );
    }
  }, 6000);
  $("calibrate").textContent = "Look straight ahead…";
  v.play().catch(error);
};
function status(label, valid = false) {
  const element = $("status");
  if (element.textContent !== label) element.textContent = label;
  element.classList.toggle("ok", valid);
}
for (const hue of [
  "#ff3520",
  "#ff982b",
  "#52e6dd",
  "#9d91ff",
  "#ff5681",
  "#ffffff",
]) {
  const btn = document.createElement("button");
  btn.style.background = hue;
  btn.title = "Line " + hue;
  btn.onclick = () => {
    color = hue;
    if (mode === "interview") $("autoTone").checked = false;
    for (const b of $("colors").children)
      b.classList.toggle("chosen", b === btn);
  };
  $("colors").append(btn);
}
$("reset").onclick = () => {
  initialGap = null;
  picker.clear();
  changeMode("interview");
  $("reach").value = 0;
  $("reach").oninput();
  $("colors").firstChild.click();
  $("autoTone").checked = true;
  for (const field of $("interviewSettings").querySelectorAll("input")) {
    if (field.type === "checkbox") field.checked = field.defaultChecked;
    else field.value = field.defaultValue;
  }
  updateControls();
  $("weight").value = 2;
  $("markers").checked = false;
  $("inset").checked = true;
  $("subject").selectedIndex = 0;
};
$("reset").click();
const outline = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378,
  400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21,
  54, 103, 67, 109,
];
function geometry(face, W, H) {
  const p = (i) => [face[i].x * W, face[i].y * H],
    irises = [p(468), p(473)];
  const origin = centroidOfTwo(p(33), p(263)),
    nose = p(1),
    span = distance(p(33), p(263));
  const pose = [
    (nose[0] - origin[0]) / span,
    (nose[1] - origin[1]) / span,
    (p(263)[1] - p(33)[1]) / span,
  ];
  return {
    face,
    irises,
    widths: [distance(p(33), p(133)), distance(p(362), p(263))],
    outline: outline.map(p),
    pose,
    span,
    origin,
  };
}
function centroidOfTwo(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}
function samePose(a, b) {
  return (
    a.pose.every((v, i) => Math.abs(v - b.pose[i]) < 0.065) &&
    Math.abs(a.span / b.span - 1) < 0.15 &&
    distance(a.origin, b.origin) < b.span * 0.35
  );
}
function people() {
  const list = faces.map((f) => geometry(f, canvas.width, canvas.height));
  return !picker.selected() && $("subject").selectedIndex
    ? list.reverse()
    : list;
}
const coordinates = (eyes) => eyes.map(({ x, y }) => [x, y]);
function eyeStatus(reason) {
  return v.paused || calibrating ? reason : "Tracking face";
}
function analyze(list, W, H) {
  if (mode === "manual")
    return annotatedLine(keys, frameTime) || "No manual line at this time";
  if (observerBoxOnly) return "Tracking face";
  if (!list.length && picker.selected())
    return picker.slots[0]
      ? "Searching for A · redraw around the full face"
      : "Waiting for an observer outside B";
  if (!list.length) return "Looking for a face";
  if (two() && list.length < 2) return "Waiting for second face";
  if (mode === "interview") {
    if (list.length === 2) lockedSide = true;
    if (
      !picker.selected() &&
      lockedSide &&
      list.length === 1 &&
      ($("subject").selectedIndex
        ? list[0].origin[0] < W * 0.46
        : list[0].origin[0] > W * 0.54)
    )
      return "Selected face lost";
    const eyes = measure(list[0].face, W, H);
    if (typeof eyes === "string") return eyeStatus(eyes);
    const config = settings();
    const raw = angles(list[0], eyes, config);
    if (typeof raw === "string") return eyeStatus(raw);
    filtered = filterAngles(
      filtered,
      raw,
      list[0].origin,
      list[0].span,
      frameTime,
      config.smoothing,
    );
    return interviewProjection(list, filtered.angles, W, H, config);
  }
  const active = mode === "pair" ? list : list.slice(0, 1);
  const pairs = active.map((p) => measure(p.face, W, H));
  const invalid = pairs.find((pair) => typeof pair === "string");
  if (invalid) return eyeStatus(invalid);
  if (mode === "ray") {
    const d = liveBearing(pairs[0], list[0].face.forward);
    if (typeof d === "string") return eyeStatus(d);
    const origin = list[0].origin;
    let bearing = d;
    if (
      rayState &&
      frameTime >= rayState.time &&
      frameTime - rayState.time < 0.2 &&
      distance(origin, rayState.origin) < list[0].span * 0.35 &&
      distance(d, rayState.bearing) < 0.65
    ) {
      const alpha = 1 - Math.exp(-18 * (frameTime - rayState.time));
      const blend = d.map(
        (x, i) => alpha * x + (1 - alpha) * rayState.bearing[i],
      );
      bearing = blend.map((x) => x / Math.hypot(...blend));
    }
    rayState = { bearing, time: frameTime, origin };
    return liveProjection(list, bearing, W, H, +$("reach").value / 100);
  }
  const positions = pairs.flatMap(coordinates);
  if (mode === "map") {
    if (!checked) return "Waiting for reference points";
    if (!samePose(list[0], refs[0])) return "Head moved beyond calibration";
    const end = predict(positions);
    if (typeof end === "string") return end;
    const smooth = history.push(frameTime, [end], Math.hypot(W, H) * 0.03);
    if (!smooth) return "Checking point stability";
    const start = visibleIris(list[0], smooth[0][0] - list[0].origin[0]);
    return { start, end: smooth[0], label: "Calibrated estimate" };
  }
  if (calibrating) {
    if (
      samples.length &&
      positions.some((p, i) => distance(p, samples[0][i]) > 0.045)
    )
      samples = [];
    samples.push(positions);
    if (samples.length >= 8) {
      restPose = active.map((p) => p.pose);
      neutral = positions.map((_, i) => centroid(samples.map((f) => f[i])));
      clearTimeout(timer);
      calibrating = false;
      $("calibrate").textContent = "Recalibrate straight ahead";
    }
    return "Sampling neutral gaze";
  }
  if (
    restPose.length &&
    active.some((p, i) =>
      p.pose.some((value, j) => Math.abs(value - restPose[i][j]) > 0.09),
    )
  )
    return "Head moved beyond calibration";
  const vectors = pairs.map((pair, i) =>
    direction(pair, neutral.slice(i * 2, i * 2 + 2)),
  );
  const reason = vectors.find((d) => typeof d === "string");
  if (reason) return reason;
  // Reject the current frame before smoothing. History must never bridge a miss.
  const raw = project(mode, list, vectors, W, H);
  if (typeof raw === "string") return raw;
  const smooth = history.push(frameTime, vectors, 0.18);
  if (!smooth) return "Checking gaze stability";
  return project(
    mode,
    list,
    smooth.map((d) => d.map((x) => x / Math.hypot(...d))),
    W,
    H,
  );
}

$("mark").onclick = () => {
  picker.cancel();
  if (marking) {
    cancelMark();
    return;
  }
  if (live && mode === "manual")
    return error("Manual keyframes require a recorded clip.");
  if (v.readyState < 2 || v.seeking)
    return error("Wait for the video to load.");
  if (mode !== "manual" && ((!model && !track) || !faces.length))
    return error("Wait for a visible face.");
  if (rec?.state === "recording")
    return error("Finish recording before marking a target.");
  error("");
  v.pause();
  marking = true;
  canvas.classList.add("aim");
  $("mark").textContent = "Cancel";
};
function markTarget(event) {
  const W = canvas.width,
    H = canvas.height,
    target = videoPoint(event);
  if (!target) return error("Click inside the video.");
  if (mode === "manual") return savePin(target);
  const subject = people()[0];
  if (!subject || v.seeking || !v.paused)
    return error("Pause on a clear face.");
  const eyes = measure(subject.face, W, H);
  if (typeof eyes === "string")
    return error(eyes + ". Choose a clearer frame.");
  if (refs.length && !samePose(subject, refs[0]))
    return error(
      "Head position changed. Choose a frame with the original pose.",
    );
  const sample = {
    target,
    eyes: coordinates(eyes),
    pose: subject.pose,
    origin: subject.origin,
    span: subject.span,
    time: frameTime,
  };
  if (
    refs.some(
      (r) =>
        Math.abs(r.time - frameTime) < 0.08 ||
        distance(r.target, target) < 0.035 * Math.hypot(W, H),
    )
  )
    return error("Use a different frame and a distinct target.");
  try {
    if (refs.length === 4) {
      const miss = validate(predict, sample, W, H);
      checked = true;
      $("quality").textContent =
        "Check error · " + miss.toFixed(1) + " px on one frame";
      $("mark").disabled = true;
    } else {
      if (refs.length === 3) predict = train([...refs, sample], W, H);
      refs.push(sample);
      $("quality").textContent =
        refs.length === 4
          ? "4 / 4 · Check an interior target"
          : refs.length + " / 4 reference points";
    }
    error("");
    cancelMark();
    resetMotion();
  } catch (e) {
    error(e);
  }
}
const patch = document.createElement("canvas"),
  px = patch.getContext("2d", { willReadFrequently: true });
patch.width = 48;
patch.height = 24;
function measure(face, W, H) {
  return measureEyes(
    face,
    W,
    H,
    (iris, w, u, q) => {
      // Validate the predicted iris against surrounding pixels in an eye-aligned crop.
      const s = 48 / w;
      px.resetTransform();
      px.clearRect(0, 0, 48, 24);
      px.setTransform(
        s * u,
        -s * q,
        s * q,
        s * u,
        24 - s * (iris[0] * u + iris[1] * q),
        12 - s * (iris[1] * u - iris[0] * q),
      );
      px.drawImage(v, 0, 0, W, H);
      const data = px.getImageData(0, 0, 48, 24).data;
      function light(cx) {
        let sum = 0;
        for (let yy = 10; yy <= 14; yy++)
          for (let xx = cx - 2; xx <= cx + 2; xx++) {
            const n = (yy * 48 + xx) * 4;
            sum += data[n] + 2 * data[n + 1] + data[n + 2];
          }
        return sum / 100;
      }
      if (mode === "interview") {
        // Look for visible sclera across both sides of the iris. Specular
        // reflections on the pupil can obscure the difference at the center.
        return (
          Math.max(...[7, 11, 14, 34, 37, 41].map(light)) -
          Math.min(light(22), light(24), light(26))
        );
      }
      return Math.max(light(11), light(37)) - light(24);
    },
    mode === "ray" || mode === "interview",
  );
}
const clock = (t) =>
  !Number.isFinite(t)
    ? "--:--"
    : Math.floor(t / 60)
        .toString()
        .padStart(2, "0") +
      ":" +
      Math.floor(t % 60)
        .toString()
        .padStart(2, "0");
function marker([x, y], r) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.stroke();
  c.beginPath();
  c.arc(x, y, r * 0.25, 0, Math.PI * 2);
  c.fill();
}
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
function render() {
  const W = canvas.width,
    H = canvas.height,
    k = Math.min(W, H * 2) / 1000;
  c.drawImage(v, 0, 0, W, H);
  eye.clearRect(0, 0, 480, 164);
  if (picker.drawing) {
    status("Select a face");
    $("readout").textContent = "";
    return;
  }
  const list = people(),
    f = list[0];
  const count =
    detectedCount ||
    Number(picker.selected() && picker.slots[1]?.found === true);
  $("count").textContent = count + " face" + (count === 1 ? "" : "s");
  if (!f && picker.selected() && picker.slots[0]) {
    const { x, y, w, h } = picker.slots[0].box;
    const scale = Math.min(480 / (w * v.videoWidth), 164 / (h * v.videoHeight));
    const dw = w * v.videoWidth * scale,
      dh = h * v.videoHeight * scale;
    eye.drawImage(
      v,
      x * v.videoWidth,
      y * v.videoHeight,
      w * v.videoWidth,
      h * v.videoHeight,
      (480 - dw) / 2,
      (164 - dh) / 2,
      dw,
      dh,
    );
  }
  if (!model && !track && mode !== "manual") return;
  if (last !== frameTime || !outcome) {
    outcome = analyze(list, W, H);
    if (typeof outcome === "string" && !outcome.startsWith("Checking")) {
      filtered = null;
      rayState = null;
      history.reset();
      if (outcome !== "Sampling neutral gaze") samples = [];
    }
  }
  const valid = typeof outcome !== "string";
  status(
    marking
      ? mode === "manual"
        ? pinStart
          ? "Click the target"
          : "Click the iris"
        : "Click the known target in the frame"
      : valid
        ? outcome.label
        : outcome,
    valid && !marking,
  );
  $("readout").textContent = "";
  if (marking) {
    if (pinStart) {
      c.save();
      c.strokeStyle = c.fillStyle = color;
      marker(pinStart, 4 * k);
      c.restore();
    }
    loupe(W, H);
    return;
  }
  if (mode === "interview") {
    if (valid && outcome.end)
      $("readout").textContent =
        "Yaw " +
        outcome.yaw.toFixed(1) +
        "°   Pitch " +
        outcome.pitch.toFixed(1) +
        "°";
    drawInterview(
      c,
      outcome === "Selected face lost" ? [] : list,
      outcome,
      frameTime,
      settings(),
      v,
      eye,
    );
    return;
  }
  if (!f && !valid) return;
  const [left, right] = f?.irises ?? [outcome.start, outcome.start],
    center = centroidOfTwo(left, right);
  const d = f ? Math.max(1, distance(left, right)) : W * 0.115;
  const start = valid ? outcome.start : null;
  c.save();
  c.strokeStyle = c.fillStyle = color;
  if (valid && !marking) {
    const end = outcome.end;
    $("readout").textContent =
      "x " + Math.round(end[0]) + "   y " + Math.round(end[1]);
    drawRay(start, end, k, W, H);
  }
  if (f && $("markers").checked && !marking) {
    c.lineWidth = 1.5 * k;
    marker(left, 6 * k);
    marker(right, 6 * k);
  }
  c.restore();
  const focus = start || center,
    w = Math.min(W, (H * 164) / 94, d * (start ? 1.18 : 2.45));
  const crop = (context, width, height) => {
    const h = (w * height) / width;
    context.drawImage(
      v,
      (clamp(focus[0] - w / 2, 0, W - w) * v.videoWidth) / W,
      (clamp(focus[1] - h / 2, 0, H - h) * v.videoHeight) / H,
      (w * v.videoWidth) / W,
      (h * v.videoHeight) / H,
      0,
      0,
      width,
      height,
    );
  };
  crop(eye, 480, 164);
  if ($("inset").checked && !marking) {
    const overlap =
      valid &&
      [start, outcome.end].some(([x, y]) => x < 242 * k && y > H - 150 * k);
    const x = overlap ? W - 222 * k : 20 * k,
      y = H - 136 * k;
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    c.strokeStyle = "#ffffffcc";
    c.lineWidth = 2;
    c.strokeRect(0, 0, 202, 116);
    crop(c, 202, 116);
    c.restore();
  }
}
const tile = document.createElement("canvas"),
  ctx = tile.getContext("2d");
let secondary, boxDetector;
function attachBearing(face, result, index) {
  const m = result.facialTransformationMatrixes?.[index]?.data;
  if (m) {
    face.forward = [m[8], -m[9]];
    face.depthAxis = m[10];
    face.roll = Math.atan2(m[4], m[5]);
  }
  return face;
}
const roiCanvas = document.createElement("canvas");
roiCanvas.width = roiCanvas.height = 448;
const roiContext = roiCanvas.getContext("2d");
const followPatch = imageFollower();
function detectSelected() {
  const [a, b] = picker.slots;
  // If both crops succeed, skip the full-frame pass. On a miss, only
  // accept a full-frame match whose center is in the user's selection.
  let automatic = a && b && secondary && !track ? null : detect();
  const candidates = picker.slots.map((slot) => {
    if (!slot) return null;
    if (!track && !slot.found) followPatch(v, slot, frameTime);
    const cropped =
      !track &&
      secondary &&
      regionFace(v, slot, secondary, roiContext, attachBearing, v.paused);
    if (cropped) return cropped;
    automatic ??= detectFullFrame();
    const matched = automatic.find((f) => containsFace(slot.box, f));
    if (matched || track || !boxDetector) return matched || null;
    const box = slot.box;
    const region = {
      x: box.x - box.w / 2,
      y: box.y - box.h / 2,
      w: box.w * 2,
      h: box.h * 2,
    };
    return (
      findBoxes(v, boxDetector, roiContext, region).find((f) =>
        containsFace(box, f),
      ) || null
    );
  });
  if (candidates[0] && candidates[1] && coincident(...candidates))
    candidates[1] = null;
  for (const [i, slot] of picker.slots.entries()) {
    if (!slot) continue;
    const candidate = candidates[i];
    slot.found = !!candidate;
    slot.missing = !candidate;
    if (candidate) {
      slot.box = followBox(slot.box, candidate);
      slot.patch = null;
    }
  }
  picker.refresh();
  const spare = automatic?.find((face) =>
    picker.slots.every(
      (slot, i) =>
        !slot ||
        (!containsFace(slot.box, face) &&
          (!candidates[i] || !coincident(face, candidates[i]))),
    ),
  );
  const observer = a ? candidates[0] : spare;
  const target = b ? candidates[1] : spare;
  if (!observer) return [];
  return target ? [observer, target] : [observer];
}
function detectFullFrame() {
  const detectResult = model.detectForVideo(v, performance.now());
  const full = detectResult.faceLandmarks;
  full.forEach((face, i) => attachBearing(face, detectResult, i));
  return full;
}
function detect() {
  if (track) return track(frameTime);
  const full = detectFullFrame();
  if (
    full.length === 2 ||
    (!two() &&
      full.length === 1 &&
      v.videoWidth >= v.videoHeight &&
      v.videoWidth / v.videoHeight < 2 &&
      ((mode !== "ray" && mode !== "interview") ||
        Math.abs(full[0][1].x - 0.5) < 0.13)) ||
    !secondary
  )
    return full;
  const w = v.videoWidth,
    h = v.videoHeight,
    side = Math.min(w, h, Math.max(w, h) * 0.65);
  if (tile.width !== Math.round(side))
    tile.width = tile.height = Math.round(side);
  const found = [...full];
  const regions =
    w >= h
      ? [
          [0, (h - side) / 2],
          [w - side, (h - side) / 2],
        ]
      : [
          [0, (h - side) * 0.28],
          [0, (h - side) * 0.72],
          [0, 0],
          [0, h - side],
        ];
  for (const [x, y] of regions) {
    if (found.length === 2) break;
    ctx.drawImage(v, x, y, side, side, 0, 0, tile.width, tile.height);
    const result = secondary.detect(tile);
    const candidate = result.faceLandmarks[0];
    if (!candidate) continue;
    const face = candidate.map((p) => ({
      ...p,
      x: (x + p.x * side) / w,
      y: (y + p.y * side) / h,
    }));
    if (found.every((a) => !coincident(a, face)))
      found.push(attachBearing(face, result, 0));
  }
  if (boxDetector) {
    for (const [x, y] of regions) {
      if (found.length === 2) break;
      for (const box of findBoxes(v, boxDetector, roiContext, {
        x: x / w,
        y: y / h,
        w: side / w,
        h: side / h,
      })) {
        if (found.every((f) => !coincident(f, box))) found.push(box);
        if (found.length === 2) break;
      }
    }
  }
  return found.map((face) =>
    recoverEyes(v, face, secondary, roiContext, attachBearing),
  );
}

// Gate both model inference and stability on fresh frames, including at 0.5x.
let dirty = true,
  decoded = 0;
if (v.requestVideoFrameCallback) {
  const decodedFrame = (_, metadata) => {
    decoded++;
    frameTime = metadata.mediaTime;
    v.requestVideoFrameCallback(decodedFrame);
  };
  v.requestVideoFrameCallback(decodedFrame);
}
for (const name of ["click", "input", "change"])
  document.addEventListener(name, () => (dirty = true));
let previous = -1;
function tick() {
  if (v.readyState >= 2 && !v.seeking) {
    if (!v.requestVideoFrameCallback || !decoded) frameTime = v.currentTime;
    if (previous !== decoded || last !== frameTime || dirty) {
      dirty = false;
      previous = decoded;
      if ((track || model) && last !== frameTime) {
        try {
          const detected = picker.selected()
            ? detectSelected()
            : detect().sort((a, b) => faceCenterX(a) - faceCenterX(b));
          detectedCount = detected.length;
          const reverse = !picker.selected() && $("subject").selectedIndex;
          observerBoxOnly =
            !!detected[reverse ? detected.length - 1 : 0]?.bounds;
          faces = observerBoxOnly ? [] : detected.filter((f) => !f.bounds);
        } catch (e) {
          faces = [];
          observerBoxOnly = false;
          detectedCount = 0;
          resetMotion();
          error(e);
        }
      }
      render();
      last = frameTime;
      $("seek").value = v.currentTime / v.duration || 0;
      $("time").textContent = live
        ? "LIVE"
        : clock(v.currentTime) + " / " + clock(v.duration);
      $("widthText").textContent = $("weight").value + " px";
    }
  }
  requestAnimationFrame(tick);
}
v.onloadedmetadata = () => {
  clearOffsets();
  initialGap = null;
  lockedSide = false;
  // Open the optional sample on a side glance. User videos start at zero.
  if (v.getAttribute("src") === "sample.mp4" && v.duration > 6.5)
    v.currentTime = 6.5;
  frameTime = v.currentTime;
  const scale = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
  canvas.width = Math.round(v.videoWidth * scale);
  canvas.height = Math.round(v.videoHeight * scale);
  canvas.classList.toggle("portrait", canvas.height > canvas.width);
  picker.layout();
  $("resolution").textContent = canvas.width + " × " + canvas.height;
  v.playbackRate = +$("speed").value;
  faces = [];
  clearGaze();
};
v.onseeking = () => {
  cancelMark();
  picker.cancel();
};
v.onseeked = () => {
  if (Math.abs(v.currentTime - last) > 0.65) picker.rewind();
  resetMotion();
  frameTime = v.currentTime;
  dirty = true;
};
v.onplay = () => {
  dirty = true;
  picker.cancel();
  cancelMark();
  icon("play", "pause");
};
v.onpause = () => {
  icon("play", "play");
  if (picker.selected() || outcome === "Tracking face") last = -1;
  dirty = true;
};
v.onerror = () =>
  error("Cannot read this video. Try an H.264 MP4 or WebM file.");
canvas.onclick = (e) =>
  picker.drawing
    ? error("Draw inside the video, away from the black bars.")
    : marking
      ? markTarget(e)
      : $("play").click();
$("play").onclick = () => (v.paused ? v.play().catch(error) : v.pause());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape")
    canvas.closest(".player").classList.remove("expanded");
  if (e.key === "Escape" && marking) {
    cancelMark();
    dirty = true;
  }
  if (
    ![",", "."].includes(e.key) ||
    live ||
    !Number.isFinite(v.duration) ||
    e.target.matches("select,input")
  )
    return;
  v.pause();
  v.currentTime = clamp(
    v.currentTime + (e.key === "." ? 1 : -1) / 30,
    0,
    v.duration,
  );
});
$("seek").oninput = () => {
  if (Number.isFinite(v.duration)) v.currentTime = v.duration * $("seek").value;
};
$("speed").onchange = () => (v.playbackRate = +$("speed").value);
$("sound").onclick = () => {
  v.muted = !v.muted;
  icon("sound", v.muted ? "volume-x" : "volume-2");
};
$("expand").onclick = async () => {
  const player = canvas.closest(".player");
  if (document.fullscreenElement) return document.exitFullscreen();
  if (player.classList.contains("expanded"))
    return player.classList.remove("expanded");
  try {
    await player.requestFullscreen();
  } catch {
    player.classList.add("expanded");
  }
};
$("empty").onclick = $("openFile").onclick = () => $("file").click();
{
  async function downloadDirectClip(link, signal) {
    const limit = 100 * 1024 * 1024;
    const response = await fetch(link, {
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    });
    const type = response.headers.get("Content-Type")?.split(";")[0].trim();
    if (!response.ok || !response.body || !/^video\//i.test(type ?? ""))
      throw new Error("Use a direct link to a video file, such as an MP4.");
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > limit) throw new Error("Choose a video under 100 MiB.");
      chunks.push(chunk);
    }
    return new Blob(chunks, { type });
  }

  async function validateClip(blob, signal) {
    const probe = document.createElement("video");
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await new Promise((resolve) => {
        const timer = setTimeout(cancel, 10000);
        function finish(valid) {
          signal.removeEventListener("abort", cancel);
          clearTimeout(timer);
          resolve(valid);
        }
        function cancel() {
          finish(false);
        }
        signal.addEventListener("abort", cancel, { once: true });
        probe.onerror = cancel;
        probe.onloadeddata = () =>
          finish(probe.videoWidth > 0 && probe.duration <= 600);
        probe.preload = "auto";
        probe.muted = true;
        probe.src = objectUrl;
      });
    } finally {
      probe.removeAttribute("src");
      probe.load();
      URL.revokeObjectURL(objectUrl);
    }
  }
  const dialog = $("linkDialog");
  const input = $("postLink");
  const message = $("linkStatus");
  const hint = message.textContent;
  if (__PEEPSHOW_HOSTED__)
    $("linkHelp").textContent =
      "Paste a direct HTTPS video URL. The video host must allow browser access.";
  let pending;
  function setBusy(busy) {
    for (const element of [input, $("importLink"), $("pasteLink")])
      element.disabled = busy;
  }
  $("openLink").hidden = false;
  $("openLink").onclick = () => dialog.showModal();
  input.oninput = () => {
    message.textContent = hint;
  };
  $("pasteLink").onclick = async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (!dialog.open || pending) return;
      input.value = value.trim();
      message.textContent = hint;
    } catch {
      input.focus();
      message.textContent = "Paste the video link directly into the field.";
    }
  };
  function cancelImport() {
    pending?.abort();
    pending = null;
    setBusy(false);
    input.value = "";
    message.textContent = hint;
  }
  $("cancelLink").onclick = () => dialog.close();
  dialog.addEventListener("close", cancelImport);
  window.addEventListener("pagehide", cancelImport);
  $("linkForm").onsubmit = async (event) => {
    event.preventDefault();
    if (pending) return;
    const request = new AbortController();
    pending = request;
    const link = input.value.trim();
    setBusy(true);
    message.textContent = "Opening video…";
    loadDetector();
    try {
      if (__PEEPSHOW_HOSTED__) {
        const direct = new URL(link);
        if (
          direct.protocol !== "https:" ||
          direct.username ||
          direct.password
        ) {
          message.textContent = "Enter a direct HTTPS video URL.";
          return;
        }
        let video;
        try {
          video = await downloadDirectClip(direct, request.signal);
        } catch (error) {
          if (!request.signal.aborted)
            message.textContent =
              error.name === "TimeoutError"
                ? "The video took too long to load."
                : error instanceof TypeError
                  ? "This video host may block browser access. Try another direct link or open a local file."
                  : error.message;
          return;
        }
        if (request.signal.aborted || !dialog.open) return;
        if (!(await validateClip(video, request.signal))) {
          if (!request.signal.aborted)
            message.textContent =
              "Choose a playable video up to 10 minutes long.";
          return;
        }
        if (request.signal.aborted || !dialog.open) return;
        source(null, new File([video], direct.hostname, { type: video.type }));
        dialog.close();
        return;
      }
      const response = await fetch("/api/import", {
        method: "POST",
        headers: { "X-PeepShow-Import": "1" },
        body: link,
        signal: request.signal,
      });
      if (!response.ok) {
        const detail = await response.text();
        if (!request.signal.aborted)
          message.textContent =
            detail || "Restart the PeepShow server to import links.";
        return;
      }
      const payload = await response.blob();
      const bytes = Number(response.headers.get("X-Track-Bytes"));
      const prepared = bytes
        ? readTrack(await payload.slice(0, bytes).arrayBuffer())
        : null;
      const video = payload.slice(bytes, payload.size, "video/mp4");
      if (request.signal.aborted || !dialog.open) return;
      if (!(await validateClip(video, request.signal))) {
        if (!request.signal.aborted)
          message.textContent = "Choose a playable MP4 up to 10 minutes long.";
        return;
      }
      if (request.signal.aborted || !dialog.open) return;
      const host = new URL(link).hostname.replace(/^www\./, "");
      source(
        null,
        new File([video], host + ".mp4", { type: "video/mp4" }),
        prepared,
      );
      dialog.close();
    } catch {
      if (!request.signal.aborted)
        message.textContent =
          "Import interrupted. Check the server and try again.";
    } finally {
      if (pending === request) {
        pending = null;
        setBusy(false);
      }
    }
  };
}
function stop() {
  if (rec?.state === "recording") {
    $("record").disabled = true;
    rec.stop();
  }
}
function source(stream, file, preparedTrack = null) {
  track = preparedTrack;
  if (!track) loadDetector();
  faces = [];
  last = -1;
  clearExport();
  stop();
  picker.clear();
  keys.length = 0;
  clearGaze();
  error("");
  $("empty").hidden = true;
  v.pause();
  v.srcObject?.getTracks().forEach((t) => t.stop());
  if (url) URL.revokeObjectURL(url);
  live = !!stream;
  v.srcObject = stream;
  $("cam").classList.toggle("activeCamera", live);
  if (!live && !file) {
    location.reload();
    return;
  }
  if (!live) v.src = url = URL.createObjectURL(file);
  $("filename").textContent = live ? "Camera" : file?.name || "Sample video";
  icon("cam", live ? "video-off" : "video", live ? "Stop camera" : "Camera");
  for (const id of ["seek", "speed", "sound"]) $(id).hidden = live;
  if (live || file) v.play().catch(error);
}
const surface = $("picture");
surface.addEventListener("dragover", (e) => {
  e.preventDefault();
  surface.classList.add("dragging");
});
surface.addEventListener("dragleave", () =>
  surface.classList.remove("dragging"),
);
surface.addEventListener("drop", (e) => {
  e.preventDefault();
  surface.classList.remove("dragging");
  const file = e.dataTransfer.files[0];
  if (!file?.type.startsWith("video/")) return error("Choose a video file.");
  source(null, file);
});
$("file").onchange = (e) => {
  if (e.target.files[0]) source(null, e.target.files[0]);
  e.target.value = "";
};
$("cam").onclick = async () => {
  try {
    source(
      live
        ? null
        : await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
          }),
    );
  } catch (e) {
    error(e);
  }
};
v.onended = stop;
$("record").onclick = async () => {
  if (rec) return stop();
  if (marking || picker.drawing) return error("Finish the selection first.");
  if ((!model && !track && mode !== "manual") || v.readyState < 2)
    return error("Wait for the tracker and video to load.");
  if (!window.MediaRecorder || !canvas.captureStream)
    return error(
      "Recording isn't supported in this browser. You can save a PNG instead.",
    );
  let out;
  const button = $("record");
  button.disabled = true;
  try {
    error("");
    await v.play();
    out = canvas.captureStream(30);
    const chunks = [];
    if (!live && !v.muted && v.captureStream)
      for (const track of v.captureStream().getAudioTracks())
        out.addTrack(track);
    const audioCodec = out.getAudioTracks().length ? ",mp4a.40.2" : "";
    const format = [
      `video/mp4;codecs=avc1${audioCodec}`,
      `video/mp4;codecs=avc3${audioCodec}`,
      "video/mp4",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    if (!format) {
      out.getTracks().forEach((track) => track.stop());
      return error(
        "MP4 recording is unavailable in this browser. Try Chrome or Edge.",
      );
    }
    const recorder = (rec = new MediaRecorder(out, {
      mimeType: format,
      videoBitsPerSecond: 6000000,
    }));
    let failed = false;
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onstop = () => {
      out.getTracks().forEach((t) => t.stop());
      icon("record", "circle", "Record MP4");
      button.classList.remove("recording");
      button.disabled = false;
      rec = null;
      if (failed) return;
      if (!chunks.length)
        return error("No video was recorded. Try a longer clip.");
      saveExport(new Blob(chunks, { type: "video/mp4" }), "mp4");
    };
    recorder.onerror = () => {
      failed = true;
      error("Recording failed. Check available memory or try a shorter clip.");
    };
    recorder.start(1000);
    button.classList.add("recording");
    icon("record", "square", "Stop & save MP4");
  } catch (e) {
    out?.getTracks().forEach((t) => t.stop());
    rec = null;
    error(e);
  } finally {
    button.disabled = false;
  }
};
window.addEventListener("pagehide", () => {
  stop();
  v.srcObject?.getTracks().forEach((t) => t.stop());
  clearExport();
});
if (v.readyState >= 1) v.onloadedmetadata();
if (!v.hasAttribute("src")) {
  const hasSample =
    !__PEEPSHOW_HOSTED__ && (await fetch("sample.mp4", { method: "HEAD" })).ok;
  if (hasSample && !url && !live) v.src = "sample.mp4";
  else if (!url && !live) {
    $("filename").textContent = "No video selected";
    status("Open a video or start the camera.");
    $("empty").hidden = false;
  }
}
tick();
if (v.hasAttribute("src") && !track) loadDetector();
async function loadDetector() {
  if (model || loadingDetector) return;
  loadingDetector = true;
  try {
    const files = await FilesetResolver.forVisionTasks(
      "./node_modules/@mediapipe/tasks-vision/wasm",
    );
    const response = await fetch(__PEEPSHOW_MODEL_URL__);
    if (!response.ok) throw Error("Face model unavailable");
    const asset = new Uint8Array(await response.arrayBuffer());
    model = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: asset.slice() },
      runningMode: "VIDEO",
      outputFacialTransformationMatrixes: true,
      numFaces: 2,
      minFaceDetectionConfidence: 0.38,
    });
    secondary = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetBuffer: asset.slice() },
      runningMode: "IMAGE",
      outputFacialTransformationMatrixes: true,
      numFaces: 1,
      minFaceDetectionConfidence: 0.35,
    });
    // The pinned task archive stores its detector as an uncompressed ZIP member.
    const entry = new TextDecoder("latin1")
      .decode(asset.subarray(0, 4096))
      .indexOf("face_detector.tflite");
    const header = entry - 30;
    if (header >= 0) {
      const zip = new DataView(asset.buffer, header);
      const start = entry + zip.getUint16(26, true) + zip.getUint16(28, true);
      if (zip.getUint32(0, true) === 0x04034b50 && zip.getUint16(8, true) === 0)
        boxDetector = await FaceDetector.createFromOptions(files, {
          baseOptions: {
            modelAssetBuffer: asset.slice(
              start,
              start + zip.getUint32(18, true),
            ),
          },
          minDetectionConfidence: 0.7,
        });
    }
    last = -1;
  } catch (e) {
    if (track) return;
    error(e);
    $("status").textContent = "Tracker unavailable";
  } finally {
    loadingDetector = false;
    dirty = true;
  }
}
function drawRay(start, end, k, W, H) {
  const dx = end[0] - start[0],
    dy = end[1] - start[1],
    angle = Math.atan2(dy, dx);
  const length = Math.hypot(dx, dy),
    width = +$("weight").value;
  c.save();
  c.translate(...start);
  c.rotate(angle);
  // A soft tapered glow under a narrow continuous center line.
  const glow = c.createLinearGradient(0, 0, length, 0);
  glow.addColorStop(0, color + "08");
  glow.addColorStop(0.65, color + "35");
  glow.addColorStop(1, color + "12");
  c.fillStyle = glow;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(length, -16 * k);
  c.lineTo(length, 16 * k);
  c.closePath();
  c.fill();
  c.shadowColor = color;
  c.shadowBlur = 10 * k;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(length, 0);
  c.lineWidth = width + 4 * k;
  c.globalAlpha = 0.28;
  c.stroke();
  c.globalAlpha = 1;
  c.lineWidth = width;
  c.stroke();
  c.restore();
  c.save();
  c.lineWidth = Math.max(1, 1.6 * k);
  marker(start, 2.7 * k);
  marker(end, 14 * k);
  for (const [x, y] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    c.beginPath();
    c.moveTo(end[0] + x * 8 * k, end[1] + y * 8 * k);
    c.lineTo(end[0] + x * 20 * k, end[1] + y * 20 * k);
    c.stroke();
  }
  if (mode === "ray") {
    const deg = Math.round((Math.atan2(dy, Math.abs(dx)) * 180) / Math.PI);
    const label = (deg > 0 ? "+" : "") + deg + "°";
    const offset = end[0] + 90 * k < W ? 23 : -87;
    c.save();
    c.translate(...end);
    c.scale(k, k);
    c.fillStyle = "#0e0e13e0";
    c.fillRect(offset, -11, 64, 22);
    c.font = "bold 16px Consolas, monospace";
    c.textAlign = "center";
    c.fillStyle = "white";
    c.fillText(label, offset + 32, 5);
    c.restore();
    const bottom = Math.min(start[1], end[1]) < 94 * k;
    const right = Math.min(start[0], end[0]) < 210 * k;
    c.translate(
      bottom && right ? W - 210 * k : 18 * k,
      bottom && right ? H - 88 * k : 18 * k,
    );
    c.scale(k, k);
    c.fillStyle = "#0b0d12df";
    c.fillRect(0, 0, 192, 66);
    c.font = "bold 16px Consolas, monospace";
    c.fillStyle = "#fff";
    c.fillText(
      clock(frameTime) +
        "." +
        String(Math.floor(frameTime * 100) % 100).padStart(2, "0"),
      10,
      22,
    );
    c.fillStyle = color;
    c.fillText("ESTIMATE", 106, 22);
    c.font = "14px Consolas, monospace";
    c.fillStyle = "#efefef";
    c.fillText(
      (dx >= 0 ? "RIGHT" : "LEFT") +
        "  ·  " +
        (dy > 0 ? "BELOW" : dy < 0 ? "ABOVE" : "LEVEL") +
        " " +
        Math.abs(deg) +
        "°",
      10,
      49,
    );
  }
  c.restore();
}
