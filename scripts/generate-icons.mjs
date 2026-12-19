import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";

const outDir = path.join("src-tauri", "icons");
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const idx = y * (size * 4 + 1) + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const ax = Math.abs(dx) / (size * 0.48);
      const ay = Math.abs(dy) / (size * 0.48);
      const corner = Math.max(ax - 0.56, 0) ** 2 + Math.max(ay - 0.56, 0) ** 2;
      if (ax > 1 || ay > 1 || corner > 0.44 ** 2) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }
      const t = y / size;
      let r = Math.round(208 - t * 32);
      let g = Math.round(44 - t * 10);
      let b = Math.round(48 - t * 10);

      let isWhite = false;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const px = cx + Math.cos(a) * (size * 0.285);
        const py = cy + Math.sin(a) * (size * 0.285);
        if (Math.hypot(x - px, y - py) <= size * 0.068) isWhite = true;
      }
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        const px = cx + Math.cos(a) * (size * 0.165);
        const py = cy + Math.sin(a) * (size * 0.165);
        if (Math.hypot(x - px, y - py) <= size * 0.036) isWhite = true;
      }

      if (isWhite) {
        r = 255;
        g = 255;
        b = 255;
      }
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const p32 = makePng(32);
const p128 = makePng(128);
const p256 = makePng(256);
fs.writeFileSync(path.join(outDir, "32x32.png"), p32);
fs.writeFileSync(path.join(outDir, "128x128.png"), p128);
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), p256);
fs.writeFileSync(path.join(outDir, "icon.png"), p256);

const entries = [
  { size: 32, data: p32 },
  { size: 128, data: p128 },
  { size: 256, data: p256 },
];
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(entries.length, 4);
let offset = 6 + entries.length * 16;
const dir = [];
for (const e of entries) {
  const b = Buffer.alloc(16);
  b[0] = e.size >= 256 ? 0 : e.size;
  b[1] = e.size >= 256 ? 0 : e.size;
  b.writeUInt16LE(1, 4);
  b.writeUInt16LE(32, 6);
  b.writeUInt32LE(e.data.length, 8);
  b.writeUInt32LE(offset, 12);
  dir.push(b);
  offset += e.data.length;
}
fs.writeFileSync(
  path.join(outDir, "icon.ico"),
  Buffer.concat([header, ...dir, ...entries.map((e) => e.data)])
);
console.log("Icons generated successfully in", outDir);
