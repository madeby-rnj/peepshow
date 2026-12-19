const palette = {
  face: ["#ffb452", "#bd590d"],
  body: ["#ffd667", "#a56b0a"],
  free: ["#7ee7ff", "#102f3e"],
};
function line(c, a, b) {
  c.beginPath();
  c.moveTo(...a);
  c.lineTo(...b);
  c.stroke();
}
function circle(c, p, r, fill = false) {
  c.beginPath();
  c.arc(...p, r, 0, Math.PI * 2);
  fill ? c.fill() : c.stroke();
}
function panel(c, w, h) {
  c.fillStyle = "#070d12df";
  c.strokeStyle = "#ffffff33";
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(0, 0, w, h, 10);
  c.fill();
  c.stroke();
}
const signed = (n) => (n >= 0 ? "+" : "") + n.toFixed(1) + "°";
const clock = (t) =>
  Math.floor(t / 60) + ":" + (t % 60).toFixed(2).padStart(5, "0");
export function drawInterview(c, list, ray, time, settings, video, preview) {
  const W = c.canvas.width,
    H = c.canvas.height;
  const scale = Math.min(W / 1300, H / 810, Math.max(W / 1920, 0.54));
  const hudScale = Math.min(W / 820, H / 650, Math.max(scale, 0.67));
  const valid = typeof ray !== "string";
  const [tone, badge] = palette[ray.kind ?? "free"];
  const color = settings.auto ? tone : settings.color;
  const person = list[0];
  if (valid && ray.end) beam(c, person, ray, scale, settings, color);
  if (settings.hud) {
    c.save();
    c.translate(26 * scale, 22 * scale);
    c.scale(hudScale, hudScale);
    panel(c, 444, 60);
    c.fillStyle = "#f4f7fc";
    c.font = "bold 17px Consolas, monospace";
    c.fillText(clock(time), 14, 24);
    c.fillStyle = valid ? badge : "#3c414a";
    c.beginPath();
    c.roundRect(96, 8, 240, 22, 5);
    c.fill();
    c.fillStyle = "#fff";
    c.font = "bold 14px Consolas, monospace";
    c.fillText(valid ? ray.label : "TRACKING PAUSED", 105, 24);
    c.fillStyle = "#b4c4ce";
    c.font = "bold 13px Consolas, monospace";
    c.fillText("ESTIMATE", 360, 24);
    const miss =
      ray.miss == null
        ? ""
        : "  |  to face ~" + Math.round(ray.miss * 100) + " cm";
    c.fillText(
      valid
        ? "YAW " + signed(ray.yaw) + "   PITCH " + signed(ray.pitch) + miss
        : ray,
      14,
      47,
      418,
    );
    c.restore();
  }
  const chartY = H - 238 * scale;
  if (settings.chart) {
    c.save();
    c.translate(26 * scale, chartY);
    c.scale(scale, scale);
    panel(c, 236, 212);
    c.font = "bold 13px Consolas, monospace";
    c.fillStyle = "#bdcbd6";
    c.fillText("TOP-DOWN 3D (X-Z)", 12, 20);
    c.strokeStyle = "#ffffff12";
    for (let y = 38; y < 184; y += 27) line(c, [14, y], [222, y]);
    for (let x = 38; x < 220; x += 40) line(c, [x, 32], [x, 184]);
    const sign = ray.relative ? Math.sign(ray.relative[0]) : 1;
    const start = [
      ray.relative ? 118 - sign * Math.min(43, settings.spacing * 50) : 118,
      62,
    ];
    const target = [
      236 - start[0],
      62 +
        Math.max(-28, Math.min(50, (settings.depth / settings.spacing) * 80)),
    ];
    const dot = (xy, tint, name) => {
      c.fillStyle = tint + "88";
      c.strokeStyle = tint;
      c.lineWidth = 1.3;
      circle(c, xy, 10, true);
      circle(c, xy, 10);
      c.fillStyle = "#e5edfa";
      c.textAlign = "center";
      c.fillText(name, xy[0], xy[1] - 16);
    };
    if (valid) {
      const end =
        ray.kind !== "free"
          ? target
          : [start[0] + ray.dir[0] * 75, start[1] + ray.dir[2] * 85];
      c.strokeStyle = color;
      c.lineWidth = 2;
      line(c, start, end);
      if (ray.relative)
        dot(target, ray.kind === "free" ? "#b493d2" : "#ffa74e", "B");
      dot(start, "#70d4e6", "A");
    }
    c.fillStyle = "#94a2ad";
    c.textAlign = "center";
    c.fillText("▲ CAM", 118, 190);
    c.textAlign = "left";
    c.fillText(
      ray.relative
        ? "spacing " + settings.spacing.toFixed(2) + " m"
        : "relative pose",
      12,
      206,
    );
    c.restore();
  }
  if (!person) return;
  const { irises, face, widths } = person;
  const nose = [face[1].x * W, face[1].y * H];
  const eyes = [
    (irises[0][0] + irises[1][0]) / 2,
    (irises[0][1] + irises[1][1]) / 2,
  ];
  if (settings.markers) {
    c.save();
    c.strokeStyle = color;
    c.fillStyle = "#fff";
    c.lineWidth = scale;
    for (const p of irises) {
      circle(c, p, 5 * scale);
      circle(c, p, 1.8 * scale, true);
    }
    line(c, [nose[0] - 5 * scale, nose[1]], [nose[0] + 5 * scale, nose[1]]);
    line(c, [nose[0], nose[1] - 5 * scale], [nose[0], nose[1] + 5 * scale]);
    c.restore();
  }
  // Crop from the original video, not the overlay or its scaled-down canvas.
  const fw = Math.min(
    W,
    H * 1.54,
    Math.max(...widths) * 5.4 + Math.abs(nose[0] - eyes[0]) * 0.65,
  );
  const center = [
    eyes[0] * 0.75 + nose[0] * 0.25,
    eyes[1] * 0.68 + nose[1] * 0.32,
  ];
  function crop(ctx, w, h) {
    const fh = (fw * h) / w;
    const x = Math.max(0, Math.min(W - fw, center[0] - fw / 2)),
      y = Math.max(0, Math.min(H - fh, center[1] - fh / 2));
    ctx.drawImage(
      video,
      (x * video.videoWidth) / W,
      (y * video.videoHeight) / H,
      (fw * video.videoWidth) / W,
      (fh * video.videoHeight) / H,
      0,
      0,
      w,
      h,
    );
  }
  crop(preview, 480, 164);
  if (settings.inset) {
    c.save();
    c.translate((settings.chart ? 273 : 26) * scale, chartY);
    c.scale(scale, scale);
    crop(c, 332, 212);
    c.strokeStyle = "#ffffffed";
    c.lineWidth = 3;
    c.strokeRect(0, 0, 332, 212);
    c.font = "bold 12px Consolas,monospace";
    c.fillStyle = "white";
    c.shadowColor = "#000";
    c.shadowBlur = 3;
    c.fillText("EYES + NOSE", 9, 18);
    c.restore();
  }
}
function beam(c, person, ray, k, settings, color) {
  const { start, end, kind, edge } = ray;
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const outer =
    kind === "free" && !settings.reach
      ? Math.hypot(edge[0] - start[0], edge[1] - start[1])
      : length;
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  c.save();
  c.strokeStyle = color + "ad";
  c.lineWidth = Math.max(0.6, k);
  const join = [
    start[0] + (end[0] - start[0]) * 0.32,
    start[1] + (end[1] - start[1]) * 0.32,
  ];
  for (const iris of person.irises) {
    line(c, iris, join);
    c.fillStyle = "#fbfbff";
    circle(c, iris, Math.max(1, 2.6 * k), true);
  }
  c.translate(...start);
  c.rotate(angle);
  c.save();
  c.globalAlpha = settings.glow;
  const spread = Math.min(outer * 0.062, 80 * k);
  const grad = c.createLinearGradient(0, 0, outer, 0);
  grad.addColorStop(0, color + "04");
  grad.addColorStop(0.62, color + "27");
  grad.addColorStop(1, color + "00");
  c.fillStyle = grad;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(outer, -spread);
  c.lineTo(outer, spread);
  c.closePath();
  c.fill();
  c.strokeStyle = color;
  c.shadowColor = color;
  c.shadowBlur = 12 * k;
  c.lineWidth = settings.width + 5 * k;
  c.globalAlpha = 0.26 * settings.glow;
  line(c, [0, 0], [length, 0]);
  if (outer > length) {
    const g = c.createLinearGradient(length * 0.7, 0, outer, 0);
    g.addColorStop(0, color + "00");
    g.addColorStop(0.38, color + "bb");
    g.addColorStop(1, color + "10");
    c.strokeStyle = g;
    c.globalAlpha = settings.glow;
    for (const w of [3, 12, 29, 61]) {
      c.lineWidth = w * k;
      c.globalAlpha = (settings.glow * 5) / (w + 6);
      c.shadowBlur = w * k;
      line(c, [length * 0.65, 0], [outer, 0]);
    }
  }
  c.restore();
  c.strokeStyle = color;
  c.shadowColor = color;
  c.shadowBlur = 7 * k * settings.glow;
  c.lineWidth = settings.width;
  line(c, [0, 0], [length, 0]);
  c.strokeStyle = "#fff9de99";
  c.lineWidth = settings.width * 0.32;
  line(c, [0, 0], [length, 0]);
  c.shadowBlur = 0;
  c.strokeStyle = color + "a0";
  c.lineWidth = Math.max(0.6, 1.2 * k);
  if (length > 120 * k) {
    c.beginPath();
    c.ellipse(length * 0.32, 0, 3 * k, length * 0.019, 0, 0, Math.PI * 2);
    c.stroke();
    if (ray.scale) {
      const tick = 0.5 * ray.scale * Math.hypot(ray.dir[0], ray.dir[1]);
      if (tick < length * 0.9 && tick > 60 * k) {
        line(c, [tick, -tick * 0.06], [tick, tick * 0.06]);
        c.save();
        c.translate(tick, tick * 0.06);
        c.rotate(-angle);
        c.fillStyle = "#fffcd3bc";
        c.font = "bold " + 13 * k + "px Consolas,monospace";
        c.fillText("~0.5m", 5 * k, 14 * k);
        c.restore();
      }
    }
  }
  c.restore();
  c.save();
  c.translate(...end);
  c.scale(k, k);
  c.strokeStyle = color;
  c.shadowColor = color;
  c.shadowBlur = settings.glow * 8;
  c.lineWidth = 1.7;
  if (kind === "body") {
    c.lineWidth = 2.2;
    circle(c, [0, 0], 89);
    c.lineWidth = 1;
    circle(c, [0, 0], 45);
  }
  if (kind !== "free") {
    circle(c, [0, 0], 13);
    for (const [x, y] of [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ])
      line(c, [9 * x, 9 * y], [20 * x, 20 * y]);
  } else circle(c, [0, 0], 5);
  c.fillStyle = "white";
  circle(c, [0, 0], kind === "free" ? 2 : 4, true);
  c.restore();
}
