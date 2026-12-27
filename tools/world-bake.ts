// Bakes the terrain into public/world: npx tsx tools/world-bake.ts
//   height.land  Uint16 2048 x 2048, 2 m cells      far.land  Uint16 1024 x 1024, 16 m cells
//   shade.land   Uint16 1024 x 1024, height below which the ground blocks the sun
//   surface.land RGBA8 1024 x 1024: open sky, water flow, ruggedness, height above the smoothed ground
//   region.land  RGBA8 256 x 256: coast, tree, summit, crimson
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { Course } from '../src/shared/course';
import { TOWER_SEAT, TREE_SEAT } from '../src/world/layout';
import { FAR, NEAR, SUN, encodeHeight } from '../src/world/map';
import { clamp01, dice, fbm, mix, noise2, ridged, smooth } from '../src/world/noise';

const course = new Course();
const began = Date.now(), log = (s: string) => console.log(((Date.now() - began) / 1000).toFixed(1).padStart(6), s);

/** x, z, height: the broad shape of the land. */
const SHAPE: [number, number, number][] = [
  // meadow under the forest route
  [-240, 940, 30], [-120, 915, 28], [0, 900, 27], [150, 920, 23], [320, 930, 15], [480, 890, 11], [620, 820, 7], [750, 680, 5], [800, 560, 5], [780, 400, 7], [765, 270, 14], [830, 110, 28], [900, 10, 36],
  [300, 760, 26], [450, 660, 22], [600, 520, 18], [500, 300, 34], [200, 600, 56], [0, 720, 44], [0, 400, 74], [-200, 760, 58],
  [0, 1080, 44], [300, 1090, 40], [600, 1040, 32], [0, 1320, 120], [420, 1330, 110], [820, 1050, 44], [930, 780, 24],
  [960, 640, 22], [1120, 600, 62], [980, 400, 40], [1300, 460, 74], [1130, 210, 76], [1420, 120, 40], [1560, 620, 10],
  [0, 1750, 260], [600, 1720, 210], [-700, 1650, 290], [1300, 1150, 60], [1750, 1000, -30], [1200, 1750, 90],
  // basalt plateau falling to the sea
  [1000, -60, 40], [1160, -190, 38], [1080, -330, 58], [1030, -470, 62], [1230, -320, 20], [1250, -440, -4], [1200, -580, -14], [1340, -150, 60], [1400, -330, 34], [1540, -250, -22], [1640, 60, -30],
  [1000, -610, 48], [1080, -745, -16], [900, -640, 30], [1300, -700, -28], [1800, -500, -45],
  // drowned shore, land on the left and open water on the right
  [880, -850, -14], [860, -735, 5], [710, -765, 4], [700, -640, 24], [560, -835, 3], [450, -850, 3], [400, -700, 26], [200, -930, 3], [100, -770, 34], [630, -915, -10], [300, -1015, -12], [60, -1100, -12],
  [-90, -985, 14], [-60, -1130, -12], [-250, -980, 46], [-420, -920, 60], [-440, -1070, 8], [-300, -1280, -26], [400, -1300, -30], [900, -1200, -32], [0, -1700, -45], [900, -1700, -45],
  // basin of the great tree, ringed by cliffs
  [-790, -540, 4], [-770, -700, 6], [-700, -860, 6], [-800, -380, 10], [-930, -620, 120], [-1010, -430, 190], [-610, -560, 150], [-590, -370, 150], [-560, -760, 110], [-960, -250, 185], [-650, -160, 120], [-760, 180, 140], [-460, 0, 112], [-920, 20, 175],
  [-1350, -500, 240], [-1500, -950, 90], [-930, -980, 10], [-1200, -1250, -26], [-760, -1300, -26],
  // burnt highland around the tower
  [-900, 310, 165], [-1010, 440, 180], [-1030, 620, 165], [-1010, 780, 135], [-760, 620, 104], [-740, 1000, 72], [-600, 880, 62], [-500, 700, 72], [-560, 400, 128], [-1270, 480, 300], [-1320, 860, 290], [-900, 930, 100], [-1080, 1160, 210], [-700, 1260, 160], [-360, 960, 38], [-370, 800, 52], [-350, 1150, 84],
  [-1750, 200, 360], [-1700, 1300, 330],
  // inner valley with a tidal lake
  [250, 20, 28], [0, 60, 48], [300, -170, -10], [150, -240, -9], [420, -260, -6], [0, -430, 46], [-250, -300, 84], [-250, 220, 100], [560, 20, 34], [620, -380, 36], [300, -480, 26],
];

function solve(points: [number, number, number][]) {
  const n = points.length, phi = (r2: number) => Math.sqrt(r2 + 2500);
  const m = points.map((p, i) => [...points.map((q, j) => phi((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2) - (i === j ? 8 : 0)), p[2] - 40]);
  for (let c = 0; c < n; c++) {
    let best = c; for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    [m[c], m[best]] = [m[best], m[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c] / m[c][c]; if (f) for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k]; }
  }
  const w = m.map((row, i) => row[n] / row[i]);
  return (x: number, z: number) => { let s = 40; for (let i = 0; i < n; i++) s += w[i] * phi((x - points[i][0]) ** 2 + (z - points[i][1]) ** 2); return s; };
}
const shape = solve(SHAPE);

const TREE = [TREE_SEAT.x, TREE_SEAT.z], TOWER = [TOWER_SEAT.x, TOWER_SEAT.z];
const weights = (x: number, z: number) => {
  const wx = x + fbm(x / 260, z / 260, 3, 71) * 130, wz = z + fbm(x / 260, z / 260, 3, 72) * 130;
  const coast = Math.max(smooth(760, 940, wx) * smooth(20, -90, wz), smooth(-560, -720, wz) * smooth(-420, -240, wx));
  const tree = smooth(-430, -560, wx) * smooth(110, -40, wz);
  const summit = smooth(-430, -570, wx) * smooth(-30, 120, wz);
  const crimson = clamp01(smooth(0.16, 0.36, fbm(x / 330 + 7.3, z / 330, 3, 91)) * (1 - tree) * smooth(150, 420, Math.hypot(wx - 180, (wz - 900) * 1.6)) + smooth(420, 160, Math.hypot(wx - 560, wz + 120)) * 0.8);
  return [coast, tree, summit, crimson];
};

/** Highest ground allowed so the route keeps its clearance. */
const low = 26;
const ceilingAt = (() => {
  const reach = 240, cell = 80, grid = new Map<string, number[]>();
  course.dots.forEach((d, i) => { for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const k = `${Math.floor(d.x / cell) + a},${Math.floor(d.z / cell) + b}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); } });
  return (x: number, z: number) => {
    let top = 1e4, near = 1e4; const list = grid.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`);
    if (list) for (const i of list) {
      const p = course.dots[i], d = Math.hypot(p.x - x, p.z - z); if (d > reach) continue;
      near = Math.min(near, d);
      const r = mix(low, 42, smooth(62, 82, p.y));
      top = Math.min(top, d < r ? p.y - Math.sqrt(r * r - d * d) - 1.5 : p.y - 1.5 + (d - r) * 2.2);
    }
    return { top, near };
  };
})();

function raw(x: number, z: number, near: boolean): number {
  const wx = x + fbm(x / 180, z / 180, 4, 11) * 46, wz = z + fbm(x / 180, z / 180, 4, 12) * 46;
  const r = Math.hypot(x - 100, z + 60);
  let h = shape(wx, wz);
  const away = smooth(1500, 2300, r);
  if (away > 0) {
    // open sea to the north-east, mountains to the south-west
    const a = Math.atan2(z + 60, x - 100), landward = smooth(-0.25, 0.75, Math.cos(a - 2.45) + noise2(x / 2300, z / 2300, 5) * 0.5);
    const isles = smooth(0.52, 0.8, ridged(x / 2100, z / 2100, 3, 33)) * 260;
    const mountains = 60 + ridged(x / 1500, z / 1500, 7, 21) * (420 + smooth(2200, 5200, r) * 520);
    h = mix(h, mix(-50 + isles, mountains, landward), away);
  }
  const [coast, tree, summit] = weights(x, z);
  const land = smooth(-6, 30, h), high = smooth(40, 190, h);
  const open = near ? mix(0.25, 1, smooth(45, 210, ceilingAt(x, z).near)) : 1; // calmer ground under the route
  h += land * open * (ridged(x / 330, z / 330, 6, 41) - 0.42) * mix(16, 78, high);
  h += fbm(x / 95, z / 95, 5, 51) * mix(2.5, 11, land * (0.35 + 0.65 * high));
  // cliffs: pull heights towards noisy steps
  const cliff = clamp01(coast * smooth(8, 24, h) + tree * 0.95 + summit * 0.55 + high * 0.35 + smooth(0.25, 0.5, noise2(x / 420, z / 420, 61)) * 0.5);
  const step = mix(26, 44, tree), base = h + noise2(x / 140, z / 140, 62) * 14, k = Math.floor(base / step), f = base / step - k;
  h = mix(h, h + (k + smooth(0.3, 0.72, f) - base / step) * step, cliff * land);
  // sea stacks and skerries on the shore
  if (near) h += smooth(0.45, 0.75, noise2(x / 70, z / 70, 63)) * smooth(-24, -8, h) * smooth(6, -2, h) * 17 * clamp01(coast);
  // meadow stays gentle, great landmarks get a level seat
  h = mix(h, TREE_SEAT.y + 1, smooth(95, 45, Math.hypot(x - TREE[0], z - TREE[1])));
  h = mix(h, TOWER_SEAT.y + 2, smooth(130, 60, Math.hypot(x - TOWER[0], z - TOWER[1])));
  return h;
}

const N = NEAR.size, H = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[j * N + i] = raw(NEAR.x + i * NEAR.cell, NEAR.z + j * NEAR.cell, true);
log('shape');

function erode(drops: number) {
  const roll = dice(4242), R = 3, brush: [number, number, number][] = []; let sum = 0;
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const w = Math.max(0, 1 - Math.hypot(x, y) / R); if (w) { brush.push([x, y, w]); sum += w; } }
  brush.forEach((b) => { b[2] /= sum; });
  const flow = new Float32Array(N * N);
  for (let d = 0; d < drops; d++) {
    let x = R + 1 + roll() * (N - 2 * R - 4), y = R + 1 + roll() * (N - 2 * R - 4), dx = 0, dy = 0, speed = 1, water = 1, load = 0;
    for (let life = 0; life < 70; life++) {
      const i = x | 0, j = y | 0, u = x - i, v = y - j, o = j * N + i;
      const a = H[o], b = H[o + 1], c = H[o + N], e = H[o + N + 1], h = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v;
      if (h < -4) break;
      const gx = ((b - a) * (1 - v) + (e - c) * v) / NEAR.cell, gy = ((c - a) * (1 - u) + (e - b) * u) / NEAR.cell;
      dx = dx * 0.08 - gx * 0.92; dy = dy * 0.08 - gy * 0.92; const l = Math.hypot(dx, dy); if (l < 1e-4) break;
      x += dx /= l; y += dy /= l;
      if (x < R + 1 || y < R + 1 || x > N - R - 3 || y > N - R - 3) break;
      flow[o] += water;
      const i2 = x | 0, j2 = y | 0, u2 = x - i2, v2 = y - j2, o2 = j2 * N + i2;
      const h2 = (H[o2] * (1 - u2) + H[o2 + 1] * u2) * (1 - v2) + (H[o2 + N] * (1 - u2) + H[o2 + N + 1] * u2) * v2, drop = h2 - h;
      const capacity = Math.max(-drop, 0.02) * speed * water * 5;
      if (load > capacity || drop > 0) {
        const put = drop > 0 ? Math.min(drop, load) : (load - capacity) * 0.25; load -= put;
        H[o] += put * (1 - u) * (1 - v); H[o + 1] += put * u * (1 - v); H[o + N] += put * (1 - u) * v; H[o + N + 1] += put * u * v;
      } else {
        const take = Math.min((capacity - load) * 0.28, -drop); load += take;
        for (const [bx, by, w] of brush) H[o + by * N + bx] -= take * w;
      }
      speed = Math.sqrt(Math.max(0.01, speed * speed - drop * 3)); water *= 0.975;
    }
  }
  return flow;
}
const flow = erode(1_500_000); log('erosion');

// Rain rounds everything off: cut the rock faces again, in steps that wander with the noise.
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = NEAR.x + i * NEAR.cell, z = NEAR.z + j * NEAR.cell, o = j * N + i, h = H[o]; if (h < 14) continue;
  const [coast, tree, summit] = weights(x, z), hard = clamp01(tree * 1.1 + summit * 0.55 + coast * 0.5 + smooth(0.2, 0.5, noise2(x / 420, z / 420, 61)) * 0.4) * smooth(14, 34, h); if (hard < 0.02) continue;
  const step = mix(30, 52, tree), base = h + noise2(x / 120, z / 120, 64) * 15 + noise2(x / 34, z / 34, 65) * 5, k = Math.floor(base / step), f = base / step - k;
  H[o] = h + (k + 0.16 * f + 0.84 * smooth(0.42, 0.58, f) - base / step) * step * hard * 0.9 + (0.5 - Math.abs(noise2(x / 13, z / 13, 66))) * 2.4 * hard * smooth(0.36, 0.5, f) * smooth(0.64, 0.5, f);
}
log('cliffs');

for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = NEAR.x + i * NEAR.cell, z = NEAR.z + j * NEAR.cell, o = j * N + i, { top, near } = ceilingAt(x, z);
  if (top < 1e4) {
    // under low parts of the route the ground becomes an open, gently rolling meadow
    const soft = 5, t = clamp01(0.5 + (top - H[o]) / (2 * soft)); H[o] = top + (H[o] - top) * t - soft * t * (1 - t);
    if (near < 60 && H[o] > 0.5) H[o] += fbm(x / 26, z / 26, 3, 77) * 0.7 * smooth(60, 20, near);
  }
  // beaches: flatten the first metres above and below the water line
  const h = H[o]; if (h > -9 && h < 9) H[o] = h * mix(0.5, 1, smooth(0, 9, Math.abs(h)));
}
log('route');

const at = (x: number, z: number) => {
  const fx = Math.min(N - 1.001, Math.max(0, (x - NEAR.x) / NEAR.cell)), fz = Math.min(N - 1.001, Math.max(0, (z - NEAR.z) / NEAR.cell)), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, o = j * N + i;
  return (H[o] * (1 - u) + H[o + 1] * u) * (1 - v) + (H[o + N] * (1 - u) + H[o + N + 1] * u) * v;
};
const F = FAR.size, far = new Float32Array(F * F);
for (let j = 0; j < F; j++) for (let i = 0; i < F; i++) {
  const x = FAR.x + i * FAR.cell, z = FAR.z + j * FAR.cell;
  far[j * F + i] = Math.max(Math.abs(x - NEAR.x - 2047), Math.abs(z - NEAR.z - 2047)) < 2040 ? at(x, z) : raw(x, z, false);
}
log('far');

const S = 1024, cell = NEAR.cell * 2, flat = Math.hypot(SUN.x, SUN.z), sx = SUN.x / flat, sz = SUN.z / flat, climb = SUN.y / flat;
const shade = new Uint16Array(S * S), surface = new Uint8Array(S * S * 4);
const blur = new Float32Array(S * S);
{ const small = new Float32Array(S * S); for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) small[j * S + i] = H[j * 2 * N + i * 2];
  const pass = (from: Float32Array, to: Float32Array, dx: number, dy: number) => { for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { let s = 0, c = 0; for (let k = -10; k <= 10; k++) { const x = i + dx * k, y = j + dy * k; if (x >= 0 && y >= 0 && x < S && y < S) { s += from[y * S + x]; c++; } } to[j * S + i] = s / c; } };
  const t = new Float32Array(S * S); pass(small, t, 1, 0); pass(t, blur, 0, 1); }
for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
  const x = NEAR.x + i * cell, z = NEAR.z + j * cell, h = at(x, z), o = j * S + i;
  let block = -70; for (let t = 10; t < 1300; t += 8 + t * 0.02) block = Math.max(block, at(x + sx * t, z + sz * t) - t * climb);
  shade[o] = encodeHeight(block);
  let open = 0; for (let k = 0; k < 10; k++) { const a = k * 0.6283 + 0.2; let rise = 0; for (let t = 5; t < 170; t *= 1.55) rise = Math.max(rise, (at(x + Math.cos(a) * t, z + Math.sin(a) * t) - h) / t); open += 1 - rise / Math.sqrt(1 + rise * rise); }
  const f = Math.max(flow[j * 2 * N + i * 2], flow[j * 2 * N + i * 2 + 1] ?? 0);
  let rough = 0; for (let k = 0; k < 6; k++) rough += Math.abs(at(x + Math.cos(k) * 7, z + Math.sin(k) * 7) - h);
  surface.set([open * 25.5, clamp01(Math.log2(1 + f) / 9) * 255, clamp01(rough / 40) * 255, clamp01(0.5 + (h - blur[o]) / 60) * 255], o * 4);
}
log('light');

const region = new Uint8Array(256 * 256 * 4);
for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) region.set(weights(NEAR.x + (i + 0.5) * 16, NEAR.z + (j + 0.5) * 16).map((v) => clamp01(v) * 255), (j * 256 + i) * 4);

mkdirSync('public/world', { recursive: true });
const write = (name: string, a: ArrayBufferView) => writeFileSync(`public/world/${name}`, new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
write('height.land', Uint16Array.from(H, encodeHeight)); write('far.land', Uint16Array.from(far, encodeHeight));
write('shade.land', shade); write('surface.land', surface); write('region.land', region);

// Picture for judging the bake.
const picture = Buffer.alloc(N * N * 3);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const o = j * N + i, h = H[o], x = NEAR.x + i * 2, z = NEAR.z + j * 2, gx = (at(x + 2, z) - at(x - 2, z)) / 4, gz = (at(x, z + 2) - at(x, z - 2)) / 4;
  const l = Math.max(0, (-gx * SUN.x + SUN.y - gz * SUN.z) / Math.hypot(gx, 1, gz)) * 1.4 + 0.25, t = clamp01(h / 320);
  const c = h < 0 ? [30, 60 + h, 80 + h] : [90 + t * 130, 110 + t * 90, 70 + t * 120];
  for (let k = 0; k < 3; k++) picture[o * 3 + k] = Math.min(255, Math.max(0, c[k] * (h < 0 ? 1 : l)));
}
for (const d of course.dots) for (let a = -2; a < 3; a++) for (let b = -2; b < 3; b++) { const o = ((Math.round((d.z - NEAR.z) / 2) + a) * N + Math.round((d.x - NEAR.x) / 2) + b) * 3; picture[o] = 255; picture[o + 1] = 60; picture[o + 2] = 40; }
mkdirSync('shots/world', { recursive: true });
await sharp(picture, { raw: { width: N, height: N, channels: 3 } }).png().toFile('shots/world/bake.png');
let worst = 1e9; for (const d of course.dots) worst = Math.min(worst, d.y - Math.max(0, at(d.x, d.z)));
log(`done, lowest pass over the ground ${worst.toFixed(1)} m`);
