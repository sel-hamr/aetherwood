import type { Career, Game, Outcome, Race, RaceSetup } from '../shared/types';
import { CHAPTERS, STAGES, type Chapter, type Stage } from './events';
import { bestKey, readBook, writeBook, type Life, type Mark, type Shelf, type Stars } from './store';
import { Tally } from './tally';

export type { Chapter, Goal, GoalState, Stage } from './events';
export type { Life, Mark } from './store';
export type { Tally } from './tally';

/** The career as the interface sees it: the shared contract plus chapters, live goals and lifetime figures. */
export interface Tour extends Career {
  readonly events: readonly Stage[];
  readonly chapters: readonly Chapter[];
  readonly life: Readonly<Life>;
  /** Counters of the current race, or of the last one until the next begins. */
  readonly tally: Tally;
  best(setup: Pick<RaceSetup, 'kind' | 'laps' | 'sky'>): Mark | null;
  stage(id: string | null): Stage | null;
  /** Where to go on: the first open event without a star, then the first with a goal left. Null when every star is earned. */
  next(): Stage | null;
}

const shelf = (): Shelf | null => { try { return localStorage; } catch { return null; } };
const NONE: Stars = [false, false, false];
const total = (stars: Stars): number => stars.filter(Boolean).length;

export function createCareer(game: Game, store: Shelf | null = shelf()): Tour {
  const book = readBook(store), tally = new Tally(game.signals);
  const sum = () => STAGES.reduce((n, s) => n + total(book.earned[s.id] ?? NONE), 0);
  let stars = sum(), outcome: Outcome | null = null;

  /** A knockout is better when more rivals dropped out first, everything else when it was faster. */
  const better = (setup: RaceSetup, now: Mark, old: Mark | undefined): boolean => {
    if (!old) return true;
    if (setup.kind !== 'knockout') return now.time < old.time;
    const beaten = now.riders - now.rank - (old.riders - old.rank);
    return beaten > 0 || (beaten === 0 && now.rank < old.rank);
  };

  const conclude = (setup: RaceSetup): Outcome => {
    const stage = STAGES.find((s) => s.id === setup.event), had: Stars = [...(stage ? book.earned[stage.id] ?? NONE : NONE)];
    const earned: Stars = stage ? [stage.aims[0].state(tally) === 'met', stage.aims[1].state(tally) === 'met', stage.aims[2].state(tally) === 'met'] : [...NONE];
    const fresh: Stars = [earned[0] && !had[0], earned[1] && !had[1], earned[2] && !had[2]];
    const closed = STAGES.filter((s) => s.needs > stars);
    if (stage) book.earned[stage.id] = [had[0] || earned[0], had[1] || earned[1], had[2] || earned[2]];
    stars = sum();

    const key = bestKey(setup), old = book.best[key], previous = old ? { time: old.time, lap: old.lap } : null;
    const mark: Mark = { time: tally.time, lap: tally.lap, rank: tally.rank, riders: tally.riders };
    const record = (setup.kind === 'knockout' || !tally.out) && tally.time > 0 && better(setup, mark, old);
    if (record) book.best[key] = { ...mark, lap: old?.lap && setup.kind !== 'knockout' ? Math.min(old.lap, mark.lap || Infinity) : mark.lap };
    else if (old && mark.lap > 0 && setup.kind !== 'knockout') old.lap = Math.min(old.lap || Infinity, mark.lap);

    const life = book.life, rivals = tally.riders > 1;
    life.races++; life.seconds += tally.time; life.metres += tally.distance;
    if (rivals && tally.rank === 1) life.wins++;
    if (rivals && tally.rank <= 3) life.podiums++;
    life.rings += tally.rings; life.perfect += tally.perfect; life.strikes += tally.strikes;
    life.orbs += tally.orbs; life.abilities += tally.abilities; life.haul = Math.max(life.haul, tally.haul);
    life.crashes += tally.crashes; life.calls += tally.calls;
    life.streak = Math.max(life.streak, tally.bestStreak); life.climb = Math.max(life.climb, tally.climb); life.top = Math.max(life.top, tally.top);
    writeBook(store, book);
    return {
      event: setup.event, earned, fresh, record, previous,
      opened: closed.filter((s) => s.needs <= stars).map((s) => s.id),
    };
  };

  return {
    events: STAGES, chapters: CHAPTERS, life: book.life, tally,
    get stars() { return stars; },
    get outcome() { return outcome; },
    earned: (id) => [...(book.earned[id] ?? NONE)],
    open: (event) => event.needs <= stars,
    best: (setup) => book.best[bestKey(setup)] ?? null,
    stage: (id) => STAGES.find((s) => s.id === id) ?? null,
    next() {
      const open = STAGES.filter((s) => s.needs <= stars), count = (s: Stage) => total(book.earned[s.id] ?? NONE);
      return open.find((s) => count(s) === 0) ?? open.find((s) => count(s) < 3) ?? null;
    },
    update(race: Race) {
      if (race.setup !== tally.setup) { if (race.setup) { outcome = null; tally.begin(race); } else tally.drop(); }
      const setup = race.setup;
      if (setup && tally.update(game, race)) outcome = conclude(setup);
    },
  };
}
