import { CatmullRomCurve3, Vector3 } from 'three';
import data from '../../data/track.json' with { type: 'json' };

export interface TrackFrame { pos: Vector3; tangent: Vector3; right: Vector3; up: Vector3 }
export interface Gate extends TrackFrame { index: number; s: number; radius: number }
export interface Biome { name: string; from: number; to: number }

const SAMPLE_STEP = 5;
const WORLD_UP = new Vector3(0, 1, 0);

/** Closed racing line, parameterised by arc length s in metres (wraps). Frames never roll: up is world-up projected. */
export class Track {
  readonly curve = new CatmullRomCurve3(data.points.map((p) => new Vector3(p[0], p[1], p[2])), true, 'centripetal');
  readonly length: number;
  readonly corridorRadius = data.corridorRadius;
  readonly defaultLaps = data.laps;
  readonly gates: Gate[] = [];
  readonly biomes: Biome[] = [];
  /** Positions every (length / samples.length) metres. */
  readonly samples: Vector3[] = [];

  constructor() {
    this.curve.arcLengthDivisions = 4000;
    this.length = this.curve.getLength();
    const n = Math.round(this.length / SAMPLE_STEP);
    for (let i = 0; i < n; i++) this.samples.push(this.curve.getPointAt(i / n));
    const gateCount = Math.round(this.length / data.gateSpacing);
    for (let i = 0; i < gateCount; i++) {
      const s = (i * this.length) / gateCount;
      this.gates.push({ index: i, s, radius: data.gateRadius, ...this.frameAt(s) });
    }
    const starts = data.biomes.map((b) => this.pointIndexToS(b.fromPoint));
    data.biomes.forEach((b, i) => this.biomes.push({ name: b.name, from: starts[i], to: starts[i + 1] ?? this.length }));
  }

  wrap(s: number): number { return ((s % this.length) + this.length) % this.length; }

  pointAt(s: number, out = new Vector3()): Vector3 { return this.curve.getPointAt(this.wrap(s) / this.length, out); }

  frameAt(s: number, out: TrackFrame = { pos: new Vector3(), tangent: new Vector3(), right: new Vector3(), up: new Vector3() }): TrackFrame {
    const u = this.wrap(s) / this.length;
    this.curve.getPointAt(u, out.pos);
    this.curve.getTangentAt(u, out.tangent);
    out.right.crossVectors(out.tangent, WORLD_UP).normalize();
    out.up.crossVectors(out.right, out.tangent).normalize();
    return out;
  }

  /** Nearest arc length to p. Pass the previous s as hint: searches +-150 m around it, so racers never jump across the loop. */
  project(p: Vector3, hint?: number): number {
    const n = this.samples.length;
    const step = this.length / n;
    let best = 0, bestD = Infinity;
    const test = (i: number) => { const k = ((i % n) + n) % n; const d = this.samples[k].distanceToSquared(p); if (d < bestD) { bestD = d; best = k; } };
    if (hint === undefined) for (let i = 0; i < n; i++) test(i);
    else { const c = Math.round(this.wrap(hint) / step); const w = Math.ceil(150 / step); for (let i = c - w; i <= c + w; i++) test(i); }
    const a = this.samples[(best - 1 + n) % n], b = this.samples[(best + 1) % n];
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / (abx * abx + aby * aby + abz * abz);
    return this.wrap((best - 1 + 2 * Math.min(1, Math.max(0, t))) * step);
  }

  biomeAt(s: number): Biome { const w = this.wrap(s); return this.biomes.find((b) => w >= b.from && w < b.to) ?? this.biomes[0]; }

  private pointIndexToS(i: number): number {
    if (i === 0) return 0;
    return this.project(this.curve.getPoint(i / data.points.length));
  }
}
