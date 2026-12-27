import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { frontAt } from '../src/race/abilities';
import { Beginner as Hands } from './helpers';
import { type Controls, type Flyer, idle } from '../src/race/flyer';
import { TUNE as T } from '../src/race/tuning';
import { ABILITIES, ABILITY_STORE } from '../src/shared/abilities';
import type { AbilityKind, Contact, Skill } from '../src/shared/types';
import { course, land, line, run, simulate, TestSolids } from './helpers';

const world = await land();
type Sim = ReturnType<typeof simulate>['sim'];
const ask = (ability: AbilityKind): Controls => ({ ...idle(), ability });
/** Puts a rider on the route at a place counted over the whole race. */
const put = (f: Flyer, travelled: number, speed = 80, across = 0, up = 0) => {
  const s = course.frame(travelled); f.place(s.position.addScaledVector(s.right, across).addScaledVector(s.up, up), s.forward, speed);
  f.launch = 9; f.racer.travelled = travelled; f.racer.along = course.wrap(travelled); f.racer.nextRing = (Math.floor(f.racer.along / (course.length / course.rings.length)) + 1) % course.rings.length;
  f.racer.lap = Math.max(1, Math.floor(travelled / course.length) + 1);
};
/** A field at chosen places, the player first, nobody with anything in store. */
const field = (places: number[], solids = world as TestSolids | typeof world, options: Parameters<typeof simulate>[0] = { riders: 0 }) => {
  const s = simulate({ ...options, riders: places.length }, 5, solids, false); s.sim.start(); s.sim.step();
  places.forEach((p, i) => put(s.sim.flyers[i], p)); return s;
};
const give = (f: Flyer, kind: AbilityKind, n = 1) => { f.racer.abilities[kind] = n; };
const steps = (sim: Sim, seconds: number, c?: () => Controls) => { for (let i = 0; i < seconds * 120; i++) sim.step(c?.()); };
const until = (sim: Sim, done: () => boolean, limit = 5) => { for (let i = 0; i < limit * 120 && !done(); i++) sim.step(); assert.ok(done(), 'never happened'); };

test('orbs: all kinds, spread over the lap, off the relic rows, clear of everything solid, none in a trial', () => {
  const { sim } = simulate({ riders: 2 }, 1, world), { orbs } = sim.abilities, out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 };
  for (const a of ABILITIES) assert.ok(orbs.filter((o) => o.kind === a.kind).length >= 2, a.kind);
  const sorted = orbs.map((o) => o.along).sort((a, b) => a - b); sorted.push(sorted[0] + course.length);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] < 1000, 'no long stretch without one');
  for (const o of orbs) {
    assert.ok(!world.touch(o.at, 6, out), `${o.kind} at ${o.along} is in something`);
    assert.ok(Math.abs(course.nearest(o.at) - o.along) < 8); assert.ok(o.at.distanceTo(course.frame(o.along).position) < 14);
    for (const r of sim.powers.relics) assert.ok(r.at.distanceTo(o.at) > 60);
    for (const b of sim.loose!.bodies) if (b.sort === 'stone' && b.live) assert.ok(b.at.distanceTo(o.at) > b.reach + 2.5, `stone at ${o.along}`);
    assert.ok(!sim.hazards.crowded(o.along, 0), `a hazard at ${o.along}`);
  }
  assert.equal(simulate({ riders: 1, kind: 'trial' }, 1, world).sim.abilities.orbs.length, 0);
});

test('orbs: one charge each up to the limit, then the reserve is filled; the orb comes back', () => {
  const { sim, log } = field([300]), f = sim.flyers[0], orb = sim.abilities.orbs[0];
  for (let i = 1; i <= ABILITY_STORE + 1; i++) {
    f.racer.charge = 0.1; f.place(orb.at, course.frame(orb.along).forward, 60); f.racer.along = f.racer.travelled = orb.along; sim.step();
    assert.equal(f.racer.abilities[orb.kind], Math.min(i, ABILITY_STORE)); assert.ok(orb.away > T.orbReturn - 0.1);
    assert.equal(log.collect.length, i); assert.equal(log.collect[i - 1].full, i > ABILITY_STORE); assert.equal(f.racer.charge > 0.3, i > ABILITY_STORE);
    put(f, 900); steps(sim, T.orbReturn + 0.1); assert.equal(orb.away, 0);
  }
});

test('one press is one use; without a charge nothing happens; a second press while it works costs nothing', () => {
  const { sim, log } = field([300]), f = sim.flyers[0];
  sim.step(ask('surge')); assert.equal(log.ability.length, 0);
  give(f, 'surge', 2); sim.step(ask('surge')); assert.equal(log.ability.length, 1); assert.equal(f.racer.abilities.surge, 1); assert.equal(f.racer.casting, 'surge'); assert.ok(f.racer.cast < 0.02);
  sim.step(ask('surge')); steps(sim, 1); assert.equal(log.ability.length, 1); assert.equal(f.racer.abilities.surge, 1);
  steps(sim, T.surgeTime); assert.equal(log.ability.length, 1, 'an old press is forgotten');
  sim.step(ask('surge')); assert.equal(log.ability.length, 2);
  f.racer.power = 'ward'; sim.step({ ...idle(), power: true }); assert.equal(f.racer.casting, 'ward');
});

test('surge: twice the pace round the whole lap with no hand on the stick, no crash, and a clean end', () => {
  let slowest = Infinity, far = 0, crashes = 0, tightest = 0;
  for (let from = 100; from < course.length - 700; from += 230) {
    const { sim, log } = field([from]), f = sim.flyers[0];
    give(f, 'surge'); f.racer.charge = 0.5; sim.step(ask('surge'));
    let top = 0, last = f.speed, jerk = 0;
    for (let i = 0; i < 120 * T.surgeTime; i++) { sim.step(); top = Math.max(top, f.speed); if (i > 120) { far = Math.max(far, f.at.distanceTo(course.frame(f.racer.along).position)); if (f.rush > 0.9) tightest = Math.max(tightest, f.speed); } }
    slowest = Math.min(slowest, top); crashes += log.crash.length;
    assert.ok(f.racer.charge >= 0.5, 'boost is free'); assert.ok(f.racer.surged < 0.02);
    last = f.speed; for (let i = 0; i < 480; i++) { sim.step(); if (!log.crash.length) jerk = Math.max(jerk, last - f.speed); last = f.speed; }
    assert.ok(jerk < 0.8, `loses ${jerk} m/s in one step`); assert.ok(f.speed < 112, `${f.speed} m/s four seconds later`);
  }
  console.log({ slowest, far, crashes, tightest });
  assert.ok(slowest > 140 && tightest < 165, `${slowest} to ${tightest} m/s`); assert.ok(far < 30, `${far} m off the route`); assert.ok(crashes <= 3, `${crashes} crashes`);
});

test('surge: a held key still leads, a graze and a rider do not end it, a wall does and nobody passes through', () => {
  const { sim } = field([300]), f = sim.flyers[0]; give(f, 'surge'); sim.step(ask('surge')); steps(sim, 0.6);
  const yaw = f.yaw; steps(sim, 0.5, () => ({ ...idle(), turn: 1 })); assert.ok(f.yaw < yaw - 0.3, `${f.yaw - yaw}`);
  const two = field([300, 345]); two.sim.flyers[1].velocity.multiplyScalar(0.2); give(two.sim.flyers[0], 'surge'); two.sim.step(ask('surge')); steps(two.sim, 1.2); assert.ok(two.sim.flyers[0].racer.surged > 2 && two.sim.flyers[0].speed > 125);
  for (let k = 0; k < 12; k++) for (const degrees of [8, 80]) {
    const solids = new TestSolids(), s = course.frame(700), at = s.position.clone().setY(s.position.y + 60), way = s.forward.clone().setY(0).normalize(), a = (degrees * Math.PI) / 180, normal = new Vector3(0, 0, 0).addScaledVector(way, -Math.sin(a)).addScaledVector(new Vector3(-way.z, 0, way.x), Math.cos(a) * (k % 2 ? 1 : -1));
    const wall = at.clone().addScaledVector(way, 40 + k); solids.slabs.push({ at: wall, normal, half: 400, thick: 0.1 });
    const { sim: one } = field([700], solids), g = one.flyers[0]; g.place(at, way, 150); g.racer.surged = 3; g.rush = 0; const side = Math.sign(at.clone().sub(wall).dot(normal));
    for (let i = 0; i < 70; i++) { one.step(); const body = g.at.clone(); body.y += T.bodyHeight; assert.ok(body.sub(wall).dot(normal) * side > 0.1, `through the wall at ${degrees} degrees, case ${k}`); }
    assert.equal(g.racer.surged > 0, degrees < 45, `${degrees} degrees`);
  }
});

test('thunder: lands on the caster wherever they are by then, catches everyone near and nobody else', () => {
  const { sim, log } = field([1000, 1050, 940, 1150, 1010]), [me, near, behind, far, safe] = sim.flyers;
  safe.racer.warded = 5; safe.at.y += 12; give(me, 'thunder'); sim.step(ask('thunder')); const from = me.at.clone(), speeds = sim.flyers.map((f) => f.speed);
  assert.equal(log.thunder.length, 0); until(sim, () => log.thunder.length > 0, 0.5);
  assert.ok(Math.abs(sim.time - T.thunderDelay - 2 * T.step) < 0.03 && me.at.distanceTo(from) > 20 && log.thunder[0].radius === T.thunderRadius);
  assert.deepEqual(log.afflict.map((a) => [a.racer, a.by, a.kind]), [[1, 0, 'thunder'], [2, 0, 'thunder']]);
  for (const f of [near, behind]) { assert.equal(f.racer.stunned, T.shockTime); assert.equal(f.racer.shocked, T.shockTime); assert.ok(f.speed < speeds[f.racer.id] * 0.75 && f.speed > speeds[f.racer.id] * 0.3, `${f.speed}`); assert.ok(f.racer.jolt.length() > 5); }
  assert.equal(me.racer.stunned + far.racer.stunned + safe.racer.stunned, 0); assert.equal(safe.racer.warded, 0); assert.ok(me.speed > speeds[0] - 5);
  steps(sim, T.shockTime + 0.05); assert.equal(near.racer.shocked, 0);
});

test('thunder: the caster keeps the speed through the own bolt, in the middle of loose stones that would else be hit', () => {
  const stones = field([300]).sim.loose!.bodies.filter((b) => b.sort === 'stone' && b.live && b.mass > 60); let stopped = 0, flights = 0;
  for (let i = 0; i < stones.length; i += 9) for (const bolt of [false, true]) {
    // Straight at a stone, which is reached about 0.2 s after the bolt.
    const { home } = stones[i], along = course.nearest(home), { sim, log } = field([along - 45]), f = sim.flyers[0], s = course.frame(along);
    f.place(home.clone().addScaledVector(s.forward, -45).setY(home.y - 0.8 - s.forward.y * 45), s.forward, 80);
    if (bolt) { give(f, 'thunder'); assert.ok(sim.abilities.use(f, 'thunder')); until(sim, () => log.thunder.length > 0, 0.5); } else steps(sim, T.thunderDelay);
    log.knock.length = log.crash.length = 0; const speed = f.speed; let least = speed;
    // A wall is no loose stone: a flight that meets one ends there.
    for (let k = 0; k < (T.thunderClear - 0.05) * 120 && !log.crash.length; k++) { sim.step(); if (!log.crash.length) least = Math.min(least, f.speed); }
    if (bolt) { flights++; assert.equal(log.knock.length, 0, `struck by a stone at ${along}`); assert.ok(least > speed - 6, `${speed} to ${least} m/s at ${along}`); } else if (least < speed - 15) stopped++;
    sim.dispose();
  }
  assert.ok(stopped > flights / 3, `only ${stopped} of ${flights} would have been stopped without the bolt`);
});

test('frost: the front reaches each in turn, they stop and hang, thaw is sent, the engine is back soon', () => {
  const { sim, log } = field([2000, 2060, 2400, 1300]), [me, ...others] = sim.flyers; for (const f of others) f.controls.ability = null;
  give(me, 'frost'); sim.step(ask('frost')); assert.equal(log.blizzard.length, 1);
  const caught = new Map<number, number>(), high = new Map<number, number>(); let time = 0;
  for (let i = 0; i < 120 * 2.8; i++) {
    sim.step({ ...idle(), brake: i > 60 }); time += T.step;
    for (const f of others) if (f.racer.frozen > 0 && !caught.has(f.racer.id)) { caught.set(f.racer.id, time); high.set(f.racer.id, f.at.y); assert.ok(Math.abs(frontAt(time) - f.at.distanceTo(log.blizzard[0].at)) < 12); }
  }
  assert.ok(caught.get(1)! < caught.get(2)! && caught.get(2)! < caught.get(3)!); assert.equal(me.racer.frozen, 0);
  for (const f of others) { if (f.racer.frozen <= 0 || f.racer.frozen > 1.5) continue; assert.ok(f.speed < 6, `${f.speed}`); assert.ok(Math.abs(f.at.y - high.get(f.racer.id)!) < 12); }
  until(sim, () => log.thaw.length === 3, 4); assert.equal(log.crash.length, 0); assert.ok(log.afflict.every((a) => a.kind === 'frost' && a.by === 0));
  steps(sim, 2); for (const f of others) assert.ok(f.speed > 45, `${f.speed} m/s two seconds after`);
});

test('frost: taps break the ice up to a second earlier, holding a key does not', () => {
  const inIce = (tap: (i: number) => boolean) => {
    const { sim, log } = field([1000, 940]), me = sim.flyers[0]; give(sim.flyers[1], 'frost'); assert.ok(sim.abilities.use(sim.flyers[1], 'frost'));
    until(sim, () => me.racer.frozen > 0, 1); const from = sim.time;
    for (let i = 0; me.racer.frozen > 0; i++) sim.step({ ...idle(), turn: 1, tap: tap(i) }); assert.equal(log.thaw.length, 1); return sim.time - from;
  };
  assert.ok(Math.abs(inIce((i) => i === 0) - T.frostTime + T.frostTap) < 0.02);
  const fast = inIce((i) => i % 15 === 0); assert.ok(Math.abs(fast - T.frostTime + T.frostTaps) < 0.02, `${fast}`);
});

test('frost: nobody is hurt in the ice, by land, hazards or the safety rules', () => {
  const out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 };
  for (let k = 0; k < 40; k++) {
    const { sim, log } = field([300 + k * 175]), f = sim.flyers[0]; f.velocity.applyAxisAngle(new Vector3(0, 1, 0), k * 1.3); f.velocity.y -= 25; f.racer.frozen = T.frostTime; const from = f.at.y;
    steps(sim, T.frostTime - 0.1, () => ({ ...idle(), boost: true, roll: 1, brake: true }));
    assert.equal(log.crash.length, 0); assert.equal(f.racer.stunned, 0); assert.ok(!f.racer.boosting && !f.racer.braking && f.racer.spin === 0); assert.ok(f.at.y > from - 25); assert.equal(log.notice.length, 0);
    assert.ok(!world.touch(f.at.clone().setY(f.at.y + T.bodyHeight), T.radius * 0.5, out)); sim.recover(f); assert.ok(f.racer.frozen > 0, 'the way back to the route is no way out');
  }
});

test('nobody is caught twice: six seconds of peace from both after either, and a ward takes the blow', () => {
  const { sim, log } = field([1000, 1060]), [me, o] = sim.flyers;
  give(me, 'frost', 2); give(me, 'thunder', 2); sim.step(ask('frost')); until(sim, () => o.racer.frozen > 0); o.racer.warded = 0;
  put(o, me.racer.travelled + 20); sim.step(ask('thunder')); until(sim, () => log.thunder.length === 1); assert.equal(o.racer.shocked, 0); assert.equal(log.afflict.length, 1);
  until(sim, () => o.racer.frozen <= 0); const thawed = sim.time;
  assert.ok(o.immune > T.immunity - 0.1); while (sim.time < thawed + 5.5) { sim.step(); } put(o, me.racer.travelled + 20); sim.step(ask('thunder')); until(sim, () => log.thunder.length === 2); assert.equal(o.racer.shocked, 0);
  steps(sim, 1); put(o, me.racer.travelled + 200); give(me, 'frost'); sim.step(ask('frost')); until(sim, () => o.racer.frozen > 0);
  const w = field([1000, 1060]); w.sim.flyers[1].racer.warded = 6; give(w.sim.flyers[0], 'frost'); w.sim.step(ask('frost')); steps(w.sim, 1);
  assert.equal(w.sim.flyers[1].racer.frozen, 0); assert.equal(w.sim.flyers[1].racer.warded, 0); assert.equal(w.log.afflict.length, 0);
});

test('riders without contacts, finished or knocked out are left alone, and use nothing', () => {
  const { sim, log } = field([1000, 1040, 1060, 1080]), [me, a, b, c] = sim.flyers; a.ghost = 5; b.racer.done = true; c.racer.out = c.racer.done = true;
  give(me, 'thunder'); give(me, 'frost'); sim.step(ask('thunder')); sim.step(ask('frost')); steps(sim, 2);
  assert.equal(log.thunder.length, 1); assert.equal(log.blizzard.length, 1); assert.equal(log.afflict.length, 0);
  give(b, 'surge'); assert.equal(sim.abilities.use(b, 'surge'), false); a.racer.frozen = 1; give(a, 'surge'); assert.equal(sim.abilities.use(a, 'surge'), false);
  const k = field([1000, 200], world, { riders: 2, kind: 'knockout' }), v = k.sim.flyers[1]; v.racer.frozen = 3; v.racer.surged = 1; give(v, 'gate'); (k.sim as unknown as { cut: number }).cut = 0.01; steps(k.sim, 0.1);
  assert.ok(v.racer.out && v.racer.frozen === 0 && v.racer.surged === 0 && v.racer.abilities.gate === 0); assert.equal(k.log.thaw.length, 1);
});

test('gate: from everywhere on the lap the exit is clear, on the route, well ahead and faces the right way', () => {
  const out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 };
  let least = Infinity, most = 0; const gap = course.length / course.rings.length;
  for (let from = 40; from < course.length * 2 - 500; from += 397) {
    const { sim, log } = field([from], world, { riders: 1, laps: 3 }), f = sim.flyers[0]; steps(sim, (from % 5) * 0.7); give(f, 'gate');
    const start = f.racer.travelled, speed = f.speed, hold = from % 3 - 1; sim.step(ask('gate')); assert.equal(log.gate.length, 1); const g = log.gate[0]; g.exit = g.exit.clone(); g.exitWay = g.exitWay.clone();
    assert.ok(Math.abs(g.way.length() - 1) < 1e-6 && Math.abs(g.exitWay.length() - 1) < 1e-6);
    const pressed = sim.time; let wait = 0; while (!log.jump.length && wait++ < 200) sim.step({ ...idle(), turn: hold });
    assert.equal(log.jump.length, 1, `not through from ${from}`); assert.ok(Math.abs(sim.time - pressed - T.gateTime) < 0.12, `${sim.time - pressed} s`);
    log.crash.length = log.notice.length = 0; // What the flight before the press has met is another story.
    assert.ok(f.at.distanceTo(g.exit) < T.gateRadius + 1); assert.ok(f.speed >= Math.min(speed, 78) - 3, `${speed} to ${f.speed}`); assert.ok(f.velocity.angleTo(g.exitWay) < 0.02);
    assert.ok(!world.touch(g.exit, T.gateRadius, out)); assert.ok(g.exit.distanceTo(course.frame(f.racer.along).position) < 3); assert.ok(g.exitWay.dot(course.frame(f.racer.along).forward) > 0.999);
    const won = f.racer.travelled - start; least = Math.min(least, won); most = Math.max(most, won);
    // Books after the leap: the next ring lies ahead, and none is called missed or flown.
    assert.equal(f.racer.nextRing, (Math.floor(f.racer.along / gap) + 1) % course.rings.length); assert.equal(f.racer.along.toFixed(3), course.wrap(f.racer.travelled).toFixed(3));
    const lost = f.at.clone(); f.publish(0.5); assert.ok(f.racer.position.distanceTo(lost) < 1.5, 'nothing sweeps between the two places');
    const rings = log.ring.length; steps(sim, 0.8, () => idle()); assert.equal(log.crash.filter((c) => c.force > T.crashSpeed).length, 0, `crash after the exit from ${from} at ${JSON.stringify(log.crash)} ${f.racer.along}`); steps(sim, 1.7); assert.equal(log.notice.length, 0); assert.ok(log.ring.length >= rings);
    assert.equal(f.racer.lap, Math.floor(f.racer.travelled / course.length) + 1); assert.equal(log.lap.length, Math.floor(f.racer.travelled / course.length) - Math.floor(from / course.length));
  }
  console.log({ least, most }); assert.ok(least > 300 && most < 460);
});

test('gate: a lap ends at the moment of the leap, and the finish cannot be leapt over', () => {
  const { sim, log } = field([course.length - 150], world, { riders: 1, laps: 2 }), f = sim.flyers[0]; give(f, 'gate', 2); sim.step(ask('gate')); until(sim, () => log.jump.length > 0);
  assert.equal(log.lap.length, 1); assert.ok(Math.abs(log.lap[0].time - sim.time) < 0.01, 'no time is given back'); assert.equal(f.racer.lap, 2);
  put(f, course.length * 2 - 300); f.racer.lap = 2; sim.step(ask('gate')); until(sim, () => log.jump.length > 1); assert.ok(!f.racer.done && f.racer.travelled < course.length * 2 - T.gateBeforeFinish + 3);
  until(sim, () => f.racer.done, 3); assert.equal(log.finish.length, 1); assert.ok(Math.abs(f.racer.totalTime - sim.time) < 0.02);
  const late = field([course.length - 120], world, { riders: 1, laps: 1 }); give(late.sim.flyers[0], 'gate'); late.sim.step(ask('gate')); steps(late.sim, T.askTime + 0.1);
  assert.equal(late.log.gate.length, 0); assert.equal(late.sim.flyers[0].racer.abilities.gate, 1); assert.ok(late.log.notice.some((n) => /finish/.test(n.text)));
});

test('gate: opens this side of a wall, gives the charge back when it is not reached, and keeps the splits of a trial whole', () => {
  const solids = new TestSolids(), s = course.frame(700); solids.slabs.push({ at: s.position.clone().addScaledVector(s.forward, 30), normal: s.forward.clone(), half: 30, thick: 0.5 });
  const { sim, log } = field([700], solids), f = sim.flyers[0]; give(f, 'gate'); sim.step(ask('gate')); until(sim, () => log.jump.length > 0, 1); assert.equal(log.crash.length, 0);
  const b = field([700, 760]); give(b.sim.flyers[0], 'gate'); b.sim.step(ask('gate')); b.sim.flyers[0].racer.frozen = 3; steps(b.sim, 2); assert.equal(b.log.jump.length, 0); assert.equal(b.sim.flyers[0].racer.abilities.gate, 1);
  const t = simulate({ riders: 1, kind: 'trial', laps: 1, skill: 'fierce' }, 1, world); t.sim.start();
  while (!t.sim.allDone && t.sim.time < 120) { const g = t.sim.flyers[0]; if (g.racer.travelled > 2000 && !t.log.gate.length) { give(g, 'gate'); t.sim.abilities.use(g, 'gate'); } t.sim.step(); }
  assert.equal(t.log.jump.length, 1); const { rings } = t.sim.recorder!; assert.equal(rings.length, course.rings.length + 1); for (let i = 1; i < rings.length; i++) assert.ok(rings[i] >= rings[i - 1]);
});

test('thunder and gate: the bolt follows the caster through the gate', () => {
  const { sim, log } = field([1000]), f = sim.flyers[0]; give(f, 'gate'); give(f, 'thunder'); sim.step(ask('gate')); steps(sim, 0.3); sim.step(ask('thunder')); until(sim, () => log.thunder.length > 0);
  assert.equal(log.jump.length, 1); assert.ok(f.racer.travelled > 1300 && log.thunder[0].at.distanceTo(f.at) < 1);
});

/** One race as a person with ordinary reactions flies it, who uses what is in store within a few seconds. */
function play(skill: Skill, seed: number, riders = 8) {
  const { sim, log, signals } = simulate({ riders, skill }, seed, world, false), hands = new Hands(0.22, true, true), me = sim.flyers[0], gain: Record<string, number[]> = {}, times: number[] = [];
  signals.on('afflict', (a) => { if (a.racer === 0) times.push(sim.time); });
  const watch: { kind: string; racer: number; at: number; from: number[] }[] = []; let seen = 0; sim.start();
  while (!me.racer.done && sim.time < 300) {
    sim.step(hands.play(sim));
    for (; seen < log.ability.length; seen++) { const a = log.ability[seen]; watch.push({ kind: a.kind, racer: a.racer, at: sim.time, from: sim.flyers.map((f) => f.racer.travelled) }); }
    while (watch.length && sim.time > watch[0].at + 6) {
      const w = watch.shift()!, struck = log.afflict.filter((a) => a.kind === 'thunder' && a.by === w.racer).map((a) => a.racer); let mine = 0, rest = 0, n = 0;
      sim.flyers.forEach((f, i) => { const d = f.racer.travelled - w.from[i]; if (i === w.racer) mine = d; else if (!f.racer.done && (w.kind !== 'thunder' || struck.includes(i))) { rest += d; n++; } }); if (n) (gain[w.kind] ??= []).push(mine - rest / n);
      if (w.kind === 'thunder') { const all = sim.flyers.filter((f, i) => i !== w.racer && !f.racer.done).map((f) => f.racer.travelled - w.from[f.racer.id]); if (all.length) (gain['thunder against the whole field'] ??= []).push(mine - all.reduce((s, v) => s + v, 0) / all.length); }
    }
  }
  return { sim, log, me, gain, times, hits: log.afflict.filter((a) => a.racer === 0) };
}

test('balance: every ability is used and pays, the player is caught now and then and never in a chain', () => {
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  for (const skill of ['relaxed', 'keen', 'fierce'] as const) {
    const uses: Record<string, number> = {}, gain: Record<string, number[]> = {}, hits = { thunder: 0, frost: 0 }, rank: number[] = []; let collected = 0, own = 0, time = 0;
    const seeds = 5;
    for (let seed = 1; seed <= seeds; seed++) {
      const g = play(skill, seed); assert.ok(g.me.racer.done);
      for (const a of g.log.ability) { if (a.racer) uses[a.kind] = (uses[a.kind] ?? 0) + 1; else own++; }
      for (const [k, v] of Object.entries(g.gain)) (gain[k] ??= []).push(...v);
      for (const h of g.hits) hits[h.kind]++; collected += g.log.collect.filter((c) => c.racer === 0).length; rank.push(g.me.racer.rank); time += g.sim.time;
      for (let i = 1; i < g.times.length; i++) assert.ok(g.times[i] - g.times[i - 1] > T.immunity + 1, `caught twice within ${g.times[i] - g.times[i - 1]} s`);
    }
    const laps = seeds * 2, minutes = time / 60;
    console.log(skill, JSON.stringify({ rivalUsesPerRace: Object.fromEntries(Object.entries(uses).map(([k, v]) => [k, +(v / seeds).toFixed(1)])), orbsPerLap: +(collected / laps).toFixed(1), ownUsesPerLap: +(own / laps).toFixed(1), caughtPerMinute: { thunder: +(hits.thunder / minutes).toFixed(2), frost: +(hits.frost / minutes).toFixed(2) }, metresWonIn6s: Object.fromEntries(Object.entries(gain).map(([k, v]) => [k, Math.round(mean(v))])), rank: +mean(rank).toFixed(1) }));
    for (const { kind } of ABILITIES) { assert.ok(uses[kind] / seeds >= 0.5, `rivals hardly use ${kind} at ${skill}`); assert.ok(mean(gain[kind]) > 0, `${kind} does not pay at ${skill}: ${mean(gain[kind])}`); }
    assert.ok((hits.thunder + hits.frost) / minutes < 2, 'the player is caught too often'); assert.ok(hits.frost > 0, 'rivals are a danger too'); assert.ok(collected / laps >= 2, `${collected / laps} orbs per lap`);
  }
});

test('the same seed still gives the same race with all abilities in play', () => {
  const trace = () => { const { sim, log } = simulate({ riders: 8, skill: 'fierce' }, 4, world); run(sim, 70); return JSON.stringify([sim.flyers.map((f) => f.at.toArray()), log.ability, log.afflict]); };
  assert.equal(trace(), trace()); assert.ok(line);
});
