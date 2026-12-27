import type { Vector3 } from 'three';

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
/** Frame-rate independent blend factor for exponential smoothing with the given time constant. */
export const ease = (dt: number, time: number) => 1 - Math.exp(-dt / time);
export const wrapAngle = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
/** Unit vector for a yaw (left positive, 0 is -Z) and a climb angle. */
export const heading = (yaw: number, climb: number, out: Vector3) =>
  out.set(-Math.sin(yaw) * Math.cos(climb), Math.sin(climb), -Math.cos(yaw) * Math.cos(climb));

/** Small seeded generator (mulberry32), so that a race can be repeated exactly. */
export class Dice {
  constructor(private state: number) {}
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(lo: number, hi: number): number { return lo + (hi - lo) * this.next(); }
  chance(p: number): boolean { return this.next() < p; }
}

/** A key as an analogue axis: rises over a few frames so that short taps give small corrections, and lets go faster. */
export function ramp(now: number, want: number, dt: number): number {
  const rate = want === 0 || want * now < 0 ? 11 : 5.5;
  return now + clamp(want - now, -rate * dt, rate * dt);
}
