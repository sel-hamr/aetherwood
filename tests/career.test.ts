import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCareer } from '../src/career';
import { OUTFITS } from '../src/shared/outfits';
import { newRacer } from '../src/shared/racer';
import { Signals } from '../src/shared/signals';
import type { Game, Race, RaceSetup } from '../src/shared/types';

class Shelf {
  constructor(public text: string | null = null) {}
  getItem(): string | null { return this.text; }
  setItem(_key: string, value: string): void { this.text = value; }
}

/** A race without physics: the test moves the racers and sends the signals. */
function stand(shelf: Shelf | null = new Shelf()) {
  const signals = new Signals(), game = { signals, mode: 'title', dt: 0 } as unknown as Game, career = createCareer(game, shelf);
  const race = { racers: [], player: null, ghost: null, setup: null, elapsed: 0, cut: Infinity, threat: null } as unknown as Race;
  const begin = (setup: Partial<RaceSetup>) => {
    race.setup = { kind: 'race', sky: 'day', event: null, riders: 4, laps: 1, skill: 'keen', outfit: 0, ...setup };
    race.racers = Array.from({ length: race.setup.riders }, (_, i) => newRacer(i, OUTFITS[i], i === 0));
    race.racers.forEach((r, i) => { r.rank = i + 1; });
    race.player = race.racers[0]; race.elapsed = 0; game.mode = 'race'; game.dt = 0.1;
    career.update(race);
    return race.player;
  };
  const event = (id: string) => { const s = career.stage(id)!; return begin({ ...s.setup, event: id }); };
  const finish = (rank: number, time: number) => {
    const p = race.player!;
    signals.send('lap', { racer: p.id, lap: p.lap, time });
    p.rank = rank; p.done = true; p.totalTime = time; p.fastestLap = time / race.setup!.laps;
    career.update(race);
    return career.outcome!;
  };
  const leave = () => { race.setup = null; race.player = null; race.racers = []; career.update(race); };
  const ring = (perfect: boolean) => { const p = race.player!; signals.send('ring', { racer: p.id, index: p.nextRing, perfect }); p.nextRing++; career.update(race); };
  return { signals, game, career, race, begin, event, finish, leave, ring };
}

test('the tour has 12 to 16 events that use every kind, sky and skill, and opens with an easy race', () => {
  const { career } = stand(), e = career.events;
  assert.ok(e.length >= 12 && e.length <= 16);
  assert.equal(new Set(e.map((s) => s.id)).size, e.length);
  for (const [key, all] of [['kind', ['race', 'trial', 'knockout']], ['sky', ['day', 'dusk', 'storm']], ['skill', ['relaxed', 'keen', 'fierce']]] as const) {
    assert.deepEqual([...new Set(e.map((s) => s.setup[key]))].sort(), [...all].sort());
  }
  assert.equal(e[0].needs, 0); assert.equal(e[0].setup.skill, 'relaxed');
  e.forEach((s, i) => {
    assert.equal(new Set(s.goals).size, 3, `${s.id} has three different goals`);
    assert.ok(s.setup.riders >= 1 && s.setup.riders <= 12 && s.setup.laps >= 1 && s.setup.laps <= 5);
    if (s.setup.kind === 'trial') assert.equal(s.setup.riders, 1);
    if (i) assert.ok(s.needs >= e[i - 1].needs && s.needs <= i * 3 * 0.75, `${s.id} asks for more stars than most players can have`);
  });
});

test('goals are earned one by one, stay earned and open later events', () => {
  const s = stand();
  assert.equal(s.career.next()?.id, 'first-flight');
  assert.equal(s.career.open(s.career.events[1]), false);
  s.event('first-flight');
  let o = s.finish(3, 90);
  assert.deepEqual(o.earned, [true, false, false]); assert.deepEqual(o.fresh, [true, false, false]);
  assert.deepEqual(o.opened, ['true-centre']); assert.equal(s.career.stars, 1);
  s.leave();
  assert.equal(s.career.next()?.id, 'true-centre');
  s.event('first-flight');
  for (let i = 0; i < 18; i++) s.ring(false);
  o = s.finish(2, 95);
  assert.deepEqual(o.earned, [true, true, false]); assert.deepEqual(o.fresh, [false, true, false]);
  assert.deepEqual(s.career.earned('first-flight'), [true, true, false]); assert.equal(s.career.stars, 2);
});

test('live goals: a held place can be lost, a count stays met, a crash limit breaks', () => {
  const s = stand(), p = s.event('thread-the-stone'), [calls, crashes, place] = s.career.stage('thread-the-stone')!.aims, t = s.career.tally;
  assert.deepEqual([calls.state(t), crashes.state(t), place.state(t)], ['open', 'held', 'held']);
  for (let i = 0; i < 10; i++) s.signals.send('nearMiss', { racer: 0 });
  s.signals.send('nearMiss', { racer: 1 });
  assert.equal(calls.have!(t), 10); assert.equal(calls.state(t), 'met');
  s.signals.send('crash', { racer: 0, at: p.position, force: 8 });
  assert.equal(t.crashes, 0, 'a scrape is no crash');
  for (let i = 0; i < 3; i++) s.signals.send('crash', { racer: 0, at: p.position, force: 30 });
  p.rank = 5; s.career.update(s.race);
  assert.deepEqual([crashes.state(t), place.state(t)], ['lost', 'open']);
});

test('abilities: catching rivals is a strike, being caught is a blow, and the best cast is kept', () => {
  const s = stand(), p = s.event('four-gifts'), t = s.career.tally, aims = s.career.stage('four-gifts')!.aims;
  const take = (racer: number, full = false) => s.signals.send('collect', { racer, kind: 'frost', full });
  const cast = (racer: number, kind: 'thunder' | 'frost' | 'gate') => s.signals.send('ability', { racer, kind });
  const hit = (racer: number, by: number, kind: 'thunder' | 'frost') => s.signals.send('afflict', { racer, by, kind, seconds: 3 });
  take(0); take(0); take(3); take(0, true);
  cast(0, 'frost'); hit(1, 0, 'frost'); hit(2, 0, 'frost');
  // A bolt while the blizzard still rolls: each cast keeps its own count.
  cast(0, 'thunder'); hit(4, 0, 'thunder'); hit(3, 0, 'frost');
  cast(2, 'frost'); hit(0, 2, 'frost'); hit(4, 2, 'frost');
  s.career.update(s.race);
  assert.deepEqual([t.orbs, t.abilities, t.caught, t.strikes, t.struck, t.haul], [3, 2, 4, 4, 1, 3]);
  assert.deepEqual(aims.map((g) => g.state(t)), ['met', 'met', 'met']);
  assert.ok(!p.done); assert.deepEqual(s.finish(6, 90).earned, [true, true, true]);
  cast(0, 'frost'); hit(1, 0, 'frost');
  assert.equal(t.caught, 4, 'nothing counts after the finish');
  assert.deepEqual([s.career.life.orbs, s.career.life.abilities, s.career.life.haul, s.career.life.strikes], [3, 2, 3, 4]);
  s.leave(); s.begin({});
  assert.deepEqual([t.orbs, t.abilities, t.caught, t.haul], [0, 0, 0, 0]);
});

test('progress from before the abilities keeps every star and figure', () => {
  const old = { earned: { 'first-flight': [true, true, false], 'relic-hunt': [true, true, true], crown: [false, true, false] }, best: { 'race/1/day': { time: 81, lap: 81, rank: 1, riders: 4 } }, life: { races: 9, strikes: 4 } };
  const { career } = stand(new Shelf(JSON.stringify(old)));
  assert.equal(career.stars, 6); assert.deepEqual(career.earned('relic-hunt'), [true, true, true]); assert.deepEqual(career.earned('four-gifts'), [false, false, false]);
  assert.deepEqual([career.life.races, career.life.strikes, career.life.orbs, career.life.haul], [9, 4, 0, 0]);
});

test('a row of perfect rings ends with a plain ring or a missed one', () => {
  const s = stand(), p = s.begin({}), t = s.career.tally;
  s.ring(true); s.ring(true); s.ring(true);
  assert.equal(t.streak, 3);
  p.nextRing++; s.career.update(s.race);
  assert.equal(t.streak, 0); assert.equal(t.missed, 1);
  s.ring(true); s.ring(false);
  assert.deepEqual([t.streak, t.bestStreak, t.rings, t.perfect, t.missed], [0, 3, 5, 4, 1]);
});

test('slipstream, lead and climb come from the racer state, only while racing', () => {
  const s = stand(), p = s.begin({ riders: 8 }), t = s.career.tally;
  p.rank = 7; p.slipstream = true;
  for (let i = 0; i < 20; i++) s.career.update(s.race);
  p.rank = 3; p.slipstream = false; s.career.update(s.race);
  p.rank = 6; s.career.update(s.race);
  assert.equal(t.climb, 4); assert.ok(Math.abs(t.wake - 2) < 1e-9);
  p.rank = 1; s.game.mode = 'paused'; s.career.update(s.race);
  assert.ok(t.lead < 0.11);
});

test('records are kept per kind, laps and sky, and the best lap on its own', () => {
  const s = stand();
  s.begin({ laps: 2 }); assert.equal(s.finish(2, 170).record, true); s.leave();
  s.begin({ laps: 2 }); let o = s.finish(1, 175);
  assert.equal(o.record, false); assert.deepEqual(o.previous, { time: 170, lap: 85 }); s.leave();
  s.begin({ laps: 2, sky: 'storm' }); o = s.finish(1, 200);
  assert.equal(o.record, true); assert.equal(o.previous, null); s.leave();
  s.begin({ laps: 2 }); assert.equal(s.finish(1, 160).record, true); s.leave();
  assert.deepEqual([s.career.best({ kind: 'race', laps: 2, sky: 'day' })?.time, s.career.best({ kind: 'race', laps: 2, sky: 'storm' })?.time], [160, 200]);
  assert.equal(s.career.best({ kind: 'trial', laps: 2, sky: 'day' }), null);
  assert.equal(s.career.life.races, 4); assert.equal(s.career.life.wins, 3);
});

test('knockout: being out ends the race, the rank decides goals and record', () => {
  const s = stand(), p = s.event('last-light');
  s.race.elapsed = 40; s.signals.send('knockout', { racer: 5, left: 5 });
  s.race.elapsed = 80; s.signals.send('knockout', { racer: 4, left: 4 }); s.career.update(s.race);
  const aims = s.career.stage('last-light')!.aims;
  assert.equal(aims[0].state(s.career.tally), 'met');
  p.rank = 3; p.out = true; s.race.elapsed = 160; s.signals.send('knockout', { racer: 3, left: 3 }); s.signals.send('knockout', { racer: 0, left: 2 });
  s.career.update(s.race);
  assert.deepEqual(s.career.outcome?.earned, [true, false, false]); assert.equal(s.career.outcome?.record, true);
  assert.equal(s.career.tally.outAt.get(5), 40);
  s.leave();
  s.event('last-light'); s.finish(1, 200);
  assert.equal(s.career.outcome?.record, true); assert.equal(s.career.best({ kind: 'knockout', laps: 2, sky: 'dusk' })?.rank, 1);
});

test('a race that is left early changes nothing', () => {
  const shelf = new Shelf(), s = stand(shelf);
  s.event('first-flight'); s.ring(true); s.leave();
  assert.equal(s.career.stars, 0); assert.equal(s.career.life.races, 0); assert.equal(shelf.text, null); assert.equal(s.career.outcome, null);
});

test('progress survives a reload', () => {
  const shelf = new Shelf(), s = stand(shelf);
  s.event('first-flight'); s.finish(1, 80);
  const again = stand(shelf).career;
  assert.equal(again.stars, 2); assert.deepEqual(again.earned('first-flight'), [true, false, true]);
  assert.equal(again.best({ kind: 'race', laps: 1, sky: 'day' })?.time, 80); assert.equal(again.life.wins, 1);
});

test('damaged, foreign or blocked storage never breaks the game', () => {
  for (const text of ['', '{', 'null', '[]', '7', '"x"', '{"earned":4,"best":[],"life":null}', '{"earned":{"first-flight":"yes","gone":[true,true,true]},"best":{"race/1/day":{"time":"fast"},"x":{"time":3}},"life":{"races":-2,"wins":"many"}}']) {
    const s = stand(new Shelf(text));
    assert.equal(s.career.stars, 0, text); assert.equal(s.career.best({ kind: 'race', laps: 1, sky: 'day' }), null); assert.equal(s.career.life.races, 0);
    s.event('first-flight'); assert.equal(s.finish(1, 80).record, true);
  }
  const half = stand(new Shelf('{"earned":{"first-flight":[true,1,"a"]},"best":{"race/1/day":{"time":81}}}')).career;
  assert.equal(half.stars, 1); assert.equal(half.best({ kind: 'race', laps: 1, sky: 'day' })?.time, 81);
  const blocked = stand({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } } as unknown as Shelf);
  blocked.event('first-flight'); blocked.finish(1, 80);
  assert.equal(blocked.career.stars, 2);
  assert.equal(stand(null).career.stars, 0);
});

test('with every star earned there is nothing left to suggest, and every event is open', () => {
  const all = Object.fromEntries(stand().career.events.map((e) => [e.id, [true, true, true]]));
  const { career } = stand(new Shelf(JSON.stringify({ earned: all })));
  assert.equal(career.stars, career.events.length * 3); assert.equal(career.next(), null);
  assert.ok(career.events.every((e) => career.open(e)));
});
