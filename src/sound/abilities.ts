import { Vector3 } from 'three';
import { frontAt } from '../race/abilities';
import type { AbilityKind, Racer } from '../shared/types';
import type { Bank, Bed, Cue, Loop, Shot } from './bank';
import type { Conductor } from './conductor';
import type { Ear } from './ear';
import { calm, type Mixer } from './mixer';
import type { Orchestra, Voice } from './orchestra';
import type { Strikes } from './strikes';

const RUNS = 3, SHOCKS = 2, GATES = 3;
/** Seconds of a gate: until its ring is closed, the longest wait for its rider, and how long it burns down after the passage. */
const DRAWN = 0.35, WAIT = 1.6, FADE = 1.1;

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));

/** A few loops that share a place and belong to one rider at a time. */
class Seat {
  who = -1;
  /** Clock at which it was taken. */
  since = 0;
  readonly loops: Loop[];
  private readonly pan: StereoPannerNode;

  constructor(private readonly ctx: AudioContext, bank: Bank, beds: readonly (readonly [Bed, BiquadFilterType, number])[], out: AudioNode) {
    this.pan = ctx.createStereoPanner(); calm(this.pan.pan).value = 0; this.pan.connect(out);
    this.loops = beds.map(([bed, type, hz]) => bank.loop(bed, this.pan, type, hz));
  }

  turn(side: number, pace = 0.05): void { this.pan.pan.setTargetAtTime(clamp(side, -1), this.ctx.currentTime, pace); }
  /** Also unplugs the loops once they are silent: call it on every turn while the seat is empty. */
  rest(pace: number): void { for (const l of this.loops) l.set(0, pace); }
}

interface Ring { who: number; at: Vector3; exit: Vector3; opened: number; /** Clock at which its rider should reach it. */ due: number; jumped: number; closed: boolean; seat: Seat }

/**
 * The four great abilities. Short sounds start with the signals; what lasts (surge, shock, gate, blizzard, ice) follows the racers and the clock of the race,
 * so that it is right again after a pause. Only the nearest riders get a voice. release() silences everything at once.
 */
export class Abilities {
  private readonly runs: Seat[];
  private readonly shocks: Seat[];
  private readonly gates: Ring[];
  private readonly storm: { at: Vector3; began: number; seconds: number; met: boolean; seat: Seat };
  /** Where the notes of the pick-ups go: open and close, or behind a curtain when the store was full. */
  private readonly bright: GainNode;
  private readonly dull: BiquadFilterNode;
  private clock = 0;
  private ice = 0; private crackAt = 0; private groanAt = 0; private sparkAt = 0;
  private crowd = 0; private crowdUntil = 0; private bolts = 0; private boltsUntil = 0; private silent = true;

  constructor(private readonly mixer: Mixer, private readonly bank: Bank, private readonly band: Orchestra, private readonly strikes: Strikes, private readonly conductor: Conductor, private readonly ear: Ear) {
    const { ctx } = mixer, seat = (beds: [Bed, BiquadFilterType, number][], out: AudioNode) => new Seat(ctx, bank, beds, out), many = <V>(n: number, make: () => V) => Array.from({ length: n }, make);
    this.runs = many(RUNS, () => seat([['arcs', 'lowpass', 16000], ['turbine', 'lowpass', 6000], ['gale', 'highpass', 500]], mixer.flight));
    this.shocks = many(SHOCKS, () => seat([['buzz', 'lowpass', 9000]], mixer.magic));
    this.gates = many(GATES, () => ({ who: -1, at: new Vector3(), exit: new Vector3(), opened: 0, due: Infinity, jumped: -1, closed: false, seat: seat([['sparks', 'lowpass', 15000], ['hum', 'lowpass', 900]], mixer.magic) }));
    this.storm = { at: new Vector3(), began: -Infinity, seconds: 0, met: false, seat: seat([['gale', 'lowpass', 3000], ['howl', 'lowpass', 3000], ['sleet', 'highpass', 1200], ['quake', 'lowpass', 400]], mixer.magic) };
    this.bright = ctx.createGain(); this.bright.gain.value = 1.5; this.dull = ctx.createBiquadFilter(); this.dull.type = 'lowpass'; this.dull.frequency.value = 620; this.dull.Q.value = 0.7;
    const send = ctx.createGain(); send.gain.value = 0.4;
    this.dull.connect(this.bright); this.bright.connect(mixer.magic); this.bright.connect(send).connect(mixer.eventsHall);
    for (const node of [this.bright, this.dull]) mixer.share(node, mixer.magic);
  }

  // ---- Helpers ------------------------------------------------------------------------------------------------------

  private play(name: Shot | Bed, cue: Cue): void { this.bank.play(name, { out: this.mixer.magic, ...cue }); }
  private burst(b: Parameters<Strikes['burst']>[0]): void { this.strikes.burst({ out: this.mixer.magic, ...b }); }
  private tone(t: Parameters<Strikes['tone']>[0]): void { this.strikes.tone({ out: this.mixer.magic, ...t }); }
  private note(voice: Voice, pitch: number, delay: number, level: number, out: AudioNode, seconds = 0.5): void { this.band.play(voice, pitch, this.mixer.ctx.currentTime + delay, seconds, level, out); }

  /** Of many riders who are caught in the same moment only the first few are heard. The player always is. */
  private crowded(mine: boolean): boolean {
    const now = this.mixer.ctx.currentTime;
    if (now > this.crowdUntil) { this.crowd = 0; this.crowdUntil = now + 0.25; }
    return !mine && ++this.crowd > 3;
  }

  /** The treble that is left after so many metres of air. */
  private air(distance: number): number | undefined { return distance < 25 ? undefined : Math.max(260, 21000 / (1 + (distance / 90) ** 1.35)); }

  // ---- Pick-up ------------------------------------------------------------------------------------------------------

  /** Four small signatures on the chord of the music. A full store plays the beginning only, low and behind a curtain. */
  collect(kind: AbilityKind, full: boolean): void {
    const { conductor: c } = this, out = full ? this.dull : this.bright, down = full ? 12 : 0, loud = full ? 0.8 : 1, n = (tone: number) => c.tone(tone) - down;
    this.mixer.duck(full ? 2 : 5, 0.4);
    if (full) this.play('thump', { level: 0.34, rate: 0.8, low: 500, hall: 0.1 });
    if (kind === 'surge') {
      // Up like a spark: four quick steps and a snap of current.
      for (let i = 0; i < (full ? 2 : 5); i++) { this.note('harp', n(i + 2), i * 0.042, 0.75 * loud, out); this.note('violins_short', n(i + 2), i * 0.042, 0.62 * loud, out, 0.12); }
      if (!full) { this.play('zap', { level: 0.75, rate: 1.35, delay: 0.17, hold: 0.22, hall: 0.35 }); this.note('glock', n(7), 0.21, 0.5, out); }
    } else if (kind === 'thunder') {
      // Down and heavy: two strokes on the drum under a fifth of horns.
      const low = n(0) - 24;
      this.note('timpani', low + (low < 38 ? 12 : 0), 0, 1.05 * loud, out, 1); this.note('timpani', low + (low < 38 ? 12 : 0) + (full ? 0 : 7), 0.15, 0.9 * loud, out, 1);
      this.note('horns', n(0) - 12, 0.02, 0.75 * loud, out, full ? 0.2 : 0.65);
      if (!full) { this.note('horns', n(2) - 12, 0.15, 0.85, out, 0.6); this.play('thunder_far', { level: 0.5, rate: 1.25, hold: 1.2, delay: 0.1, attack: 0.05, hall: 0.4 }); this.play('zap', { level: 0.3, rate: 0.7, high: 1500, hold: 0.15 }); }
    } else if (kind === 'gate') {
      // Round and round: a figure that returns to its first note while it circles the head.
      const figure = full ? [0, 2] : [0, 2, 4, 2, 0, 3];
      figure.forEach((t, i) => {
        this.bank.tone('glassy', n(t + 1), { level: 1.5 / loud, delay: i * 0.075, skip: 0.7, attack: 0.012, hold: 0.24, pan: Math.sin((i / 6) * Math.PI * 2) * 0.8, hall: 0.5, out });
        this.note('clarinet', n(t + 1), i * 0.075, full ? 1.3 : 0.5, out, full ? 0.16 : 0.07);
      });
      if (!full) { this.play('scrape', { level: 0.4, rate: 1.5, hold: 0.45, attack: 0.1 }); this.play('brass', { level: 0.3, rate: 1.3, delay: 0.36, hall: 0.5 }); this.play('sparks', { level: 1.1, hold: 0.45, attack: 0.05 }); }
    } else {
      // Falling crystals: glass and triangle from above, then ice that ticks.
      if (full) [5, 4].forEach((t, i) => this.note('harp', n(t), i * 0.1, 1.0, out)); else [8, 7, 5, 4].forEach((t, i) => this.note('glock', n(t) + (n(t) < 86 ? 12 : 0), i * 0.085, 0.75, out));
      if (!full) { this.note('triangle', 0, 0, 0.8, out); this.play('chimes_down', { level: 0.75, hold: 0.9, hall: 0.6, delay: 0.05 }); this.play('ice', { level: 0.45, rate: 1.4, delay: 0.3, hall: 0.3 }); this.play('ice', { level: 0.3, rate: 1.7, delay: 0.47, pan: 0.4, hall: 0.3 }); }
    }
  }

  // ---- The key is pressed -------------------------------------------------------------------------------------------

  /** near is 1 for the player. */
  cast(kind: AbilityKind, near: number, pan: number, distance: number): void {
    const mine = near >= 1, low = this.air(distance), key = mine;
    if (kind === 'surge') {
      if (mine) this.mixer.duck(7, 0.35);
      // A crack, the flame that catches, and the air that is torn away to both sides.
      this.play('bolt', { level: 0.62 * near, high: 420, hold: 0.16, pan, low, hall: 0.4, key }); this.play('discharge', { level: 0.6 * near, rate: 1.15, hold: 0.55, pan, low, hall: 0.35, key });
      this.play('zap', { level: 0.95 * near, rate: 0.9, pan: pan - 0.5, low, hall: 0.3 }); this.play('zap', { level: 0.9 * near, rate: 1.1, pan: pan + 0.5, delay: 0.07, low, hall: 0.3 });
      this.play('ignite', { level: 0.85 * near, rate: 0.8, pan, low, hall: 0.3, key });
      this.burst({ from: 260, to: 7500, seconds: 0.95, level: 0.55 * near, q: 0.5, attack: 0.16, pan, hall: 0.35 });
      this.tone({ from: 46, to: 128, seconds: 0.8, level: 0.75 * near, attack: 0.02, pan });
    } else if (kind === 'thunder') {
      // Everything holds its breath while the charge climbs.
      if (mine) this.mixer.duck(8, 0.32);
      this.play('charge', { level: 1.25 * near, pan, low, hall: 0.35, exact: true, key });
      for (const [from, to, level] of [[70, 420, 0.24], [105, 640, 0.13], [210, 2600, 0.05]]) this.tone({ from, to, seconds: 0.36, level: level * near, shape: 'triangle', attack: 0.3, pan, hall: 0.3 });
      this.burst({ from: 400, to: 9000, seconds: 0.36, level: 0.24 * near, q: 1.2, attack: 0.34, pan, hall: 0.3 });
    } else if (kind === 'frost') {
      if (mine) this.mixer.duck(6, 0.5);
      // Breath drawn in, then a wall of air that leaves in all directions.
      this.play('inhale', { level: 0.6 * near, rate: 1.5, pan, low, key }); this.play('swish', { level: 1.1 * near, rate: 0.42, delay: 0.3, pan, low, hall: 0.6 });
      this.burst({ from: 1800, to: 180, seconds: 1.6, level: 0.55 * near, q: 0.4, attack: 0.3, pan, hall: 0.5 });
      this.tone({ from: 90, to: 30, seconds: 1.3, level: 0.55 * near, delay: 0.26, pan }); this.play('ice', { level: 0.6 * near, rate: 0.8, delay: 0.3, pan, low, hall: 0.5 });
      for (const [t, d] of [[4, 0.28], [5, 0.34], [7, 0.4]]) this.bank.tone('glassy', this.conductor.tone(t), { level: 0.5 * near, delay: d, hold: 0.9, attack: 0.05, pan, hall: 0.7, out: this.mixer.magic });
    }
  }

  // ---- Skyfall ------------------------------------------------------------------------------------------------------

  /** The bolt lands. Light first, sound at 343 m/s: close by a dry crack and a blow in the chest, far off only the roll that comes back from the land. */
  bolt(at: Vector3): void {
    const { ear, mixer } = this, now = mixer.ctx.currentTime, d = ear.distance(at), side = ear.side(at), pan = side * clamp(d / 30), delay = Math.min(4, d / 343), near = 1 / (1 + (d / 125) ** 2), low = this.air(d);
    if (now > this.boltsUntil) this.bolts = 0;
    this.boltsUntil = now + 1.6;
    // Several at once: the later ones stand back, so that the first keeps its force.
    const share = near * [1, 0.62, 0.42, 0.3][Math.min(3, this.bolts++)], key = near > 0.4;
    if (near > 0.08) mixer.duck(3 + 12 * near, 0.3 + 0.95 * near, delay);
    if (near > 0.25) this.conductor.stop(delay + 1.2);
    if (share > 0.03 && this.bolts < 6) {
      this.play('bolt', { level: 1.7 * share, pan, delay, low, hall: 0.35 + 0.3 * (1 - near), exact: true, key });
      this.play('discharge', { level: 0.3 * share, rate: 0.85, pan: pan * 0.6, delay: delay + 0.08, low, hall: 0.5, hold: 0.7 });
      this.tone({ from: 185, to: 42, seconds: 0.3, level: 0.75 * share, delay: delay + 0.06, pan: pan * 0.5, hall: 0 });
      this.tone({ from: 66, to: 25, seconds: 1.9, level: 0.8 * share, delay: delay + 0.08, attack: 0.03, pan: pan * 0.3, hall: 0.1 });
      this.play('grit', { level: 0.55 * share, rate: 0.75, pan, delay: delay + 0.35, low, hall: 0.6 });
    }
    if (this.bolts > 3) return;
    // The land answers: first the walls near by, then one side, then the other, each further away and darker.
    const far = clamp(1.05 - d / 2600) * (this.bolts === 1 ? 1 : 0.5), swing = side >= 0 ? 1 : -1;
    this.play('roll', { level: (0.75 + 0.6 * near) * far, pan: pan * 0.4, delay: delay + 0.45, low: low && Math.min(low, 1800), attack: near > 0.3 ? 0.1 : 0.5, hall: 0.45, exact: true, key });
    this.play('thunder', { level: 0.4 * far * (0.6 + 0.4 * near), rate: 0.86, pan: -0.65 * swing, delay: delay + 1.05, low: 1100, attack: 0.12, hall: 0.6 });
    this.play('thunder_far', { level: 0.7 * far, rate: 0.8, pan: 0.75 * swing, delay: delay + 2.3, low: 620, attack: 0.5, hall: 0.7 });
  }

  // ---- Gate ---------------------------------------------------------------------------------------------------------

  /** eta: seconds until the player goes through, null for a rival. */
  open(who: number, at: Vector3, exit: Vector3, eta: number | null): void {
    const near = (g: Ring) => (g.who < 0 ? Infinity : this.reach(g)), g = this.gates.find((x) => x.who === who) ?? this.gates.reduce((a, b) => (near(b) > near(a) ? b : a)), mine = eta !== null;
    if (g.who >= 0 && g.who !== who && !mine && Math.min(this.ear.distance(at), this.ear.distance(exit)) > near(g)) return;
    g.who = who; g.at.copy(at); g.exit.copy(exit); g.opened = this.clock; g.due = mine ? this.clock + eta : Infinity; g.jumped = -1; g.closed = false; g.seat.since = this.clock;
    const d = this.reach(g), near1 = mine ? 1 : this.ear.nearness(at, 40, 320), pan = this.ear.side(at) * (mine ? 0.4 : 1), low = mine ? undefined : this.air(d);
    if (near1 < 0.03) return;
    if (mine) this.mixer.duck(5, 0.45);
    // The first spark catches, then the wheel runs up.
    this.play('scrape', { level: 0.75 * near1, rate: 1.7, hold: 0.4, attack: 0.03, pan, low, hall: 0.3 }); this.play('zap', { level: 0.5 * near1, rate: 1.5, hold: 0.12, pan, low });
    this.burst({ from: 700, to: 6800, seconds: DRAWN + 0.1, level: 0.42 * near1, q: 2.2, attack: 0.3, pan, hall: 0.3 });
    const root = this.conductor.tone(0) - 36, hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
    for (const [step, level] of [[0, 0.42], [7, 0.24], [12, 0.18]]) this.tone({ from: hz(root + step - 5), to: hz(root + step), seconds: 1.5, level: level * near1, attack: 0.35, pan: pan * 0.5, hall: 0.35 });
    if (mine) { const rate = 1.05, long = 0.55 / rate, wait = eta - long; this.play('inhale', { level: 0.95, rate, delay: Math.max(0, wait), skip: Math.max(0, -wait) * rate, attack: 0.02, hall: 0.4, exact: true, key: true }); }
  }

  private reach(g: Ring): number { return Math.min(this.ear.distance(g.at), this.ear.distance(g.exit)); }

  jump(who: number, mine: boolean, from: Vector3, to: Vector3): void {
    const { ear, mixer } = this, g = this.gates.find((x) => x.who === who);
    if (g) { g.jumped = this.clock; if (mine) g.at.copy(g.exit); }
    if (mine) {
      // For a moment the world is a tube of fire; then another place opens all around.
      mixer.duck(9, 0.22); mixer.visit('passage', 0.4); mixer.blink(420, 0.05, 0.3, 0);
      this.play('tube', { level: 1.05, hall: 0.5, exact: true, out: mixer.close, key: true }); this.tone({ from: 120, to: 31, seconds: 0.75, level: 0.62, hall: 0.2, out: mixer.close });
      this.burst({ from: 6500, to: 500, seconds: 0.55, level: 0.34, q: 0.6, attack: 0.01, hall: 0.7, out: mixer.close });
      this.play('swish', { level: 0.9, rate: 0.55, pan: -0.7, delay: 0.1, hall: 0.6 }); this.play('swish', { level: 0.9, rate: 0.62, pan: 0.7, delay: 0.14, hall: 0.6 });
      this.conductor.sweep();
      return;
    }
    for (const [place, exact] of [[from, false], [to, true]] as const) {
      const near = ear.nearness(place, 40, 320) * 0.85, pan = ear.side(place), low = this.air(ear.distance(place));
      if (near < 0.04) continue;
      this.play(exact ? 'tube' : 'swish', { level: 1.1 * near, rate: exact ? 1.1 : 0.6, pan, low, hall: 0.5 }); this.tone({ from: 130, to: 40, seconds: 0.5, level: 0.7 * near, pan });
    }
  }

  // ---- Whiteout -----------------------------------------------------------------------------------------------------

  blizzard(at: Vector3, seconds: number, mine: boolean): void {
    const s = this.storm;
    // A second one while the first still blows over the player only makes it last longer.
    if (this.clock < s.began + s.seconds && s.met) { s.seconds = this.clock - s.began + seconds; return; }
    s.at.copy(at); s.began = this.clock; s.seconds = seconds; s.met = mine;
  }

  /** Someone was caught. */
  afflict(kind: 'thunder' | 'frost', r: Racer, mine: boolean): void {
    const near = mine ? 1 : this.ear.nearness(r.position, 32, 200) * 0.8, pan = mine ? 0 : this.ear.side(r.position), low = mine ? undefined : this.air(this.ear.distance(r.position)), { mixer } = this;
    if (near < 0.04 || this.crowded(mine)) return;
    if (kind === 'thunder') {
      this.play('zap', { level: 1.0 * near, rate: 0.8, pan, low, hall: 0.3, key: mine }); this.strikes.rider(1, near, pan);
      if (!mine) return;
      // The ears close for a moment.
      mixer.blink(700, 0.25, 0.5, 0.2); this.tone({ from: 150, to: 34, seconds: 0.5, level: 0.8 });
      return;
    }
    this.play('freeze', { level: 1.0 * near, pan, low, hall: mine ? 0.08 : 0.35, exact: mine, out: mine ? mixer.close : undefined, key: mine });
    if (!mine) return;
    mixer.duck(6, 0.7); this.ice = r.frozen > 0 ? r.frozen : 3; this.crackAt = this.groanAt = 0;
    this.tone({ from: 140, to: 36, seconds: 0.5, level: 0.55, delay: 0.64, out: mixer.close, hall: 0 });
  }

  /** The ice breaks. */
  thaw(r: Racer, mine: boolean): void {
    const near = mine ? 1 : this.ear.nearness(r.position, 32, 200) * 0.8, pan = mine ? 0 : this.ear.side(r.position), low = mine ? undefined : this.air(this.ear.distance(r.position)), { mixer } = this;
    if (mine) { this.ice = 0; mixer.freeze(0, 0.025); mixer.duck(8, 0.3); }
    if (near < 0.04 || this.crowded(mine)) return;
    this.play('ice_burst', { level: 1.05 * near, pan, low, hall: 0.4, exact: mine, out: mine ? mixer.close : undefined, key: mine });
    this.play('glass', { level: 0.55 * near, rate: 1.4, pan: pan + 0.3, low, delay: 0.05, hall: 0.5 }); this.tone({ from: 170, to: 45, seconds: 0.35, level: 0.8 * near, pan });
    if (!mine) return;
    this.burst({ from: 700, to: 5200, seconds: 0.7, level: 0.4, q: 0.5, attack: 0.08, hall: 0.4 });
    for (const [t, d] of [[3, 0.05], [5, 0.1], [7, 0.15]]) this.note('glock', this.conductor.tone(t) + 12, d, 0.55, this.bright);
  }

  // ---- What lasts ---------------------------------------------------------------------------------------------------

  /** About thirty times a second. dt is 0 while the simulation stands still. */
  update(player: Racer | null, racers: Racer[], clock: number, dt: number, active: boolean): void {
    if (!active || !player || dt === 0) { this.release(); this.rest(); return; }
    this.clock = clock; this.silent = false;
    this.surges(player, racers); this.shocked(player, racers); this.rings(player); this.blow(dt); this.frozen(player, dt);
    this.conductor.rush += ((player.surged > 0 ? 1 : 0) - this.conductor.rush) * 0.15;
    this.conductor.cold = player.frozen > 0 ? 1 : 0;
  }

  /** Gives the seats to those who need them: the player first, then the nearest. A rider keeps a seat as long as possible. */
  private seat(seats: Seat[], racers: Racer[], player: Racer, wants: (r: Racer) => boolean, reach: number): void {
    for (const s of seats) if (s.who >= 0) { const r = racers[s.who]; if (!r || !wants(r) || (r !== player && this.ear.distance(r.position) > reach * 1.15)) this.leave(seats, s, player.id === s.who); }
    for (const r of racers) {
      if (!wants(r) || seats.some((s) => s.who === r.id)) continue;
      const d = r === player ? 0 : this.ear.distance(r.position);
      if (d > reach) continue;
      let s = seats.find((x) => x.who < 0);
      if (!s) { s = seats.reduce((a, b) => (this.far(racers, b, player) > this.far(racers, a, player) ? b : a)); if (this.far(racers, s, player) < d * 1.3 + 5) continue; }
      s.who = r.id; s.since = this.clock;
    }
  }
  private far(racers: Racer[], s: Seat, player: Racer): number { return s.who === player.id ? -1 : this.ear.distance(racers[s.who].position); }

  private leave(seats: Seat[], s: Seat, mine: boolean): void {
    s.who = -1;
    // The turbine falls while its wind is let go.
    if (seats === this.runs) { s.loops[1].set(0, 0.3, 0.5); if (mine) this.surgeEnds(); }
  }

  private surgeEnds(): void {
    this.burst({ from: 5200, to: 240, seconds: 1.1, level: 0.3, q: 0.5, attack: 0.03, hall: 0.4 }); this.tone({ from: 150, to: 40, seconds: 0.9, level: 0.35, attack: 0.02 });
    this.play('swish', { level: 1.0, rate: 0.5, hall: 0.5 }); this.play('zap', { level: 0.5, rate: 0.75, pan: 0.4, hall: 0.4 }); this.play('flap', { level: 0.6, rate: 0.8, delay: 0.12 });
  }

  private doppler(r: Racer, player: Racer, d: number): number {
    const a = r.position, b = player.position, v = r.velocity, w = player.velocity, closing = -((a.x - b.x) * (v.x - w.x) + (a.y - b.y) * (v.y - w.y) + (a.z - b.z) * (v.z - w.z)) / Math.max(3, d);
    return 343 / (343 - clamp(closing, -110, 110));
  }

  private surges(player: Racer, racers: Racer[]): void {
    this.seat(this.runs, racers, player, (r) => r.surged > 0, 170);
    for (const s of this.runs) {
      const [arcs, turbine, gale] = s.loops;
      if (s.who < 0) { arcs.set(0, 0.07); turbine.set(0, 0.22, 0.5); gale.set(0, 0.25); continue; }
      const r = racers[s.who], mine = r === player, d = this.ear.distance(r.position), near = mine ? 1 : 1.6 / (1 + (d / 32) ** 2), doppler = mine ? 1 : this.doppler(r, player, d), speed = r.velocity.length(), fast = clamp(speed / 150, 0.3, 1.15), age = this.clock - s.since, rise = 1 - Math.exp(-age * 0.8);
      const low = mine ? 16000 : Math.min(16000, this.air(d) ?? 16000), wild = 0.75 + 0.4 * Math.sin(this.clock * 11.3) * Math.sin(this.clock * 4.7);
      arcs.set(near * (1.2 + 0.8 * fast) * wild, 0.04, (0.8 + fast * 0.35) * doppler, low);
      turbine.set(near * (0.8 + 1.1 * fast) * (0.5 + 0.5 * rise), 0.08, (0.5 + fast * 0.55 + rise * 0.35) * doppler, Math.min(low, 2200 + 6000 * fast * rise));
      gale.set(near * fast * fast * (mine ? 1.1 : 0.5) * (1 + Math.abs(r.turn) * 0.5), 0.08, (1.05 + fast * 0.5) * doppler);
      s.turn(mine ? r.turn * 0.25 : this.ear.side(r.position));
      // Now and then a longer arc leaps from the wing to something close by.
      if (mine && this.clock > this.sparkAt) { this.sparkAt = this.clock + 0.22 + Math.random() * 0.5; this.play('zap', { level: 0.45 + Math.random() * 0.4, rate: 0.8 + Math.random() * 0.8, hold: 0.1 + Math.random() * 0.2, pan: Math.random() * 1.8 - 0.9, hall: 0.4 }); }
    }
  }

  private shocked(player: Racer, racers: Racer[]): void {
    this.seat(this.shocks, racers, player, (r) => r.shocked > 0, 90);
    for (const s of this.shocks) {
      if (s.who < 0) { s.rest(0.04); continue; }
      const r = racers[s.who], mine = r === player, near = mine ? 1 : 0.7 / (1 + (this.ear.distance(r.position) / 24) ** 2);
      // The current grips and lets go, less and less often.
      const grip = Math.random() < 0.3 + r.shocked * 0.35 ? 1 : 0.12;
      s.loops[0].set(near * 0.95 * grip * clamp(0.35 + r.shocked * 0.6), 0.018, 0.85 + Math.random() * 0.3, mine ? 9000 : 4200); s.turn(mine ? Math.random() * 0.5 - 0.25 : this.ear.side(r.position));
    }
  }

  private rings(player: Racer): void {
    for (const g of this.gates) {
      const age = this.clock - g.opened, after = g.jumped < 0 ? 0 : this.clock - g.jumped;
      if (g.who < 0 || (g.jumped < 0 && age > WAIT) || after > FADE + 1) { g.who = -1; g.seat.rest(0.12); continue; }
      const mine = g.who === player.id, entry = mine ? 9 : this.ear.distance(g.at), exit = this.ear.distance(g.exit), first = mine ? g.jumped < 0 : entry < exit, d = mine ? (first ? 9 : exit * 0.45) : Math.min(entry, exit), place = first ? g.at : g.exit;
      const near = 1 / (1 + (d / 42) ** 2), drawn = clamp(age / DRAWN), left = g.jumped < 0 ? 1 : Math.exp((-after * 3.2) / FADE), low = mine ? 15000 : (this.air(d) ?? 15000), [sparks, hum] = g.seat.loops, hush = g.jumped < 0 ? 1 - 0.65 * clamp((this.clock - g.due) / 0.14 + 1) : 1;
      // The wheel grinds faster until the ring is closed, then it holds; after the passage it runs down.
      sparks.set(near * 1.2 * (0.25 + 0.75 * drawn) * left * hush * (0.85 + 0.3 * Math.random()), 0.03, (0.45 + 0.75 * drawn * drawn) * (0.62 + 0.38 * left), low);
      hum.set(near * 0.9 * drawn * left, 0.08, 0.52, 700);
      // The sparks run round the ring.
      g.seat.turn(this.ear.side(place) * (mine ? 0.5 : 1) + Math.sin(age * (6 + 14 * drawn)) * 0.55 * near, 0.03);
      if (!g.closed && drawn === 1) {
        g.closed = true;
        this.play('anvil', { level: 0.42 * near, rate: 0.62, pan: this.ear.side(place) * 0.5, low, hall: 0.6 }); this.bank.tone('bell', this.conductor.tone(0) - 12, { level: 0.5 * near, low, hall: 0.6, out: this.mixer.magic });
      }
      if (g.jumped >= 0 && near * left > 0.05 && Math.random() < 0.35 * left) this.play('zap', { level: 0.3 * near * left, rate: 1.8 + Math.random(), hold: 0.05, high: 2500, pan: this.ear.side(place) + Math.random() - 0.5 });
    }
  }

  private blow(dt: number): void {
    const s = this.storm, age = this.clock - s.began, { ear } = this, [gale, howl, sleet, quake] = s.seat.loops;
    if (age > s.seconds + 3) { s.seat.rest(0.5); return; }
    // How far the front still is; behind it the listener stands in the middle of it all.
    const gap = Math.hypot(ear.at.x - s.at.x, ear.at.y - s.at.y, ear.at.z - s.at.z) - frontAt(Math.max(0, age)), inside = gap <= 0, close = inside ? 1 : 1 / (1 + (gap / 170) ** 1.6), left = clamp(1 - (age - s.seconds) / 2.2), full = clamp(age / 0.5) * close * left * left;
    if (inside && !s.met && age < s.seconds) {
      s.met = true; this.mixer.duck(5, 0.4);
      this.play('swish', { level: 1.2, rate: 0.4, hall: 0.4 }); this.burst({ from: 2600, to: 260, seconds: 1.3, level: 0.55, q: 0.4, attack: 0.05, hall: 0.4 }); this.tone({ from: 85, to: 30, seconds: 1.1, level: 0.55 });
    }
    const gust = 1 + 0.25 * Math.sin(age * 2.1) + 0.15 * Math.sin(age * 5.3 + 1);
    gale.set(full * 1.7 * gust, 0.09, 0.8 + 0.25 * close + 0.05 * gust, 500 + 7500 * close * close);
    howl.set(full * 1.6 * (1.6 - 0.6 * gust), 0.12, 0.82 + 0.12 * Math.sin(age * 1.3) + 0.12 * close, 900 + 6000 * close);
    sleet.set(inside ? full * 1.7 * gust : full * 0.2, 0.1, 0.9 + 0.2 * gust);
    quake.set(full * 2.4, 0.15, 0.85 + 0.2 * close);
    s.seat.turn(inside ? Math.sin(age * 0.9) * 0.3 : ear.side(s.at), 0.2);
    if (inside && left === 1 && Math.random() < dt * 2.5) this.play('swish', { level: 0.45, rate: 0.45 + Math.random() * 0.3, pan: Math.random() * 1.6 - 0.8, hall: 0.4 });
  }

  private frozen(player: Racer, dt: number): void {
    const { mixer } = this;
    if (player.frozen <= 0) { if (this.ice > 0) { this.ice = 0; mixer.freeze(0, 0.05); } return; }
    const now = this.clock, broken = this.ice - player.frozen - dt;
    // The wall grows for as long as the ice forms, then the world is behind it.
    mixer.freeze(1, 0.2);
    // Every pull at the reins is heard in the ice.
    if (this.ice > 0 && broken > 0.05 && now > this.crackAt) { this.crackAt = now + 0.07; this.bank.play('ice', { level: 0.85, rate: 0.85 + Math.random() * 0.5, pan: player.turn * 0.6 + Math.random() * 0.4 - 0.2, hall: 0.05, out: mixer.close }); }
    if (now > this.groanAt) {
      if (this.groanAt > 0) this.bank.play(Math.random() < 0.5 ? 'ice_groan' : 'ice', { level: 0.4 + 0.3 * clamp(1.5 - player.frozen), rate: 0.6 + Math.random() * 0.3, pan: Math.random() * 1.4 - 0.7, hall: 0.08, out: mixer.close });
      this.groanAt = now + (this.groanAt > 0 ? 0.25 + Math.random() * 0.35 * player.frozen : 0.9);
    }
    this.ice = player.frozen;
  }

  // ---- Silence ------------------------------------------------------------------------------------------------------

  /** Pause, end or restart: every voice fades within a quarter of a second, and what was planned never sounds. */
  release(): void {
    if (this.silent) return;
    this.silent = true;
    for (const bus of [this.mixer.magic, this.mixer.close]) this.mixer.release(bus, 0.2);
    for (const s of [...this.runs, ...this.shocks]) s.who = -1;
    this.mixer.freeze(0, 0.05); this.ice = 0; this.conductor.rush = this.conductor.cold = 0;
  }

  private rest(): void { for (const s of [...this.runs, ...this.shocks, ...this.gates.map((g) => g.seat), this.storm.seat]) s.rest(0.05); }

  /** A new race: nothing is left of gates and storms. */
  forget(): void { for (const g of this.gates) g.who = -1; this.storm.began = -Infinity; this.storm.met = false; this.clock = this.crackAt = this.groanAt = this.sparkAt = 0; }
}
