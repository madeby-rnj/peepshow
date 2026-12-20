const bound = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
export function rectangle([x1, y1], [x2, y2]) {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x1 - x2),
    h: Math.abs(y1 - y2),
  };
}
export function fitVideo(width, height, viewWidth, viewHeight) {
  const scale = Math.min(viewWidth / width, viewHeight / height);
  const w = width * scale,
    h = height * scale;
  return {
    left: (viewWidth - w) / 2,
    top: (viewHeight - h) / 2,
    width: w,
    height: h,
  };
}

// Boxes and MediaPipe landmarks are normalized to the unletterboxed video.
export function faceBounds(face) {
  if (face.bounds) return face.bounds;
  const points = face.slice(0, 468);
  const x = points.map((p) => p.x),
    y = points.map((p) => p.y);
  const l = Math.min(...x),
    t = Math.min(...y);
  return { x: l, y: t, w: Math.max(...x) - l, h: Math.max(...y) - t };
}
const center = (b) => [b.x + b.w / 2, b.y + b.h / 2];
export function faceCenterX(face) {
  return face.bounds ? center(face.bounds)[0] : face[1].x;
}

// A detector box carries no eye coordinates. Keep it out of the gaze estimator.
export function findBoxes(video, detector, ctx, region) {
  const w = video.videoWidth,
    h = video.videoHeight;
  const [cx, cy] = center(region);
  const side = Math.max(region.w * w, region.h * h);
  const x = cx * w - side / 2,
    y = cy * h - side / 2;
  const n = ctx.canvas.width;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, n, n);
  ctx.drawImage(video, x, y, side, side, 0, 0, n, n);
  const boxes = [];
  for (const detection of detector.detect(ctx.canvas).detections) {
    const b = detection.boundingBox;
    if (!b || detection.categories[0].score < 0.7) continue;
    const left = bound((x + (b.originX * side) / n) / w, 0, 1);
    const top = bound((y + (b.originY * side) / n) / h, 0, 1);
    const right = bound((x + ((b.originX + b.width) * side) / n) / w, 0, 1);
    const bottom = bound((y + ((b.originY + b.height) * side) / n) / h, 0, 1);
    if ((right - left) * w < 20 || (bottom - top) * h < 20) continue;
    boxes.push({
      bounds: { x: left, y: top, w: right - left, h: bottom - top },
    });
  }
  return boxes;
}
export function containsFace(box, face) {
  const b = faceBounds(face),
    [x, y] = center(b);
  return (
    x >= box.x &&
    x <= box.x + box.w &&
    y >= box.y &&
    y <= box.y + box.h &&
    b.w >= box.w * 0.17 &&
    b.h >= box.h * 0.17 &&
    b.w <= box.w * 1.65 &&
    b.h <= box.h * 1.65
  );
}
export function coincident(a, b) {
  const p = faceBounds(a),
    q = faceBounds(b),
    [x, y] = center(p),
    [u, v] = center(q);
  return (
    Math.abs(x - u) < 0.55 * Math.max(p.w, q.w) &&
    Math.abs(y - v) < 0.55 * Math.max(p.h, q.h)
  );
}
// Only accept fresh landmarks inside the face that triggered the retry.
export function recoverEyes(video, detection, detector, ctx, attach) {
  if (!detection.bounds || !detector) return detection;
  const face = cropFace(video, detection.bounds, detector, ctx, attach, 2);
  return face && coincident(face, detection) ? face : detection;
}
export function followBox(box, face) {
  const b = faceBounds(face),
    [x, y] = center(b);
  const w = Math.min(1, box.w * 0.78 + b.w * 0.22 * 1.32),
    h = Math.min(1, box.h * 0.78 + b.h * 0.22 * 1.28);
  return { x: bound(x - w / 2, 0, 1 - w), y: bound(y - h / 2, 0, 1 - h), w, h };
}
// Alternate crops keep the original selection as a hard spatial constraint.
const attempts = [
  [1.48, 0],
  [1.05, 0],
  [1.95, 0],
  [1.35, -28],
  [1.35, 28],
];
export function cropFace(video, box, detector, ctx, attach, index = 0) {
  const W = video.videoWidth,
    H = video.videoHeight;
  const [cx, cy] = center(box),
    [padding, rotation] = attempts[index];
  const size = Math.max(box.w * W, box.h * H) * padding;
  const n = ctx.canvas.width,
    angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, n, n);
  ctx.save();
  ctx.translate(n / 2, n / 2);
  ctx.rotate(angle);
  ctx.drawImage(
    video,
    cx * W - size / 2,
    cy * H - size / 2,
    size,
    size,
    -n / 2,
    -n / 2,
    n,
    n,
  );
  ctx.restore();
  const result = detector.detect(ctx.canvas),
    candidate = result.faceLandmarks[0];
  if (!candidate) return null;
  const face = candidate.map((p) => ({
    ...p,
    x: cx + (((p.x - 0.5) * cos + (p.y - 0.5) * sin) * size) / W,
    y: cy + (((p.y - 0.5) * cos - (p.x - 0.5) * sin) * size) / H,
    z: (p.z * size) / W,
  }));
  if (!containsFace(box, face)) return null;
  attach(face, result, 0);
  if (angle && face.forward) {
    const [x, y] = face.forward;
    face.forward = [x * cos + y * sin, y * cos - x * sin];
    face.roll -= angle;
  }
  return face;
}

// On a missed frame, move only the search window with a small image patch.
// This never produces landmarks or a gaze measurement.
export function imageFollower() {
  const patch = document.createElement("canvas");
  patch.width = patch.height = 48;
  const ctx = patch.getContext("2d", { willReadFrequently: true });
  return function follow(video, slot, time) {
    const b = slot.box;
    if (slot.time === time) return;
    const origX = b.x,
      origY = b.y;
    const dt = time - slot.time;
    slot.time = time;
    const W = video.videoWidth,
      H = video.videoHeight;
    ctx.clearRect(0, 0, 48, 48);
    ctx.drawImage(
      video,
      (b.x - b.w * 0.25) * W,
      (b.y - b.h * 0.25) * H,
      b.w * 1.5 * W,
      b.h * 1.5 * H,
      0,
      0,
      48,
      48,
    );
    const pixels = ctx.getImageData(0, 0, 48, 48).data;
    const get = (x, y) => pixels[4 * (48 * y + x) + 1];
    if (slot.patch && dt > 0 && dt < 0.3) {
      let best = Infinity,
        bx = 0,
        by = 0;
      for (let y = -7; y <= 7; y++)
        for (let x = -7; x <= 7; x++) {
          let diff = 0,
            i = 0;
          for (let v = 10; v < 38; v += 2)
            for (let u = 10; u < 38; u += 2)
              diff += Math.abs(slot.patch[i++] - get(u + x, v + y));
          const cost = diff / i + 0.18 * Math.hypot(x, y);
          if (cost < best) {
            best = cost;
            bx = x;
            by = y;
          }
        }
      if (best < 23) {
        b.x = bound(b.x + (bx * b.w) / 32, 0, 1 - b.w);
        b.y = bound(b.y + (by * b.h) / 32, 0, 1 - b.h);
      } else {
        slot.patch = null;
        return;
      }
    }
    const next = [];
    const ox = Math.round(((b.x - origX || 0) * 32) / b.w);
    const oy = Math.round(((b.y - origY || 0) * 32) / b.h);
    for (let v = 10; v < 38; v += 2)
      for (let u = 10; u < 38; u += 2)
        next.push(get(u + bound(ox, -7, 7), v + bound(oy, -7, 7)));
    slot.patch = next;
  };
}

export function regionFace(video, slot, detector, ctx, attach, paused) {
  const order = [...new Set([slot.method ?? 0, 0, 1, 2, 3, 4])];
  const tries =
    paused || (slot.missing === false && !slot.found)
      ? order
      : [order[0], order[1 + ((slot.retries ?? 0) % (order.length - 1))]];
  for (const method of tries) {
    const face = cropFace(video, slot.box, detector, ctx, attach, method);
    if (face) {
      slot.method = method;
      slot.retries = 0;
      return face;
    }
  }
  slot.retries = (slot.retries ?? 0) + 1;
  return null;
}

export function createPicker(canvas, video, onChange) {
  const $ = (id) => document.getElementById(id);
  const layer = $("faceLayer"),
    buttons = [$("pickA"), $("pickB")],
    labels = [$("boxA"), $("boxB")];
  const slots = [null, null];
  let selecting = -1,
    drag = null,
    manual = false;
  const selected = () => !manual && slots.some(Boolean);
  const refresh = () => {
    const show = selected() || selecting >= 0;
    layer.hidden = !show || (!$("showBoxes").checked && selecting < 0);
    layer.classList.toggle("selecting", selecting >= 0);
    $("boxOptions").hidden = !selected();
    $("swapFaces").disabled = !slots.every(Boolean);
    $("subject").disabled = manual || selected();
    $("subject").hidden = selected();
    $("subjectLabel").hidden = selected();
    $("faceTools").hidden = manual;
    buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === selecting));
      button.classList.toggle("picked", Boolean(slots[i]));
      const element = labels[i],
        slot = slots[i];
      const rect =
        i === selecting && drag
          ? rectangle(drag.start, drag.current)
          : slot?.box;
      element.hidden = !rect;
      if (!rect) return;
      element.classList.toggle("missing", !!slot?.missing && selecting !== i);
      element.firstElementChild.textContent =
        (i ? "B" : "A") + (slot?.missing && selecting !== i ? " · Lost" : "");
      Object.assign(element.style, {
        left: rect.x * 100 + "%",
        top: rect.y * 100 + "%",
        width: rect.w * 100 + "%",
        height: rect.h * 100 + "%",
      });
    });
    $("pickHint").hidden = selecting < 0 && !selected();
    $("pickHint").textContent =
      selecting >= 0
        ? "Drag around the whole face, including the eyes and chin. Esc cancels."
        : slots
            .map(
              (slot, i) =>
                (i ? "B" : "A") +
                " · " +
                (!slot
                  ? "Auto"
                  : slot.missing
                    ? "Searching"
                    : slot.found
                      ? "Tracking"
                      : "Selected"),
            )
            .join("    ");
  };
  function layout() {
    const view = fitVideo(
      canvas.width,
      canvas.height,
      canvas.clientWidth,
      canvas.clientHeight,
    );
    for (const [key, value] of Object.entries(view))
      layer.style[key] = value + "px";
  }
  new ResizeObserver(layout).observe(canvas);
  function cancel() {
    drag = null;
    selecting = -1;
    refresh();
  }
  function clear() {
    slots.fill(null);
    cancel();
  }
  function begin(i) {
    if (selecting === i) {
      cancel();
      return;
    }
    if (video.readyState < 2 || video.seeking) {
      $("notice").textContent = "Open a video or start the camera first.";
      return;
    }
    video.pause();
    $("notice").textContent = "";
    selecting = i;
    drag = null;
    refresh();
    layout();
  }
  function point(e) {
    const r = layer.getBoundingClientRect();
    return [
      bound((e.clientX - r.left) / r.width, 0, 1),
      bound((e.clientY - r.top) / r.height, 0, 1),
    ];
  }
  layer.onpointerdown = (e) => {
    if (selecting < 0 || drag || e.button !== 0) return;
    e.preventDefault();
    layer.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, start: point(e), current: point(e) };
    refresh();
  };
  layer.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag.current = point(e);
    refresh();
  };
  layer.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return;
    const box = rectangle(drag.start, point(e));
    drag = null;
    if (box.w * canvas.width < 28 || box.h * canvas.height < 28) {
      $("notice").textContent =
        "Draw a larger rectangle around the entire face.";
      refresh();
      return;
    }
    slots[selecting] = { box, seed: { ...box }, missing: false, found: false };
    $("showBoxes").checked = true;
    cancel();
    onChange();
  };
  layer.onpointercancel = cancel;
  $("clearFaces").onclick = () => {
    clear();
    onChange();
  };
  $("swapFaces").onclick = () => {
    slots.reverse();
    cancel();
    onChange();
  };
  $("showBoxes").onchange = refresh;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") cancel();
  });
  return {
    selected,
    begin,
    clear,
    cancel,
    layout,
    slots,
    refresh,
    get drawing() {
      return selecting >= 0;
    },
    mode(isManual) {
      manual = isManual;
      cancel();
    },
    rewind() {
      for (const s of slots)
        if (s) {
          s.box = { ...s.seed };
          s.patch = null;
          s.time = null;
        }
      cancel();
    },
  };
}
