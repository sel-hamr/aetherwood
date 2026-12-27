import assert from 'node:assert/strict';
import { test } from 'node:test';
import { land, run, simulate } from './helpers';

const world = await land();

test('character shows: who guards, who hangs in the wake, who makes mistakes', () => {
  const seen = new Map<string, { guard: number; tow: number; slip: number; steps: number; rank: number; races: number }>();
  let heavy = 0, knocks = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { sim, log } = simulate({ riders: 12, laps: 2, skill: 'keen' }, seed, world);
    const rivals = (sim as unknown as { rivals: { coverTime: number; towed: unknown; passTime: number; slip: number }[] }).rivals, step = sim.step.bind(sim);
    sim.step = (c) => {
      step(c);
      sim.flyers.forEach((f, i) => { const s = seen.get(f.racer.name) ?? { guard: 0, tow: 0, slip: 0, steps: 0, rank: 0, races: 0 }; seen.set(f.racer.name, s); s.steps++; if (rivals[i].coverTime > 0) s.guard++; if (rivals[i].towed) s.tow++; if (rivals[i].slip > 0) s.slip++; });
    };
    run(sim, 300); for (const f of sim.flyers) { const s = seen.get(f.racer.name)!; s.rank += f.racer.rank; s.races++; }
    knocks += log.knock.length; heavy += log.knock.filter((k) => k.mass > 200).length;
  }
  const share = (name: string, key: 'guard' | 'tow' | 'slip') => seen.get(name)![key] / seen.get(name)!.steps;
  assert.ok(share('Corvin Ash', 'guard') > share('Yara Finch', 'guard') * 2, `guard ${share('Corvin Ash', 'guard')} ${share('Yara Finch', 'guard')}`);
  assert.ok(share('Idris Vael', 'tow') > share('Oren Pike', 'tow') * 1.2, `tow ${share('Idris Vael', 'tow')} ${share('Oren Pike', 'tow')}`);
  assert.ok(share('Rune Castel', 'slip') > share('Yara Finch', 'slip') * 1.4, `slip ${share('Rune Castel', 'slip')} ${share('Yara Finch', 'slip')}`);
  const ranks = [...seen].map(([name, s]) => `${name} ${(s.rank / s.races).toFixed(1)}`); console.log(ranks.join(', '), `| ${knocks} knocks, ${heavy} heavy`);
  assert.ok(heavy < 6 * 3, `rivals see big stones: ${heavy} hits in six races`);
});
