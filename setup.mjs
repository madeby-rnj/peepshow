import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const url =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const expected =
  "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff";
const check = (bytes) =>
  createHash("sha256").update(bytes).digest("hex") === expected;
const file = new URL("./face.task", import.meta.url);
try {
  if (!check(await readFile(file)))
    throw Error(
      "Existing face.task does not match expected checksum. Move it aside before retrying.",
    );
} catch (e) {
  if (e.code !== "ENOENT") throw e;
  const response = await fetch(url);
  if (!response.ok) throw Error("Download failed with HTTP " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!check(bytes)) throw Error("Unexpected model checksum");
  await writeFile(file, bytes, { flag: "wx" });
}
console.log("Verified MediaPipe face model.");
