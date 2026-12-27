import assert from 'node:assert/strict';
import { test } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { bump } from '../src/race/collide';
import { Flyer, idle } from '../src/race/flyer';
import type { Body, Loose } from '../src/race/loose';
import { Dice } from '../src/race/maths';
import { TUNE as T } from '../src/race/tuning';
import { OUTFITS } from '../src/shared/outfits';
import type { Contact } from '../src/shared/types';
import { course, land, simulate, TestSolids } from './helpers';

const world = await land();
/** The stones at home, after one step that puts their shapes in place. */
const STONES = (loose: Loose) => { loose.step([]); loose.step([]); return loose.bodies.filter((b) => b.sort === 'stone' && b.live); };
const push = (b: Body, v: Vector3) => { b.body.setLinvel(v, true); b.velocity.copy(v); b.awake = true; };
const flyer = (id: number, at: Vector3, v: Vector3) => { const f = new Flyer(id, OUTFITS[id], false); f.place(at, v.clone().normalize(), v.length()); return f; };
const energyOf = (b: Body) => {
  const w = b.body.angvel(), i = b.body.effectiveAngularInertia(new RAPIER.SdpMatrix3(new Float32Array(6))), v = b.body.linvel();
  return 0.5 * b.mass * (v.x ** 2 + v.y ** 2 + v.z ** 2) + 0.5 * (i.m11 * w.x ** 2 + i.m22 * w.y ** 2 + i.m33 * w.z ** 2 + 2 * (i.m12 * w.x * w.y + i.m13 * w.x * w.z + i.m23 * w.y * w.z));
};
/** Energy of flight and of the turning that a blow gave. */
const energy = (f: Flyer) => { const spin = f as unknown as { yawRate: number; bankRate: number }; return 0.5 * T.riderMass * f.velocity.lengthSq() + 0.5 * T.riderInertia * (spin.yawRate ** 2 + spin.bankRate ** 2); };

test('floating stones are at rest, clear of land, rings and the middle of the route', () => {
  const { sim } = simulate({ riders: 1 }, 1, world), out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 }, stones = STONES(sim.loose!);
  assert.ok(stones.length > 200, `${stones.length} stones`);
  const start = stones.map((b) => b.at.clone());
  for (let i = 0; i < 600; i++) sim.step();
  stones.forEach((b, i) => {
    assert.ok(b.at.distanceTo(start[i]) < 1e-3, 'a stone that nobody touches stays where it is');
    assert.ok(!world.touch(b.at, b.reach, out)); assert.ok(b.at.distanceTo(course.frame(course.nearest(b.at)).position) > 9);
  });
});

test('stones thrown at the land in every direction neither pass through it nor stay restless', () => {
  const { sim } = simulate({ riders: 1 }, 1, world), loose = sim.loose!, stones = STONES(loose), dice = new Dice(5), out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 };
  for (const b of stones) { b.floating = false; b.body.setGravityScale(1, true); push(b, new Vector3(dice.range(-1, 1), dice.range(-1, 0.2), dice.range(-1, 1)).setLength(dice.range(10, 90))); }
  let deepest = 0, sunk = 0; const awake: number[] = [];
  for (let i = 0; i < 120 * 24; i++) {
    loose.step([]);
    if (i % 40 === 0) for (const b of stones) {
      if (!b.live) continue;
      const ground = world.ground(b.at.x, b.at.z);
      if (ground === 0) { sunk++; continue; }
      if (world.touch(b.at, b.reach * 0.3, out)) deepest = Math.max(deepest, (out.depth - b.reach * 0.3) / b.reach);
      assert.ok(b.at.y > ground - 0.2, `${b.mass.toFixed()} kg lies ${ground - b.at.y} m under the ground`);
    }
    if (i % 600 === 599) awake.push(stones.filter((b) => b.live && b.awake).length);
  }
  assert.ok(sunk > 0, 'some must have met the sea'); assert.ok(deepest < 0.25, `a stone was ${deepest} of its size inside the land`);
  const still = stones.filter((b) => b.live), restless = still.filter((b) => b.awake && b.velocity.length() > 0.5);
  assert.ok(still.length > 60); assert.ok(restless.length < still.length * 0.06, `${restless.length} of ${still.length} still move after 24 s (${awake})`);
  // Asleep means asleep: no tremble at all.
  const resting = still.filter((b) => !b.awake), at = resting.map((b) => b.at.clone());
  for (let i = 0; i < 240; i++) loose.step([]);
  resting.forEach((b, i) => { if (!b.awake) assert.ok(b.at.distanceTo(at[i]) < 0.02); });
});

test('a rider and a stone exchange momentum, never gain energy, and are parted in proportion to mass', () => {
  const kicks: { mass: number; kick: number }[] = [], dice = new Dice(9);
  for (let k = 0; k < 90; k++) {
    const { sim } = simulate({ riders: 1 }, 1, new TestSolids()), loose = sim.loose!, stones = STONES(loose), b = stones[(k * 37) % stones.length];
    const way = course.frame(course.nearest(b.at)).forward, f = flyer(0, b.at.clone().addScaledVector(way, -9 - b.reach), way.clone().multiplyScalar(dice.range(30, 130)));
    f.at.y -= T.bodyHeight; f.at.addScaledVector(new Vector3(-way.z, 0, way.x), dice.range(-2.3, 2.3)); f.racer.along = course.nearest(b.at);
    for (let i = 0; i < 60; i++) {
      const before = energy(f) + energyOf(b), p = f.velocity.clone().multiplyScalar(T.riderMass).addScaledVector(new Vector3().copy(b.body.linvel() as Vector3), b.mass);
      f.at.addScaledVector(f.velocity, T.step);
      if (!loose.strike(f, T.step)) { loose.step([f]); continue; }
      if (loose.blow.mass !== b.mass) break; // Another stone was in the way.
      const after = energy(f) + energyOf(b); p.sub(new Vector3().copy(f.velocity).multiplyScalar(T.riderMass)).addScaledVector(new Vector3().copy(b.body.linvel() as Vector3), -b.mass);
      // The air behind the glider may have pulled at the stone in the same step: a third of a metre per second at most.
      assert.ok(p.length() < 120, `momentum off by ${p.length()}`);
      assert.ok(after <= before * 1.001, `energy grew from ${before} to ${after}, ${b.mass} kg`);
      kicks.push({ mass: b.mass, kick: loose.blow.kick / loose.blow.force });
      break;
    }
    sim.dispose();
  }
  assert.ok(kicks.length > 50, `${kicks.length} hits`);
  const mean = (list: typeof kicks) => list.reduce((s, x) => s + x.kick, 0) / list.length, light = kicks.filter((x) => x.mass < 40), heavy = kicks.filter((x) => x.mass > 1000);
  assert.ok(mean(light) < 0.12, `pebbles tick: ${mean(light)}`); assert.ok(mean(heavy) > 0.6, `boulders stop: ${mean(heavy)}`);
});

test('a pebble cannot slip through a fast rider, and a stone beside the path is not felt', () => {
  for (let k = 0; k < 40; k++) {
    const { sim } = simulate({ riders: 1 }, 1, new TestSolids()), loose = sim.loose!, b = STONES(loose)[k * 5], way = course.frame(course.nearest(b.at)).forward;
    const beside = k % 2 === 1, f = flyer(0, b.at.clone().addScaledVector(way, -12 - k * 0.07), way.clone().multiplyScalar(200)); f.at.y -= T.bodyHeight + (beside ? T.radius + b.reach + 0.6 : 0);
    f.racer.along = course.nearest(b.at);
    let hit: number | null = null;
    for (let i = 0; i < 20 && hit === null; i++) { f.at.addScaledVector(f.velocity, T.step); if (loose.strike(f, T.step)) hit = loose.blow.mass; }
    if (hit === null || hit === b.mass) assert.equal(hit !== null, !beside, `${b.mass} kg, case ${k}`); sim.dispose();
  }
});

test('a stone is never seen inside the rider, however the glider leans', () => {
  const dice = new Dice(17); let hits = 0, deepest = 0;
  for (let k = 0; k < 120; k++) {
    const { sim } = simulate({ riders: 1 }, 1, new TestSolids()), loose = sim.loose!, stones = STONES(loose), b = stones[(k * 29) % stones.length], along = course.nearest(b.at), way = course.frame(along).forward;
    const f = flyer(0, b.at.clone().addScaledVector(way, -7), way.clone().multiplyScalar(dice.range(40, 130))); f.bank = dice.range(-1.2, 1.2); f.pose();
    const up = new Vector3(0, 1, 0).applyQuaternion(f.attitude), torso = new RAPIER.Ball(T.torso * 0.8), at = new Vector3(), still = { x: 0, y: 0, z: 0, w: 1 };
    f.at.addScaledVector(up, -dice.range(0.2, 1.5)); f.racer.along = along;
    for (let i = 0; i < 40; i++) {
      f.at.addScaledVector(f.velocity, T.step); loose.step([f]); if (loose.strike(f, T.step)) hits++;
      if (i % 2 === 0) continue; // A pair of steps is complete here, and stones and riders are at the same moment.
      for (const h of [T.legs, 0.9, T.shoulders]) {
        // The stone where it is now: its shape in the engine follows with the next step.
        at.copy(f.at).addScaledVector(up, h).sub(b.at).add(new Vector3().copy(b.collider.translation() as Vector3));
        const c = b.collider.contactShape(torso, at, still, 0); if (c) deepest = Math.max(deepest, -c.distance);
      }
    }
    sim.dispose();
  }
  assert.ok(hits > 60, `${hits} hits`); assert.ok(deepest < 0.3, `${deepest} m inside`);
});

test('a hit on the wing turns the glider towards that side', () => {
  const { sim } = simulate({ riders: 1 }, 1, new TestSolids()), loose = sim.loose!, b = STONES(loose).find((s) => s.mass > 200 && s.mass < 500)!, along = course.nearest(b.at);
  const way = course.frame(along).forward.setY(0).normalize(), right = new Vector3(-way.z, 0, way.x), f = flyer(0, b.at.clone().addScaledVector(way, -6).addScaledVector(right, -2.2 - b.reach * 0.6), way.clone().multiplyScalar(70)), yaw = f.yaw;
  f.racer.along = along;
  let hit = false; for (let i = 0; i < 40 && !hit; i++) { f.at.addScaledVector(f.velocity, T.step); hit = loose.strike(f, T.step); }
  assert.ok(hit); f.routeYaw = yaw + 2; for (let i = 0; i < 12; i++) f.fly(T.step);
  assert.ok(f.yaw < yaw - 0.05, `turned by ${f.yaw - yaw}`);
});

test('riders exchange momentum, lose energy and are spun by a glancing touch', () => {
  const dice = new Dice(3);
  let spun = 0;
  for (let k = 0; k < 400; k++) {
    const a = flyer(0, new Vector3(0, 50, 0), new Vector3(dice.range(-20, 20), dice.range(-5, 5), dice.range(-90, -60)));
    const b = flyer(1, new Vector3(dice.range(-1, 1), dice.range(-0.5, 0.5), dice.range(-1, 1)).setLength(dice.range(2, 3.4)).add(a.at), new Vector3(dice.range(-20, 20), dice.range(-5, 5), dice.range(-90, -60)));
    const before = energy(a) + energy(b), sum = a.velocity.clone().add(b.velocity), apart = a.at.distanceTo(b.at), force = bump(a, b);
    assert.ok(sum.sub(a.velocity).sub(b.velocity).length() < 1e-6); assert.ok(energy(a) + energy(b) <= before + 1e-6); assert.ok(a.at.distanceTo(b.at) > apart);
    if (force > 5 && Math.abs((a as unknown as { yawRate: number }).yawRate) > 0.2) spun++;
    if (force > 1) assert.ok(b.velocity.clone().sub(a.velocity).dot(b.at.clone().sub(a.at)) >= -1e-6, 'they part');
  }
  assert.ok(spun > 60, `${spun} spins`);
});

test('no wall gives energy, a graze keeps most of the speed, and a rider pressed to a wall slides without a tremble', () => {
  const normal = new Vector3(0, 0, 1), along = 700, base = course.frame(along).position.clone(); base.y += 85;
  const slab = () => { const s = new TestSolids(); s.slabs.push({ at: base.clone(), normal: normal.clone(), half: 900, thick: 0.5 }); return s; };
  for (let degrees = 3; degrees <= 90; degrees += 3) {
    const { sim, log } = simulate({ riders: 1 }, 1, slab(), false), f = sim.flyers[0], a = (degrees * Math.PI) / 180;
    sim.start(); const way = new Vector3(Math.cos(a), 0, -Math.sin(a)); f.place(base.clone().addScaledVector(way, -30), way, 90); f.launch = 9; f.racer.along = f.racer.travelled = along;
    let least = Infinity;
    for (let i = 0; i < 90; i++) {
      const v = f.velocity.length(); sim.step(idle());
      // One step of engine and gravity is the most that may be added.
      assert.ok(f.velocity.length() < v + (T.thrust + T.pushThrust + T.gravity + T.roughness * 3) * T.step + 0.01, `${v} to ${f.velocity.length()} at ${degrees} degrees`); least = Math.min(least, f.velocity.length());
    }
    if (degrees <= 9) assert.ok(least > 80, `a graze at ${degrees} degrees leaves ${least} m/s`);
    if (degrees >= 60) assert.ok(log.crash.length > 0 && least < 50);
    sim.dispose();
  }
  const { sim } = simulate({ riders: 1 }, 1, slab(), false), f = sim.flyers[0]; sim.start();
  f.place(base.clone().add(new Vector3(-150, 0, 1.75)), new Vector3(1, 0, -0.04).normalize(), 75); f.launch = 9; f.racer.along = f.racer.travelled = along;
  let shake = 0; for (let i = 0; i < 240; i++) { sim.step({ ...idle(), turn: -0.35 }); if (i > 40 && f.at.z < 1.9) shake = Math.max(shake, Math.abs(f.velocity.z)); }
  assert.ok(shake < 2, `bounces with ${shake} m/s`); assert.ok(f.speed > 55, `${f.speed} m/s after two seconds along the wall`);
});

test('gusts and flares throw light stones far and heavy ones a little; fragments fall, rest and vanish', () => {
  const { sim } = simulate({ riders: 1 }, 1, world), loose = sim.loose!, stones = STONES(loose).slice(0, 25), middle = stones[12].at.clone();
  loose.blast(middle, 60, T.gustPressure); loose.step([]);
  const light = stones.filter((b) => b.mass < 60), heavy = stones.filter((b) => b.mass > 1000), speed = (l: Body[]) => l.reduce((s, b) => s + b.velocity.length(), 0) / l.length;
  assert.ok(speed(light) > 12 && speed(heavy) < 8 && speed(light) > speed(heavy) * 3, `${speed(light)} and ${speed(heavy)} m/s`);
  loose.burst('chip', 0, middle, new Vector3(30, 0, 0), 9, 0); loose.burst('rubble', 0, middle, new Vector3(0, -8, 0), 10, 1);
  const parts = loose.bodies.filter((b) => b.live && b.sort !== 'stone'); assert.equal(parts.length, 8 + 7);
  for (let i = 0; i < 120 * 6; i++) loose.step([]);
  for (const b of parts) if (b.live) assert.ok(b.at.y > world.ground(b.at.x, b.at.z) - 0.2 && b.at.y < middle.y);
  for (let i = 0; i < 120 * 4; i++) loose.step([]);
  assert.ok(parts.every((b) => !b.live));
});

test('fallen stones return home when nobody is near', () => {
  const { sim } = simulate({ riders: 1 }, 1, world), loose = sim.loose!, b = STONES(loose)[4], far = flyer(0, new Vector3(0, 900, 0), new Vector3(0, 0, -1)), home = course.nearest(b.home);
  push(b, new Vector3(12, 0, 0)); far.racer.along = home;
  for (let i = 0; i < 120 * 14; i++) loose.step([far]);
  assert.ok(b.at.distanceTo(b.home) > 5, 'not while someone is there');
  far.racer.along = course.wrap(home + 1500); for (let i = 0; i < 120 * 14; i++) loose.step([far]);
  assert.ok(b.live && b.floating && b.at.distanceTo(b.home) < 1e-3);
});

test('boulders fall as in vacuum, burst on the ground and push stones out of their way', () => {
  const { sim, log } = simulate({ riders: 8 }, 6, world); sim.start();
  const rock = sim.hazards.bodies.find((b) => b.kind === 'boulder')!;
  let last = rock.velocity.y, checked = 0, bursts = 0;
  for (let i = 0; i < 120 * 80; i++) {
    sim.step();
    if (rock.velocity.y < -1 && last < -1 && rock.velocity.y < last) { checked++; assert.ok(Math.abs((last - rock.velocity.y) / T.step - T.gravity) < 0.05); }
    last = rock.velocity.y;
    for (const b of sim.hazards.bodies) if (b.kind === 'boulder' && b.broken <= 0) assert.ok(b.at.y > world.ground(b.at.x, b.at.z) - 1, 'through the ground');
  }
  bursts = log.shatter.filter((s) => s.kind === 'stone').length;
  assert.ok(checked > 100); assert.ok(bursts > 3, `${bursts} bursts`);
});

test('a storm pushes in gusts, rough air is felt near walls and not in the open', () => {
  const fly = (sky: 'day' | 'storm') => {
    const { sim } = simulate({ riders: 1, sky }, 2, world, true); sim.start();
    let gust = 0, calm = 0; for (let i = 0; i < 120 * 40; i++) { sim.step(); gust = Math.max(gust, sim.flyers[0].wind.length()); if (sim.flyers[0].wind.length() < 0.5) calm++; }
    return { gust, calm };
  };
  assert.equal(fly('day').gust, 0); const storm = fly('storm'); assert.ok(storm.gust > 8 && storm.calm > 120 * 15, JSON.stringify(storm));
  const near = new TestSolids(), { sim } = simulate({ riders: 1 }, 1, near, false), f = sim.flyers[0]; sim.start();
  const s = course.frame(700); f.place(s.position.clone().setY(s.position.y + 60), new Vector3(1, 0, 0), 90); f.racer.along = f.racer.travelled = 700;
  for (let i = 0; i < 60; i++) sim.step(); assert.ok(f.rough < 0.01);
  near.slabs.push({ at: f.at.clone().add(new Vector3(0, 0, -3)), normal: new Vector3(0, 0, 1), half: 900, thick: 0.5 }); for (let i = 0; i < 60; i++) sim.step(); assert.ok(f.rough > 0.1, `${f.rough}`);
});
