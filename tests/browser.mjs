import { chromium } from "playwright";
import { existsSync, readFileSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createServer } from "../server.js";

const server = createServer().listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = "http://127.0.0.1:" + server.address().port;
  // Exercise the complete UI with external HTTP requests blocked, including
  // requests injected by host software. Record any attempted origins.
  const external = new Set();
  await page.route(/^https?:/, (route) => {
    const origin = new URL(route.request().url()).origin;
    if (origin === url) return route.continue();
    external.add(origin);
    return route.abort();
  });
  await page.goto(url);
  await page.waitForFunction(
    () => document.querySelector("#status").textContent !== "Loading tracker…",
  );
  await page.evaluate(() => document.fonts.ready);
  const logo = page.locator("header strong img");
  await logo.evaluate((img) => img.decode());
  assert.equal(
    await logo.getAttribute("src"),
    await page.locator('link[rel="icon"]').getAttribute("href"),
  );
  for (const [width, height] of [
    [320, 640],
    [375, 812],
    [430, 932],
    [768, 1024],
    [844, 390],
    [1024, 768],
    [1440, 900],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    assert.ok(await logo.isVisible(), "Missing logo at " + width);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + width,
    );
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.click("#guideBtn");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#guide"), false);
  const waitForStatus = (label) =>
    page.waitForFunction(
      (label) => document.querySelector("#status").textContent === label,
      label,
      { timeout: 10000 },
    );
  async function boxFace(id, x1, y1, x2, y2) {
    await page.click("#pick" + id);
    const rect = await page.locator("#faceLayer").boundingBox();
    assert.ok(rect);
    await page.mouse.move(rect.x + x1 * rect.width, rect.y + y1 * rect.height);
    await page.mouse.down();
    await page.mouse.move(rect.x + x2 * rect.width, rect.y + y2 * rect.height, {
      steps: 4,
    });
    await page.mouse.up();
    assert.ok(
      await page.evaluate(() => document.querySelector("video").paused),
    );
    return rect;
  }
  if (existsSync("sample.mp4")) {
    await page.waitForFunction(
      () => document.querySelector("#count").textContent === "1 face",
    );
    await page.waitForFunction(() =>
      document.querySelector("#readout").textContent.includes("Pitch"),
    );
    assert.equal(await page.inputValue("#mode"), "interview");
    await boxFace("A", 0.36, 0.09, 0.63, 0.68);
    await page.waitForFunction(
      () =>
        document
          .querySelector("#pickHint")
          .textContent.includes("A \u00b7 Tracking"),
      null,
      { timeout: 4000 },
    );
    await page.click("#play");
    await page.waitForTimeout(200);
    assert.equal(await page.isVisible("#boxA"), true);
    await page.click("#play");
    await page.click("#clearFaces");
    await page.click("#play");
    // Recording duration varies with machine speed. Use the same clear frame
    // for each ray check so that a blink during playback cannot affect it.
    await page.locator("video").evaluate(async (video) => {
      video.pause();
      const ready = new Promise((resolve) =>
        video.addEventListener("seeked", resolve, { once: true }),
      );
      video.currentTime = video.duration > 6.5 ? 6.5 : 0;
      await ready;
    });
    await page.locator("#interviewSettings summary").click();
    await page.fill("#spacing", "1.2");
    await page.click("#reset");
    assert.equal(+(await page.inputValue("#spacing")), 0.76);
    await page.locator("#stylePanel summary").click();
    await page.locator("#autoTone").uncheck();
    await page.locator("#chart").uncheck();
    await page.locator("#hud").uncheck();
    await page.locator("#markers").check();
    await page.click("#reset");
    assert.equal(await page.isChecked("#autoTone"), true);
    assert.equal(await page.isChecked("#chart"), true);
    assert.equal(await page.isChecked("#hud"), true);
    assert.equal(await page.isChecked("#markers"), false);
    await page.selectOption("#mode", "ray");
    await waitForStatus("Live ray · estimated direction");
    assert.ok(
      await page.locator("#screenView").evaluate((el) => {
        const data = el
          .getContext("2d")
          .getImageData(0, 0, el.width, el.height).data;
        let red = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i] > 215 && data[i + 1] < 95 && data[i + 2] < 70) red++;
        return red > 100;
      }),
    );
    await page.selectOption("#mode", "hit");
    await waitForStatus("Waiting for second face");
    await page.selectOption("#mode", "gaze");
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const video = document.querySelector("video");
          video.addEventListener("seeked", resolve, { once: true });
          video.currentTime = 0;
        }),
    );
    await page.click("#calibrate");
    await page.waitForFunction(
      () =>
        document
          .querySelector("#calibrate")
          .textContent.startsWith("Recalibrate"),
      null,
      { timeout: 8000 },
    );
    await page.click("#play");
    console.log(
      "Sample detection, missing second face and neutral calibration passed",
    );
  } else {
    await page.waitForSelector("#empty");
  }
  // Use a generated blank portrait clip to test letterboxing without shipping faces.
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 360;
    canvas.height = 640;
    const ctx = canvas.getContext("2d"),
      stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = i % 2 ? "#222" : "#212121";
      ctx.fillRect(0, 0, 360, 640);
      await new Promise((r) => setTimeout(r, 70));
    }
    recorder.stop();
    await done;
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  await page.setInputFiles("#file", {
    name: "test.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(bytes),
  });
  await waitForStatus("Looking for a face");
  const rect = await boxFace("A", 0.9, 0.4, 0.6, 0.1);
  assert.ok(Math.abs(rect.width / rect.height - 360 / 640) < 0.01);
  const a = await page.locator("#boxA").boundingBox();
  assert.ok(Math.abs(a.x - (rect.x + 0.6 * rect.width)) < 2);
  await boxFace("B", 0.1, 0.6, 0.4, 0.9);
  await page.click("#swapFaces");
  assert.ok((await page.locator("#boxA").boundingBox()).x < a.x);
  await page.uncheck("#showBoxes");
  assert.equal(await page.isVisible("#boxA"), false);
  await page.click("#clearFaces");
  assert.equal(await page.isEnabled("#subject"), true);
  await page.click("#pickA");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#faceLayer"), false);
  console.log(
    "Portrait coordinates, role swap, box visibility, clearing and cancel passed",
  );
  await page.selectOption("#mode", "manual");
  await page.click("#mark");
  const canvas = page.locator("#screenView"),
    box = await canvas.boundingBox();
  await canvas.click({ position: { x: 10, y: 10 } });
  assert.match(await page.innerText("#notice"), /inside/);
  for (const [x, y] of [
    [72, 300],
    [288, 180],
  ]) {
    await canvas.click({
      position: {
        x: box.width / 2 + ((x - 180) * box.height) / 640,
        y: (y * box.height) / 640,
      },
    });
  }
  await waitForStatus("Manual keyframe");
  const [x, y] = (await page.innerText("#readout")).match(/\d+/g).map(Number);
  assert.ok(Math.abs(x - 288) <= 2 && Math.abs(y - 180) <= 2);
  const start = await canvas.evaluate((c) =>
    Array.from(c.getContext("2d").getImageData(70, 298, 5, 5).data).filter(
      (_, i) => i % 4 === 0,
    ),
  );
  assert.ok(Math.max(...start) > 100);
  await page.evaluate(() => {
    window.shares = 0;
    Object.defineProperty(navigator, "canShare", { value: () => true });
    Object.defineProperty(navigator, "share", {
      value: async ({ files }) => {
        if (files[0].type === "image/png") window.shares++;
      },
    });
  });
  const download = page.waitForEvent("download");
  await page.click("#snapshot");
  assert.match((await download).suggestedFilename(), /\.png$/);
  assert.equal(await page.evaluate(() => window.shares), 0);
  await page.click("#share");
  assert.equal(await page.evaluate(() => window.shares), 1);
  await page.click("#dismiss");
  await page.click("#undo");
  await waitForStatus("No manual line at this time");
  await page.locator("video").evaluate(async (video) => {
    video.pause();
    if (video.currentTime === 0) return;
    const seeked = new Promise((resolve) =>
      video.addEventListener("seeked", resolve, { once: true }),
    );
    video.currentTime = 0;
    await seeked;
  });
  const mp4Supported = await page.evaluate(() =>
    ["video/mp4;codecs=avc1", "video/mp4;codecs=avc3", "video/mp4"].some(
      (type) => MediaRecorder.isTypeSupported(type),
    ),
  );
  await page.click("#record");
  if (mp4Supported) {
    await page.waitForFunction(() =>
      document.querySelector("#record").classList.contains("recording"),
    );
    const clip = page.waitForEvent("download", { timeout: 6000 });
    // Let the synthetic clip finish and exercise the automatic save path.
    const recording = await clip;
    assert.match(recording.suggestedFilename(), /^PeepShow-.*\.mp4$/);
    const contents = readFileSync(await recording.path());
    assert.equal(contents.toString("ascii", 4, 8), "ftyp");
    await page.click("#dismiss");
    console.log("MP4 filename and container verified");
  } else {
    assert.match(
      await page.innerText("#notice"),
      /MP4 recording is unavailable/,
    );
  }
  await page.setViewportSize({ width: 375, height: 760 });
  const phone = await page.context().newCDPSession(page);
  await phone.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.selectOption("#mode", "interview");
  const button = page.locator("#pickA");
  await button.scrollIntoViewIfNeeded();
  const bounds = await button.boundingBox();
  await phone.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    ],
  });
  await phone.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  const layer = page.locator("#faceLayer");
  await layer.waitFor({ state: "visible", timeout: 3000 });
  await layer.scrollIntoViewIfNeeded();
  const frame = await layer.boundingBox();
  for (const [type, fraction] of [
    ["touchStart", 0.25],
    ["touchMove", 0.5],
    ["touchMove", 0.75],
    ["touchEnd", null],
  ]) {
    await phone.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        fraction === null
          ? []
          : [
              {
                x: frame.x + frame.width * fraction,
                y: frame.y + frame.height * fraction,
              },
            ],
    });
  }
  await page.waitForSelector("#boxA", { timeout: 3000 });
  const selected = await page.locator("#boxA").boundingBox();
  assert.ok(Math.abs(selected.width - frame.width / 2) <= 2);
  assert.ok(Math.abs(selected.height - frame.height / 2) <= 2);
  console.log("Touch selection on portrait video passed");
  assert.equal(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    true,
  );
  if (external.size)
    console.warn("External origins blocked during test:", [...external]);
  assert.deepEqual(errors, []);
  console.log(
    "Video import, manual endpoints, PNG export, removal and mobile width passed",
  );
} finally {
  await browser?.close();
  server.close();
}
