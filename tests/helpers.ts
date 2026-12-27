import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { Catalog } from '../src/world/catalog';
import { createLayout } from '../src/world/layout';
import { LandMap } from '../src/world/map';
import { WorldSolids } from '../src/world/solids';
import { Course } from '../src/shared/course';
import { Signals, type SignalMap } from '../src/shared/signals';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';
import { ABILITIES } from '../src/shared/abilities';
import { startPhysics, type Shapes } from '../src/race/loose';
import { cloud, lanternPieces } from '../src/race/shapes';
import type { Contact, RaceSetup, Skill, Solids } from '../src/shared/types';
import { idle } from '../src/race/flyer';
import { ramp, wrapAngle } from '../src/race/maths';
import { Line } from '../src/race/line';
import { Simulation } from '../src/race/simulation';
import { TUNE } from '../src/race/tuning';

export const course = new Course();
export const line = new Line(course);

/** Flat ground at sea level plus any number of balls and upright walls. */
export class TestSolids implements Solids {
  readonly balls: { at: Vector3; r: number }[] = [];
  /** Thin slabs: a point, a normal and a half size. */
  readonly slabs: { at: Vector3; normal: Vector3; half: number; thick: number }[] = [];
  private readonly d = new Vector3();
  ground() { return 0; }
  touch(c: Vector3, radius: number, out: Contact): boolean {
    let deepest = 0;
    const take = (depth: number, nx: number, ny: number, nz: number) => {
      if (depth <= deepest) return;
      deepest = depth; out.depth = depth; out.normal.set(nx, ny, nz); out.point.copy(c).addScaledVector(out.normal, -radius);
    };
    take(radius - c.y, 0, 1, 0);
    for (const b of this.balls) {
      const d = this.d.subVectors(c, b.at).length();
      if (d < b.r + radius) take(b.r + radius - d, this.d.x / d, this.d.y / d, this.d.z / d);
    }
    for (const s of this.slabs) {
      const off = this.d.subVectors(c, s.at).dot(s.normal);
      if (this.d.addScaledVector(s.normal, -off).length() > s.half || Math.abs(off) > s.thick + radius) continue;
      const side = Math.sign(off) || 1;
      take(s.thick + radius - Math.abs(off), s.normal.x * side, s.normal.y * side, s.normal.z * side);
    }
    return deepest > 0;
  }
  cast(from: Vector3, dir: Vector3, max: number): number {
    let best = dir.y < 0 ? Math.min(max, -from.y / dir.y) : max;
    for (const b of this.balls) {
      const along = this.d.subVectors(b.at, from).dot(dir), off = this.d.lengthSq() - along * along;
      if (along > 0 && off < b.r * b.r) best = Math.min(best, along - Math.sqrt(b.r * b.r - off));
    }
    for (const s of this.slabs) {
      const slope = dir.dot(s.normal), t = this.d.subVectors(s.at, from).dot(s.normal) / slope;
      if (t > 0 && t < best && this.d.copy(from).addScaledVector(dir, t).sub(s.at).length() < s.half) best = t;
    }
    return best;
  }
}

/** Balls around the route at the edge of its clearance, like the real world will have. */
export function forest(): TestSolids {
  const solids = new TestSolids();
  for (let s = 0; s < course.length; s += 90) {
    const f = course.frame(s), a = s * 0.731;
    solids.balls.push({ at: f.position.addScaledVector(f.right, Math.cos(a) * 56).addScaledVector(f.up, Math.sin(a) * 56), r: 15 });
  }
  return solids;
}

/** The world of the game: baked land, every placed model and its collision, without the serpent. */
export async function land(): Promise<Solids> {
  const read = async (path: string) => { const b = await readFile(new URL(`../public/${path}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
  const map = await LandMap.load((name) => read(`world/${name}`)), catalog = new Catalog(JSON.parse(new TextDecoder().decode(await read('models/index.json'))));
  return new WorldSolids(map, createLayout(course, map, catalog).placements, catalog);
}

/** The hulls of the real stones and lanterns, as the game takes them from the models. */
async function readShapes(): Promise<Shapes> {
  await Promise.all([startPhysics(), MeshoptDecoder.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const level = async (name: string, wanted: 'first' | 'last') => {
    const document = await io.read(fileURLToPath(new URL(`../public/models/${name}.glb`, import.meta.url)));
    const nodes = document.getRoot().listNodes(), depths = nodes.map((n) => /_lod(\d)/.exec(n.getName())?.[1]).filter((d) => d !== undefined).map(Number);
    const lod = wanted === 'first' ? Math.min(...depths) : Math.max(...depths), out: BufferGeometry[] = [];
    for (const n of nodes) {
      if (!n.getName().includes(`_lod${lod}`)) continue;
      n.traverse((child) => child.getMesh()?.listPrimitives().forEach((p) => {
        const a = p.getAttribute('POSITION')!, g = new BufferGeometry(), xyz = new Float32Array(a.getCount() * 3);
        for (let i = 0; i < a.getCount(); i++) xyz.set(a.getElement(i, []), i * 3);
        g.setAttribute('position', new BufferAttribute(xyz, 3)); if (p.getIndices()) g.setIndex([...p.getIndices()!.getArray()!]);
        out.push(g.applyMatrix4(new Matrix4().fromArray(child.getWorldMatrix())));
      }));
    }
    const low = new Vector3(Infinity, Infinity, Infinity), high = low.clone().negate();
    for (const g of out) { g.computeBoundingBox(); low.min(g.boundingBox!.min); high.max(g.boundingBox!.max); }
    low.add(high).multiplyScalar(-0.5); for (const g of out) g.translate(low.x, low.y, low.z);
    return out;
  };
  return {
    stones: await Promise.all(['stone_1', 'stone_2', 'stone_3', 'stone_4', 'boulder_1', 'boulder_2'].map(async (n) => cloud(await level(n, 'last')))),
    lanterns: await Promise.all(['lantern_1', 'lantern_2'].map(async (n) => lanternPieces(await level(n, 'first')))),
  };
}
export const shapes = await readShapes();

export function simulate(setup: Partial<RaceSetup> & { riders: number }, seed = 7, solids: Solids = new TestSolids(), autopilot = true) {
  const signals = new Signals(), log: { [K in keyof SignalMap]?: SignalMap[K][] } = {};
  for (const name of ['ring', 'lap', 'crash', 'bump', 'boost', 'pickup', 'power', 'hit', 'nearMiss', 'rank', 'finish', 'notice', 'knock', 'shatter', 'knockout', 'split', 'collect', 'ability', 'thunder', 'gate', 'jump', 'blizzard', 'afflict', 'thaw'] as const) {
    const list: unknown[] = []; Object.assign(log, { [name]: list }); signals.on(name, (d) => list.push({ ...d }));
  }
  const full: RaceSetup = { kind: 'race', sky: 'day', event: null, laps: 2, skill: 'keen' as Skill, outfit: 0, ...setup };
  const sim = new Simulation(course, solids, signals, full, seed, line, autopilot, shapes);
  return { sim, signals, log: log as { [K in keyof SignalMap]: SignalMap[K][] } };
}

/** Runs until everyone has finished or the time is up. */
export function run(sim: Simulation, limit: number): void {
  for (let i = 0; i < 60; i++) sim.step();
  sim.start();
  while (!sim.allDone && sim.time < limit) sim.step();
}
export const STEP = TUNE.step;

/** Plays like a person at a keyboard: looks at the next ring every so often and presses or releases whole keys. */
export class Beginner {
  readonly controls = idle();
  private wait = 0; private x = 0; private y = 0;
  private readonly to = new Vector3();
  constructor(private readonly reaction = 0.22, private readonly boosts = true, private readonly seeks = false) {}
  play(sim: Simulation): typeof this.controls {
    const f = sim.flyers[0], c = this.controls;
    if ((this.wait -= STEP) <= 0) {
      this.wait = this.reaction;
      const ring = course.rings[f.racer.nextRing];
      this.to.copy(ring.position).addScaledVector(ring.forward, 25).sub(f.at);
      // Someone who wants abilities steers for the closest orb ahead that is there.
      const orb = this.seeks ? sim.abilities.orbs.find((o) => { const d = course.wrap(o.along - f.racer.along); return o.away < 0.5 && d > 8 && d < 170; }) : undefined;
      if (orb) this.to.subVectors(orb.at, f.at);
      const yaw = wrapAngle(Math.atan2(-this.to.x, -this.to.z) - f.yaw) + f.racer.turn * 0.25; // People let go a little before the nose is there.
      const climb = Math.asin(this.to.y / this.to.length()) - f.climb;
      this.x = Math.abs(yaw) > 0.07 ? -Math.sign(yaw) : 0; this.y = Math.abs(climb) > 0.06 ? Math.sign(climb) : 0;
      c.boost = this.boosts && Math.abs(yaw) < 0.25 && (c.boost ? f.racer.charge > 0.05 : f.racer.charge > 0.5);
    }
    c.turn = ramp(c.turn, this.x, STEP); c.pitch = ramp(c.pitch, this.y, STEP); c.power = Math.floor(sim.time / STEP) % 960 === 0;
    // Uses what is in store one after the other, and hammers the keys in the ice.
    const tick = Math.round(sim.time / STEP); c.ability = tick % 480 === 240 ? (ABILITIES[(tick / 480 | 0) % 4].kind) : null; c.tap = tick % 24 === 0;
    return c;
  }
}
