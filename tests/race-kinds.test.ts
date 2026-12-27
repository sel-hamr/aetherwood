import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ghost, loadRun, saveRun } from '../src/race/ghost';
import { TUNE as T } from '../src/race/tuning';
import { idle } from '../src/race/flyer';
import { OUTFITS } from '../src/shared/outfits';
import { Beginner, course, land, run, simulate } from './helpers';

const world = await land();
const store = new Map<string, string>();
globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(), key: () => null, length: 0 };

for (const riders of [2, 6, 12]) {
  test(`knockout with ${riders}: the last one drops out at even intervals until one is left`, () => {
    const { sim, log } = simulate({ riders, kind: 'knockout', laps: 2 }, 13, world);
    const drops: { time: number; racer: number; last: number }[] = [];
    let last = 0; sim.start();
    while (!sim.allDone && sim.time < 400) {
      const left = riders - log.knockout.length;
      last = sim.flyers.find((f) => f.racer.rank === left)!.racer.id;
      const before = log.knockout.length; sim.step();
      if (log.knockout.length > before) drops.push({ time: sim.time, racer: log.knockout[before].racer, last });
      assert.ok(log.knockout.length <= before + 1);
    }
    assert.equal(drops.length, riders - 1); assert.deepEqual(log.knockout.map((k) => k.left), Array.from({ length: riders - 1 }, (_, i) => riders - 1 - i));
    for (const d of drops) assert.equal(d.racer, d.last, 'only the last one goes');
    for (let i = 2; i < drops.length; i++) assert.ok(Math.abs(drops[i].time - 2 * drops[i - 1].time + drops[i - 2].time) < 0.02, 'even intervals');
    assert.ok(drops[0].time > T.knockoutGrace);
    // Everyone has a place, in the order in which they left; the winner is not out.
    assert.deepEqual(sim.flyers.map((f) => f.racer.rank).sort((a, b) => a - b), Array.from({ length: riders }, (_, i) => i + 1));
    for (const f of sim.flyers) { const r = f.racer; assert.ok(r.done); assert.equal(r.out, r.rank !== 1); assert.equal(log.finish.filter((x) => x.racer === r.id && x.rank === r.rank).length, 1); }
    // Riders who are out are gone soon, and nothing meets them again.
    for (let i = 0; i < 120 * 7; i++) sim.step();
    for (const f of sim.flyers) if (f.racer.out) assert.ok(f.at.y < -300);
  });
}

test('knockout: a player who stands still is out first, keeps the rank, and the race goes on', () => {
  const { sim, log } = simulate({ riders: 5, kind: 'knockout', laps: 1 }, 3, world, false); sim.start();
  while (!sim.flyers[0].racer.out && sim.time < 60) sim.step({ ...idle(), brake: true });
  const me = sim.flyers[0].racer; assert.ok(me.done && me.rank === 5 && log.finish[0].racer === 0);
  sim.relieve(sim.flyers[0]); while (!sim.allDone && sim.time < 200) sim.step();
  assert.ok(sim.allDone); assert.equal(me.rank, 5); assert.ok(sim.flyers[0].at.y > 0, 'the camera stays with the player');
});

test('knockout alone is a plain race, and no knockout ends before its first cut', () => {
  const { sim, log } = simulate({ riders: 1, kind: 'knockout', laps: 1 }, 3, world); assert.equal(sim.cut, Infinity);
  run(sim, 200); assert.ok(sim.allDone && !sim.flyers[0].racer.out); assert.equal(log.finish[0].rank, 1);
});

const trial = (laps: number, skill: 'keen' | 'fierce' = 'fierce') => { const s = simulate({ riders: 7, kind: 'trial', laps, skill }, Math.random() * 1e6 | 0, world); run(s.sim, 400); return s; };

test('trial: solo whatever is asked, and every attempt meets the same conditions', () => {
  const a = trial(1), b = trial(1);
  assert.equal(a.sim.flyers.length, 1); assert.ok(a.sim.allDone && a.log.finish[0].rank === 1);
  assert.equal(a.sim.flyers[0].racer.totalTime, b.sim.flyers[0].racer.totalTime);
});

test('trial: the best run is stored, read back and flown again as a ghost', () => {
  for (const laps of [1, 3]) {
    const { sim } = trial(laps), time = sim.flyers[0].racer.totalTime, saved = sim.recorder!.finish(time, 4);
    assert.equal(saved.rings.length, laps * course.rings.length + 1); assert.ok(saveRun(laps, 'day', saved));
    assert.ok([...store.values()].at(-1)!.length < 26_000 * laps, `${[...store.values()].at(-1)!.length} characters`);
    const back = loadRun(laps, 'day', OUTFITS.length)!; assert.equal(back.time, time); assert.deepEqual(back.path, saved.path);
    const ghost = new Ghost(back, course, OUTFITS[back.outfit]), again = trial(laps).sim, me = again.flyers[0], fresh = simulate({ riders: 1, kind: 'trial', laps, skill: 'fierce' }, 1, world).sim;
    assert.ok(me.racer.done); for (let i = 0; i < 60; i++) fresh.step(); fresh.start();
    let worst = 0, steepest = 0; const before = ghost.racer.position.clone();
    for (let i = 0; i < 120 * 60; i++) {
      fresh.step(); ghost.pose(fresh.time - T.step);
      if (fresh.time > 3) { worst = Math.max(worst, ghost.racer.position.distanceTo(fresh.flyers[0].at)); steepest = Math.max(steepest, before.distanceTo(ghost.racer.position)); }
      before.copy(ghost.racer.position);
    }
    assert.ok(worst < 0.6, `the ghost is ${worst} m off the flight it repeats`); assert.ok(steepest < 2, `${steepest} m in one step`);
  }
  assert.equal(loadRun(2, 'day', OUTFITS.length), null, 'each length has its own run');
});

test('trial: a split at every ring, zero against the same run and right against a slower one', () => {
  const first = trial(1), rings = first.sim.recorder!.rings, against = (pace: number[]) => { const { sim, log } = simulate({ riders: 1, kind: 'trial', laps: 1, skill: 'fierce' }, 1, world); sim.pace = pace; run(sim, 200); return log.split; };
  const same = against([...rings]); assert.equal(same.length, course.rings.length); for (const s of same) assert.ok(Math.abs(s.gap) < 1e-6);
  for (const s of against(rings.map((t) => t + 2))) assert.ok(Math.abs(s.gap + 2) < 1e-6);
});

test('trial: every sky keeps its own best run', () => {
  const run = (time: number) => ({ time, outfit: 0, rings: [1, 2], path: new Int16Array(16) });
  assert.ok(saveRun(4, 'day', run(80))); assert.ok(saveRun(4, 'storm', run(95)));
  assert.equal(loadRun(4, 'day', OUTFITS.length)?.time, 80); assert.equal(loadRun(4, 'storm', OUTFITS.length)?.time, 95); assert.equal(loadRun(4, 'dusk', OUTFITS.length), null);
});

test('a damaged store means no ghost, never an error', () => {
  for (const text of ['', '{', 'null', '5', '{"version":1}', '{"version":1,"time":80,"outfit":0,"rings":[1],"path":"%%%"}', '{"version":1,"time":80,"outfit":0,"rings":["a"],"path":"AAAA"}', '{"version":0,"time":80,"outfit":0,"rings":[1],"path":"AAAA"}']) {
    store.set('aetherwood.ghost.1', text); assert.equal(loadRun(1, 'day', OUTFITS.length), null, text);
  }
  const set = localStorage.setItem; localStorage.setItem = () => { throw new Error('full'); };
  assert.equal(saveRun(1, 'day', { time: 1, outfit: 0, rings: [0], path: new Int16Array(16) }), false); localStorage.setItem = set;
});

test('grid, blows and looks reach the riders: rev, jolt, glance, cast', () => {
  const { sim } = simulate({ riders: 6 }, 4, world, false), me = sim.flyers[0].racer, hands = new Beginner();
  for (let i = 0; i < 60; i++) sim.step({ ...idle(), boost: true }); assert.ok(me.rev > 0.9); assert.ok(sim.flyers[2].racer.rev < 0.01, 'too early for rivals');
  sim.countdown = 0.2; for (let i = 0; i < 40; i++) sim.step(); assert.ok(sim.flyers.slice(1).every((f) => f.racer.rev > 0.5)); assert.ok(me.rev < 0.4);
  sim.start(); let jolt = 0, glance = 0, cast = Infinity;
  for (let i = 0; i < 120 * 50; i++) {
    sim.step(hands.play(sim));
    for (const { racer: r } of sim.flyers) { assert.ok(r.rev < 0.05 || sim.time < 1); assert.ok(Number.isFinite(r.jolt.length()) && r.jolt.length() <= 40.01); jolt = Math.max(jolt, r.jolt.length()); glance = Math.max(glance, Math.abs(r.glance)); cast = Math.min(cast, r.cast); }
  }
  assert.ok(jolt > 3 && glance > 0.7 && cast < 0.02, `${jolt} ${glance} ${cast}`);
});
