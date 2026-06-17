/**
 * create-icons.js — generates PiEEG extension icons (PNG) using only Node.js built-ins.
 *
 * Run once before loading the extension:
 *   node create-icons.js
 *
 * Outputs: icons/icon16.png  icons/icon48.png  icons/icon128.png
 */

const zlib = require('zlib');
const fs   = require('fs');
const path = require('path');

// PiEEG cyan brand color
const BRAND_R = 0x00;
const BRAND_G = 0xC2;
const BRAND_B = 0xDC;
const BG_R    = 0x0D;
const BG_G    = 0x11;
const BG_B    = 0x17;

// ── CRC-32 ──────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ── PNG chunk builder ────────────────────────────────────────────────────────

function pngChunk(type, data) {
  const lenBuf  = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf  = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

// ── Icon pixel renderer ──────────────────────────────────────────────────────

/**
 * Draw a simple rounded-rect + wave icon at the given size.
 * Returns a flat RGB Uint8Array of (size * size * 3) bytes, row-major.
 */
function renderIcon(size) {
  const pixels = new Uint8Array(size * size * 3);

  const cx = size / 2;
  const cy = size / 2;
  const r  = size * 0.44;  // outer circle radius

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx + 0.5;
      const dy = y - cy + 0.5;
      const dist = Math.sqrt(dx * dx + dy * dy);

      let pr = BG_R, pg = BG_G, pb = BG_B;

      if (dist <= r) {
        // Background fill inside circle: dark navy
        pr = 0x1E; pg = 0x2D; pb = 0x5E;
      }

      // Anti-aliased circle border (2px)
      const borderOuter = r;
      const borderInner = r - size * 0.08;
      if (dist >= borderInner && dist <= borderOuter) {
        const t = (dist - borderInner) / (borderOuter - borderInner);
        pr = Math.round(pr + (BRAND_R - pr) * t);
        pg = Math.round(pg + (BRAND_G - pg) * t);
        pb = Math.round(pb + (BRAND_B - pb) * t);
      }

      // EEG wave — three humps across the middle
      if (dist < borderInner) {
        const nx = (x + 0.5) / size;  // 0..1
        const wave = Math.sin(nx * Math.PI * 3) * 0.12;  // 3 cycles
        const ny  = (y + 0.5) / size - 0.5;              // -0.5..0.5
        const waveY = 0.0 + wave;
        const thickness = size * 0.06;
        const wdist = Math.abs((ny - waveY) * size);
        if (wdist < thickness) {
          const t = 1 - wdist / thickness;
          pr = Math.round(pr + (BRAND_R - pr) * t);
          pg = Math.round(pg + (BRAND_G - pg) * t);
          pb = Math.round(pb + (BRAND_B - pb) * t);
        }
      }

      const idx = (y * size + x) * 3;
      pixels[idx]     = pr;
      pixels[idx + 1] = pg;
      pixels[idx + 2] = pb;
    }
  }
  return pixels;
}

// ── PNG encoder ──────────────────────────────────────────────────────────────

function encodePNG(size, pixels) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8]  = 8;  // bit depth
  ihdr[9]  = 2;  // RGB
  ihdr[10] = 0;  // deflate
  ihdr[11] = 0;  // adaptive filter
  ihdr[12] = 0;  // no interlace

  // Raw scanlines: filter byte (0x00 = None) + RGB per pixel
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.allocUnsafe(1 + size * 3);
    row[0] = 0;
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 3;
      row[1 + x * 3]     = pixels[src];
      row[1 + x * 3 + 1] = pixels[src + 1];
      row[1 + x * 3 + 2] = pixels[src + 2];
    }
    rows.push(row);
  }
  const raw  = Buffer.concat(rows);
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── Main ─────────────────────────────────────────────────────────────────────

const iconsDir = path.join(__dirname, 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

for (const size of [16, 48, 128]) {
  const pixels = renderIcon(size);
  const png    = encodePNG(size, pixels);
  const out    = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(out, png);
  console.log(`  ✓  icons/icon${size}.png  (${png.length} bytes)`);
}

console.log('\nIcons generated. Load the extension in Chrome:');
console.log('  chrome://extensions → Developer mode → Load unpacked → select PiEEG-chrome/');
