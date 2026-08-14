// Generates icon PNGs (512..16) with a pure-Node rasterizer + PNG encoder.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = new URL('.', import.meta.url).pathname;

// ── tiny PNG encoder (RGBA8) ────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // bit depth 8, color type RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── SDF helpers ─────────────────────────────────────────────────────────────
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
// Signed distance to a rounded-rect centered at (cx,cy) half-size (hx,hy), radius r.
function sdRoundRect(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}
function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}
function coverage(d, aa = 1.0) {
  return clamp(0.5 - d / aa, 0, 1);
}

// ── icon drawing (unit space 0..1, aspect square) ───────────────────────────
function drawIcon(size) {
  const px = new Float64Array(size * size);
  const py = new Float64Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    px[y * size + x] = (x + 0.5) / size;
    py[y * size + x] = (y + 0.5) / size;
  }
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.5 / size;
  const c = 0.5; // center
  const hx = 0.5, hy = 0.5, rr = 0.227; // background rounded rect
  const bgGrad = (x, y) => {
    const t = clamp((x + y) / 2, 0, 1);
    return [lerp(0x5b, 0x2f, t), lerp(0x8c, 0x5f, t), lerp(0xff, 0xd9, t)];
  };
  // white bubble: rounded rect
  const bhx = 0.32, bhy = 0.24, br = 0.10;
  const bcy = 0.5;
  // dots
  const dots = [0.385, 0.5, 0.615];
  const dr = 0.032;
  for (let i = 0; i < size * size; i++) {
    const x = px[i], y = py[i];
    // background
    const dbg = sdRoundRect(x, y, c, c, hx, hy, rr);
    const bgCov = coverage(dbg, aa);
    // bubble
    const db = sdRoundRect(x, y, c, bcy, bhx, bhy, br);
    const bCov = coverage(db, aa) * bgCov;
    // dots (blue, over white)
    let dotCov = 0;
    for (const dx of dots) {
      dotCov = Math.max(dotCov, coverage(sdCircle(x, y, dx, bcy, dr), aa));
    }
    dotCov = Math.min(dotCov, bCov);
    const [br_, bg_, bb_] = bgGrad(x, y);
    let r = 0, g = 0, b = 0, a = 0;
    // background layer
    if (bgCov > 0) { r = br_; g = bg_; b = bb_; a = bgCov; }
    // white bubble over
    if (bCov > 0) {
      r = lerp(r, 255, bCov);
      g = lerp(g, 255, bCov);
      b = lerp(b, 255, bCov);
      a = Math.max(a, bCov);
    }
    // blue dots over
    if (dotCov > 0) {
      r = lerp(r, 0x3d, dotCov);
      g = lerp(g, 0x7e, dotCov);
      b = lerp(b, 0xff, dotCov);
      a = Math.max(a, dotCov);
    }
    const o = i * 4;
    rgba[o] = Math.round(clamp(r, 0, 255));
    rgba[o + 1] = Math.round(clamp(g, 0, 255));
    rgba[o + 2] = Math.round(clamp(b, 0, 255));
    rgba[o + 3] = Math.round(clamp(a * 255, 0, 255));
  }
  return encodePNG(size, size, rgba);
}

for (const size of [512, 256, 128, 64, 48, 32, 16]) {
  writeFileSync(join(OUT, `icon-${size}.png`), drawIcon(size));
}
console.log('generated icon PNGs');
