import type { Mixer } from './mixer';
import type { Orchestra, Voice } from './orchestra';
import { chordNote, type Note, noteOf, SECTIONS, type Section } from './score';

/** Sixteenths that carry the weight of a bar. The first is the lilt that drives the race: 3 3 3 3 2 2. Later laps shift it. */
const WEIGHTS = [new Set([0, 3, 6, 9, 12, 14]), new Set([0, 3, 6, 8, 11, 14]), new Set([0, 4, 6, 10, 12, 14])];
const FIGURES = [
  [0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 2, 3, 1, 2, 3], [0, 1, 2, 0, 1, 2, 3, 2, 1, 3, 2, 1, 0, 2, 1, 2],
  [3, 2, 1, 0, 3, 2, 1, 0, 2, 1, 0, 1, 2, 3, 4, 3], [0, 3, 1, 3, 2, 3, 1, 3, 0, 3, 1, 3, 2, 4, 3, 1],
];
/** Mallet and tenor strokes of a bar. */
const BEATS = [{ mallet: [6, 12], tenor: [3, 9, 14] }, { mallet: [4, 12], tenor: [6, 7, 10, 15] }, { mallet: [8, 14], tenor: [2, 4, 11, 12] }];
const AHEAD = 0.35;

export type Scene = 'silent' | 'title' | 'gather' | 'race' | 'victory' | 'defeat';

/** Writes the score into the near future, one sixteenth at a time, and follows the race. Scenes and regions change on the bar line. */
export class Conductor {
  /** 0 calm, 1 everything at stake. Smoothed by the caller. */
  tension = 0.5;
  lift = 0;
  /** Seconds left on the grid, 4 while the camera still flies by. */
  count = 4;
  /** 0..1: someone is wing to wing with the player. */
  duel = 0;
  /** 0..1: the player is about to be knocked out. */
  danger = 0;
  /** 0..1: the player runs with the lightning. */
  rush = 0;
  /** 0..1: the player is caught in ice. */
  cold = 0;
  /** The engine of the piece stands still until then, and comes back with a blow. 0 when it runs. */
  private still = 0;
  private stopped = false;
  /** The last stretch before the finish. */
  closing = false;
  scene: Scene = 'silent';
  private queued: Scene | null = null;
  private section: Section = SECTIONS.title;
  private wanted: Section = SECTIONS.title;
  private readonly visits = new Map<string, number>();
  private visit = 0;
  private step = 0;
  private bar = 0;
  /** Bars since the scene began. */
  private played = 0;
  private at = 0;
  private heat = 0.5;
  private chord = 0;
  private line = 0;
  /** The second half of the tune is on. */
  private reply = false;
  private turned = false;

  constructor(private readonly mixer: Mixer, private readonly band: Orchestra) {}

  /** The race begins on the downbeat of the start signal, everything else on the next bar, or at once when nothing plays. */
  begin(scene: Scene): void {
    if (scene === this.scene) { this.queued = null; return; }
    const ends = scene === 'victory' || scene === 'defeat';
    if (ends && this.scene === 'race') { this.queued = scene; return; }
    if (this.scene !== 'silent' && scene !== 'race') this.band.hush(ends ? 0.6 : 1.6);
    this.enter(scene, this.mixer.ctx.currentTime + (scene === 'race' ? 0.02 : this.scene === 'silent' ? 0.25 : 0.5));
  }

  private enter(scene: Scene, at: number): void {
    this.scene = scene; this.queued = null; this.step = this.bar = this.played = 0; this.turned = this.reply = false; this.at = at;
    if (scene === 'race') { this.visits.clear(); this.visit = 0; this.closing = this.stopped = false; this.still = 0; this.visits.set(this.wanted.name, 1); }
    else { this.danger = this.duel = 0; this.lift = 0; }
    const own = SECTIONS[scene === 'victory' ? 'home' : scene];
    if (own) this.section = this.wanted = own;
  }

  /** The new region takes over at the next even bar, after a swell. */
  region(name: string): void {
    const s = SECTIONS[name];
    if (!s) return;
    this.wanted = s;
    if (this.scene !== 'race') this.section = s;
  }

  /** A note of the chord that is sounding, for effects that should fit the music. */
  tone(n: number): number { return chordNote(this.section, this.chord, n) + this.lift; }

  /** A bolt out of the sky: the orchestra loses its pulse for a moment. The melody goes on. */
  stop(seconds: number): void { if (this.scene === 'race') { this.still = Math.max(this.still, this.mixer.ctx.currentTime + seconds); this.stopped = true; } }

  /** The harp runs up two octaves of the chord: another place opens. */
  sweep(): void { const now = this.mixer.ctx.currentTime; for (let i = 0; i < 10; i++) this.band.play('harp', this.tone(i), now + 0.12 + i * 0.032, 0.5, 0.5 + i * 0.03); }

  private get beat(): number { return 60 / ({ title: 74, victory: 92, defeat: 66 }[this.scene as string] ?? 132 + this.lift * 3) / 4; }

  update(): void {
    if (this.scene === 'silent' || !this.band.ready) return;
    const now = this.mixer.ctx.currentTime;
    // After a long stall the music continues from here instead of catching up in a rush.
    if (this.at < now - 0.05) this.at = now + 0.04;
    while (this.at < now + AHEAD) {
      if (this.step === 0) { if (this.queued) this.enter(this.queued, this.at); this.open(); }
      if (this.scene === 'gather') this.gather(); else if (this.scene === 'race') this.race(); else this.calm();
      this.at += this.beat;
      if (++this.step === 16) { this.step = 0; this.bar++; this.played++; }
    }
  }

  private open(): void {
    this.heat = this.tension;
    this.turned = false;
    if (this.section !== this.wanted && this.bar % 2 === 0) {
      this.section = this.wanted; this.bar = 0; this.turned = true;
      this.visit = this.visits.get(this.section.name) ?? 0; this.visits.set(this.section.name, this.visit + 1);
    }
    // The title opens with the last four bars of the phrase, without the theme.
    const bar = this.scene === 'title' ? this.bar + 4 : this.bar, round = Math.floor(bar / 8);
    this.line = bar % 8;
    this.reply = this.scene === 'race' ? (this.visit + round) % 2 === 1 : this.scene === 'title' ? round % 4 === 2 : round % 2 === 1;
    this.chord = (this.reply ? this.section.reply : this.section).chords[this.line];
  }

  private get tune(): { melody: Note[][]; lead: Voice; second: Voice; apart: number } { return this.reply ? this.section.reply : this.section; }

  private note(voice: Voice, pitch: number, steps: number, level: number, early = 0): void {
    const loose = (Math.random() - 0.5) * 0.009;
    this.band.play(voice, pitch + this.lift, this.at + loose - early, steps * this.beat * 0.97, level * (0.93 + Math.random() * 0.12));
  }

  /** Moves a note by octaves until it is not above top. */
  private under(n: number, top: number): number { return n - 12 * Math.ceil((n - top) / 12); }

  private race(): void {
    const { section: s, step, bar, chord, heat, visit, danger } = this, strong = WEIGHTS[visit % 3].has(step), eighth = step % 2 === 0;
    const root = chordNote(s, chord, 0), low = this.under(root, 47);
    // From the second lap on, a phrase holds its breath before it ends: half a bar without its engine.
    const shut = this.at < this.still || this.cold > 0.5, breath = shut || (visit > 0 && this.line === 7 && step >= 4 && step < 12 && danger < 0.3);
    if (this.cold > 0.5) { this.stopped = true; if (step % 8 === 0) this.note('tremolo', this.under(chordNote(s, chord, 4), 88), 8, 0.5, 0.03); if (step % 4 === 2) this.note('glock', this.under(chordNote(s, chord, 7 - (step >> 2)), 98), 4, 0.3); }
    if (this.stopped && !shut && strong) {
      this.stopped = false;
      this.note('timpani', low + 12 * Math.ceil((38 - low) / 12), 6, 0.85); this.note('bass_drum', 0, 8, 0.8); this.note('trombones', low + (low < 40 ? 12 : 0), 4, 0.6); this.note('cymbal_soft', 0, 12, 0.6);
    }
    // With the lightning: violins race up the chord above everything.
    if (this.rush > 0.4 && !shut) { this.note('violins_short', this.under(chordNote(s, chord, step % 8), 96), 1, (strong ? 0.75 : 0.5) * this.rush); if (step === 0) this.note('horns', this.under(chordNote(s, chord, 2), 67), 12, 0.5 * this.rush); }

    // Low strings: the engine of the piece.
    if (strong && !breath && (heat > 0.3 || step === 0 || step === 6)) {
      this.note('cellos_short', low, 2, (step === 0 ? 0.95 : 0.7) * s.strings * (0.6 + 0.4 * heat));
      this.note('basses_short', low - (low > 40 ? 12 : 0), 2, (step === 0 ? 1 : 0.7) * (0.55 + 0.45 * heat));
    }
    // Upper strings: broken chords, sixteenths when it gets tense.
    if (!breath && (heat > 0.62 || eighth)) {
      const base = chordNote(s, chord, FIGURES[((bar >> 1) + visit) % 4][step]), inner = this.under(base, 74), accent = strong ? 1 : 0.52;
      this.note('violas_short', inner, 1.5, accent * 0.7 * s.strings * (0.45 + 0.55 * heat));
      if (heat > 0.45) this.note('violins_short', inner + (heat > 0.75 && bar % 4 > 1 ? 12 : 0), 1.5, accent * 0.62 * s.strings * heat);
    }
    if (step === 0) {
      // Held chord.
      const level = 0.42 * s.pad * (0.7 + 0.3 * heat);
      this.note('cellos', low + (low < 43 ? 12 : 0), 16, level, 0.04);
      for (const t of [1, 2]) this.note('violas', this.under(chordNote(s, chord, t), 69), 16, level * 0.85, 0.05);
      if (s.pad > 0.8) this.note('tremolo', this.under(chordNote(s, chord, 4), 86), 16, 0.36 * s.pad, 0.06);
      // Voices join on the second lap in the high places, and everywhere on the last.
      if (this.lift > 0 || (visit > 0 && s.pad > 0.55)) for (const t of [0, 2, 4]) this.note('choir', this.under(chordNote(s, chord, t), 72), 16, (this.lift > 0 ? 0.42 : 0.3) * (0.6 + 0.4 * heat), 0.1);
      if (this.turned || (bar % 8 === 0 && bar > 0)) this.note('cymbal_soft', 0, 16, 0.55);
      if (this.turned && s.drums > 0.8) this.note('cymbal', 0, 16, 0.5);
    }
    if (danger > 0.3) this.menace(low, danger);
    this.brass(root, low);
    if (!breath) this.drums(low);
    this.sparkle();
    this.sing(strong);
    if (step === 0 && ((bar % 2 === 1 && this.section !== this.wanted) || (this.closing && bar % 2 === 0))) this.note('cymbal_swell', 0, 16, 0.6);
  }

  /** The melody. On later laps lead and second trade places, and the first bars of a region are left open. */
  private sing(strong: boolean): void {
    const { section: s, step, bar, heat, visit, line } = this, t = this.tune, swapped = visit % 4 >= 2, lead = swapped ? t.second : t.lead, second = swapped ? t.lead : t.second, shift = swapped ? t.apart * 12 : 0;
    if ((visit % 4 === 1 && bar < 2) || this.danger > 0.75) return;
    for (const [on, length, degree] of t.melody[line]) {
      if (on !== step) continue;
      const n = noteOf(s, degree);
      this.note(lead, n + shift, length, 0.72 + 0.2 * heat, 0.03);
      if (heat > 0.55) this.note(second, n + t.apart * 12 - shift, length, 0.5 * heat, 0.05);
      if (heat > 0.85 && lead !== 'violins' && second !== 'violins') this.note('violins', n + 12 - (n > 84 ? 12 : 0), length, 0.42, 0.06);
    }
    // Wing to wing: biting repeated notes above everything.
    if (this.duel > 0.4 && !strong && step % 2 === 1) this.note('violins_short', this.under(chordNote(s, this.chord, 4), 88), 1, 0.4 * this.duel);
  }

  /** Someone will drop out, and it may be the player: a beating heart and strings that creep upwards. */
  private menace(low: number, danger: number): void {
    const { step, bar } = this;
    if (step === 0 || step === 2 || (danger > 0.65 && (step === 8 || step === 10))) this.note('timpani', low + 12 * Math.ceil((38 - low) / 12), 2, (step % 8 ? 0.45 : 0.7) * danger);
    if (step === 0) { this.note('tremolo', 74 + (bar % 4), 16, 0.55 * danger, 0.05); this.note('basses', low - (low > 40 ? 12 : 0), 16, 0.5 * danger, 0.05); }
    if (danger > 0.6 && step % 4 === 2) this.note('violins_short', 86 + (bar % 4), 1, 0.5 * danger);
  }

  private brass(root: number, low: number): void {
    const { section: s, step, bar, heat, visit } = this, power = s.brass * heat;
    if (power < 0.28) return;
    if (step === 0) {
      this.note('trombones', low + (low < 40 ? 12 : 0), bar % 2 ? 6 : 12, 0.5 * power);
      if (this.tune.lead !== 'horns') this.note('horns', this.under(chordNote(s, this.chord, 2), 65), 14, 0.46 * power, 0.04);
    }
    if (power > 0.6 && bar % 4 === 3 && (visit % 2 ? step === 10 || step === 13 : step === 12 || step === 14)) this.note('trombones', this.under(root, 58), 1.6, 0.55 * power);
  }

  private drums(low: number): void {
    const { section: s, step, bar, heat } = this, power = s.drums * (0.45 + 0.55 * heat), beat = BEATS[this.visit % 3], tuned = low + 12 * Math.ceil((41 - low) / 12);
    if (step === 0) { this.note(power > 0.6 ? 'bass_drum' : 'bass_drum_soft', 0, 8, 0.75 * power); if (bar % 2 === 0) this.note('timpani', tuned, 6, 0.62 * power); }
    if (power > 0.42) {
      if (beat.mallet.includes(step)) this.note('mallet_drum', 0, 4, (step === beat.mallet[1] ? 0.62 : 0.46) * power);
      if (beat.tenor.includes(step) && heat > 0.5) this.note('tenor_soft', 0, 3, 0.62 * power);
    }
    // Fills lead into every fourth bar.
    if (bar % 4 === 3 && step >= 10 && heat > 0.5) this.note(step % 2 ? 'tenor_soft' : 'tenor', 0, 2, (0.3 + (step - 10) * 0.07) * power);
    if (bar % 4 === 3 && step === 12 && s.drums > 0.7) this.note('timpani', tuned, 3, 0.5 * power);
  }

  private sparkle(): void {
    const { section: s, step, bar } = this;
    if (s.sparkle < 0.3) return;
    if (step % 2 === 0 && bar % 2 === this.visit % 2) { const n = chordNote(s, this.chord, this.visit % 2 ? 7 - (step >> 1) : step >> 1); this.note('harp', n - (n > 88 ? 24 : 12), 6, 0.34 * s.sparkle); }
    if (s.sparkle > 0.65 && bar % 2 !== this.visit % 2 && (step === 4 || step === 10)) this.note('glock', chordNote(s, this.chord, step === 4 ? 4 : 5) + (s.tonic < 70 ? 12 : 0), 8, 0.34 * s.sparkle);
  }

  /** Title, tour and results: the theme with room to breathe. Every verse has other singers, and one has none. */
  private calm(): void {
    const { section: s, step, bar, chord, scene, line } = this, title = scene === 'title', won = scene === 'victory', round = Math.floor((title ? bar - 4 : bar) / 8), verse = ((round % 4) + 4) % 4;
    const root = chordNote(s, chord, 0), low = this.under(root, 48), full = won || round > 0;
    // The race ends with a call of the brass on the bar line; the tune follows.
    if (won && this.played === 0) {
      const call: [number, number, number][] = [[0, 2, 0], [2, 2, 2], [4, 2, 4], [6, 10, 7]];
      for (const [on, length, degree] of call) if (on === step) { const n = noteOf(s, degree); this.note('horns', n, length, 0.95); this.note('trombones', n - 12, length, 0.75); if (on === 6) { this.note('violins', n + 12, length, 0.7); this.note('choir', n, length, 0.6); } }
      if (step === 6) { this.note('cymbal', 0, 16, 0.8); this.note('bass_drum', 0, 8, 0.8); this.note('timpani', 50, 8, 0.8); }
    }
    if (step === 0) {
      const level = 0.5 + 0.08 * (round & 1);
      this.note('cellos', low, 16.6, level, 0.05);
      if (!title || bar > 3) this.note('basses', low - (low > 40 ? 12 : 0), 16.6, 0.42, 0.05);
      for (const t of [1, 2]) this.note('violas', this.under(chordNote(s, chord, t), 69), 16.6, level * 0.72, 0.06);
      if (full) this.note('violins', this.under(chordNote(s, chord, 4), 82), 16.6, 0.3, 0.08);
      if (title ? verse === 3 || verse === 2 : won && verse % 2 === 1) for (const t of [0, 2, 4]) this.note('choir', this.under(chordNote(s, chord, t), 71), 16.6, 0.3, 0.15);
      if (bar % 4 === 0 && scene !== 'defeat') this.note('bass_drum_soft', 0, 8, 0.3 + s.drums * 0.6);
      if (line === 0 && full && scene !== 'defeat') this.note('cymbal_soft', 0, 16, 0.32);
      if (won) this.note('trombones', low, 14, 0.28);
    }
    if (step % (scene === 'defeat' ? 4 : 2) === 0) {
      const n = chordNote(s, chord, (verse % 2 ? [0, 3, 2, 4, 5, 3, 4, 2] : [0, 2, 3, 4, 5, 4, 3, 2])[step >> 1]);
      this.note('harp', n - (s.tonic > 70 ? 24 : 12) + (line === 5 ? 12 : 0), 10, (step === 0 ? 0.5 : 0.36) * (step > 10 ? 0.85 : 1));
    }
    if (bar % 4 === 2 && step === 8) this.note('glock', chordNote(s, chord, 5), 10, 0.2);
    if ((title && (bar < 4 || verse === 3)) || (won && this.played === 0)) return;
    const t = this.tune, answer = title && verse === 1;
    for (const [on, length, degree] of t.melody[line]) {
      if (on !== step) continue;
      const n = noteOf(s, degree);
      if (answer) this.note(t.second, n + t.apart * 12, length, 0.75, 0.03); else this.note(t.lead, n, length, 0.72, 0.03);
      if (won || (scene === 'defeat' && round > 0)) this.note(t.second, n + t.apart * 12, length, 0.42, 0.06);
    }
  }

  /** Before the start: a held fifth and the first notes of the theme from far away. Then the count tightens it: pulse, drums, a rising tremolo. */
  private gather(): void {
    const s = SECTIONS['Whispering Forest'], { step, bar } = this, root = s.tonic - 24, grid = this.count < 4, late = grid ? Math.max(0, 3.2 - this.count) / 3 : 0;
    if (step === 0) {
      this.note('tremolo', s.tonic + (grid ? 7 : bar % 4 > 1 ? 3 : 0), 16, 0.36 + late * 0.3, 0.05);
      this.note('cellos', root, 16, 0.42, 0.05); this.note('basses', root - 12, 16, 0.42, 0.05); this.note('violas', root + 7, 16, 0.32, 0.05);
      if (bar % 2 === 0) this.note('cymbal_swell', 0, 16, 0.45);
      if (bar === 1) this.note('horns', s.tonic - 5, 6, 0.5);
    }
    if (bar === 1 && step === 6) this.note('horns', s.tonic, 14, 0.55);
    if (step === 0 || step === 6) this.note('timpani_soft', root - (step ? 0 : 5), 5, step ? 0.4 : 0.55);
    if (step % 4 === 0) this.note('tenor_soft', 0, 3, 0.2 + step * 0.012);
    if (!grid) return;
    if (step % 2 === 0 || late > 0.6) { this.note('cellos_short', root, 1.5, (step % 4 ? 0.4 : 0.65) * (0.4 + late * 0.6)); this.note('basses_short', root - 12, 1.5, (step % 4 ? 0.35 : 0.6) * (0.4 + late * 0.6)); }
    if (late > 0.3) this.note('tenor_soft', 0, 2, 0.12 + late * 0.42 * (step % 4 ? 0.6 : 1));
    if (late > 0.45) this.note('violas_short', root + 24 + (step % 4 === 3 ? 1 : 0), 1.5, late * 0.5);
  }
}
