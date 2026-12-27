import { Vector3 } from 'three';
import type { Course, Frame } from '../shared/course';
import type { Contact } from '../shared/types';

export interface Drifter {
  kind: 'lantern' | 'boulder'; at: Vector3; velocity: Vector3; radius: number;
  /** Turning speed in radians per second, about an axis of its own that never changes in free flight. */
  spin: number; axis: Vector3; phase: number;
  /** Seconds until a shattered lantern or a burst boulder is whole again. */
  broken: number;
}
export interface Gale { at: Vector3; radius: number; side: number }

interface Wheel { frame: Frame; first: number; count: number; reach: number; pace: number; phase: number }
interface Fall { frame: Frame; body: number; across: number; period: number; phase: number }

const newFrame = (): Frame => ({ position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3() });
/** A boulder hangs above the route, trembles for a moment and then falls freely. */
const FALL_ABOVE = 120, HANG = 1.4, GRAVITY = 9.81, axis = (i: number) => new Vector3(Math.sin(i * 2.4), 0.35 * Math.sin(i * 5.1), Math.cos(i * 2.4)).normalize();
const away = new Vector3();

/**
 * Moving dangers. Every position is a pure function of the race clock, so they are fair, learnable and repeatable:
 * wheels of lanterns on the coast, whirlwinds over the sea and below the tree, falling rocks on the descent.
 */
export class Hazards {
  readonly bodies: Drifter[] = [];
  readonly gales: Gale[] = [];
  private readonly wheels: Wheel[] = [];
  private readonly falls: Fall[] = [];
  private readonly galeFrames: { frame: Frame; swing: number; pace: number; phase: number }[] = [];
  private readonly places: number[] = [];
  private readonly galePlaces: number[] = [];
  private time = 0;
  private readonly guess = new Vector3();

  constructor(private readonly course: Course) {
    const place = (region: number, part: number) => {
      const r = course.regions[region];
      return course.frame(r.start + (r.end - r.start) * part, newFrame());
    };
    [0.16, 0.42, 0.68, 0.9].forEach((part, i) => {
      const count = 5 + (i % 2), wheel: Wheel = { frame: place(1, part), first: this.bodies.length, count, reach: 12 + (i % 3) * 3, pace: (i % 2 ? -1 : 1) * 0.42, phase: i };
      for (let k = 0; k < count; k++) this.bodies.push({ kind: 'lantern', at: new Vector3(), velocity: new Vector3(), radius: 1.6, spin: 0.5 + k * 0.13, axis: new Vector3(0.31, 0.9, 0.3).normalize(), phase: k * 1.7 + i, broken: 0 });
      this.wheels.push(wheel);
    });
    [[2, 0.3], [2, 0.62], [3, 0.24], [3, 0.52]].forEach(([region, part], i) => {
      this.gales.push({ at: new Vector3(), radius: 8, side: i % 2 ? -1 : 1 });
      this.galeFrames.push({ frame: place(region, part), swing: 15, pace: 0.5 + i * 0.05, phase: i * 1.9 });
    });
    for (let i = 0; i < 9; i++) {
      const across = [-13, 4, 14, -5, 10, -15, 0, 12, -9][i];
      this.falls.push({ frame: place(4, 0.36 + i * 0.055), body: this.bodies.length, across, period: 8.5 + (i % 3), phase: i * 2.3 });
      this.bodies.push({ kind: 'boulder', at: new Vector3(), velocity: new Vector3(), radius: 2.9, spin: 0.9 + (i % 4) * 0.45, axis: axis(i), phase: i, broken: 0 });
    }
    this.update(0);
    for (const b of this.bodies) this.places.push(course.nearest(b.at));
    for (const g of this.gales) this.galePlaces.push(course.nearest(g.at));
  }

  update(time: number): void {
    for (const b of this.bodies) if (b.broken > 0) b.broken = Math.max(0, b.broken - (time - this.time));
    this.time = time;
    for (const w of this.wheels) for (let k = 0; k < w.count; k++) {
      const b = this.bodies[w.first + k];
      this.onWheel(w, k, time - 0.02, b.velocity); this.onWheel(w, k, time, b.at); b.velocity.subVectors(b.at, b.velocity).multiplyScalar(50);
    }
    for (const f of this.falls) {
      const b = this.bodies[f.body], t = (time + f.phase) % f.period;
      this.falling(f, time, b.at); b.velocity.set(0, t > HANG ? -GRAVITY * (t - HANG) : 0, 0);
      // A new boulder takes the place of the one that has burst below.
      if (t < 0.1) b.broken = 0;
    }
    this.galeFrames.forEach((g, i) => {
      const gale = this.gales[i], sway = Math.sin(time * g.pace + g.phase) * g.swing;
      gale.at.copy(g.frame.position).addScaledVector(g.frame.right, sway);
    });
  }

  /** The body of the last contact. */
  struck: Drifter | null = null;

  touch(centre: Vector3, radius: number, out: Contact): boolean {
    let deepest = 0;
    this.struck = null;
    for (const b of this.bodies) {
      const reach = b.radius + radius;
      if (b.broken > 0 || Math.abs(b.at.x - centre.x) > reach || Math.abs(b.at.z - centre.z) > reach) continue;
      away.subVectors(centre, b.at);
      const d = away.length(), depth = reach - d;
      if (depth <= deepest) continue;
      deepest = depth; this.struck = b;
      if (d > 1e-4) out.normal.copy(away).multiplyScalar(1 / d); else out.normal.set(0, 1, 0);
      out.depth = depth; out.point.copy(b.at).addScaledVector(out.normal, b.radius);
    }
    return deepest > 0;
  }

  /** 0..1 while a boulder gathers above the route, 1 afterwards. */
  formed(index: number): number { const f = this.falls[index - this.falls[0].body]; return !f ? 1 : Math.min(1, ((this.time + f.phase) % f.period) / 0.8); }

  /** Places that loose stones must leave free: lantern wheels, whirlwinds. */
  crowded(along: number, off: number): boolean {
    const far = (place: number) => Math.abs(this.course.wrap(place - along + this.course.length / 2) - this.course.length / 2);
    return (off < 26 && this.wheels.some((w) => far(this.places[w.first]) < 22)) || (off < 34 && this.galePlaces.some((g) => far(g) < 24));
  }

  /** Adds the pull of whirlwinds to a velocity: around the column, and upwards. Returns the strength 0..1. */
  stir(at: Vector3, velocity: Vector3, dt: number): number {
    for (const g of this.gales) {
      const x = at.x - g.at.x, z = at.z - g.at.z, d = Math.hypot(x, z);
      if (d > g.radius * 1.5 || d < 0.01) continue;
      const s = Math.min(1, 1.5 - d / g.radius) * dt;
      velocity.x += (-z / d) * g.side * 85 * s - (x / d) * 14 * s; velocity.z += (x / d) * g.side * 85 * s - (z / d) * 14 * s;
      velocity.y += 26 * s; velocity.multiplyScalar(1 - 0.35 * s);
      return s / dt;
    }
    return 0;
  }

  /** Only bodies on the next stretch of the route matter to a pilot. */
  near(index: number, along: number): boolean { return this.course.wrap(this.places[index] - along + 30) < 260; }

  /** Where a body will be in some seconds. The result is reused by the next call. */
  ahead(index: number, seconds: number): Vector3 {
    for (const w of this.wheels) if (index >= w.first && index < w.first + w.count) return this.onWheel(w, index - w.first, this.time + seconds, this.guess);
    return this.falling(this.falls[index - this.falls[0].body], this.time + seconds, this.guess);
  }

  private onWheel(w: Wheel, k: number, time: number, out: Vector3): Vector3 {
    const { phase } = this.bodies[w.first + k], a = w.phase + time * w.pace + (k / w.count) * Math.PI * 2;
    const reach = w.reach + Math.sin(time * 0.7 + phase) * 2.5;
    return out.copy(w.frame.position).addScaledVector(w.frame.right, Math.cos(a) * reach).addScaledVector(w.frame.up, Math.sin(a) * reach * 0.8)
      .addScaledVector(w.frame.forward, Math.sin(phase * 3) * 9);
  }

  private falling(f: Fall, time: number, out: Vector3): Vector3 {
    const t = (time + f.phase) % f.period, fall = Math.max(0, t - HANG), shake = t < HANG ? (t / HANG) ** 2 * 0.12 : 0;
    out.copy(f.frame.position).addScaledVector(f.frame.right, f.across + Math.sin(t * 41) * shake);
    out.y += FALL_ABOVE - 0.5 * GRAVITY * fall * fall;
    return out;
  }
}
