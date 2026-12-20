// Track records are variable length. Only expand the active frame into landmarks.
export function readTrack(buffer) {
  const data = new DataView(buffer);
  const offsets = [];
  const faceBytes = 20 + 478 * 4;
  let previous = -1;
  for (let pos = 0; pos < data.byteLength;) {
    const time = data.getUint32(pos, true);
    const count = data.getUint16(pos + 4, true);
    const boxes = data.getUint16(pos + 6, true);
    if (count + boxes > 2 || time <= previous)
      throw Error("Invalid face track");
    offsets.push(pos);
    previous = time;
    pos += 8 + count * faceBytes + boxes * 16;
    if (pos > data.byteLength) throw Error("Incomplete face track");
  }
  if (!offsets.length) throw Error("Empty face track");
  return (seconds) => {
    const time = Math.round(seconds * 1000);
    let lo = 0,
      hi = offsets.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (data.getUint32(offsets[mid], true) <= time) lo = mid + 1;
      else hi = mid;
    }
    if (!lo) return [];
    const pos = offsets[lo - 1];
    if (time - data.getUint32(pos, true) > 100) return [];
    const faces = [];
    const count = data.getUint16(pos + 4, true);
    for (let i = 0; i < count; i++) {
      const start = pos + 8 + faceBytes * i;
      const face = Array.from({ length: 478 }, (_, j) => ({
        x: data.getInt16(start + 20 + j * 4, true) / 16384,
        y: data.getInt16(start + 22 + j * 4, true) / 16384,
      }));
      face.forward = [
        data.getFloat32(start, true),
        data.getFloat32(start + 4, true),
      ];
      face.depthAxis = data.getFloat32(start + 8, true);
      face.roll = Math.atan2(
        data.getFloat32(start + 12, true),
        data.getFloat32(start + 16, true),
      );
      faces.push(face);
    }
    for (let i = 0; i < data.getUint16(pos + 6, true); i++) {
      const start = pos + 8 + count * faceBytes + i * 16;
      faces.push({
        bounds: {
          x: data.getFloat32(start, true),
          y: data.getFloat32(start + 4, true),
          w: data.getFloat32(start + 8, true),
          h: data.getFloat32(start + 12, true),
        },
      });
    }
    return faces;
  };
}
