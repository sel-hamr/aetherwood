import { Vector3 } from 'three';
import type { Course, Frame } from '../shared/course';
import { OUTFITS } from '../shared/outfits';
import type { Signals } from '../shared/signals';
import type { Contact, Racer, RaceSetup, Solids } from '../shared/types';
import { Abilities, type Book } from './abilities';
import { advance, bump, newContact, Obstacles } from './collide';
import { type Controls, Flyer, idle } from './flyer';
import { Recorder } from './ghost';
import { type Drifter, Hazards } from './hazards';
import { Line } from './line';
import { Loose, type Shapes } from './loose';
import { clamp, Dice, ease, wrapAngle } from './maths';
import { Powers } from './powers';
import { Rival } from './rival';
import { TUNE as T } from './tuning';

/** Rule book for one rider. */
interface Log {
  lapStart: number;
  far: number; wrong: number; stuck: number; stuckFrom: number;
  /** Metres along the route of the last place where all was well. */
  safe: number;
  near: number; nearTime: number; nearRest: number;
  combo: number; warned: number;
  /** Seconds until the next word about a stone, and since the rider was knocked out. */
  knocked: number; gone: number;
  /** How close the nearest wall is, 0..1, and how rough the air is there. */
  wall: number;
  /** On the grid: when this rival starts to rev, in seconds before the signal. */
  eager: number;
}

const frame: Frame = { position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3() };
const point = new Vector3(), away = new Vector3(), contact: Contact = newContact(), last = new Vector3();
const point2 = new Vector3();
const FREE = idle(), LEAVING = { ...idle(), pitch: 1, throttle: 0.7 };

/** The whole race without any drawing: same inputs and seed give the same race. */
export class Simulation {
  readonly flyers: Flyer[] = [];
  readonly hazards: Hazards;
  readonly powers: Powers;
  readonly abilities: Abilities;
  readonly obstacles: Obstacles;
  readonly line: Line;
  /** Loose stones and fragments; null in tests that do not need them. */
  readonly loose: Loose | null;
  /** The player's flight in a trial, and the times of the run to beat at each ring. */
  readonly recorder: Recorder | null;
  pace: readonly number[] | null = null;
  /** Seconds until the last rider drops out of a knockout, Infinity when nobody will. */
  cut = Infinity;
  /** Seconds until the start signal, for the engines on the grid. */
  countdown = Infinity;
  private readonly interval: number;
  /** Seconds since the start signal; hazards also move before it. */
  time = 0;
  clock = 0;
  started = false;
  private readonly rivals: (Rival | null)[] = [];
  private readonly log: Log[] = [];
  private readonly grid: { at: Vector3; forward: Vector3 }[] = [];
  private readonly dice: Dice;
  private readonly order: Flyer[];
  private finished = 0;
  private readonly arrivals: Racer[] = [];
  private steps = 0;
  /** How long the player has been holding boost before the start signal. */
  private revving = 0;

  /** With `autopilot` the player's seat is flown by a rival too, for tests and for the ride after the finish. */
  constructor(readonly course: Course, solids: Solids, private readonly signals: Signals, readonly setup: RaceSetup, seed: number, line?: Line, autopilot = false, shapes: Shapes | null = null) {
    const trial = setup.kind === 'trial', n = trial ? 1 : clamp(Math.round(setup.riders), 1, 12), seat = Math.floor((n * 2) / 3);
    // Every trial meets the same luck, so that only the flying decides.
    this.dice = new Dice(trial ? 1 : seed);
    this.line = line ?? new Line(course);
    this.hazards = new Hazards(course);
    this.loose = shapes ? new Loose(course, solids, this.hazards, shapes) : null;
    this.powers = new Powers(course, solids, signals, this.dice, this.loose);
    // A knockout has no finish line; elsewhere no gate leads over it.
    const book: Book = { most: setup.kind === 'knockout' && n > 1 ? Infinity : setup.laps * course.length - T.gateBeforeFinish, jumped: (f, travelled) => this.jumped(f, travelled) };
    this.abilities = new Abilities(course, solids, this.hazards, signals, this.loose, book, n, !trial);
    this.recorder = trial ? new Recorder() : null;
    // The field thins out so that the last duel is decided about when the announced distance is flown.
    this.interval = clamp((setup.laps * T.knockoutLap - T.knockoutGrace) / Math.max(1, n - 1), T.knockoutLeast, T.knockoutMost);
    if (setup.kind === 'knockout' && n > 1) this.cut = T.knockoutGrace + this.interval;
    this.obstacles = new Obstacles(course, solids, this.hazards);
    for (let id = 0; id < n; id++) {
      // The player starts two thirds down the grid: something to win, and riders to watch.
      const slot = id === 0 ? seat : id <= seat ? id - 1 : id, row = Math.floor(slot / 4), column = slot % 4;
      const behind = 22 + row * 13 + (column % 2) * 4;
      course.frame(-behind, frame);
      const at = frame.position.clone().addScaledVector(frame.right, (Math.min(n - row * 4, 4) - 1) * -3.75 + column * 7.5).addScaledVector(frame.up, row * 1.6 - 3);
      const f = new Flyer(id, OUTFITS[(setup.outfit + id) % OUTFITS.length], id === 0 && !autopilot);
      f.place(at, frame.forward, 0);
      f.racer.travelled = -behind; f.racer.along = course.wrap(-behind); f.racer.rank = slot + 1;
      this.grid.push({ at, forward: frame.forward.clone() }); this.flyers.push(f);
      this.rivals.push(f.racer.human ? null : new Rival(f, setup.skill, this.dice));
      this.log.push({ lapStart: 0, far: 0, wrong: 0, stuck: 0, stuckFrom: -behind, safe: -behind, near: Infinity, nearTime: 0, nearRest: 0, combo: 0, warned: 0, knocked: 0, gone: 0, wall: 0, eager: this.dice.range(0.3, 1.6) });
    }
    this.order = [...this.flyers].sort((a, b) => a.racer.rank - b.racer.rank);
  }

  get allDone(): boolean { return this.finished === this.flyers.length; }

  /** 0 far from the finish, up to 1 at the last ring of the player's race. */
  get lastRing(): number {
    const r = this.flyers[0].racer, left = this.setup.laps * this.course.length - r.travelled;
    return this.setup.kind === 'knockout' && this.flyers.length > 1 ? 0 : clamp(1 - left / 330, 0, 1);
  }

  /** Frees the memory of the loose bodies, which lies outside of the garbage collector. */
  dispose(): void { this.loose?.dispose(); }

  start(): void {
    this.started = true;
    if (this.setup.kind === 'trial') { this.clock = T.trialClock; for (const b of this.hazards.bodies) b.broken = 0; }
    this.flyers.forEach((f, i) => {
      const rival = this.rivals[i];
      const perfect = rival ? this.dice.chance(rival.talent.reflex * 0.8) : this.revving > 0 && this.revving < 0.55;
      f.launchThrust = perfect ? T.perfectLaunchThrust : T.launchThrust;
      if (perfect) { f.racer.charge = Math.min(1, f.racer.charge + 0.2); if (!rival) this.signals.send('notice', { text: 'Perfect launch' }); }
    });
  }

  /** One fixed step of TUNE.step seconds. */
  step(player: Controls = FREE): void {
    const dt = T.step;
    this.clock += dt; this.steps++;
    this.hazards.update(this.clock); this.land(); this.loose?.step(this.flyers);
    if (!this.started) { this.revving = player.boost ? this.revving + dt : 0; this.hover(player.boost); return; }
    this.time += dt;
    const lead = this.flyers.find((f) => f.racer.human) ?? null;
    const swept = this.steps % 4 === 0;
    this.flyers.forEach((f, i) => {
      f.keep();
      const rival = this.rivals[i];
      if (f.racer.out && !this.leave(f, this.log[i], dt)) return;
      f.racer.rev = Math.max(0, f.racer.rev - dt * 2);
      if (f.racer.out && !f.racer.human) Object.assign(f.controls, LEAVING, { turn: i % 2 ? 0.5 : -0.5 });
      else if (rival) rival.think(dt, this, lead); else Object.assign(f.controls, player);
      this.fly(f, this.log[i], dt);
    });
    this.contacts();
    if (swept) { this.wakes(); this.flyers.forEach((f, i) => { if (f.ghost !== Infinity) { this.nearMisses(f, this.log[i], dt * 4); this.airAround(f, this.log[i]); this.glance(f, dt * 4); } }); }
    this.powers.step(dt, this.flyers); this.abilities.step(dt, this.flyers);
    this.flyers.forEach((f, i) => { if (f.racer.out && !f.racer.human) return; if (f.controls.power) this.powers.use(f, this.flyers); this.ask(f, dt); this.progress(f, this.log[i], dt); });
    if (this.recorder && !this.flyers[0].racer.done) this.recorder.sample(this.flyers[0]);
    this.rank(); this.knockout(dt);
    // Two riders can cross the line within one step: the interpolated time decides, not the seat number.
    if (this.arrivals.length) {
      this.arrivals.sort((a, b) => a.totalTime - b.totalTime);
      for (const r of this.arrivals) this.signals.send('finish', { racer: r.id, rank: ++this.finished, time: r.totalTime });
      this.arrivals.length = 0;
    }
  }

  /** Puts a rider back on the route, just behind the last good place. */
  recover(f: Flyer): void {
    const log = this.log[f.racer.id];
    if (f.ghost > 0.6 || f.racer.frozen > 0 || !this.started) return;
    this.abilities.cancel(f);
    const along = log.safe - 12;
    this.course.frame(along, frame);
    f.place(frame.position, frame.forward, 48);
    f.ghost = 1.6; f.racer.stunned = f.racer.shocked = f.racer.surged = f.rush = 0; f.slipstream = 0;
    f.racer.travelled = along; f.racer.along = this.course.wrap(along);
    log.far = log.wrong = log.stuck = 0; log.stuckFrom = along; log.near = Infinity; log.nearTime = 0;
  }

  /** Hands the player's glider to the autopilot after the finish. */
  relieve(f: Flyer): void { this.rivals[f.racer.id] = new Rival(f, 'relaxed', this.dice); f.racer.power = null; this.strip(f); }

  /** Whoever is through with the race has no abilities left. */
  private strip(f: Flyer): void { this.abilities.cancel(f); const a = f.racer.abilities; a.surge = a.thunder = a.gate = a.frost = 0; f.asked = null; }

  /** A press waits a moment for a rider who is stunned by thunder, in the ice, or still busy with the last one. */
  private ask(f: Flyer, dt: number): void {
    const { ability } = f.controls;
    if (ability) { f.asked = ability; f.askTime = T.askTime; }
    if (!f.asked) return;
    const kind = f.asked, held = f.racer.abilities[kind];
    if (this.abilities.use(f, kind) || !held) { f.asked = null; return; }
    if ((f.askTime -= dt) > 0) return;
    f.asked = null;
    if (kind === 'gate' && f.racer.human && !this.abilities.room(f)) this.signals.send('notice', { text: 'Too close to the finish for a gate' });
  }

  /** A gate has moved a rider: the flight goes on from there as if the metres between had been flown, without their rings. */
  private jumped(f: Flyer, travelled: number): void {
    const r = f.racer, log = this.log[r.id], rings = this.course.rings, gap = this.course.length / rings.length;
    r.travelled = travelled; r.along = this.course.wrap(travelled);
    const next = (Math.floor(r.along / gap) + 1) % rings.length;
    // Someone who had turned back may have passed that ring before: the next one never moves backwards.
    let missed = (next - r.nextRing + rings.length) % rings.length;
    if (missed < rings.length / 2) { r.nextRing = next; for (; missed > 0; missed--) this.mark(this.time); }
    log.far = log.wrong = log.stuck = 0; log.safe = log.stuckFrom = travelled; log.near = Infinity; log.nearTime = log.combo = 0;
  }

  private hover(boost: boolean): void {
    this.flyers.forEach((f, i) => {
      f.keep();
      // Rivals warm their engines too, each in their own time.
      const revs = f.racer.human ? boost : this.countdown < this.log[i].eager;
      f.racer.rev += ((revs ? 1 : 0) - f.racer.rev) * ease(T.step, revs ? 0.16 : 0.25);
      const t = this.clock * 1.7 + i * 1.3, g = this.grid[i];
      f.at.copy(g.at); f.at.y += Math.sin(t) * 0.35; f.bank = Math.sin(t * 0.7) * 0.05;
      f.pose();
    });
  }

  private fly(f: Flyer, log: Log, dt: number): void {
    f.height = f.at.y - this.obstacles.world.ground(f.at.x, f.at.z);
    this.course.frame(f.racer.along + 25, frame);
    // A centred stick follows the slope of the route, and drifts gently back to its height.
    const drop = clamp((frame.position.y - f.at.y - frame.forward.y * 25) / 260, -0.08, 0.08);
    f.routeSlope = Math.asin(clamp(frame.forward.y, -1, 1)) + drop;
    const ring = this.course.rings[f.racer.nextRing];
    away.subVectors(ring.position, f.at).addScaledVector(ring.forward, 40); f.routeYaw = Math.atan2(-away.x, -away.z);
    if (f.rush > 0.01) {
      // The help of a surge looks at the route half a second ahead, not at the next ring: a bend may lie between.
      this.course.frame(f.racer.along + Math.max(40, f.speed * 0.6), frame);
      away.subVectors(frame.position, f.at); f.routeYaw = Math.atan2(-away.x, -away.z); f.routeSlope = Math.asin(clamp(away.y / Math.max(1, away.length()), -0.75, 0.75));
    }
    const boosting = f.racer.boosting, iced = f.racer.frozen > 0;
    f.fly(dt);
    if (boosting !== f.racer.boosting) this.signals.send('boost', { racer: f.racer.id, on: f.racer.boosting });
    if (f.ghost <= 0 && f.racer.frozen <= 0) this.hazards.stir(f.at, f.velocity, dt);
    if (this.setup.sky === 'storm') this.gale(f);
    const force = advance(f, this.obstacles, dt, point);
    if (this.obstacles.broke) { this.shatter(this.obstacles.broke, f.velocity); this.obstacles.broke = null; }
    // Ice drifts against a wall without harm, and nothing that moves can hurt who is inside.
    if (f.racer.frozen > 0) { f.spared = Math.max(f.spared, 0.1); return; }
    if (iced) this.signals.send('thaw', { racer: f.racer.id });
    if (force > T.scrapeSpeed && f.crashRest <= 0) this.crash(f, log, force);
    log.knocked -= dt;
    if (this.loose && f.ghost <= 0 && f.clear <= 0 && this.loose.strike(f, dt)) this.stone(f, log);
  }

  /** A loose stone was hit: the loss of speed has happened, now what it does to the rider. */
  private stone(f: Flyer, log: Log): void {
    const { at, force, kick, mass } = this.loose!.blow;
    f.speed = f.velocity.length();
    if (kick > T.crashSpeed) {
      if (f.racer.surged > 0 && kick < T.surgeBreak) { /* too light to end a surge */ }
      else if (f.racer.warded > 0) f.racer.warded = 0;
      else { f.racer.surged = 0; const hard = clamp((kick - T.crashSpeed) / 45, 0, 1); f.racer.stunned = Math.max(f.racer.stunned, 0.3 + hard * 0.6); f.racer.charge *= 0.88 - hard * 0.3; }
      if (f.speed < T.pushOff) f.rally = T.pushTime;
      log.near = Infinity; log.nearTime = 0; log.combo = 0;
    }
    if (force > 1.5 && (log.knocked <= 0 || kick > 4)) { log.knocked = 0.12; this.signals.send('knock', { racer: f.racer.id, at, force, mass }); }
  }

  /** A lantern or a boulder breaks into loose pieces. */
  private shatter(body: Drifter, velocity: Vector3): void {
    if (body.kind === 'lantern') this.loose?.burst('chip', this.hazards.bodies.indexOf(body) % 2 ? 0 : 1, body.at, point2.copy(velocity).multiplyScalar(0.55), 9, 0);
    else this.loose?.burst('rubble', 0, body.at, point2.copy(body.velocity).multiplyScalar(-0.06), 14, body.radius * 0.75);
    this.signals.send('shatter', { kind: body.kind === 'lantern' ? 'lantern' : 'stone', at: body.at, velocity: point2 });
  }

  /** Falling boulders end on the ground. */
  private land(): void {
    this.hazards.bodies.forEach((b) => {
      if (b.kind !== 'boulder' || b.broken > 0 || b.velocity.y > -20 || !this.obstacles.world.touch(b.at, b.radius * 0.7, contact)) return;
      b.broken = 99;
      // Far from everyone it only disappears.
      if (this.flyers.some((f) => f.at.distanceToSquared(b.at) < 500 * 500)) this.shatter(b, b.velocity);
    });
  }

  /** Gust fronts of a storm cross the land every few seconds, always in the direction of the rain. */
  private gale(f: Flyer): void {
    const front = (f.at.x * 0.89 + f.at.z * 0.45) / 270 - this.clock * 0.19, swell = Math.max(0, Math.sin(front * Math.PI * 2)) ** 6;
    f.wind.set(0.89, -0.12, 0.45).multiplyScalar(T.stormGust * swell); f.gust = swell;
  }

  /** Rough air close to walls and at the torn edge of a wake. The middle of a wake is calm. */
  private airAround(f: Flyer, log: Log): void {
    const speed = clamp((f.speed - 30) / 50, 0, 1);
    log.wall += ((this.obstacles.world.touch(f.at, T.roughReach, contact) ? clamp(contact.depth / T.roughReach, 0, 0.8) * (contact.normal.y > 0.8 ? 0.35 : 1) : 0) - log.wall) * 0.12;
    f.rough = clamp((log.wall + f.wakeEdge * 0.55 + f.gust * 0.6) * speed, 0, 1);
  }

  /** Where the rider looks: at someone alongside, else to where the route goes on. */
  private glance(f: Flyer, dt: number): void {
    let want = clamp(-wrapAngle(f.routeYaw - f.yaw), -0.7, 0.7), nearest = 16;
    for (const o of this.flyers) {
      if (o === f || o.racer.out) continue;
      away.subVectors(o.at, f.at);
      const d = away.length();
      if (d > nearest) continue;
      const side = wrapAngle(-(Math.atan2(-away.x, -away.z) - f.yaw));
      if (Math.abs(side) > 2.4 || Math.abs(side) < 0.35) continue;
      nearest = d; want = clamp(side, -1.5, 1.5);
    }
    if (f.lookBack) want = f.racer.glance < 0 ? -2.6 : 2.6;
    f.racer.glance += (want - f.racer.glance) * ease(dt, 0.16);
  }

  /** The last rider drops out when the time is up; the one who is left has won. */
  private knockout(dt: number): void {
    if (this.cut === Infinity) return;
    this.cut -= dt;
    const left = this.flyers.length - this.finished, last = this.order[left - 1].racer;
    if (this.cut > 0) return;
    last.rank = left; this.eliminate(last, left - 1);
    if (left > 2) { this.cut += this.interval; return; }
    this.cut = Infinity;
    const first = this.order[0].racer;
    first.done = true; first.totalTime = this.time; this.finished++;
    this.signals.send('finish', { racer: first.id, rank: 1, time: this.time });
  }

  private eliminate(r: Racer, left: number): void {
    r.out = r.done = true; r.totalTime = this.time; r.boosting = false; r.power = null; this.finished++;
    if (r.frozen > 0) this.signals.send('thaw', { racer: r.id });
    r.surged = r.shocked = r.frozen = 0; this.strip(this.flyers[r.id]);
    this.signals.send('knockout', { racer: r.id, left });
    this.signals.send('finish', { racer: r.id, rank: left + 1, time: this.time });
  }

  /** A rival who is out pulls up and away from the route, then leaves the sky. False when there is nothing left to fly. */
  private leave(f: Flyer, log: Log, dt: number): boolean {
    if (f.racer.human) { f.ghost = Math.max(f.ghost, 0.1); return true; }
    if (log.gone > T.leaveTime) return false;
    log.gone += dt; f.ghost = Infinity;
    if (log.gone > T.leaveTime) { f.place(point2.set(f.at.x, -400, f.at.z), away.set(0, 0, -1), 0); return false; }
    return true;
  }

  private crash(f: Flyer, log: Log, force: number): void {
    f.crashRest = 0.35; log.near = Infinity; log.nearTime = 0; log.combo = 0;
    if (force > T.crashSpeed && !(f.racer.surged > 0 && force < T.surgeBreak)) {
      if (f.racer.warded > 0) f.racer.warded = 0;
      else {
        const hard = clamp((force - T.crashSpeed) / 45, 0, 1);
        f.racer.surged = 0; f.racer.stunned = Math.max(f.racer.stunned, 0.35 + hard * 0.65); f.racer.charge *= 0.85 - hard * 0.35;
      }
    }
    this.signals.send('crash', { racer: f.racer.id, at: point.clone(), force });
  }

  private contacts(): void {
    for (let i = 0; i < this.flyers.length; i++) {
      for (let k = i + 1; k < this.flyers.length; k++) {
        const a = this.flyers[i], b = this.flyers[k];
        if (a.ghost > 0 || b.ghost > 0) continue;
        const force = bump(a, b);
        if (force > 1.5 && a.bumpRest <= 0 && b.bumpRest <= 0) {
          a.bumpRest = b.bumpRest = 0.3;
          this.signals.send('bump', { a: a.racer.id, b: b.racer.id, force });
        }
      }
    }
  }

  /** The calm air behind another rider: less drag and a filling reserve. It fades slowly, which gives a slingshot. */
  private wakes(): void {
    for (const f of this.flyers) {
      let best = 0, edge = 0;
      for (const o of this.flyers) {
        if (o === f || o.speed < 35 || o.racer.out) continue;
        away.subVectors(o.at, f.at);
        const d = away.length();
        if (d > T.slipstreamReach || d < 3) continue;
        const along = away.dot(o.velocity) / o.speed, off = Math.sqrt(Math.max(0, d * d - along * along)), wide = 2.6 + along * 0.075;
        if (along > 3 && off < wide * 1.6) best = Math.max(best, clamp(1.6 - off / wide, 0, 1) * clamp((T.slipstreamReach - along) / 18, 0, 1));
        if (along > 3) edge = Math.max(edge, clamp(1 - Math.abs(off / wide - 1.5) / 0.5, 0, 1) * clamp(1 - along / T.slipstreamReach, 0, 1));
      }
      f.wakeEdge += (edge - f.wakeEdge) * 0.15;
      f.slipstream += (best - f.slipstream) * (best > f.slipstream ? 0.14 : 0.045);
      f.racer.slipstream = f.slipstream > 0.35;
    }
  }

  /** Rewards for passing solid things or riders closely at speed, paid once the danger is behind. */
  private nearMisses(f: Flyer, log: Log, dt: number): void {
    log.nearRest -= dt;
    if (f.speed < T.nearMissSpeed || f.crashRest > 0 || f.ghost > 0 || log.nearRest > 0) { log.nearTime = 0; return; }
    let close = this.obstacles.touch(f.at, T.nearMissReach, f.racer.along, contact) && contact.normal.y < 0.8;
    for (const o of this.flyers) {
      if (!close && o !== f && o.at.distanceToSquared(f.at) < 30 && last.subVectors(o.velocity, f.velocity).lengthSq() > 200) close = true;
    }
    if (close) { log.nearTime = 0.3; return; }
    if (log.nearTime > 0 && (log.nearTime -= dt) <= 0) {
      log.nearRest = 0.9; f.racer.charge = Math.min(1, f.racer.charge + T.nearMissCharge);
      this.signals.send('nearMiss', { racer: f.racer.id });
    }
  }

  /** Distance, rings, laps, the finish, wrong way and recovery. */
  private progress(f: Flyer, log: Log, dt: number): void {
    const r = f.racer, length = this.course.length, before = r.travelled;
    const near = this.course.nearest(f.at, r.along);
    let moved = near - r.along;
    moved -= length * Math.round(moved / length);
    const most = f.speed * dt * 2.2 + 0.02;
    r.travelled += clamp(moved, -most, most); r.along = this.course.wrap(r.travelled);
    this.passRing(f, log, before);

    // A knockout has no last lap: it goes on until one is left.
    const endless = this.setup.kind === 'knockout' && this.flyers.length > 1;
    if (r.travelled >= r.lap * length && !r.done) {
      const time = this.time - Math.min(dt, (r.travelled - r.lap * length) / Math.max(f.speed, 1)), lapTime = time - log.lapStart;
      log.lapStart = time; r.fastestLap = r.fastestLap ? Math.min(r.fastestLap, lapTime) : lapTime;
      this.signals.send('lap', { racer: r.id, lap: r.lap, time: lapTime });
      if (r.lap >= this.setup.laps && !endless) {
        r.done = true; r.totalTime = time; this.arrivals.push(r);
      } else r.lap++;
    }
    if (!r.done) r.totalTime = this.time;

    this.course.frame(r.along, frame);
    const off = Math.sqrt(Math.max(0, away.subVectors(f.at, frame.position).lengthSq() - away.dot(frame.forward) ** 2));
    const facing = f.velocity.dot(frame.forward);
    log.far = off > T.farNotice ? log.far + (r.frozen > 0 ? 0 : dt) : 0;
    log.wrong = facing < -8 && r.frozen <= 0 ? log.wrong + dt : 0;
    if (off < 30 && facing > 15 && f.crashRest <= 0 && r.travelled > log.safe) log.safe = r.travelled;
    if (r.travelled - log.stuckFrom > 12) { log.stuckFrom = r.travelled; log.stuck = 0; } else if (r.frozen <= 0) log.stuck += dt;

    if (r.human) {
      log.warned -= dt;
      if (log.warned <= 0) {
        const text = log.wrong > 0.9 ? 'Wrong way' : log.far > 0.3 ? 'Return to the route' : '';
        if (text) { log.warned = 1.6; this.signals.send('notice', { text }); }
      }
    }
    if (off > T.farRecover || log.far > 5 || log.wrong > 5 || log.stuck > (r.human ? 6 : 3)) {
      this.recover(f);
      if (r.human) this.signals.send('notice', { text: 'Back on the route' });
    }
  }

  /** The next ring is behind the rider: flown through or missed. */
  private passRing(f: Flyer, log: Log, before: number): void {
    const r = f.racer, rings = this.course.rings, ring = rings[r.nextRing];
    last.copy(f.at).addScaledVector(f.velocity, -T.step);
    const side = away.subVectors(f.at, ring.position).dot(ring.forward), was = last.sub(ring.position).dot(ring.forward);
    const gap = this.course.wrap(ring.along - r.along);
    if (side >= 0 && was < 0 && away.length() < ring.radius) {
      const perfect = away.length() < ring.radius * 0.32;
      log.combo = perfect ? log.combo + 1 : 0;
      r.charge = Math.min(1, r.charge + (perfect ? T.perfectRingCharge + Math.min(4, log.combo) * 0.02 : T.ringCharge));
      f.velocity.multiplyScalar(1 + (perfect ? 5 : 2) / Math.max(f.speed, 30));
      this.signals.send('ring', { racer: r.id, index: ring.index, perfect });
    } else if (!(r.travelled > before && gap > this.course.length / 2 && gap < this.course.length - 4)) return;
    r.nextRing = (r.nextRing + 1) % rings.length;
    // The moment within the step at which the plane of the ring was crossed.
    if (!r.done) this.mark(this.time - clamp(side / Math.max(f.speed, 1), 0, T.step));
  }

  /** A trial writes down when each ring was passed. */
  private mark(time: number): void {
    if (!this.recorder) return;
    const { rings: times } = this.recorder;
    times.push(time);
    const other = this.pace?.[times.length - 1];
    if (other !== undefined && times.length > 1) this.signals.send('split', { gap: time - other });
  }

  private rank(): void {
    // Insertion sort: the order hardly changes between steps. A metre of margin stops two equal riders from flickering.
    const o = this.order;
    for (let i = 1; i < o.length; i++) {
      for (let k = i; k > 0 && this.beats(o[k], o[k - 1]); k--) { const swap = o[k]; o[k] = o[k - 1]; o[k - 1] = swap; }
    }
    for (let i = 0; i < o.length; i++) {
      const r = o[i].racer, from = r.rank;
      if (from !== i + 1) { r.rank = i + 1; this.signals.send('rank', { racer: r.id, from, to: i + 1 }); }
    }
  }

  private beats(a: Flyer, b: Flyer): boolean {
    if (a.racer.out || b.racer.out) return !a.racer.out || (b.racer.out && a.racer.totalTime > b.racer.totalTime);
    if (a.racer.done) return !b.racer.done || a.racer.totalTime < b.racer.totalTime;
    return !b.racer.done && a.racer.travelled > b.racer.travelled + 1;
  }
}
