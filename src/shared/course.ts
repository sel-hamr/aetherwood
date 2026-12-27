import { CatmullRomCurve3, Vector3 } from 'three';

/** Route control points in metres, y up, and the region that starts at each index. */
const ROUTE: [number, number, number][] = [
  [0, 60, 900], [320, 48, 930], [620, 38, 820], [800, 34, 560], [760, 46, 270], [900, 70, 10],
  [1160, 85, -190], [1230, 62, -520], [1010, 30, -790], [660, 16, -900], [300, 22, -1010], [-60, 60, -1120],
  [-440, 130, -1060], [-730, 205, -820], [-800, 250, -480], [-650, 235, -160], [-760, 215, 180], [-1010, 260, 430],
  [-1020, 230, 760], [-740, 140, 1000], [-360, 80, 960],
];
const REGIONS = [
  { name: 'Whispering Forest', at: 0 },
  { name: 'Pillar Coast', at: 5 },
  { name: 'Drowned Shore', at: 8 },
  { name: 'The Pale Tree', at: 12 },
  { name: 'Ember Summit', at: 16 },
];

export interface Frame { position: Vector3; forward: Vector3; right: Vector3; up: Vector3 }
export interface Ring extends Frame { index: number; along: number; radius: number }
export interface Region { name: string; start: number; end: number }

const newFrame = (): Frame => ({ position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3() });
const SKY = new Vector3(0, 1, 0);

/** The closed racing route, measured in metres from the start line. */
export class Course {
  readonly curve = new CatmullRomCurve3(ROUTE.map((p) => new Vector3(...p)), true, 'centripetal');
  readonly length: number;
  /** Radius around the route that must stay free of obstacles. */
  readonly clearance = 40;
  readonly rings: Ring[] = [];
  readonly regions: Region[];
  /** Evenly spaced points on the route, about 4 m apart. */
  readonly dots: Vector3[];

  constructor() {
    this.curve.arcLengthDivisions = 5000;
    this.length = this.curve.getLength();
    const count = Math.round(this.length / 4);
    this.dots = Array.from({ length: count }, (_, i) => this.curve.getPointAt(i / count));
    const rings = Math.round(this.length / 320);
    for (let i = 0; i < rings; i++) {
      const along = (i / rings) * this.length;
      this.rings.push({ index: i, along, radius: 20, ...this.frame(along) });
    }
    const starts = REGIONS.map((r) => this.nearest(new Vector3(...ROUTE[r.at])));
    this.regions = REGIONS.map((r, i) => ({ name: r.name, start: i ? starts[i] : 0, end: starts[i + 1] ?? this.length }));
  }

  wrap(along: number): number { return ((along % this.length) + this.length) % this.length; }

  frame(along: number, out: Frame = newFrame()): Frame {
    const u = this.wrap(along) / this.length;
    this.curve.getPointAt(u, out.position);
    this.curve.getTangentAt(u, out.forward);
    out.right.crossVectors(out.forward, SKY).normalize();
    out.up.crossVectors(out.right, out.forward);
    return out;
  }

  regionAt(along: number): Region {
    const a = this.wrap(along);
    return this.regions.find((r) => a >= r.start && a < r.end) ?? this.regions[0];
  }

  /** Metres along the route closest to p. With a previous value, only 120 m either side is searched. */
  nearest(p: Vector3, previous?: number): number {
    const n = this.dots.length, step = this.length / n;
    const centre = previous === undefined ? 0 : Math.round(this.wrap(previous) / step);
    const reach = previous === undefined ? Math.ceil(n / 2) : Math.ceil(120 / step);
    let best = 0, bestDistance = Infinity;
    for (let k = centre - reach; k <= centre + reach; k++) {
      const i = ((k % n) + n) % n, d = this.dots[i].distanceToSquared(p);
      if (d < bestDistance) { bestDistance = d; best = i; }
    }
    const a = this.dots[(best + n - 1) % n], b = this.dots[(best + 1) % n];
    const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z;
    const t = ((p.x - a.x) * x + (p.y - a.y) * y + (p.z - a.z) * z) / (x * x + y * y + z * z);
    return this.wrap((best - 1 + 2 * Math.min(1, Math.max(0, t))) * step);
  }
}
