import { test, before, after } from "node:test";
import { once } from "node:events";
import { request } from "node:http";
import assert from "node:assert/strict";
import { createServer } from "../server.js";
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
test("local origin only, read-only methods", async () => {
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
