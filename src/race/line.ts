import { Vector3 } from 'three';
import type { Course } from '../shared/course';

/** The racing line: the route, tightened like an elastic band but kept well inside the rings. */
export class Line {
  private readonly points: Vector3[] = [];
  /** Radius of the bend at each point, for braking and boosting. */
  private readonly bend: number[] = [];
  private readonly spacing: number;

  constructor(private readonly course: Course) {
    const n = Math.round(course.length / 12), slack = 13;
    this.spacing = course.length / n;
    const f = course.frame(0), right: Vector3[] = [], up: Vector3[] = [], x = new Float64Array(n), y = new Float64Array(n);
    const home = Array.from({ length: n }, (_, i) => {
      course.frame(i * this.spacing, f); right.push(f.right.clone()); up.push(f.up.clone());
      this.points.push(f.position.clone());
      return f.position.clone();
    });
    const pull = new Vector3();
    for (let pass = 0; pass < 500; pass++) {
      for (let i = 0; i < n; i++) {
        pull.addVectors(this.points[(i + n - 1) % n], this.points[(i + 1) % n]).multiplyScalar(0.5).sub(this.points[i]);
        x[i] += pull.dot(right[i]); y[i] = (y[i] + pull.dot(up[i])) * 0.98;
        const reach = Math.hypot(x[i], y[i]);
        if (reach > slack) { x[i] *= slack / reach; y[i] *= slack / reach; }
        this.points[i].copy(home[i]).addScaledVector(right[i], x[i]).addScaledVector(up[i], y[i]);
      }
    }
    const a = new Vector3(), b = new Vector3(), k = 3;
    for (let i = 0; i < n; i++) {
      a.subVectors(this.points[i], this.points[(i + n - k) % n]); b.subVectors(this.points[(i + k) % n], this.points[i]);
      this.bend.push((k * this.spacing) / Math.max(1e-4, a.angleTo(b)));
    }
  }

  at(along: number, out: Vector3): Vector3 {
    const s = this.course.wrap(along) / this.spacing, i = Math.floor(s) % this.points.length;
    return out.lerpVectors(this.points[i], this.points[(i + 1) % this.points.length], s - Math.floor(s));
  }

  /** Tightest bend radius between two places on the route. */
  tightest(from: number, to: number): number {
    let r = Infinity;
    for (let s = from; s <= to; s += this.spacing) r = Math.min(r, this.bend[Math.floor(this.course.wrap(s) / this.spacing) % this.bend.length]);
    return r;
  }
}
