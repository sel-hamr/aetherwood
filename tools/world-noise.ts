// Bakes the tiling helper noise of all world shaders into public/world/noise.land (RGBA8, 512 x 512): npx tsx tools/world-noise.ts
import { writeFileSync } from 'node:fs';
import { fbm, hash2, noise2 } from '../src/world/noise';

/** Tiling helper noise: R broad, G fine, B crack distance, A crack cell value. */
function drawNoise(): Uint8Array {
  const n = 512, data = new Uint8Array(n * n * 4), cells = 14;
  const wrapFbm = (x: number, y: number, f: number, seed: number) => { // blend four copies so the edges meet
    const u = x / n, v = y / n, a = fbm(u * f, v * f, 5, seed), b = fbm((u - 1) * f, v * f, 5, seed), c = fbm(u * f, (v - 1) * f, 5, seed), d = fbm((u - 1) * f, (v - 1) * f, 5, seed);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const bend = noise2(x / 21, y / 21, 5) * Math.min(1, Math.min(x, y, n - x, n - y) / 24) * 0.3, u = (x / n) * cells + bend, v = (y / n) * cells - bend; let first = 9, second = 9, value = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = Math.floor(u) + i, cy = Math.floor(v) + j, wx = ((cx % cells) + cells) % cells, wy = ((cy % cells) + cells) % cells;
      const d = Math.hypot(cx + hash2(wx, wy, 1) - u, cy + hash2(wx, wy, 2) - v); if (d < first) { second = first; first = d; value = hash2(wx, wy, 3); } else if (d < second) second = d;
    }
    const o = (y * n + x) * 4;
    data[o] = 127.5 + 200 * wrapFbm(x, y, 5, 301); data[o + 1] = 127.5 + 200 * wrapFbm(x, y, 21, 311); data[o + 2] = Math.min(255, (second - first) * 400); data[o + 3] = value * 255;
  }
  return data;
}

writeFileSync('public/world/noise.land', drawNoise());
