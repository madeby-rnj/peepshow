const http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path");
const types = {
  woff2: "font/woff2",
  svg: "image/svg+xml",
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  wasm: "application/wasm",
  mp4: "video/mp4",
};
const allowed = new Set([
  "index.html",
  "style.css",
  "app.js",
  "mark.svg",
  "node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  "face.task",
  "sample.mp4",
  "node_modules/lucide/dist/umd/lucide.min.js",
  "node_modules/@mediapipe/tasks-vision/vision_bundle.mjs",
]);
const wasm =
  /^node_modules\/@mediapipe\/tasks-vision\/wasm\/vision_wasm_(nosimd_)?internal\.(js|wasm)$/;
function createServer(origin) {
  if (
    origin &&
    (!origin.startsWith("https://") || new URL(origin).origin !== origin)
  )
    throw Error("Set PEEPSHOW_ORIGIN to the exact HTTPS origin.");
  const importVideo = require("./import-video.js").createImporter(origin);
  return http.createServer((req, res) => {
    const hosts = ["127.0.0.1", "localhost"].map(
      (name) => name + ":" + req.socket.localPort,
    );
    if (
      !(origin
        ? req.headers.host === new URL(origin).host
        : hosts.includes(req.headers.host)) ||
      (req.headers.origin &&
        (origin
          ? req.headers.origin !== origin
          : !hosts.includes(req.headers.origin.replace(/^http:\/\//, "")))) ||
      (req.headers["sec-fetch-site"] === "cross-site" &&
        req.headers["sec-fetch-mode"] !== "navigate")
    )
      return res.writeHead(403).end();
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(), geolocation=(), payment=()",
    );
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    if (req.url === "/api/import" || req.url === "/api/qualities")
      return importVideo(req, res);
    if (req.method !== "GET" && req.method !== "HEAD")
      return res.writeHead(405).end();
    const file = req.url.split("?")[0].slice(1) || "index.html";
    if (origin && file === "sample.mp4") return res.writeHead(404).end();
    if (!allowed.has(file) && !wasm.test(file)) return res.writeHead(404).end();
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    const src = path.join(__dirname, file);
    let size;
    try {
      const info = fs.lstatSync(src);
      if (
        info.isFile() &&
        fs.realpathSync(src).startsWith(fs.realpathSync(__dirname) + path.sep)
      )
        size = info.size;
    } catch {
      return res.writeHead(404).end();
    }
    if (!size) return res.writeHead(404).end();
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    const start = range ? +range[1] : 0,
      end = range?.[2] ? Math.min(size - 1, +range[2]) : size - 1;
    if (start > end)
      return res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
    if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.writeHead(range ? 206 : 200, {
      "Cache-Control": "no-cache",
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      "Content-Type":
        types[file.split(".").pop()] || "application/octet-stream",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(src, { start, end })
      .on("error", () => res.destroy())
      .pipe(res);
  });
}
module.exports = { createServer };
if (require.main === module) {
  if (!fs.existsSync(path.join(__dirname, "face.task"))) {
    console.error("Run npm run setup to install the face model.");
    process.exit(1);
  }
  createServer(process.env.PEEPSHOW_ORIGIN)
    .on("error", (e) => {
      if (e.code !== "EADDRINUSE") throw e;
      console.log("Port 4784 is in use. Check http://127.0.0.1:4784");
    })
    .listen(4784, "127.0.0.1", () => console.log("Open http://127.0.0.1:4784"));
}
