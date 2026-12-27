import type { Signals } from '../shared/signals';
import type { Game, Race, RaceSetup, Racer } from '../shared/types';

/** A crash this hard stuns the rider. Softer ones are scrapes and count for nothing. */
const HARD = 14;

/** Counts what the player does in one race. Goals, the results page and the lifetime figures all read from here. */
export class Tally {
  setup: RaceSetup | null = null;
  over = false;
  /** Knocked out before the end. */
  out = false;
  rank = 1; riders = 1; left = 1; time = 0; lap = 0;
  /** Rings flown through, rings missed, and perfect ones: in all, in a row now, and the longest row. */
  rings = 0; missed = 0; perfect = 0; streak = 0; bestStreak = 0;
  relics = 0; powers = 0; strikes = 0; struck = 0; crashes = 0; calls = 0;
  /** Orbs taken, abilities used, rivals caught by Skyfall or Whiteout: in all, and the most with one cast. */
  orbs = 0; abilities = 0; caught = 0; haul = 0;
  /** Most places won back from the worst one so far. */
  climb = 0;
  /** Seconds in a slipstream and in the lead, metres per second at the fastest, metres flown. */
  wake = 0; lead = 0; top = 0; distance = 0;
  readonly laps: number[] = [];
  /** Race clock at which each rider was knocked out. */
  readonly outAt = new Map<number, number>();
  private player: Racer | null = null;
  private race: Race | null = null;
  private worst = 1;
  private ring = 0;
  private counted = 0;
  /** Rivals caught by the last bolt and by the last blizzard, which can overlap. */
  private readonly cast = { thunder: 0, frost: 0 };

  constructor(signals: Signals) {
    const mine = (id: number) => !this.over && this.player?.id === id;
    signals.on('ring', ({ racer, perfect }) => {
      if (!mine(racer)) return;
      this.rings++;
      if (!perfect) { this.streak = 0; return; }
      this.perfect++;
      this.bestStreak = Math.max(this.bestStreak, ++this.streak);
    });
    signals.on('lap', ({ racer, time }) => { if (mine(racer)) this.laps.push(time); });
    signals.on('crash', ({ racer, force }) => { if (force > HARD && mine(racer)) this.crashes++; });
    signals.on('hit', ({ racer, by }) => { if (mine(racer)) this.struck++; else if (mine(by)) this.strikes++; });
    signals.on('nearMiss', ({ racer }) => { if (mine(racer)) this.calls++; });
    signals.on('pickup', ({ racer }) => { if (mine(racer)) this.relics++; });
    signals.on('power', ({ racer }) => { if (mine(racer)) this.powers++; });
    signals.on('collect', ({ racer }) => { if (mine(racer)) this.orbs++; });
    signals.on('ability', ({ racer, kind }) => {
      if (!mine(racer)) return;
      this.abilities++;
      if (kind === 'thunder' || kind === 'frost') this.cast[kind] = 0;
    });
    // To be caught counts like a blow; to catch counts as a strike.
    signals.on('afflict', ({ racer, by, kind }) => {
      if (mine(racer)) { this.struck++; return; }
      if (!mine(by)) return;
      this.strikes++; this.caught++;
      this.haul = Math.max(this.haul, ++this.cast[kind]);
    });
    signals.on('knockout', ({ racer, left }) => { this.left = left; if (this.race) this.outAt.set(racer, this.race.elapsed); });
  }

  begin(race: Race): void {
    this.setup = race.setup; this.race = race; this.player = race.player;
    this.over = this.out = false;
    this.riders = this.left = race.racers.length; this.rank = race.player?.rank ?? 1;
    this.time = this.lap = this.rings = this.missed = this.counted = this.perfect = this.streak = this.bestStreak = 0;
    this.relics = this.powers = this.strikes = this.struck = this.crashes = this.calls = this.climb = 0;
    this.orbs = this.abilities = this.caught = this.haul = this.cast.thunder = this.cast.frost = 0;
    this.worst = this.rank;
    this.wake = this.lead = this.top = this.distance = 0;
    this.ring = race.player?.nextRing ?? 0;
    this.laps.length = 0; this.outAt.clear();
  }

  drop(): void { this.setup = this.race = this.player = null; }

  /** Once per frame, without allocating. Returns true in the frame in which the player's race ends. */
  update(game: Game, race: Race): boolean {
    const p = race.player;
    if (this.over || !p) return false;
    this.rank = p.rank; this.lap = p.fastestLap; this.time = p.done ? p.totalTime : race.elapsed;
    if (p.nextRing !== this.ring) {
      this.ring = p.nextRing;
      // No ring signal since the last one: this ring was flown past.
      if (this.rings === this.counted) { this.missed++; this.streak = 0; }
      this.counted = this.rings;
    }
    if (game.mode === 'race') {
      this.worst = Math.max(this.worst, p.rank); this.climb = Math.max(this.climb, this.worst - p.rank);
      this.top = Math.max(this.top, p.velocity.length()); this.distance = Math.max(this.distance, p.travelled);
      if (p.slipstream) this.wake += game.dt;
      if (p.rank === 1 && this.riders > 1) this.lead += game.dt;
    }
    if (!p.done && !p.out && game.mode !== 'results') return false;
    this.over = true; this.out = p.out;
    return true;
  }
}
