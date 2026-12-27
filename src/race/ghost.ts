import { Euler, Vector3 } from 'three';
import type { Course } from '../shared/course';
import { newRacer } from '../shared/racer';
import type { Outfit, Racer, SkyKind } from '../shared/types';
import type { Flyer } from './flyer';
import { clamp, mix, smooth, wrapAngle } from './maths';

/** Race steps between two samples: ten samples per second. */
const EVERY = 12, RATE = 10, FIELDS = 8, VERSION = 1, STEP_ASIDE = 4.4;
/** Numbers are kept as 16 bit integers: 5 cm for places, a ten thousandth of a half turn for angles. */
const METRE = 20, ANGLE = 10000 / Math.PI;
/** Storms bring gusts, so each sky has its own best run. */
const keyFor = (laps: number, sky: SkyKind) => `aetherwood.ghost.${laps}${sky === 'day' ? '' : `.${sky}`}`;

/** A run against the clock: when each ring was passed, and the flight itself. */
export interface Run { time: number; outfit: number; rings: number[]; path: Int16Array }

/** Writes down a flight while it happens. */
export class Recorder {
  private path = new Int16Array(FIELDS * RATE * 120);
  private samples = 0;
  private steps = 0;
  readonly rings: number[] = [];

  sample(f: Flyer): void {
    if (this.steps++ % EVERY) return;
    if ((this.samples + 1) * FIELDS > this.path.length) { const longer = new Int16Array(this.path.length * 2); longer.set(this.path); this.path = longer; }
    const r = f.racer, o = this.samples++ * FIELDS, p = this.path;
    p[o] = Math.round(f.at.x * METRE); p[o + 1] = Math.round(f.at.y * METRE); p[o + 2] = Math.round(f.at.z * METRE);
    p[o + 3] = Math.round(wrapAngle(f.yaw) * ANGLE); p[o + 4] = Math.round(f.climb * ANGLE); p[o + 5] = Math.round(f.bank * ANGLE);
    p[o + 6] = (Math.round(clamp(r.turn, -1, 1) * 100) + 128) * 256 + Math.round(clamp(r.pitch, -1, 1) * 100) + 128 - 32768;
    p[o + 7] = (Math.round(r.spin * 1000) << 3) | (r.spinSide < 0 ? 4 : 0) | (r.braking ? 2 : 0) | (r.boosting ? 1 : 0);
  }

  finish(time: number, outfit: number): Run { return { time, outfit, rings: this.rings.slice(), path: this.path.slice(0, this.samples * FIELDS) }; }
}

const from = new Vector3(), to = new Vector3(), attitude = new Euler(0, 0, 0, 'YXZ');

/** Flies a recorded run again. */
export class Ghost {
  readonly racer: Racer;
  private readonly count: number;

  constructor(readonly run: Run, private readonly course: Course, outfit: Outfit) {
    this.racer = newRacer(12, outfit, false); this.racer.name = 'Best run'; this.count = run.path.length / FIELDS;
    this.pose(0);
  }

  /** Puts the racer where the run was after so many seconds. It waits beside the player at the start and slides into its line. */
  pose(time: number): void {
    const r = this.racer, p = this.run.path, u = clamp(time * RATE, 0, this.count - 1.001), i = Math.floor(u), k = u - i, o = i * FIELDS, n = o + FIELDS;
    this.place(i, from); this.place(i + 1, to);
    // A return to the route is a jump, not a flight.
    const jump = from.distanceToSquared(to) > 900;
    r.velocity.subVectors(to, from).multiplyScalar(jump ? 0 : RATE);
    if (jump) r.position.copy(k < 0.5 ? from : to);
    else for (const axis of [0, 1, 2]) r.position.setComponent(axis, this.curve(i, axis, k));
    const turn = (a: number) => p[o + a] / ANGLE + wrapAngle((p[n + a] - p[o + a]) / ANGLE) * k;
    r.orientation.setFromEuler(attitude.set(turn(4), turn(3), -turn(5)));
    const aside = STEP_ASIDE * (1 - smooth(time / 2.5));
    if (aside > 0) r.position.addScaledVector(from.set(1, 0, 0).applyQuaternion(r.orientation), aside);
    const stick = p[o + 6] + 32768, flags = p[o + 7];
    r.turn = ((stick >> 8) - 128) / 100; r.pitch = ((stick & 255) - 128) / 100;
    r.boosting = time > 0 && (flags & 1) > 0; r.braking = (flags & 2) > 0; r.spinSide = flags & 4 ? -1 : 1;
    const spin = flags >> 3, next = p[n + 7] >> 3;
    r.spin = spin && next > spin ? mix(spin, next, k) / 1000 : spin / 1000;
    this.progress(time);
  }

  private place(i: number, out: Vector3): void {
    const o = clamp(i, 0, this.count - 1) * FIELDS, p = this.run.path;
    out.set(p[o] / METRE, p[o + 1] / METRE, p[o + 2] / METRE);
  }

  /** Catmull-Rom through four samples, which rounds off the 5 cm steps and the corners. */
  private curve(i: number, axis: number, k: number): number {
    const p = this.run.path, at = (j: number) => p[clamp(j, 0, this.count - 1) * FIELDS + axis] / METRE, a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    // Beside a jump the outer points would pull the curve away.
    if (Math.abs(a - b) > 25 || Math.abs(d - c) > 25) return mix(b, c, k);
    return b + 0.5 * k * (c - a + k * (2 * a - 5 * b + 4 * c - d + k * (3 * (b - c) + d - a)));
  }

  /** Distance and lap, from the times at the rings. */
  private progress(time: number): void {
    const r = this.racer, { rings } = this.run, n = this.course.rings.length, gap = this.course.length / n;
    let k = 0; while (k < rings.length && rings[k] <= time) k++;
    const last = k ? rings[k - 1] : 0;
    r.travelled = k ? (k - 1 + (k < rings.length ? (time - last) / (rings[k] - last) : 0)) * gap : 0;
    r.along = this.course.wrap(r.travelled); r.nextRing = k % n; r.lap = Math.max(1, Math.ceil(k / n)); r.done = time >= this.run.time; r.totalTime = Math.min(time, this.run.time);
  }
}

/** The best run of each race length and sky stays on this device. Anything unreadable counts as no run. */
export function loadRun(laps: number, sky: SkyKind, outfits: number): Run | null {
  try {
    const d = JSON.parse(localStorage.getItem(keyFor(laps, sky)) ?? 'null') as { version: number; time: number; outfit: number; rings: number[]; path: string } | null;
    if (!d || d.version !== VERSION || !(d.time > 0) || !Array.isArray(d.rings) || !d.rings.length || !d.rings.every((t) => Number.isFinite(t))) return null;
    const bytes = Uint8Array.from(atob(d.path), (c) => c.charCodeAt(0)), path = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    if (path.length < FIELDS * 2 || path.length % FIELDS) return null;
    return { time: d.time, outfit: clamp(Math.floor(d.outfit) || 0, 0, outfits - 1), rings: d.rings, path };
  } catch { return null; }
}

/** About 21 KB per lap. A full or closed store only means that the run is not kept. */
export function saveRun(laps: number, sky: SkyKind, run: Run): boolean {
  const bytes = new Uint8Array(run.path.buffer, run.path.byteOffset, run.path.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  try { localStorage.setItem(keyFor(laps, sky), JSON.stringify({ version: VERSION, time: run.time, outfit: run.outfit, rings: run.rings.map((t) => +t.toFixed(3)), path: btoa(text) })); return true; } catch { return false; }
}
