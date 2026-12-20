const { spawn } = require("node:child_process");

// Rebuild supported post URLs without tracking parameters or user-supplied redirects.
function postUrl(input) {
  if (!URL.canParse(input)) return;
  const url = new URL(input);
  if (url.protocol !== "https:" || url.port || url.username || url.password)
    return;
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.replace(/\/$/, "");
  if (["youtube.com", "m.youtube.com", "youtu.be"].includes(host)) {
    const id =
      host === "youtu.be"
        ? path.slice(1)
        : path === "/watch"
          ? url.searchParams.get("v")
          : path.match(/^\/(?:shorts|embed)\/([\w-]+)$/)?.[1];
    if (id && /^[\w-]{11}$/.test(id))
      return "https://www.youtube.com/watch?v=" + id;
  }
  if (
    ["x.com", "twitter.com", "mobile.twitter.com"].includes(host) &&
    /^\/(?:\w+|i\/web)\/status\/\d+(?:\/video\/\d+)?$/.test(path)
  )
    return "https://x.com" + path;
  if (host === "instagram.com" && /^\/(?:reel|reels|p|tv)\/[\w-]+$/.test(path))
    return (
      "https://www.instagram.com" + path.replace("/reels/", "/reel/") + "/"
    );
  if (host === "tiktok.com" && /^\/@[\w.]+\/video\/\d+$/.test(path))
    return "https://www.tiktok.com" + path;
  if (
    ["vm.tiktok.com", "vt.tiktok.com", "tiktok.com"].includes(host) &&
    (host === "tiktok.com" ? /^\/t\/[\w-]+$/ : /^\/[\w-]+$/).test(path)
  )
    return url.origin + path + "/";
  if (["facebook.com", "m.facebook.com"].includes(host)) {
    if (/^\/share\/[rv]\/[\w-]+$/.test(path))
      return "https://www.facebook.com" + path + "/";
    if (/^\/(?:reel|[\w.]+\/videos)\/\d+$/.test(path))
      return "https://www.facebook.com" + path;
    const id = url.searchParams.get("v");
    if (path === "/watch" && /^\d+$/.test(id))
      return "https://www.facebook.com/watch/?v=" + id;
  }
  if (
    host === "reddit.com" &&
    /^\/r\/\w+\/comments\/\w+(?:\/[\w-]+)?$/.test(path)
  )
    return "https://www.reddit.com" + path + "/";
  if (host === "vimeo.com" && /^\/\d+$/.test(path))
    return "https://vimeo.com" + path;
  if (host === "clips.twitch.tv" && /^\/[\w-]+$/.test(path))
    return "https://clips.twitch.tv" + path;
  if (host === "twitch.tv" && /^\/\w+\/clip\/[\w-]+$/.test(path))
    return "https://www.twitch.tv" + path;
  if (host === "pinterest.com" && /^\/pin\/\d+$/.test(path))
    return "https://www.pinterest.com" + path + "/";
  if (host === "bsky.app" && /^\/profile\/[\w.-]+\/post\/\w+$/.test(path))
    return "https://bsky.app" + path;
  if (host === "dailymotion.com" && /^\/video\/[a-z0-9]+$/i.test(path))
    return "https://www.dailymotion.com" + path;
}

const limit = 100 * 1024 * 1024;
const path = require("node:path");
const fs = require("node:fs");
const win = process.platform === "win32";
const env = path.join(
  __dirname,
  ".venv",
  "runtime",
  win ? "Scripts/python.exe" : "bin/python",
);
const python = fs.existsSync(env) ? env : win ? "python" : "python3";
const setup = "Install Python and yt-dlp for link imports. See the README.";
const flags = [
  "-I",
  "-m",
  "yt_dlp",
  "--ignore-config",
  "--no-plugin-dirs",
  "--no-playlist",
  "--playlist-items",
  "1",
  "--no-cache-dir",
  "--no-progress",
  "--socket-timeout",
  "12",
  "--retries",
  "1",
  "--extractor-retries",
  "1",
  "--match-filter",
  "!is_live & duration <=? 600",
];

function run(args, signal, maxBytes, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, { windowsHide: true, signal });
    let bytes = 0,
      diagnostic = "",
      error;
    const chunks = [];
    child.on("error", (e) => {
      error =
        e.name === "AbortError" ? "Request cancelled or timed out." : setup;
    });
    child.stdin.on("error", () => {
      child.kill();
    });
    child.stdin.end(input);
    child.stderr.on("data", (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-2048);
    });
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        error = "Choose a shorter clip or a smaller quality.";
        child.kill();
      } else chunks.push(chunk);
    });
    child.on("close", (code) => {
      if (/No module named yt_dlp|Python was not found/i.test(diagnostic))
        error = setup;
      if (error || code !== 0 || !bytes)
        reject(
          new Error(
            error ||
              (input
                ? "Server tracking failed. Try browser tracking."
                : "No compatible public MP4 was available. Try a different link."),
          ),
        );
      else resolve(Buffer.concat(chunks));
    });
  });
}

function qualities(raw) {
  const info = JSON.parse(raw);
  const item = info.entries?.[0] || info;
  const options = new Map();
  for (const f of item.formats || []) {
    if (
      f.protocol !== "https" ||
      f.ext !== "mp4" ||
      f.vcodec === "none" ||
      f.has_drm ||
      !Number.isInteger(f.height) ||
      !Number.isInteger(f.width) ||
      f.height > 1920 ||
      f.width > 1920 ||
      f.filesize > limit ||
      !/^[\w.-]{1,80}$/.test(f.format_id)
    )
      continue;
    const option = {
      id: f.format_id,
      width: f.width,
      height: f.height,
      bytes: f.filesize || f.filesize_approx || 0,
      estimated: !f.filesize,
      silent: f.acodec === "none",
    };
    if (
      !options.has(f.height) ||
      !option.silent ||
      options.get(f.height).silent
    )
      options.set(f.height, option);
  }
  if (!options.size)
    throw Error("This post has no compatible direct MP4. Try another link.");
  return {
    title: String(item.title || "Video").slice(0, 100),
    duration: item.duration,
    options: [...options.values()].sort((a, b) => b.height - a.height),
  };
}

function createImporter(origin) {
  let active = false;
  const starts = [];
  return async function importVideo(req, res) {
    res.setHeader("Cache-Control", "no-store");
    function fail(status, message) {
      if (!res.destroyed)
        res
          .writeHead(status, { "Content-Type": "text/plain; charset=utf-8" })
          .end(message);
    }
    if (req.method !== "POST") return fail(405, "Use POST.");
    if (
      req.headers.origin !== (origin || "http://" + req.headers.host) ||
      req.headers["x-peepshow-import"] !== "1"
    )
      return fail(403, "Use the PeepShow page.");
    const size = Number(req.headers["content-length"]);
    if (!(size > 0 && size <= 2048))
      return fail(413, "Use a shorter post link.");
    let input = "";
    try {
      req.setEncoding("utf8");
      for await (const chunk of req) input += chunk;
    } catch {
      return fail(400, "Request interrupted.");
    }
    const link = postUrl(input.trim());
    if (!link)
      return fail(
        400,
        "Paste the full HTTPS link to a supported public video post.",
      );
    const format = req.headers["x-video-format"];
    if (format && !/^[\w.-]{1,80}$/.test(format))
      return fail(400, "Invalid quality.");
    const now = Date.now();
    while (starts.length && starts[0] <= now - 60000) starts.shift();
    if (active || starts.length >= 6)
      return fail(429, "The worker is busy. Try again shortly.");
    if (res.destroyed) return;
    starts.push(now);
    active = true;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 120000);
    res.once("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      if (req.url === "/api/qualities") {
        const raw = await run(
          [...flags, "-J", "--", link],
          signal,
          8 * 1024 * 1024,
        );
        const result = qualities(raw);
        result.worker = fs.existsSync(env);
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(result));
        return;
      }
      const filter =
        "[ext=mp4][protocol=https][height<=?1920][width<=?1920][filesize<=?100M]" +
        (format ? "[format_id=" + format + "]" : "");
      const video = await run(
        [
          ...flags,
          "--no-part",
          "--fixup",
          "never",
          "--max-filesize",
          String(limit),
          ...(format ? [] : ["-S", "res:720"]),
          ...(new URL(link).hostname === "www.youtube.com" ? ["--check-formats"] : []),
          "-f",
          "b" + filter + "/bv" + filter,
          "-o",
          "-",
          "--",
          link,
        ],
        signal,
        limit,
      );
      if (video.toString("ascii", 4, 8) !== "ftyp")
        return fail(422, "The post did not return a playable MP4.");
      let track;
      if (req.headers["x-face-track"] === "1") {
        clearTimeout(timer);
        const analysisTimer = setTimeout(() => controller.abort(), 600000);
        try {
          track = await run(
            ["-I", path.join(__dirname, "track.py")],
            signal,
            48 * 1024 * 1024,
            video,
          );
        } finally {
          clearTimeout(analysisTimer);
        }
      }
      if (res.destroyed) return;
      res.writeHead(200, {
        "Content-Type": track ? "application/octet-stream" : "video/mp4",
        "X-Track-Bytes": track?.length || 0,
        "Content-Length": video.length + (track?.length || 0),
      });
      if (track) res.write(track);
      res.end(video);
    } catch (e) {
      fail(
        422,
        e instanceof SyntaxError ? "Unable to read video details." : e.message,
      );
    } finally {
      clearTimeout(timer);
      active = false;
    }
  };
}
module.exports = { createImporter, postUrl, qualities };
