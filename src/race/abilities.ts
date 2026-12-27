import { Vector3 } from 'three';
import { ABILITY_STORE } from '../shared/abilities';
import type { Course, Frame } from '../shared/course';
import type { Signals } from '../shared/signals';
import type { AbilityKind, Orb, Solids } from '../shared/types';
import { newContact } from './collide';
import type { Flyer } from './flyer';
import type { Hazards } from './hazards';
import type { Loose } from './loose';
import { clamp } from './maths';
import { TUNE as T } from './tuning';

/** Every orb: its place in rings from the start line, metres to the right and up from the route, and its kind. Rows of relics hang at 2.5, 5.5, 8.5 and so on. */
const ORBS: [number, number, number, AbilityKind][] = [
  [0.5, -7, 1, 'surge'], [0.5, 7, 1, 'thunder'],
  [1.5, 0, 5, 'gate'],
  [3.5, -8, 0, 'surge'], [3.5, 9, 4, 'frost'],
  [4.5, 0, -3, 'thunder'],
  [6.45, -8, 2, 'gate'], [6.45, 8, 0, 'surge'],
  [7.35, 0, 4, 'thunder'],
  [9.3, 3, 0, 'surge'],
  [10.5, -9, 3, 'frost'], [10.5, 8, 0, 'gate'],
  [12.5, -7, 2, 'surge'], [12.5, 7, 2, 'thunder'],
  [13.5, 0, 5, 'gate'],
  [15.5, 9, 4, 'frost'], [15.5, -8, 0, 'surge'],
  [16.5, 0, -3, 'thunder'],
  [18.5, -8, 1, 'surge'], [18.5, 8, 1, 'gate'],
  [19.4, 0, 3, 'thunder'],
  [21.5, -7, 0, 'surge'], [21.5, 7, 2, 'gate'],
  [22.5, 0, 4, 'thunder'],
];

/** An opened gate that its rider has not reached yet. */
interface Passage { open: boolean; at: Vector3; way: Vector3; exit: Vector3; exitWay: Vector3; along: number; age: number }
/** A blizzard on its way over the field. age is Infinity when none is out. */
interface Storm { at: Vector3; age: number; met: boolean[] }

/** What the rules must do when a rider stands somewhere else from one moment to the next. */
export interface Book {
  /** The most metres anyone may have flown after a gate: just before the finish of the last lap. */
  most: number;
  /** Distance, rings and safety net continue at the new place. */
  jumped(f: Flyer, travelled: number): void;
}

const frame: Frame = { position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3() };
const way = new Vector3(), off = new Vector3(), from = new Vector3(), to = new Vector3(), contact = newContact();

/** How far the front of a blizzard has come after so many seconds. It starts at once and gathers speed, so that the whole field is under it within about three seconds. */
export const frontAt = (age: number): number => T.frontSpeed * age + T.frontPush * age * age;

/** Orbs on the route and the four abilities they hold. */
export class Abilities {
  readonly orbs: Orb[] = [];
  /** Seconds since the human was last caught by a rival, and since any rival called a blizzard. Rivals hold back for a while after both. */
  peace = Infinity;
  calm = Infinity;
  private readonly passages: Passage[];
  private readonly storms: Storm[];
  /** Seconds until the bolt of each rider lands, 0 when none was called. */
  private readonly bolts: number[];

  constructor(private readonly course: Course, private readonly solids: Solids, private readonly hazards: Hazards, private readonly signals: Signals, private readonly loose: Loose | null, private readonly book: Book, riders: number, withOrbs: boolean) {
    const gap = course.length / course.rings.length, each = <V>(make: () => V) => Array.from({ length: riders }, make);
    if (withOrbs) for (const [ring, across, up, kind] of ORBS) {
      const f = course.frame(ring * gap);
      this.orbs.push({ kind, at: f.position.addScaledVector(f.right, across).addScaledVector(f.up, up), along: ring * gap, away: 0 });
    }
    this.passages = each(() => ({ open: false, at: new Vector3(), way: new Vector3(), exit: new Vector3(), exitWay: new Vector3(), along: 0, age: 0 }));
    this.storms = each(() => ({ at: new Vector3(), age: Infinity, met: each(() => false) }));
    this.bolts = each(() => 0);
  }

  /** Called once per step, after everyone has moved. */
  step(dt: number, flyers: Flyer[]): void {
    this.peace += dt; this.calm += dt;
    this.collect(dt, flyers);
    for (let i = 0; i < flyers.length; i++) {
      const f = flyers[i];
      if (this.bolts[i] > 0) { if (f.racer.out) this.bolts[i] = 0; else if ((this.bolts[i] -= dt) <= 0) this.land(f, flyers); }
      if (this.passages[i].open) this.lead(f, this.passages[i], dt);
      if (this.storms[i].age < Infinity) this.roll(f, this.storms[i], dt, flyers);
    }
  }

  private collect(dt: number, flyers: Flyer[]): void {
    for (const orb of this.orbs) {
      if (orb.away > 0) { orb.away = Math.max(0, orb.away - dt); continue; }
      for (const f of flyers) {
        const r = f.racer;
        if (r.out || r.done || r.frozen > 0 || f.at.distanceToSquared(orb.at) > T.orbReach * T.orbReach) continue;
        orb.away = T.orbReturn;
        const full = r.abilities[orb.kind] >= ABILITY_STORE;
        if (full) r.charge = Math.min(1, r.charge + T.orbCharge); else r.abilities[orb.kind]++;
        this.signals.send('collect', { racer: r.id, kind: orb.kind, full });
        break;
      }
    }
  }

  /** True while this ability of this rider is still at work: a second press then waits, so that no charge is wasted. */
  busy(f: Flyer, kind: AbilityKind): boolean {
    const i = f.racer.id;
    if (kind === 'surge') return f.racer.surged > 0;
    return kind === 'thunder' ? this.bolts[i] > 0 : kind === 'gate' ? this.passages[i].open : this.storms[i].age < Infinity;
  }

  /** Whether a gate opened now would come out far enough ahead to be worth a charge. */
  room(f: Flyer): boolean { return this.book.most - f.racer.travelled > T.gateLeast; }

  /** Returns false when nothing happened and the charge is still there. */
  use(f: Flyer, kind: AbilityKind): boolean {
    const r = f.racer;
    if (r.abilities[kind] <= 0 || r.done || r.frozen > 0 || r.shocked > 0 || this.busy(f, kind) || (kind === 'gate' && !this.room(f))) return false;
    r.abilities[kind]--; r.cast = 0; r.casting = kind;
    this.signals.send('ability', { racer: r.id, kind });
    if (kind === 'surge') {
      r.surged = T.surgeTime; r.stunned = 0; f.velocity.addScaledVector(way.copy(f.velocity).normalize(), T.surgeKick);
    } else if (kind === 'thunder') this.bolts[r.id] = T.thunderDelay;
    else if (kind === 'gate') this.open(f);
    else {
      const s = this.storms[r.id];
      s.at.copy(f.at); s.age = 0; s.met.fill(false); s.met[r.id] = true;
      if (!r.human) this.calm = 0;
      this.signals.send('blizzard', { racer: r.id, at: s.at, seconds: T.blizzardTime });
    }
    return true;
  }

  /** Takes back what is under way: the rider is out, or stands somewhere else. A gate that was never reached gives its charge back. */
  cancel(f: Flyer): void {
    const p = this.passages[f.racer.id];
    if (p.open) { p.open = false; if (!f.racer.done) f.racer.abilities.gate = Math.min(ABILITY_STORE, f.racer.abilities.gate + 1); }
  }

  /** The blizzard a rider will meet, in metres before its front arrives; Infinity when there is none. */
  coming(f: Flyer): number {
    let nearest = Infinity;
    for (const s of this.storms) if (s.age < Infinity && !s.met[f.racer.id]) nearest = Math.min(nearest, Math.max(0, s.at.distanceTo(f.at) - frontAt(s.age)));
    return nearest;
  }

  // Thunder

  private land(f: Flyer, flyers: Flyer[]): void {
    this.bolts[f.racer.id] = 0; f.racer.charge = Math.min(1, f.racer.charge + T.thunderCharge);
    this.signals.send('thunder', { racer: f.racer.id, at: f.at, radius: T.thunderRadius });
    for (const o of flyers) {
      if (o === f) continue;
      off.subVectors(o.at, f.at);
      const d = off.length();
      if (d > T.thunderRadius || !this.catches(o, f, 'thunder', T.shockTime)) continue;
      const near = 1 - 0.5 * (d / T.thunderRadius), side = o.racer.id % 2 ? 1 : -1;
      if (d > 0.5) off.multiplyScalar(1 / d); else off.set(1, 0, 0);
      o.racer.stunned = o.racer.shocked = T.shockTime; o.racer.charge *= 0.7;
      off.multiplyScalar(T.thunderThrow * near).setY(off.y * 0.4 + T.thunderThrow * 0.45 * near);
      way.copy(o.velocity); o.velocity.multiplyScalar(T.thunderKeep).add(off); o.speed = o.velocity.length(); o.jolt(way.subVectors(o.velocity, way));
      way.copy(o.velocity).normalize().multiplyScalar(6 * side * near); way.y += 1.1 * side; o.twist(way);
    }
    // The caster is unharmed, also by what the bolt throws about.
    f.clear = T.thunderClear;
    this.loose?.blast(f.at, T.thunderRadius * 0.6, T.thunderPressure, way.copy(f.velocity).normalize());
  }

  /** Whether an attack reaches a rider at all. A ward takes it and is gone. */
  private catches(o: Flyer, by: Flyer, kind: 'thunder' | 'frost', seconds: number): boolean {
    const r = o.racer;
    if (r.out || r.done || o.ghost > 0 || o.mercy > 0 || o.immune > 0) return false;
    o.immune = T.immunity;
    if (r.warded > 0) { r.warded = 0; o.mercy = T.mercy; return false; }
    o.mercy = seconds + 1; r.surged = 0; this.cancel(o);
    if (r.human && !by.racer.human) this.peace = 0;
    this.signals.send('afflict', { racer: r.id, by: by.racer.id, kind, seconds });
    return true;
  }

  // Frost

  private roll(f: Flyer, s: Storm, dt: number, flyers: Flyer[]): void {
    s.age += dt;
    const reach = frontAt(s.age);
    let left = false;
    for (let i = 0; i < flyers.length; i++) {
      if (s.met[i]) continue;
      const o = flyers[i];
      if (o.racer.out || o.at.distanceToSquared(s.at) > reach * reach) { left ||= !o.racer.out; continue; }
      s.met[i] = true;
      if (!this.catches(o, f, 'frost', T.frostTime)) continue;
      o.racer.frozen = T.frostTime; o.racer.spin = 0; o.broken = 0; o.racer.braking = false;
    }
    if (!left) s.age = Infinity;
  }

  // Gate

  private open(f: Flyer): void {
    const p = this.passages[f.racer.id], speed = Math.max(f.speed, 1);
    way.copy(f.velocity).multiplyScalar(1 / speed);
    let far = Math.max(T.gateNear, speed * T.gateTime);
    // In front of a wall the gate opens this side of it.
    const free = this.solids.cast(f.at, way, far + 6);
    if (free < far + 6) far = Math.max(3, free - 6);
    p.open = true; p.age = 0; p.way.copy(way); p.at.copy(f.at).addScaledVector(way, far);
    p.along = this.exit(f, Math.min(f.racer.travelled + far + T.gateReach, this.book.most), far / speed);
    this.course.frame(p.along, frame); p.exit.copy(frame.position); p.exitWay.copy(frame.forward);
    this.signals.send('gate', { racer: f.racer.id, at: p.at, way: p.way, exit: p.exit, exitWay: p.exitWay, radius: T.gateRadius });
  }

  /** The first place from here on that is free of rings, hazards and solid things; before the finish it is looked for backwards. */
  private exit(f: Flyer, wanted: number, seconds: number): number {
    const gap = this.course.length / this.course.rings.length;
    for (let i = 0; i < 16; i++) {
      const s = wanted + (wanted + 80 > this.book.most ? -i : i) * 5;
      if (s > this.book.most || s < f.racer.travelled) break;
      const ring = Math.abs(s / gap - Math.round(s / gap)) * gap, along = this.course.wrap(s);
      if (ring < T.gateRadius + 9 || this.hazards.crowded(along, 0)) continue;
      this.course.frame(along, frame);
      if (this.solids.touch(frame.position, T.gateRadius + 2, contact) || this.solids.cast(frame.position, frame.forward, 60) < 60 || this.struck(along, seconds)) continue;
      return s;
    }
    return wanted;
  }

  /** Whether a boulder or a lantern will be in the way at the time of the exit. */
  private struck(along: number, seconds: number): boolean {
    for (let i = 0; i < this.hazards.bodies.length; i++) {
      if (!this.hazards.near(i, along)) continue;
      const reach = this.hazards.bodies[i].radius + T.gateRadius;
      for (let k = 0; k < 3; k++) if (this.hazards.ahead(i, seconds + k * 0.25).distanceToSquared(to.copy(frame.position).addScaledVector(frame.forward, k * 20)) < reach * reach) return true;
    }
    return false;
  }

  /** Draws the rider to the middle of the open gate and, once through, puts them where it leads. */
  private lead(f: Flyer, p: Passage, dt: number): void {
    p.age += dt;
    if (f.racer.done || p.age > T.gateWait) { this.cancel(f); return; }
    off.subVectors(f.at, p.at);
    const past = off.dot(p.way);
    off.addScaledVector(p.way, -past);
    if (past < 0 || off.lengthSq() > T.gateRadius * T.gateRadius) {
      way.copy(f.velocity).addScaledVector(p.way, -f.velocity.dot(p.way));
      f.velocity.addScaledVector(off, -T.gatePull * dt).addScaledVector(way, -T.gateHold * dt);
      // Whoever has been carried past the rim turns no more towards it.
      if (past > T.gateRadius * 2) this.cancel(f);
      return;
    }
    p.open = false;
    // The place within the ring stays the same, seen by the rider: left stays left.
    from.copy(f.at);
    way.set(-p.way.z, 0, p.way.x).normalize(); const across = off.dot(way), high = off.dot(to.crossVectors(way, p.way));
    way.set(-p.exitWay.z, 0, p.exitWay.x).normalize(); to.crossVectors(way, p.exitWay).multiplyScalar(high).addScaledVector(way, across).add(p.exit).addScaledVector(p.exitWay, Math.min(past, 2));
    f.leap(to, p.exitWay, clamp(f.speed + T.gatePush, T.gateSlowest, 220));
    f.ghost = Math.max(f.ghost, T.gateGrace); f.spared = Math.max(f.spared, T.gateGrace * 2);
    this.book.jumped(f, p.along);
    this.signals.send('jump', { racer: f.racer.id, from, to });
  }
}
