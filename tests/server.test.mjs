import { test, before, after } from "node:test";
import { once } from "node:events";
import { request } from "node:http";
import assert from "node:assert/strict";
import { createServer } from "../server.js";
import { postUrl, qualities } from "../import-video.js";
import { readTrack } from "../track.mjs";

test("quality choices exclude unusable streams and label estimates", () => {
  const option = {
    ext: "mp4",
    protocol: "https",
    width: 1280,
    height: 720,
    format_id: "hd",
  };
  const result = qualities(
    JSON.stringify({
      formats: [
        { ...option, filesize_approx: 3000000 },
        { ...option, format_id: "private", has_drm: true },
        { ...option, format_id: "large", filesize: 200000000 },
        { ...option, format_id: "stream", protocol: "m3u8_native" },
      ],
    }),
  );
  assert.deepEqual(
    result.options.map((f) => f.id),
    ["hd"],
  );
  assert.equal(result.options[0].estimated, true);
});

test("box-only frames preserve face position without generating iris landmarks", () => {
  const buffer = new ArrayBuffer(24);
  const view = new DataView(buffer);
  view.setUint16(6, 1, true);
  [0.25, 0.5, 0.125, 0.25].forEach((value, i) =>
    view.setFloat32(8 + i * 4, value, true),
  );
  const lookup = readTrack(buffer);
  assert.deepEqual(lookup(0), [
    { bounds: { x: 0.25, y: 0.5, w: 0.125, h: 0.25 } },
  ]);
  assert.deepEqual(lookup(0.2), []);
  assert.throws(() => readTrack(buffer.slice(0, 20)));
});

test("track lookup follows timestamps and drops stale faces after seeks", () => {
  const frame = new ArrayBuffer(8 + 20 + 478 * 4 + 8);
  const data = new DataView(frame);
  data.setUint32(4, 1, true);
  data.setInt16(28 + 468 * 4, 8192, true);
  data.setUint32(frame.byteLength - 8, 200, true);
  const lookup = readTrack(frame);
  assert.equal(lookup(0.03)[0][468].x, 0.5);
  assert.deepEqual(lookup(0.15), []);
  assert.deepEqual(lookup(0.2), []);
  assert.equal(lookup(0).length, 1);
  assert.throws(() => readTrack(frame.slice(0, 100)));
});
const server = createServer();
let port;
before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  port = server.address().port;
});
after(() => server.close());
function send(path, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers },
      (res) => {
        let bytes = 0;
        res.on("data", (chunk) => (bytes += chunk.length));
        res.on("end", () =>
          resolve({ status: res.statusCode, bytes, headers: res.headers }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}
test("link imports accept only recognized HTTPS post URLs", () => {
  assert.equal(
    postUrl("https://x.com/user/status/123?s=2"),
    "https://x.com/user/status/123",
  );
  assert.equal(
    postUrl("https://youtu.be/abcdefghijk?t=10"),
    "https://www.youtube.com/watch?v=abcdefghijk",
  );
  for (const bad of [
    "file:///sample.mp4",
    "http://127.0.0.1/",
    "https://x.com.invalid/a/status/1",
    "https://user@x.com/a/status/1",
    "https://x.com:9999/a/status/1",
    "https://youtube.com/redirect?url=https://example.org",
  ])
    assert.equal(postUrl(bad), undefined);
});
test("import requires a same-origin POST and custom header", async () => {
  const origin = "http://127.0.0.1:" + port;
  assert.equal((await send("/api/import")).status, 405);
  assert.equal((await send("/api/import", { origin }, "POST")).status, 403);
  assert.equal(
    (await send("/api/import", { "x-peepshow-import": "1" }, "POST")).status,
    403,
  );
  assert.equal(
    (await send("/api/import", { origin, "x-peepshow-import": "1" }, "POST"))
      .status,
    413,
  );
});
test("local origin only, read-only static files", async () => {
  assert.equal((await send("/", { host: "example.invalid" })).status, 403);
  assert.equal(
    (await send("/", { origin: "https://example.invalid" })).status,
    403,
  );
  assert.equal(
    (await send("/style.css", { "sec-fetch-site": "cross-site" })).status,
    403,
  );
  assert.equal((await send("/", {}, "POST")).status, 405);
});
test("non-public files and directory requests are not served", async () => {
  for (const path of [
    "/.git/config",
    "/package.json",
    "/server.js",
    "/node_modules/",
    "/setup.mjs",
    "/tests/browser.mjs",
    "/PeepShow-source.zip",
    "/../index.html",
    "/%2e%2e/index.html",
  ])
    assert.equal((await send(path)).status, 404, path);
});
test("local pages restrict framing, access to devices and outside resources", async () => {
  const { status, headers } = await send("/");
  assert.equal(status, 200);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["cross-origin-resource-policy"], "same-origin");
  assert.match(headers["permissions-policy"], /microphone=\(\)/);
  assert.match(headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.match(headers["content-security-policy"], /connect-src 'self' blob:/);
});
test("byte requests are bounded and HEAD never sends a body", async () => {
  const head = await send("/index.html", {}, "HEAD");
  assert.equal(head.bytes, 0);
  assert.equal(head.status, 200);
  const r = await send("/index.html", { range: "bytes=2-8" });
  assert.equal(r.status, 206);
  assert.equal(r.bytes, 7);
  assert.equal(
    (await send("/index.html", { range: "bytes=9999999-" })).status,
    416,
  );
});
