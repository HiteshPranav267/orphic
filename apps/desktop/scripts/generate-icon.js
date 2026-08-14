// Generates a self-contained multi-resolution Windows .ico for the app,
// using only Node builtins (zlib for PNG compression) — no image deps.
// Design: rounded purple square with a white ring, matching the in-app
// brand mark, so the packaged exe doesn't ship the generic Electron icon.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const BG = [124, 77, 255]; // #7c4dff, matches --primary-strong in the app
const RING = [255, 255, 255];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function renderRGBA(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const cornerRadius = size * 0.2;

  function insideRoundedSquare(x, y) {
    const px = Math.min(x, size - 1 - x);
    const py = Math.min(y, size - 1 - y);
    if (px >= cornerRadius || py >= cornerRadius) return true;
    const dx = cornerRadius - px;
    const dy = cornerRadius - py;
    return dx * dx + dy * dy <= cornerRadius * cornerRadius;
  }

  const outerR = size * 0.32;
  const innerR = size * 0.18;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (!insideRoundedSquare(x, y)) {
        pixels[idx + 3] = 0; // transparent outside the rounded square
        continue;
      }
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      const useRing = d <= outerR && d >= innerR;
      const [r, g, b] = useRing ? RING : BG;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }
  return pixels;
}

function encodePNG(size) {
  const pixels = renderRGBA(size);
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter type 0 (none) per scanline
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildIco(sizes, outPath) {
  const images = sizes.map(encodePNG);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(sizes.length, 4);

  let offset = 6 + 16 * sizes.length;
  const entries = [];
  for (let i = 0; i < sizes.length; i++) {
    const size = sizes[i];
    const img = images[i];
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32BE ? null : null;
    entry.writeUInt32LE(img.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += img.length;
    entries.push(entry);
  }

  fs.writeFileSync(outPath, Buffer.concat([header, ...entries, ...images]));
}

const outDir = path.join(__dirname, "..", "renderer");
fs.mkdirSync(outDir, { recursive: true });
buildIco([16, 32, 48, 64, 128, 256], path.join(outDir, "icon.ico"));
console.log("Wrote", path.join(outDir, "icon.ico"));

// Single high-res PNG, used as-is on Linux (BrowserWindow/AppImage icon) and
// as the source electron-builder auto-converts to .icns for macOS.
const pngPath = path.join(outDir, "icon.png");
fs.writeFileSync(pngPath, encodePNG(1024));
console.log("Wrote", pngPath);
