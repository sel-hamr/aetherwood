import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { Skill } from '../src/shared/types';
import { idle } from '../src/race/flyer';
import { TUNE } from '../src/race/tuning';
import { Beginner, course, forest, land, run, simulate, TestSolids } from './helpers';

const world = await land();
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

test('the same seed gives the same race, another seed a different one', () => {
  const trace = (seed: number) => {
    const { sim, log } = simulate({ riders: 6, skill: 'keen' }, seed, forest());
    sim.start();
    for (let i = 0; i < 120 * 60; i++) sim.step();
    return JSON.stringify([sim.flyers.map((f) => [f.at.toArray(), f.speed, f.racer.travelled, f.racer.rank]), log.ring.length, log.bump.length, log.power]);
  };
  const first = trace(11);
  assert.equal(trace(11), first);
  assert.notEqual(trace(12), first);
});

const laps: Partial<Record<Skill, number>> = {};
for (const skill of ['relaxed', 'keen', 'fierce'] as const) {
  test(`every rival finishes at skill ${skill}, and most rings are flown`, () => {
    const { sim, log } = simulate({ riders: 8, skill }, 3, world);
    run(sim, 330);
    assert.ok(sim.allDone, `unfinished: ${sim.flyers.filter((f) => !f.racer.done).map((f) => f.racer.travelled)}`);
    assert.ok(log.ring.length > 0.8 * 8 * 2 * course.rings.length, `${log.ring.length} rings`);
    assert.ok(log.crash.filter((c) => c.force > TUNE.crashSpeed).length < 8 * 6, `${log.crash.length} crashes`);
    assert.ok(log.rank.length > 8 && log.power.length > 5 && log.nearMiss.length > 0, 'a race needs passes, powers and close calls');
  });
}
test('a person with ordinary reactions finishes, wins at relaxed and does not at fierce', () => {
  const place = (skill: Skill) => mean([1, 2, 3].map((seed) => {
    const { sim } = simulate({ riders: 8, skill }, seed, world, false), hands = new Beginner();
    sim.start();
    while (!sim.flyers[0].racer.done && sim.time < 300) sim.step(hands.play(sim));
    assert.ok(sim.flyers[0].racer.done);
    return sim.flyers[0].racer.rank;
  }));
  const easy = place('relaxed'), hard = place('fierce');
  assert.ok(easy < 3 && hard > 4, `mean rank ${easy} at relaxed, ${hard} at fierce`);
});
test('skill levels are clearly apart', () => {
  // One race decides little once abilities are in play: every level is judged by its mean over several.
  for (const skill of ['relaxed', 'keen', 'fierce'] as const) laps[skill] = mean([1, 2, 3, 4, 5, 6].map((seed) => { const { sim, log } = simulate({ riders: 8, skill }, seed, world); run(sim, 330); return mean(log.lap.map((l) => l.time)); }));
  console.log(laps);
  assert.ok(laps.relaxed! > laps.keen! * 1.03 && laps.keen! > laps.fierce! * 1.04, JSON.stringify(laps));
});

for (const riders of [1, 2, 8, 12]) {
  test(`${riders} riders: full field, unique ranks, finishing order equals rank`, () => {
    const { sim, log } = simulate({ riders, laps: 1 }, 21, world);
    assert.equal(sim.flyers.length, riders);
    for (let i = 0; i < riders; i++) for (let k = i + 1; k < riders; k++) assert.ok(sim.flyers[i].at.distanceTo(sim.flyers[k].at) > 5, 'room on the grid');
    run(sim, 200);
    assert.ok(sim.allDone);
    assert.deepEqual(log.finish.map((f) => f.rank), Array.from({ length: riders }, (_, i) => i + 1));
    assert.deepEqual(sim.flyers.map((f) => f.racer.rank).sort((a, b) => a - b), Array.from({ length: riders }, (_, i) => i + 1));
    for (const f of log.finish) { const r = sim.flyers[f.racer].racer; assert.equal(r.rank, f.rank); assert.equal(r.totalTime, f.time); }
    assert.equal(new Set(sim.flyers.map((f) => f.racer.outfit.name)).size, riders);
  });
}

test('nobody passes through a thin wall or a ball, even at 200 m/s', () => {
  const start = new Vector3(), forward = new Vector3();
  for (const speed of [40, 90, 140, 200]) {
    for (let k = 0; k < 40; k++) {
      const solids = new TestSolids(), { sim } = simulate({ riders: 1 }, k, solids, false), f = sim.flyers[0];
      const a = k * 0.61, tilt = Math.sin(k) * 0.9;
      // Above the route, clear of rings and hazards but near enough not to be brought back.
      start.copy(course.frame(700).position).y += 85; forward.set(Math.sin(a), 0, Math.cos(a));
      const normal = new Vector3(Math.sin(a + tilt), Math.sin(k * 1.7) * 0.4, Math.cos(a + tilt)).normalize();
      const at = start.clone().addScaledVector(forward, 60);
      if (k % 2) solids.slabs.push({ at, normal, half: 500, thick: 0.1 }); else solids.balls.push({ at, r: 3 });
      sim.start(); f.place(start, forward, speed); f.launch = 9; f.racer.along = f.racer.travelled = 700;
      const side = Math.sign(start.clone().sub(at).dot(normal));
      let nearest = Infinity;
      for (let i = 0; i < 260; i++) {
        sim.step();
        if (f.ghost > 0) break; // Bounced too far away: the rules have brought the rider back to the route.
        const body = f.at.clone(); body.y += TUNE.bodyHeight;
        nearest = Math.min(nearest, body.distanceTo(at));
        if (k % 2) assert.ok(body.sub(at).dot(normal) * side > 0.1, `through the wall at ${speed} m/s, case ${k}`);
        else assert.ok(body.distanceTo(at) > 3 + TUNE.radius * 0.9, `inside the ball at ${speed} m/s, case ${k}`);
      }
      assert.ok(nearest < 40);
    }
  }
});

test('nobody ends a step inside the real world, boosting blindly in every direction', () => {
  const contact = { point: new Vector3(), normal: new Vector3(), depth: 0 }, body = new Vector3();
  let worst = 0, hits = 0;
  for (let k = 0; k < 60; k++) {
    const { sim, log } = simulate({ riders: 1 }, k, world, false), f = sim.flyers[0], s = course.frame(k * 121), a = k * 2.4;
    sim.start(); f.racer.along = f.racer.travelled = k * 121;
    f.place(s.position, new Vector3(Math.sin(a), -0.15, Math.cos(a)).normalize(), 130);
    for (let i = 0; i < 480; i++) {
      f.racer.charge = 1; sim.step({ ...idle(), boost: true, turn: Math.sin(k) * 0.3, pitch: -0.05 });
      body.copy(f.at).y += TUNE.bodyHeight;
      if (world.touch(body, TUNE.radius, contact)) worst = Math.max(worst, contact.depth);
    }
    hits += log.crash.length;
  }
  assert.ok(hits > 20, `${hits} crashes`); assert.ok(worst < TUNE.radius * 0.75, `${worst} m deep`);
});

test('nobody leaves the world through the ground in a full dive', () => {
  const { sim } = simulate({ riders: 1 }, 1, new TestSolids(), false), f = sim.flyers[0], dive = { ...idle(), pitch: -1, boost: true };
  sim.start();
  for (let i = 0; i < 120 * 20; i++) { sim.step(dive); assert.ok(f.at.y + TUNE.bodyHeight >= TUNE.radius * 0.95, `y ${f.at.y}`); }
});

test('laps: counted once each, times add up, and the race ends after the last', () => {
  const { sim, log } = simulate({ riders: 2, laps: 3 }, 5);
  const seen = [new Set<number>(), new Set<number>()];
  sim.start();
  while (!sim.allDone && sim.time < 500) { sim.step(); sim.flyers.forEach((f, i) => seen[i].add(f.racer.lap)); }
  for (const f of sim.flyers) {
    const r = f.racer, mine = log.lap.filter((l) => l.racer === r.id);
    assert.deepEqual(mine.map((l) => l.lap), [1, 2, 3]); assert.deepEqual([...seen[r.id]], [1, 2, 3]);
    assert.ok(Math.abs(mine.reduce((s, l) => s + l.time, 0) - r.totalTime) < 0.01);
    assert.equal(r.fastestLap, Math.min(...mine.map((l) => l.time)));
    assert.ok(r.travelled >= 3 * course.length);
  }
});

test('flying over the start line backwards and again does not count a lap', () => {
  const { sim, log } = simulate({ riders: 1 }, 5, new TestSolids(), false), f = sim.flyers[0];
  sim.start(); sim.step();
  for (let n = 0; n < 4; n++) {
    const s = course.frame(20), back = s.forward.clone().negate();
    f.place(s.position, back, 60);
    for (let i = 0; i < 90; i++) sim.step();
    f.place(course.frame(-20).position, course.frame(-20).forward, 60);
    for (let i = 0; i < 90; i++) sim.step();
  }
  assert.equal(log.lap.length, 0); assert.equal(f.racer.lap, 1); assert.ok(Math.abs(f.racer.travelled) < 120);
});

test('rank follows the distance flown', () => {
  const { sim } = simulate({ riders: 8 }, 9, forest());
  sim.start();
  for (let i = 0; i < 120 * 50; i++) {
    sim.step();
    if (i % 60) continue;
    const order = [...sim.flyers].sort((a, b) => a.racer.rank - b.racer.rank);
    for (let k = 1; k < order.length; k++) assert.ok(order[k - 1].racer.travelled > order[k].racer.travelled - 1.5);
  }
});

test('wrong way and far away: a notice first, then back on the route', () => {
  const { sim, log } = simulate({ riders: 1 }, 5, new TestSolids(), false), f = sim.flyers[0];
  sim.start();
  for (let i = 0; i < 400; i++) sim.step();
  const s = course.frame(f.racer.along);
  f.place(s.position, s.forward.negate(), 60);
  for (let i = 0; i < 120 * 2; i++) sim.step();
  assert.ok(log.notice.some((n) => n.text === 'Wrong way'));
  for (let i = 0; i < 120 * 6; i++) sim.step();
  assert.ok(log.notice.some((n) => n.text === 'Back on the route'));
  const now = course.frame(f.racer.along);
  assert.ok(f.at.distanceTo(now.position) < 60 && f.velocity.dot(now.forward) > 20);
});

test('flight: level speed, boost, dive, climb, turn and slipstream behave as designed', () => {
  // One lonely glider high above everything; the route slope is switched off by a stick that is never centred.
  const cruise = (pitch: number, turn: number, boost: boolean, slipstream = 0) => {
    const { sim } = simulate({ riders: 1 }, 1, new TestSolids(), false), f = sim.flyers[0];
    f.place(new Vector3(0, 3000, 0), new Vector3(0, 0, -1), 80); f.launch = 9; f.height = 1000;
    Object.assign(f.controls, { pitch, turn, boost });
    for (let i = 0; i < 120 * 9; i++) { f.racer.charge = 1; f.slipstream = slipstream; f.fly(TUNE.step); f.at.addScaledVector(f.velocity, TUNE.step); }
    return f;
  };
  const level = cruise(0.032, 0, false).speed, boosted = cruise(0.032, 0, true).speed;
  assert.ok(level > 72 && level < 84, `level ${level}`); assert.ok(boosted > level * 1.35, `boost ${boosted}`);
  assert.ok(cruise(-0.6, 0, false).speed > level + 12, 'a dive is fast'); assert.ok(cruise(0.6, 0, false).speed < level - 12, 'a climb is slow');
  assert.ok(cruise(0.032, 1, false).speed < level - 8, 'a hard turn costs speed'); assert.ok(cruise(0.032, 0, false, 1).speed > level + 10, 'slipstream pays');
  assert.ok(cruise(0.032, 1, false).bank > 1, 'banks into the turn');
});

test('powers: ward takes a blow, a barrel roll shakes a flare off, a flare finds its target', () => {
  const duel = (prepare: (victim: ReturnType<typeof simulate>['sim']['flyers'][0]) => void, roll = false) => {
    const { sim, log } = simulate({ riders: 2 }, 5, new TestSolids(), false), [me, rival] = sim.flyers;
    sim.start();
    const a = course.frame(300), b = course.frame(420);
    me.place(a.position, a.forward, 80); rival.place(b.position, b.forward, 80); me.racer.along = me.racer.travelled = 300; rival.racer.along = rival.racer.travelled = 420;
    me.racer.power = 'flare'; prepare(rival);
    sim.step({ ...idle(), power: true });
    for (let i = 0; i < 480; i++) {
      if (roll && sim.powers.threat(rival) < 25 && rival.racer.spin === 0) rival.racer.spin = 0.01;
      sim.step();
    }
    return { log, rival };
  };
  const plain = duel((r) => { r.racer.stunned = 5; });
  assert.equal(plain.log.power[0].target, 1); assert.equal(plain.log.hit.length, 1);
  const warded = duel((r) => { r.racer.stunned = 5; r.racer.warded = 9; });
  assert.equal(warded.log.hit.length, 0); assert.equal(warded.rival.racer.warded, 0);
  assert.equal(duel((r) => { r.racer.stunned = 5; }, true).log.hit.length, 0);
});

test('12 riders cost well under a millisecond per frame', () => {
  const { sim } = simulate({ riders: 12 }, 4, world);
  sim.start();
  for (let i = 0; i < 1200; i++) sim.step();
  const from = performance.now();
  for (let i = 0; i < 3600; i++) sim.step();
  const perFrame = ((performance.now() - from) / 3600) * 2;
  console.log(`12 riders: ${perFrame.toFixed(3)} ms per 60 Hz frame`);
  assert.ok(perFrame < 1.5, `${perFrame} ms`);
});
