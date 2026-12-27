/** Deterministic noise shared by the terrain bake and the layout. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Gradient noise, about -1..1. */
export function noise2(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const corner = (cx: number, cy: number) => {
    const a = hash2(xi + cx, yi + cy, seed) * Math.PI * 2;
    return Math.cos(a) * (fx - cx) + Math.sin(a) * (fy - cy);
  };
  const top = corner(0, 0) * (1 - u) + corner(1, 0) * u, bottom = corner(0, 1) * (1 - u) + corner(1, 1) * u;
  return (top * (1 - v) + bottom * v) * 1.5;
}

export function fbm(x: number, y: number, octaves: number, seed = 0, gain = 0.5): number {
  let sum = 0, amp = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x, y, seed + i) * amp; total += amp; amp *= gain;
    const t = x * 1.62 - y * 1.21; y = x * 1.21 + y * 1.62; x = t;
  }
  return sum / total;
}

/** Sharp crests, 0..1. */
export function ridged(x: number, y: number, octaves: number, seed = 0): number {
  let sum = 0, amp = 0.5, weight = 1;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(noise2(x, y, seed + i)); n *= n * weight; weight = Math.min(1, n * 1.6);
    sum += n * amp; amp *= 0.5;
    const t = x * 1.62 - y * 1.21; y = x * 1.21 + y * 1.62; x = t;
  }
  return sum;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Small seeded generator for placement. */
export function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
