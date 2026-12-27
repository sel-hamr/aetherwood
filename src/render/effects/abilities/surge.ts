import { Color, MathUtils, Matrix4, Vector3 } from 'three';
import type { Racer } from '../../../shared/types';
import { impact } from '../../stage';
import { SHAPE, type Grain } from '../particles';
import { roll, seed, type Spark } from './arcs';
import { Bands, FLOWN, RUNNERS } from './bands';
import { crackle } from './crackle';
import type { AbilityEffect, Kit } from './kit';

const AMBER = new Color(1, 0.3, 0.035), GOLD = new Color(1, 0.46, 0.06), FIRE = new Color(1, 0.13, 0.015), LIGHT = new Color(1, 0.45, 0.12);
const SKIN: Spark = { colour: GOLD, width: 0.013, power: 0.7, wild: 0.13, forks: 0.7, depth: 1 };
/** The same around the player, whose figure must stay readable from behind. */
const THIN: Spark = { ...SKIN, width: 0.008, power: 0.5 };
const LEAP: Spark = { colour: AMBER, width: 0.021, power: 1, wild: 0.13, forks: 2, depth: 2 };
const STRIKE: Spark = { colour: AMBER, width: 0.045, power: 1.1, wild: 0.09, forks: 3, depth: 2 };
const BURST: Spark = { colour: GOLD, width: 0.05, power: 1.2, wild: 0.1, forks: 2.4, depth: 2 };
const THROWN: Spark = { ...BURST, width: 0.026, power: 0.7 };
const EMBER: Grain = { shape: SHAPE.streak, colour: new Color('#ff9a30'), strength: 11, life: 0.55, size: 0.014, grow: 0, drag: 2.2, fall: 4 };
const FLASH: Grain = { shape: SHAPE.spot, colour: new Color('#ffb45a'), strength: 5, life: 0.22, size: 2.2, grow: 16, drag: 0, fall: 0 };

/** Seconds a point of the trail lives, points per trail, and where the strands leave rider and glider: right and up in metres. */
const LIFE = 0.85, STRANDS: [number, number][] = [[-2.2, -0.05], [2.2, -0.05], [-0.75, 1.25], [0.75, 1.25], [0, 0.1], [0, 1.85]];
/** Arcs that jump to land and walls, per rider, and how far they reach. */
const JUMPS = 3, REACH = 17;
/** Beyond this distance to the camera a rider gets fewer arcs, and beyond the second none but the trail. */
const NEAR = 70, FAR = 420;

const TREMBLE = Float32Array.from({ length: 2048 }, () => Math.random() * 2 - 1);
const tremble = (n: number): number => TREMBLE[n & 2047];

interface Jump { at: Vector3; until: number; from: number; seed: number; hit: boolean }
interface Run { heat: number; burst: number; births: Float32Array; count: number; total: number; gone: number; owed: number; last: Vector3; jumps: Jump[] }

const at = new Vector3(), aim = new Vector3(), start = new Vector3(), right = new Vector3(), up = new Vector3(), back = new Vector3();

export class Surge implements AbilityEffect {
  private readonly bands = new Bands();
  private readonly runs: Run[] = Array.from({ length: RUNNERS }, () => ({
    heat: 0, burst: 0, births: new Float32Array(FLOWN), count: 0, total: 0, gone: 0, owed: 0, last: new Vector3(),
    jumps: Array.from({ length: JUMPS }, () => ({ at: new Vector3(), until: 0, from: 0, seed: 0, hit: false })),
  }));

  constructor(private readonly kit: Kit) {
    kit.game.signals.on('ability', ({ racer, kind }) => { if (kind === 'surge') this.ignite(racer); });
  }

  reset(): void {
    for (const r of this.runs) { r.heat = r.burst = r.owed = 0; r.count = 0; for (const j of r.jumps) j.until = 0; }
    this.bands.points.fill(0); this.bands.show(false);
  }

  update(dt: number): void {
    const { racers, models, game } = this.kit;
    let any = false, mine = 0;
    for (let i = 0; i < racers.length && i < RUNNERS; i++) {
      const r = racers[i], run = this.runs[i], on = r.surged > 0 && !r.out;
      run.heat += ((on ? Math.min(1, 0.35 + r.surged * 2) : 0) - run.heat) * Math.min(1, dt * (on ? 16 : 6));
      if (!on && run.heat < 0.01) run.heat = 0;
      run.burst = Math.max(0, run.burst - dt * 2.8);
      if (r.human) mine = run.heat;
      if (run.heat === 0 && run.count === 0) continue;
      any = true;
      const frame = models[i].root.matrixWorld, away = r.position.distanceTo(game.camera.position);
      this.record(i, r, run, frame, dt);
      this.strands(i, run, away, game.camera.position, r.human);
      if (run.heat === 0 || away > FAR) continue;
      this.dress(i, r, run, frame, away, dt);
    }
    this.bands.show(any); impact.surge = mine;
  }

  private ignite(i: number): void {
    const { racers, particles, shells, game } = this.kit, r = racers[i];
    if (!r || i >= RUNNERS || r.position.distanceTo(game.camera.position) > FAR) return;
    this.runs[i].burst = 1;
    // The player looks right into it: there the arcs alone have to do.
    if (!r.human) particles.add(FLASH, r.position, r.velocity.x, r.velocity.y, r.velocity.z, 0);
    shells.wave('shock', r.position, LIGHT, 16, 0.5, r.position);
    this.spray(r.position, r.velocity, 110, 26, 0.8);
  }

  /** The flown path: one point per stretch of flight, the first one always on the rider. */
  private record(i: number, r: Racer, run: Run, frame: Matrix4, dt: number): void {
    const { bands } = this, { clock } = this.kit.game, p = bands.points, o0 = bands.row(i, 0), o1 = bands.row(i, 1), o2 = bands.row(i, 2);
    frame.extractBasis(right, up, back);
    at.setFromMatrixPosition(frame);
    const moved = run.last.distanceTo(at); start.copy(run.last); run.last.copy(at);
    if (run.count && moved > 60) run.count = 0; // through a gate, or put back on the route
    if (run.heat > 0) {
      if (run.count < 2) {
        this.write(o0, o1, o2, run, at); for (const o of [o0, o1, o2]) p.copyWithin(o + 4, o, o + 4);
        run.births[0] = run.births[1] = clock; run.count = 2; run.owed = 0;
      }
      const step = Math.max(1.4, (r.velocity.length() * LIFE) / (FLOWN - 4));
      run.gone += moved; run.owed += moved;
      // A slow frame covers many steps: each gets its own point.
      for (; run.owed >= step; run.owed -= step) {
        for (const o of [o0, o1, o2]) p.copyWithin(o + 8, o + 4, o + (FLOWN - 1) * 4);
        run.births.copyWithin(2, 1, FLOWN - 1);
        const back = Math.min(1, (run.owed - step) / Math.max(moved, 1e-3));
        this.write(o0 + 4, o1 + 4, o2 + 4, run, aim.lerpVectors(at, start, back)); p[o2 + 7] -= back * moved;
        run.births[1] = clock - back * dt; run.count = Math.min(FLOWN, run.count + 1); run.total++;
      }
      this.write(o0, o1, o2, run, at); run.births[0] = clock;
    }
    while (run.count > 0 && clock - run.births[run.count - 1] > LIFE) run.count--;
    if (run.count < 2 && run.heat === 0) run.count = 0;
    for (let k = 0; k < run.count; k++) p[o0 + k * 4 + 3] = (clock - run.births[k]) / LIFE;
    for (let k = run.count; k < FLOWN; k++) p[o1 + k * 4 + 3] = 0;
  }
  private write(o0: number, o1: number, o2: number, run: Run, spot: Vector3): void {
    const p = this.bands.points;
    spot.toArray(p, o0); right.toArray(p, o1); p[o1 + 3] = run.heat; up.toArray(p, o2); p[o2 + 3] = run.gone;
  }

  /** Lightning that hangs in the air behind: hard kinks that stay where they are, spread as they cool, and tremble. */
  private strands(i: number, run: Run, away: number, eye: Vector3, chased: boolean): void {
    const { arcs, game } = this.kit, p = this.bands.points, o0 = this.bands.row(i, 0), o1 = this.bands.row(i, 1), o2 = this.bands.row(i, 2);
    const lines = away < NEAR ? STRANDS.length : away < FAR ? 4 : 3, shiver = Math.floor(game.clock * 22);
    if (run.count < 3) return;
    for (let s = 0; s < lines; s++) {
      const [ox, oy] = STRANDS[s], main = s < 2 ? 1 : 0.7, veil = chased && s > 1 ? 0.3 : 1;
      arcs.open(s % 3 === 2 ? FIRE : s % 2 ? GOLD : AMBER);
      for (let k = 0; k < run.count; k++) {
        const n = (run.total - k) * 37 + s * 211 + i * 503;
        if (k > 1 && k < run.count - 1 && tremble(n + 5) > 0.35) continue; // runs of different length
        const a = k * 4, age = p[o0 + a + 3], left = 1 - age, wide = k ? Math.min(0.55, k * 0.3) + age * 1.4 : 0, live = k ? 0.12 + age * 0.3 : 0;
        const x = ox * (1 - age * 0.25) + tremble(n) * wide + tremble(n + shiver * 61) * live, y = oy + tremble(n + 1) * wide + tremble(n + 1 + shiver * 67) * live, z = k ? tremble(n + 2) * 1.6 : 0;
        // Its light fails in places before it dies.
        const flicker = 0.55 + 0.45 * tremble((run.total - k >> 2) * 13 + s * 7 + shiver * 29);
        const px = p[o0 + a] + p[o1 + a] * x + p[o2 + a] * y + (p[o1 + a + 2] * p[o2 + a + 1] - p[o1 + a + 1] * p[o2 + a + 2]) * z;
        const py = p[o0 + a + 1] + p[o1 + a + 1] * x + p[o2 + a + 1] * y + (p[o1 + a] * p[o2 + a + 2] - p[o1 + a + 2] * p[o2 + a]) * z;
        const pz = p[o0 + a + 2] + p[o1 + a + 2] * x + p[o2 + a + 2] * y + (p[o1 + a + 1] * p[o2 + a] - p[o1 + a] * p[o2 + a + 1]) * z;
        // Beside the camera it dims, or it would cover the rider and the way ahead.
        const clear = MathUtils.smoothstep((px - eye.x) ** 2 + (py - eye.y) ** 2 + (pz - eye.z) ** 2, 25, 150);
        arcs.point(px, py, pz, (0.014 + 0.034 * left * main) * (0.8 + 0.4 * tremble(n + 3)), left * left * (0.35 + 0.65 * flicker) * main * clear * veil * p[o1 + a + 3]);
      }
      arcs.close();
    }
  }

  /** What crackles on the rider now: arcs over the body, leaps into the air, to land and to walls, sparks and light. */
  private dress(i: number, r: Racer, run: Run, frame: Matrix4, away: number, dt: number): void {
    const { arcs, lamps, game } = this.kit, near = away < NEAR, { clock } = game;
    crackle(arcs, frame, clock, i + 1, r.human ? 6 : near ? 9 : 5, near ? 9 : 4, 3.6 + run.burst * 5, r.human, r.human ? THIN : SKIN, LEAP, run.heat);
    if (run.burst > 0) for (let k = 0; k < 14; k++) {
      seed(i * 97 + k * 13 + Math.floor(clock * 20) * 71);
      start.set((roll() - 0.5) * 1.6, 0.4 + roll(), 0).applyMatrix4(frame);
      const a = (k / 14) * 6.2832 + roll() * 0.4, far = (3 + 7 * roll()) * (1.25 - run.burst);
      aim.set(Math.cos(a) * far, 0.8 + Math.sin(a) * far, (roll() - 0.2) * far).applyMatrix4(frame);
      arcs.bolt(start, aim, r.human ? THROWN : BURST, true, null, run.burst);
    }
    this.reach(i, r, run, frame, near);
    seed(Math.floor(clock * 26) + i * 77);
    const flicker = 0.7 + 0.5 * roll();
    lamps.add(r.position, 1.2, LIGHT, run.heat * flicker * (r.human ? 0.7 + run.burst : 1.5 + run.burst * 5), 19 + run.burst * 14);
    if (dt > 0) this.spray(r.position, r.velocity, dt * (near ? 190 : 70) * run.heat, 11, 0.62);
  }

  private reach(i: number, r: Racer, run: Run, frame: Matrix4, near: boolean): void {
    const { arcs, game, world, lamps } = this.kit, { clock } = game;
    for (let k = 0; k < (near ? JUMPS : 1); k++) {
      const j = run.jumps[k];
      if (clock >= j.until && game.dt > 0) {
        // Looks once per arc for something to strike: straight down, or to a side.
        j.until = clock + 0.07 + Math.random() * 0.09; j.from = clock; j.seed = (Math.random() * 1e6) | 0; j.hit = false;
        const side = k === 0 ? 0 : k === 1 ? -1 : 1;
        aim.set(side * (1.2 + Math.random()), side ? -0.7 + Math.random() * 0.9 : -1.6, -0.3 - Math.random() * 1.1).transformDirection(frame);
        start.copy(r.position); start.y += 0.4;
        let far = world.solids.cast(start, aim, REACH);
        if (far >= REACH && aim.y < -0.05) {
          const land = world.solids.ground(start.x + aim.x * REACH * 0.6, start.z + aim.z * REACH * 0.6), drop = (start.y - Math.max(0, land)) / -aim.y;
          if (drop > 0 && drop < REACH) far = drop;
        }
        if (far < REACH) {
          j.hit = true; j.at.copy(start).addScaledVector(aim, far);
          // The rider is far past the spot before the arc is seen: it runs along for half its life.
          j.at.addScaledVector(r.velocity, 0.03);
          if (near) this.spray(j.at, r.velocity, 9, 9, 0.12);
        }
      }
      if (!j.hit || clock > j.until) continue;
      const age = (clock - j.from) / (j.until - j.from), side = k === 0 ? 0 : k === 1 ? -1.7 : 1.7;
      seed(j.seed); start.set(side, 0, 0.2).applyMatrix4(frame);
      arcs.bolt(start, j.at, STRIKE, false, null, run.heat * (1 - age * 0.6));
      lamps.add(j.at, 0.5, LIGHT, run.heat * (1 - age) * 3, 7);
    }
  }

  private spray(from: Vector3, carrier: Vector3, count: number, speed: number, share: number): void {
    const n = Math.floor(count + Math.random());
    for (let k = 0; k < n; k++) {
      const y = Math.random() * 2 - 1, a = Math.random() * 6.2832, flat = Math.sqrt(1 - y * y), v = speed * (0.2 + 0.8 * Math.random());
      at.set(from.x + Math.cos(a) * flat, from.y + 0.7 + y, from.z + Math.sin(a) * flat);
      const s = share * (0.75 + 0.3 * Math.random());
      this.kit.particles.add(EMBER, at, Math.cos(a) * flat * v + carrier.x * s, y * v + carrier.y * s, Math.sin(a) * flat * v + carrier.z * s, 0.7);
    }
  }
}
