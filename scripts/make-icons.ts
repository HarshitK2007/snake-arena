/**
 * Generates the PWA icons (PNG) without any external dependency.
 * Run: bun run scripts/make-icons.ts
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type RGBA = [number, number, number, number];

const BG: RGBA = [11, 18, 32, 255];
const BOARD: RGBA = [15, 30, 53, 255];

interface Circle {
  x: number;
  y: number;
  r: number;
  c: RGBA;
}

function mix(a: RGBA, b: RGBA, t: number): RGBA {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
    255,
  ];
}

/** Snake path in normalized coordinates (0..1), tail -> head. */
const PATH: [number, number][] = [
  [0.2, 0.74],
  [0.28, 0.66],
  [0.36, 0.56],
  [0.46, 0.5],
  [0.56, 0.54],
  [0.64, 0.48],
  [0.68, 0.38],
];

const TAIL: RGBA = [22, 163, 74, 255];
const HEAD: RGBA = [134, 239, 172, 255];

function buildShapes(maskable: boolean): { circles: Circle[]; bgR: number } {
  const scale = maskable ? 0.8 : 1;
  const off = maskable ? 0.1 : 0;
  const circles: Circle[] = [];
  const n = PATH.length;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const [x, y] = PATH[i];
    const r = 0.075 - t * 0.008;
    circles.push({
      x: off + (x * scale + (maskable ? 0.02 : 0)),
      y: off + (y * scale - (maskable ? 0.0 : 0)),
      r: r * scale,
      c: mix(TAIL, HEAD, t),
    });
  }
  // Extra in-between circles for a smooth body.
  for (let i = 0; i < n - 1; i++) {
    for (const f of [0.33, 0.66]) {
      const x = PATH[i][0] + (PATH[i + 1][0] - PATH[i][0]) * f;
      const y = PATH[i][1] + (PATH[i + 1][1] - PATH[i][1]) * f;
      const t = (i + f) / (n - 1);
      const r = 0.074 - t * 0.008;
      circles.push({
        x: off + x * scale + (maskable ? 0.02 : 0),
        y: off + y * scale,
        r: r * scale,
        c: mix(TAIL, HEAD, t),
      });
    }
  }
  // Head (larger) at the last path point.
  const hx = off + PATH[n - 1][0] * scale + (maskable ? 0.02 : 0);
  const hy = off + PATH[n - 1][1] * scale;
  circles.push({ x: hx, y: hy, r: 0.105 * scale, c: HEAD });
  // Eyes.
  circles.push({ x: hx + 0.038 * scale, y: hy - 0.045 * scale, r: 0.03 * scale, c: [255, 255, 255, 255] });
  circles.push({ x: hx + 0.038 * scale, y: hy + 0.045 * scale, r: 0.03 * scale, c: [255, 255, 255, 255] });
  circles.push({ x: hx + 0.052 * scale, y: hy - 0.045 * scale, r: 0.015 * scale, c: [11, 18, 32, 255] });
  circles.push({ x: hx + 0.052 * scale, y: hy + 0.045 * scale, r: 0.015 * scale, c: [11, 18, 32, 255] });
  return { circles, bgR: maskable ? 0 : 0.21 };
}

function insideRoundedRect(u: number, v: number, r: number): boolean {
  if (r <= 0) return true;
  const cx = Math.min(Math.max(u, r), 1 - r);
  const cy = Math.min(Math.max(v, r), 1 - r);
  const dx = u - cx;
  const dy = v - cy;
  return dx * dx + dy * dy <= r * r;
}

function render(size: number, maskable: boolean): Uint8Array {
  const { circles, bgR } = buildShapes(maskable);
  const data = new Uint8Array(size * size * 4);
  const SS = 3; // supersampling
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (px + (sx + 0.5) / SS) / size;
          const v = (py + (sy + 0.5) / SS) / size;
          if (!maskable && !insideRoundedRect(u, v, bgR)) continue; // transparent corner
          let col: RGBA = maskable ? BOARD : BG;
          for (const c of circles) {
            const dx = u - c.x;
            const dy = v - c.y;
            if (dx * dx + dy * dy <= c.r * c.r) col = c.c;
          }
          r += col[0];
          g += col[1];
          b += col[2];
          a += col[3];
        }
      }
      const total = SS * SS;
      const idx = (py * size + px) * 4;
      const count = a / 255;
      data[idx] = count > 0 ? Math.round(r / count) : 0;
      data[idx + 1] = count > 0 ? Math.round(g / count) : 0;
      data[idx + 2] = count > 0 ? Math.round(b / count) : 0;
      data[idx + 3] = Math.round(a / total);
    }
  }
  return data;
}

// --- Minimal PNG encoder ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, payload.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  view.setUint32(8 + payload.length, crc32(out.subarray(4, 8 + payload.length)));
  return out;
}

function encodePng(size: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, size);
  dv.setUint32(4, size);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 9 }))), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

const outDir = resolve(process.cwd(), 'public', 'icons');
mkdirSync(outDir, { recursive: true });
const outputs: [string, number, boolean][] = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
];
for (const [name, size, maskable] of outputs) {
  const png = encodePng(size, render(size, maskable));
  writeFileSync(resolve(outDir, name), png);
  console.log(`wrote public/icons/${name} (${png.length} bytes)`);
}
