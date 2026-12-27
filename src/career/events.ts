import type { RaceSetup, TourEvent } from '../shared/types';
import type { Tally } from './tally';

/** open: still to do. held: true right now, but it can still be lost. met: nothing can take it away. lost: no longer possible in this race. */
export type GoalState = 'open' | 'held' | 'met' | 'lost';
export interface Goal {
  text: string;
  state(t: Tally): GoalState;
  /** For goals that count: how far the player is, and the number to reach. */
  have?(t: Tally): number;
  want?: number;
}
export interface Stage extends TourEvent { chapter: number; aims: [Goal, Goal, Goal] }
export interface Chapter { name: string; note: string }

const ORDINAL = ['', 'Win', 'Finish in the top two', 'Finish in the top three', 'Finish in the top four', 'Finish in the top five', 'Finish in the top six'];
const settle = (good: boolean, over: boolean): GoalState => (good ? (over ? 'met' : 'held') : over ? 'lost' : 'open');

const count = (text: string, want: number, have: (t: Tally) => number): Goal => ({
  text, want, have, state: (t) => (have(t) >= want ? 'met' : t.over ? 'lost' : 'open'),
});
const finish: Goal = { text: 'Finish the race', state: (t) => (t.over ? (t.out ? 'lost' : 'met') : 'open') };
const place = (n: number): Goal => ({ text: ORDINAL[n], state: (t) => settle(t.rank <= n, t.over) });
const last = (n: number): Goal => ({
  text: n === 1 ? 'Be the last one flying' : `Reach the last ${['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][n]}`,
  state: (t) => (t.rank <= n && (t.over || t.left <= n) ? 'met' : t.over ? 'lost' : 'open'),
});
const mark = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const within = (seconds: number): Goal => ({
  text: `Finish in under ${mark(seconds)}`, state: (t) => (t.time >= seconds || t.out ? 'lost' : t.over ? 'met' : 'held'),
});
const lapWithin = (seconds: number): Goal => ({
  text: `Fly a lap in under ${mark(seconds)}`, state: (t) => (t.lap > 0 && t.lap < seconds ? 'met' : t.over ? 'lost' : 'open'),
});
const crashes = (most: number): Goal => ({
  text: `Crash no more than ${most === 1 ? 'once' : 'twice'}`,
  state: (t) => (t.crashes > most ? 'lost' : t.over ? 'met' : 'held'),
});

const rings = (n: number) => count(`Fly through ${n} rings`, n, (t) => t.rings);
const perfect = (n: number) => count(`Hit the centre of ${n} rings`, n, (t) => t.perfect);
const row = (n: number) => count(`Hit ${n} ring centres in a row`, n, (t) => t.bestStreak);
const climb = (n: number) => count(`Climb ${n} places`, n, (t) => t.climb);
const wake = (n: number) => count(`Ride a slipstream for ${n} seconds`, n, (t) => Math.floor(t.wake));
const lead = (n: number) => count(`Lead for ${n} seconds`, n, (t) => Math.floor(t.lead));
const relics = (n: number) => count(`Pick up ${n} relics`, n, (t) => t.relics);
const strikes = (n: number) => count(n === 1 ? 'Strike a rival' : `Strike ${n} rivals`, n, (t) => t.strikes);
const orbs = (n: number) => count(`Pick up ${n} orbs`, n, (t) => t.orbs);
const abilities = (n: number) => count(`Use ${n} abilities`, n, (t) => t.abilities);
const caught = (n: number) => count(`Catch ${n} rivals with Skyfall or Whiteout`, n, (t) => t.caught);
const calls = (n: number) => count(`Make ${n} close calls`, n, (t) => t.calls);

export const CHAPTERS: Chapter[] = [
  { name: 'Finding your wings', note: 'Rings, the slipstream, the clock and the orbs.' },
  { name: 'Powers and pressure', note: 'Relics, close flying and the first knockout.' },
  { name: 'Hard weather', note: 'Fast rivals, storm and long distances.' },
  { name: 'The masters', note: 'Full grids and rivals who seldom slip.' },
];

type Plan = [id: string, name: string, note: string, needs: number, setup: Omit<RaceSetup, 'outfit' | 'event'>, aims: [Goal, Goal, Goal]];
const plan = (kind: RaceSetup['kind'], sky: RaceSetup['sky'], riders: number, laps: number, skill: RaceSetup['skill']) => ({ kind, sky, riders, laps, skill });

const PLANS: Plan[][] = [
  [
    ['first-flight', 'First Flight', 'Three easy rivals and one lap. Follow the rings.', 0, plan('race', 'day', 4, 1, 'relaxed'), [finish, rings(18), place(1)]],
    ['true-centre', 'True Centre', 'Alone with the clock. The middle of a ring gives the most speed.', 1, plan('trial', 'day', 1, 1, 'relaxed'), [rings(18), perfect(8), within(87)]],
    ['borrowed-wind', 'Borrowed Wind', 'Sit behind a rival to gain speed, then pull out and pass.', 2, plan('race', 'dusk', 6, 1, 'relaxed'), [wake(4), climb(3), place(1)]],
    ['four-gifts', 'Four Gifts', 'Each orb holds one ability. Take it, then press its key.', 3, plan('race', 'day', 6, 1, 'relaxed'), [orbs(3), abilities(2), caught(3)]],
  ],
  [
    ['relic-hunt', 'Relic Hunt', 'Relics float between the rings. Take them and use them.', 4, plan('race', 'day', 8, 1, 'relaxed'), [relics(2), strikes(1), place(3)]],
    ['last-light', 'Last Light', 'The last rider drops out again and again. Stay off the back.', 5, plan('knockout', 'dusk', 6, 2, 'relaxed'), [last(4), last(2), last(1)]],
    ['thread-the-stone', 'Thread the Stone', 'Pass close to rock and riders. It fills your feathers.', 7, plan('race', 'day', 6, 2, 'keen'), [calls(8), crashes(2), place(3)]],
    ['evening-clock', 'Evening Clock', 'Two laps at dusk. The second one starts at full speed.', 9, plan('trial', 'dusk', 1, 2, 'keen'), [lapWithin(82), row(4), within(165)]],
  ],
  [
    ['first-thunder', 'First Thunder', 'Rain, gusts and eight riders who want the same line.', 11, plan('race', 'storm', 8, 1, 'keen'), [crashes(1), strikes(2), place(3)]],
    ['long-road', 'The Long Road', 'Three laps. Save your feathers for the last one.', 13, plan('race', 'day', 8, 3, 'keen'), [perfect(35), lead(30), place(3)]],
    ['drowned-choir', 'Drowned Choir', 'A knockout in the storm. Nobody waits for you.', 15, plan('knockout', 'storm', 8, 3, 'keen'), [last(5), last(2), last(1)]],
    ['against-thunder', 'Against the Thunder', 'Three laps alone in the storm. One mistake costs the mark.', 17, plan('trial', 'storm', 1, 3, 'keen'), [crashes(2), row(7), within(245)]],
  ],
  [
    ['twelve-wings', 'Twelve Wings', 'The full grid at dusk. You start in the middle of it.', 19, plan('race', 'dusk', 12, 2, 'keen'), [climb(6), place(3), place(1)]],
    ['iron-line', 'The Iron Line', 'Fierce rivals in clear light. They brake late and boost early.', 22, plan('race', 'day', 8, 2, 'fierce'), [perfect(18), place(3), place(1)]],
    ['ember-cut', 'The Ember Cut', 'Twelve start. One is still flying at the end.', 25, plan('knockout', 'dusk', 12, 5, 'fierce'), [row(3), last(4), last(1)]],
    ['crown', 'The Aetherwood Crown', 'Twelve riders, three laps, the worst sky of the year.', 28, plan('race', 'storm', 12, 3, 'fierce'), [row(6), place(3), place(1)]],
  ],
];

export const STAGES: Stage[] = PLANS.flatMap((plans, chapter) => plans.map(([id, name, note, needs, setup, aims]) => ({
  id, name, note, needs, setup, chapter, aims, goals: [aims[0].text, aims[1].text, aims[2].text] as [string, string, string],
})));
