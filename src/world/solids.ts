import { Vector3 } from 'three';
import type { Contact, Solids } from '../shared/types';
import { FAR, NEAR, type LandMap } from './map';
import type { Placement } from './layout';
import type { Catalog, SolidShape } from './catalog';

const CELL = 32, SIDE = 128, STRIDE = 20;
/** Record layout: 0 kind, 1 a xyz, 4 b xyz (pill end or block half size), 7 r, 8 the three axes of a block, 17 drift kind, 18 phase. */
const BALL = 0, PILL = 1, BLOCK = 2;

/** Slow motion of floating things. The same formula runs in the shader (see DRIFT_GLSL). */
export const DRIFT = { still: 0, stone: 1, lantern: 2, tumble: 3 } as const;
export const DRIFT_GLSL = /* glsl */`
vec3 driftOffset(float kind, float phase, float t) {
  if (kind < 0.5) return vec3(0.0);
  if (kind < 1.5 || kind > 2.5) return vec3(0.0, sin(t * 0.4 + phase * 6.283) * 0.6, 0.0);
  return vec3(sin(t * 0.21 + phase * 6.283) * 2.2, sin(t * 0.33 + phase * 17.0) * 1.4, cos(t * 0.17 + phase * 11.0) * 2.2);
}
/** Slow turning of a stone about an axis of its own. Its collision is one ball, so this stays in the shader. */
mat3 tumbling(float phase, float t) {
  vec3 a = normalize(vec3(sin(phase * 91.0), cos(phase * 57.0), sin(phase * 33.0 + 1.0))); float r = t * (0.05 + 0.22 * fract(phase * 7.7)), c = cos(r), s = sin(r);
  vec3 b = a * (1.0 - c);
  return mat3(b.x * a.x + c, b.x * a.y + s * a.z, b.x * a.z - s * a.y, b.y * a.x - s * a.z, b.y * a.y + c, b.y * a.z + s * a.x, b.z * a.x + s * a.y, b.z * a.y - s * a.x, b.z * a.z + c);
}`;

/** Chain of balls that moves, such as the serpent. xyz r per link. */
export interface Chain { links: Float32Array; count: number }

/**
 * Working registers. V8 boxes every decimal number that crosses a call it does not inline, so the hot paths hand
 * numbers over in this array instead of arguments and return values. That keeps them free of garbage.
 */
const R = new Float64Array(24);
const X = 0, Y = 1, Z = 2, RADIUS = 3, BEST = 4, VX = 5, VY = 6, VZ = 7, DX = 8, DY = 9, DZ = 10, GX = 11, GZ = 12, GH = 13, BX = 14, BY = 15, BZ = 16, BR = 17;

export class WorldSolids implements Solids {
  private readonly data: Float32Array;
  private readonly starts = new Uint32Array(SIDE * SIDE + 1);
  private readonly items: Uint32Array;
  /** Name of the model behind each solid, for the clearance test. */
  readonly owners: string[] = [];
  readonly count: number;
  private readonly time = new Float64Array(1);
  chain: Chain | null = null;
  private last = -1;

  constructor(private readonly map: LandMap, placements: readonly Placement[], catalog: Catalog) {
    const rows: number[] = [], cells: number[][] = Array.from({ length: SIDE * SIDE }, () => []);
    for (const p of placements) for (const solid of catalog.entry(p.model).solids) {
      const at = rows.length / STRIDE, reach = place(rows, solid, p) + (p.drift === DRIFT.lantern ? 2.4 : 0);
      this.owners.push(p.model);
      const kind = rows[at * STRIDE], ax = rows[at * STRIDE + 1], az = rows[at * STRIDE + 3];
      const bx = kind === PILL ? rows[at * STRIDE + 4] : ax, bz = kind === PILL ? rows[at * STRIDE + 6] : az;
      const x0 = column(Math.min(ax, bx) - reach, NEAR.x), x1 = column(Math.max(ax, bx) + reach, NEAR.x);
      const z0 = column(Math.min(az, bz) - reach, NEAR.z), z1 = column(Math.max(az, bz) + reach, NEAR.z);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) cells[z * SIDE + x].push(at);
    }
    this.data = Float32Array.from(rows); this.count = rows.length / STRIDE;
    let n = 0; cells.forEach((c, i) => { this.starts[i] = n; n += c.length; }); this.starts[SIDE * SIDE] = n;
    this.items = new Uint32Array(n); n = 0; for (const c of cells) for (const i of c) this.items[n++] = i;
  }

  set clock(seconds: number) { this.time[0] = seconds; }

  ground(x: number, z: number): number { R[GX] = x; R[GZ] = z; this.level(); return R[GH]; }

  /** Ground height at R[GX], R[GZ] into R[GH]. */
  private level(): void {
    const u = (R[GX] - NEAR.x) / NEAR.cell, v = (R[GZ] - NEAR.z) / NEAR.cell, last = NEAR.size - 1;
    if (u >= 0 && v >= 0 && u < last && v < last) blend(this.map.heights, NEAR.size, u, v);
    else blend(this.map.far, FAR.size, clampTo((R[GX] - FAR.x) / FAR.cell, FAR.size - 1.001), clampTo((R[GZ] - FAR.z) / FAR.cell, FAR.size - 1.001));
    if (!(R[GH] > 0)) R[GH] = 0;
  }

  touch(centre: Vector3, radius: number, out: Contact): boolean {
    const x = centre.x, y = centre.y, z = centre.z;
    R[X] = x; R[Y] = y; R[Z] = z; R[RADIUS] = radius; R[BEST] = 0;
    R[GX] = x; R[GZ] = z; this.level(); const h = R[GH];
    if (y - radius < h + radius) {
      const e = 1.5;
      R[GX] = x + e; this.level(); let gx = R[GH]; R[GX] = x - e; this.level(); gx = (gx - R[GH]) / (2 * e);
      R[GX] = x; R[GZ] = z + e; this.level(); let gz = R[GH]; R[GZ] = z - e; this.level(); gz = (gz - R[GH]) / (2 * e);
      const l = 1 / Math.sqrt(1 + gx * gx + gz * gz), depth = radius - (y - h) * l, away = (y - h) * l;
      if (depth > 0) {
        R[BEST] = depth; const n = out.normal, p = out.point;
        n.x = -gx * l; n.y = l; n.z = -gz * l; p.x = x + gx * l * away; p.y = y - l * away; p.z = z + gz * l * away;
      }
    }
    this.scan(out);
    const chain = this.chain;
    if (chain) { R[DX] = R[DY] = R[DZ] = 0; for (let i = 0, o = 0; i < chain.count; i++, o += 4) { R[BX] = chain.links[o]; R[BY] = chain.links[o + 1]; R[BZ] = chain.links[o + 2]; R[BR] = chain.links[o + 3]; ball(out); } }
    if (R[BEST] <= 0) return false;
    out.depth = R[BEST]; return true;
  }

  /** Like touch without the ground: distance from p to the nearest object, and which one. For tests. */
  nearest(x: number, y: number, z: number, reach: number): { distance: number; owner: string } {
    const out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 };
    this.last = -1; R[X] = x; R[Y] = y; R[Z] = z; R[RADIUS] = reach; R[BEST] = 0; this.scan(out);
    return { distance: reach - R[BEST], owner: this.last < 0 ? '' : this.owners[this.last] };
  }

  private drift(o: number): void {
    const kind = this.data[o + 17]; R[DX] = R[DY] = R[DZ] = 0; if (kind === 0) return;
    const p = this.data[o + 18], t = this.time[0];
    if (kind === 1 || kind === 3) { R[DY] = Math.sin(t * 0.4 + p * 6.283) * 0.6; return; }
    R[DX] = Math.sin(t * 0.21 + p * 6.283) * 2.2; R[DY] = Math.sin(t * 0.33 + p * 17) * 1.4; R[DZ] = Math.cos(t * 0.17 + p * 11) * 2.2;
  }

  private scan(out: Contact): void {
    const d = this.data, r = R[RADIUS], x0 = column(R[X] - r, NEAR.x), x1 = column(R[X] + r, NEAR.x), z0 = column(R[Z] - r, NEAR.z), z1 = column(R[Z] + r, NEAR.z);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const cell = cz * SIDE + cx, end = this.starts[cell + 1];
      for (let k = this.starts[cell]; k < end; k++) {
        const o = this.items[k] * STRIDE, kind = d[o], before = R[BEST]; this.drift(o);
        if (kind === BLOCK) block(d, o, out);
        else {
          R[BX] = d[o + 1]; R[BY] = d[o + 2]; R[BZ] = d[o + 3]; R[BR] = d[o + 7];
          if (kind === PILL) {
            const ex = d[o + 4] - d[o + 1], ey = d[o + 5] - d[o + 2], ez = d[o + 6] - d[o + 3];
            let t = ((R[X] - R[DX] - d[o + 1]) * ex + (R[Y] - R[DY] - d[o + 2]) * ey + (R[Z] - R[DZ] - d[o + 3]) * ez) / (ex * ex + ey * ey + ez * ez || 1); t = t < 0 ? 0 : t > 1 ? 1 : t;
            R[BX] += ex * t; R[BY] += ey * t; R[BZ] += ez * t;
          }
          ball(out);
        }
        if (R[BEST] > before) this.last = this.items[k];
      }
    }
  }

  cast(from: Vector3, direction: Vector3, max: number): number {
    const x = from.x, y = from.y, z = from.z, vx = direction.x, vy = direction.y, vz = direction.z;
    R[X] = x; R[Y] = y; R[Z] = z; R[VX] = vx; R[VY] = vy; R[VZ] = vz; R[BEST] = max;
    // ground: step by the free height, then halve the last step
    let t = 0, previous = 0;
    while (t < R[BEST]) {
      R[GX] = x + vx * t; R[GZ] = z + vz * t; this.level(); const gap = y + vy * t - R[GH];
      if (gap < 0) {
        let a = previous, b = t;
        for (let i = 0; i < 7; i++) { const m = (a + b) / 2; R[GX] = x + vx * m; R[GZ] = z + vz * m; this.level(); if (y + vy * m < R[GH]) b = m; else a = m; }
        R[BEST] = b; break;
      }
      previous = t; t += gap > 4 ? gap * 0.45 : 1.8;
    }
    // objects: walk the cells the ray crosses
    let cx = column(x, NEAR.x), cz = column(z, NEAR.z);
    const sx = vx > 0 ? 1 : -1, sz = vz > 0 ? 1 : -1, ix = vx === 0 ? 1e30 : Math.abs(CELL / vx), iz = vz === 0 ? 1e30 : Math.abs(CELL / vz);
    let nx = vx === 0 ? 1e30 : (NEAR.x + (cx + (vx > 0 ? 1 : 0)) * CELL - x) / vx, nz = vz === 0 ? 1e30 : (NEAR.z + (cz + (vz > 0 ? 1 : 0)) * CELL - z) / vz;
    for (;;) {
      const cell = cz * SIDE + cx, end = this.starts[cell + 1];
      for (let k = this.starts[cell]; k < end; k++) this.hit(this.items[k] * STRIDE);
      if ((nx < nz ? nx : nz) >= R[BEST]) break;
      if (nx < nz) { cx += sx; nx += ix; } else { cz += sz; nz += iz; }
      if (cx < 0 || cz < 0 || cx >= SIDE || cz >= SIDE) break;
    }
    const chain = this.chain;
    if (chain) { R[DX] = R[DY] = R[DZ] = 0; for (let i = 0, o = 0; i < chain.count; i++, o += 4) { R[BX] = chain.links[o]; R[BY] = chain.links[o + 1]; R[BZ] = chain.links[o + 2]; R[BR] = chain.links[o + 3]; rayBall(); } }
    return R[BEST];
  }

  private hit(o: number): void {
    const d = this.data, kind = d[o]; this.drift(o);
    if (kind === BLOCK) { rayBlock(d, o); return; }
    R[BX] = d[o + 1]; R[BY] = d[o + 2]; R[BZ] = d[o + 3]; R[BR] = d[o + 7]; rayBall();
    if (kind === BALL) return;
    R[BX] = d[o + 4]; R[BY] = d[o + 5]; R[BZ] = d[o + 6]; rayBall();
    const vx = R[VX], vy = R[VY], vz = R[VZ], r = d[o + 7], ex = d[o + 4] - d[o + 1], ey = d[o + 5] - d[o + 2], ez = d[o + 6] - d[o + 3];
    const mx = R[X] - R[DX] - d[o + 1], my = R[Y] - R[DY] - d[o + 2], mz = R[Z] - R[DZ] - d[o + 3], ee = ex * ex + ey * ey + ez * ez || 1e-6, ev = ex * vx + ey * vy + ez * vz, em = ex * mx + ey * my + ez * mz;
    const a = ee * (vx * vx + vy * vy + vz * vz) - ev * ev; if (a < 1e-9) return;
    const b = ee * (mx * vx + my * vy + mz * vz) - em * ev, c = ee * (mx * mx + my * my + mz * mz - r * r) - em * em, q = b * b - a * c; if (q < 0) return;
    const t = (-b - Math.sqrt(q)) / a, s = em + t * ev;
    if (t >= 0 && t < R[BEST] && s > 0 && s < ee) R[BEST] = t;
  }
}

const clampTo = (v: number, top: number) => (v < 0 ? 0 : v > top ? top : v);
const column = (v: number, origin: number) => { const i = Math.floor((v - origin) / CELL); return i < 0 ? 0 : i >= SIDE ? SIDE - 1 : i; };

function blend(data: Float32Array, size: number, u: number, v: number): void {
  const i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * size + i;
  R[GH] = (data[o] * (1 - s) + data[o + 1] * s) * (1 - t) + (data[o + size] * (1 - s) + data[o + size + 1] * s) * t;
}

/** Ball at R[BX..BR] against the sphere at R[X..RADIUS]. */
function ball(out: Contact): void {
  const bx = R[BX] + R[DX], by = R[BY] + R[DY], bz = R[BZ] + R[DZ], r = R[BR], dx = R[X] - bx, dy = R[Y] - by, dz = R[Z] - bz, reach = R[RADIUS] + r - R[BEST], dd = dx * dx + dy * dy + dz * dz;
  if (reach <= 0 || dd >= reach * reach) return;
  const d = Math.sqrt(dd), n = out.normal, p = out.point;
  if (d > 1e-6) { n.x = dx / d; n.y = dy / d; n.z = dz / d; } else { n.x = 0; n.y = 1; n.z = 0; }
  p.x = bx + n.x * r; p.y = by + n.y * r; p.z = bz + n.z * r;
  R[BEST] = R[RADIUS] + r - d;
}

function block(d: Float32Array, o: number, out: Contact): void {
  const ox = d[o + 1] + R[DX], oy = d[o + 2] + R[DY], oz = d[o + 3] + R[DZ], mx = R[X] - ox, my = R[Y] - oy, mz = R[Z] - oz, radius = R[RADIUS], hx = d[o + 4], hy = d[o + 5], hz = d[o + 6];
  const lx = mx * d[o + 8] + my * d[o + 9] + mz * d[o + 10], ly = mx * d[o + 11] + my * d[o + 12] + mz * d[o + 13], lz = mx * d[o + 14] + my * d[o + 15] + mz * d[o + 16];
  let cx = lx < -hx ? -hx : lx > hx ? hx : lx, cy = ly < -hy ? -hy : ly > hy ? hy : ly, cz = lz < -hz ? -hz : lz > hz ? hz : lz;
  let nx = lx - cx, ny = ly - cy, nz = lz - cz, depth = 0; const dd = nx * nx + ny * ny + nz * nz;
  if (dd > 1e-12) { const l = Math.sqrt(dd); depth = radius - l; nx /= l; ny /= l; nz /= l; }
  else {
    const px = hx - Math.abs(lx), py = hy - Math.abs(ly), pz = hz - Math.abs(lz); nx = ny = nz = 0;
    if (px < py && px < pz) { nx = lx < 0 ? -1 : 1; cx = nx * hx; depth = radius + px; } else if (py < pz) { ny = ly < 0 ? -1 : 1; cy = ny * hy; depth = radius + py; } else { nz = lz < 0 ? -1 : 1; cz = nz * hz; depth = radius + pz; }
  }
  if (depth <= R[BEST]) return;
  R[BEST] = depth; const n = out.normal, p = out.point;
  n.x = nx * d[o + 8] + ny * d[o + 11] + nz * d[o + 14]; n.y = nx * d[o + 9] + ny * d[o + 12] + nz * d[o + 15]; n.z = nx * d[o + 10] + ny * d[o + 13] + nz * d[o + 16];
  p.x = ox + cx * d[o + 8] + cy * d[o + 11] + cz * d[o + 14]; p.y = oy + cx * d[o + 9] + cy * d[o + 12] + cz * d[o + 15]; p.z = oz + cx * d[o + 10] + cy * d[o + 13] + cz * d[o + 16];
}

/** Ray at R[X..Z], R[VX..VZ] against the ball at R[BX..BR]. */
function rayBall(): void {
  const mx = R[X] - R[DX] - R[BX], my = R[Y] - R[DY] - R[BY], mz = R[Z] - R[DZ] - R[BZ], b = mx * R[VX] + my * R[VY] + mz * R[VZ], c = mx * mx + my * my + mz * mz - R[BR] * R[BR];
  if (c <= 0) { R[BEST] = 0; return; }
  const q = b * b - c; if (b >= 0 || q < 0) return;
  const t = -b - Math.sqrt(q); if (t < R[BEST]) R[BEST] = t;
}

function rayBlock(d: Float32Array, o: number): void {
  const mx = R[X] - R[DX] - d[o + 1], my = R[Y] - R[DY] - d[o + 2], mz = R[Z] - R[DZ] - d[o + 3];
  let near = 0, far = R[BEST];
  for (let axis = 0; axis < 3; axis++) {
    const k = o + 8 + axis * 3, p = mx * d[k] + my * d[k + 1] + mz * d[k + 2], v = R[VX] * d[k] + R[VY] * d[k + 1] + R[VZ] * d[k + 2], half = d[o + 4 + axis];
    if (v > -1e-9 && v < 1e-9) { if (p > half || p < -half) return; continue; }
    const a = (-half - p) / v, b = (half - p) / v, low = a < b ? a : b, high = a < b ? b : a;
    if (low > near) near = low; if (high < far) far = high;
    if (near > far) return;
  }
  R[BEST] = near;
}

/** One axis of v rotated by q. */
function turned(axis: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): number {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return axis === 0 ? x + qw * tx + qy * tz - qz * ty : axis === 1 ? y + qw * ty + qz * tx - qx * tz : z + qw * tz + qx * ty - qy * tx;
}

/** Writes one solid in world space and returns its reach from the anchor point. */
function place(rows: number[], solid: SolidShape, p: Placement): number {
  const { x, y, z, qx, qy, qz, qw, scale: s } = p;
  const move = (v: readonly number[]) => [x + s * turned(0, v[0], v[1], v[2], qx, qy, qz, qw), y + s * turned(1, v[0], v[1], v[2], qx, qy, qz, qw), z + s * turned(2, v[0], v[1], v[2], qx, qy, qz, qw)];
  const upright = [1, 0, 0, 0, 1, 0, 0, 0, 1], tail = [p.drift, p.phase, 0];
  if (solid.kind === 'ball') { rows.push(BALL, ...move(solid.at), 0, 0, 0, solid.r * s, ...upright, ...tail); return solid.r * s + 1; }
  if (solid.kind === 'pill') { rows.push(PILL, ...move(solid.a), ...move(solid.b), solid.r * s, ...upright, ...tail); return solid.r * s + 1; }
  const [tx, ty, tz, tw] = solid.turn ?? [0, 0, 0, 1];
  const w = [qw * tx + qx * tw + qy * tz - qz * ty, qw * ty - qx * tz + qy * tw + qz * tx, qw * tz + qx * ty - qy * tx + qz * tw, qw * tw - qx * tx - qy * ty - qz * tz];
  const along = (x: number, y: number, z: number) => [0, 1, 2].map((k) => turned(k, x, y, z, w[0], w[1], w[2], w[3]));
  rows.push(BLOCK, ...move(solid.at), solid.half[0] * s, solid.half[1] * s, solid.half[2] * s, 0, ...along(1, 0, 0), ...along(0, 1, 0), ...along(0, 0, 1), ...tail);
  return Math.hypot(...solid.half) * s;
}
