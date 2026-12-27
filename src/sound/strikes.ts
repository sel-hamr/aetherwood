import type { PowerKind } from '../shared/types';
import type { Bank } from './bank';
import type { Conductor } from './conductor';
import { calm, type Mixer } from './mixer';
import type { Orchestra } from './orchestra';

interface Burst { from: number; to: number; seconds: number; level: number; q?: number; attack?: number; pan?: number; type?: BiquadFilterType; delay?: number; hall?: number; out?: AudioNode }
interface Tone { from: number; to: number; seconds: number; level: number; shape?: OscillatorType; attack?: number; pan?: number; delay?: number; hall?: number; out?: AudioNode }
/** What the rider hits here. */
export type Ground = 'wood' | 'stone' | 'water';

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));

/**
 * Every short sound: rings, powers, impacts, countdown and menu. Recorded matter gives the body, computed tones give weight and shape.
 * Melodic ones use the chord that the music is playing. near is 1 for the player and falls with distance for rivals.
 */
export class Strikes {
  private streak = 0;
  private lastRing = 0;
  private lastFocus = 0;
  /** Direct ways out for orchestra notes used as effects: events, and signs that nothing covers. */
  private readonly bells: GainNode;
  private readonly signs: GainNode;

  constructor(private readonly mixer: Mixer, private readonly band: Orchestra, private readonly bank: Bank, private readonly conductor: Conductor) {
    const way = (to: AudioNode) => { const out = mixer.ctx.createGain(), send = mixer.ctx.createGain(); send.gain.value = 0.35; out.connect(to); out.connect(send).connect(mixer.eventsHall); return out; };
    this.bells = way(mixer.events); this.signs = way(mixer.signs);
  }

  private out(gain: GainNode, source: AudioScheduledSourceNode, at: number, pan: number, hall: number, to: AudioNode = this.mixer.events): void {
    const { ctx } = this.mixer, place = ctx.createStereoPanner(), gone = this.mixer.keep(to, gain.gain, source, at);
    calm(place.pan).value = clamp(pan, -1);
    gain.connect(place).connect(to);
    let send: GainNode | null = null;
    if (hall > 0) { send = ctx.createGain(); send.gain.value = hall; place.connect(send).connect(this.mixer.eventsHall); }
    source.onended = () => { gone(); gain.disconnect(); place.disconnect(); send?.disconnect(); };
  }

  /** Filtered noise that sweeps from one frequency to another. */
  burst(b: Burst): void {
    if (b.level < 0.003) return;
    const { ctx, noise } = this.mixer, at = ctx.currentTime + (b.delay ?? 0), source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain(), attack = b.attack ?? 0.004;
    source.buffer = noise; source.loop = true;
    filter.type = b.type ?? 'bandpass'; filter.Q.value = b.q ?? 0.9;
    calm(filter.frequency).setValueAtTime(b.from, at); filter.frequency.exponentialRampToValueAtTime(b.to, at + b.seconds);
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(b.level, at + attack);
    gain.gain.setTargetAtTime(0, at + attack, Math.max(0.01, (b.seconds - attack) / 4));
    source.connect(filter).connect(gain);
    this.out(gain, source, at, b.pan ?? 0, b.hall ?? 0.2, b.out);
    source.start(at, Math.random() * 2); source.stop(at + b.seconds * 1.6);
  }

  tone(t: Tone): void {
    if (t.level < 0.003) return;
    const { ctx } = this.mixer, at = ctx.currentTime + (t.delay ?? 0), osc = ctx.createOscillator(), gain = ctx.createGain(), attack = t.attack ?? 0.004;
    osc.type = t.shape ?? 'sine';
    calm(osc.frequency).setValueAtTime(t.from, at); osc.frequency.exponentialRampToValueAtTime(t.to, at + t.seconds);
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(t.level, at + attack);
    gain.gain.setTargetAtTime(0, at + attack, Math.max(0.01, (t.seconds - attack) / 4));
    osc.connect(gain);
    this.out(gain, osc, at, t.pan ?? 0, t.hall ?? 0.2, t.out);
    osc.start(at); osc.stop(at + t.seconds * 1.6);
  }

  private chime(voice: 'harp' | 'glock' | 'triangle' | 'clarinet', pitch: number, delay: number, level: number, out: AudioNode = this.bells): void {
    this.band.play(voice, pitch, this.mixer.ctx.currentTime + delay, 0.6, level, out);
  }

  // ---- Rings, relics, race ------------------------------------------------------------------------------------------

  /** Rings climb the chord while the streak lasts. */
  ring(perfect: boolean): void {
    const now = this.mixer.ctx.currentTime;
    this.streak = now - this.lastRing < 9 ? Math.min(this.streak + 1, 6) : 0;
    this.lastRing = now;
    this.mixer.duck(perfect ? 3 : 2, 0.25);
    const fold = (n: number) => n - 12 * Math.ceil((n - 98) / 12), top = this.streak;
    this.chime('glock', fold(this.conductor.tone(top + 3) + 12), 0, 0.62);
    this.chime('glock', fold(this.conductor.tone(top + 4) + 12), 0.07, 0.52);
    // Bronze rushes past on both sides.
    this.bank.play('brass', { level: 0.32, rate: 1.5, hall: 0.4 });
    this.bank.play('swish', { level: 0.5, rate: 0.85, pan: -0.6 }); this.bank.play('swish', { level: 0.5, rate: 0.92, pan: 0.6, delay: 0.03 });
    if (!perfect) return;
    for (let i = 0; i < 6; i++) this.chime('harp', this.conductor.tone(i + 3), 0.04 + i * 0.045, 0.62);
    this.chime('triangle', 0, 0.02, 0.7);
    this.tone({ from: 98, to: 55, seconds: 0.45, level: 0.5 });
    this.bank.play('chimes_up', { level: 0.45, delay: 0.05, hold: 0.9 });
  }

  pickup(): void {
    this.mixer.duck(2, 0.2);
    this.chime('harp', this.conductor.tone(3), 0, 0.65); this.chime('harp', this.conductor.tone(5), 0.08, 0.65); this.chime('glock', this.conductor.tone(6), 0.16, 0.42);
    this.bank.tone('glassy', this.conductor.tone(3), { level: 0.3, hold: 0.5, hall: 0.5 });
  }

  count(left: number): void {
    const now = this.mixer.ctx.currentTime, root = 50;
    this.mixer.duck(3, 0.3);
    this.band.play('timpani', root, now, 1, 1, this.signs); this.band.play('bass_drum', 0, now, 1, 0.65, this.signs);
    for (const [v, n] of [['cellos_short', root - 12], ['violas_short', root + 12], ['violins_short', root + 19 + (left === 1 ? 5 : 0)]] as const) this.band.play(v, n, now, 0.3, 0.9, this.signs);
    this.tone({ from: 587, to: 585, seconds: 0.35, level: 0.1, shape: 'triangle', out: this.mixer.signs });
  }

  go(): void {
    const now = this.mixer.ctx.currentTime;
    this.mixer.duck(5, 0.5);
    for (const n of [50, 57, 62]) this.band.play('horns', n, now, 1.1, 0.85, this.signs);
    this.band.play('trombones', 50, now, 0.9, 0.8, this.signs);
    this.band.play('cymbal', 0, now, 3, 0.8, this.signs); this.band.play('bass_drum', 0, now, 1, 1, this.signs);
    this.tone({ from: 1175, to: 1172, seconds: 0.6, level: 0.1, shape: 'triangle', out: this.mixer.signs });
    // The whole grid leaves at once.
    this.boost(1); this.bank.play('ignite', { level: 0.5, rate: 0.7, pan: -0.5, delay: 0.05 }); this.bank.play('ignite', { level: 0.5, rate: 0.8, pan: 0.5, delay: 0.09 });
  }

  lap(last: boolean): void {
    this.mixer.duck(last ? 5 : 3, 0.5);
    for (let i = 0; i < (last ? 9 : 5); i++) this.chime('harp', this.conductor.tone(i + 2), i * 0.05, 0.8);
    this.bank.tone('bell', this.conductor.tone(0) - 12, { level: last ? 0.75 : 0.5, out: this.mixer.signs });
    if (!last) return;
    this.band.play('horns', this.conductor.tone(0) - 12, this.mixer.ctx.currentTime, 0.9, 0.9, this.signs);
    this.bank.tone('bell', this.conductor.tone(2) - 12, { level: 0.6, delay: 0.5, out: this.mixer.signs });
  }

  /** The moment at the line. The fanfare belongs to the music and follows on the next bar. */
  finish(won: boolean): void {
    const now = this.mixer.ctx.currentTime;
    this.mixer.duck(5, 0.8);
    this.band.play('cymbal', 0, now, 3, won ? 1 : 0.6, this.signs); this.band.play('bass_drum', 0, now, 1, 1, this.signs); this.band.play('timpani', 50, now, 1.5, 0.9, this.signs);
    this.bank.play('swish', { level: 0.8, rate: 0.6, hall: 0.6 });
    if (won) this.bank.play('chimes_up', { level: 0.7, hall: 0.6, delay: 0.05 });
  }

  rank(better: boolean): void {
    this.chime('harp', this.conductor.tone(better ? 3 : 4), 0, 0.6); this.chime('harp', this.conductor.tone(better ? 5 : 2), 0.08, 0.6);
  }

  /** Seconds behind (+) or ahead (-) of the ghost. Ahead rises and shines, behind falls and is dull. */
  split(gap: number): void {
    const much = clamp(Math.abs(gap) / 1.5, 0.35), { conductor: c } = this;
    this.mixer.duck(2, 0.35);
    if (gap <= 0) { this.chime('harp', c.tone(3), 0.16, 0.9, this.signs); this.chime('harp', c.tone(4), 0.25, 0.9, this.signs); this.chime('glock', c.tone(5), 0.34, 0.5 + much * 0.4, this.signs); }
    else { this.chime('clarinet', c.tone(2) - 12, 0.16, 1.4, this.signs); this.chime('clarinet', c.tone(1) - 12 - (much > 0.7 ? 1 : 0), 0.36, 1.2 + much * 0.4, this.signs); }
  }

  /** A rider is out. mine: it is the player. */
  knockout(left: number, mine: boolean): void {
    const now = this.mixer.ctx.currentTime;
    this.mixer.duck(mine ? 9 : 6, mine ? 1.4 : 0.8);
    this.bank.play('gong', { level: mine ? 1 : 0.7, rate: mine ? 0.72 : 1, hall: 0.6, out: this.mixer.signs });
    this.band.play('bass_drum', 0, now, 1, 0.9, this.signs);
    if (mine) { for (const [n, d] of [[50, 0.1], [46, 0.45], [43, 0.8]]) this.band.play('trombones', n, now + d, 0.5, 0.9, this.signs); return; }
    this.band.play('horns', 50, now + 0.05, 0.4, 0.7, this.signs); this.band.play('horns', left === 1 ? 62 : 57, now + 0.35, 0.8, 0.8, this.signs);
  }

  /** Seconds that are left before someone drops out, while the player is last. */
  danger(left: number): void {
    const now = this.mixer.ctx.currentTime, late = clamp(1 - left / 10);
    this.band.play('timpani_soft', 38, now, 0.3, 0.7 + late * 0.3, this.signs); this.band.play('timpani_soft', 38, now + 0.17, 0.3, 0.45 + late * 0.3, this.signs);
    if (left < 5) this.tone({ from: 740, to: 736, seconds: 0.18, level: 0.09 + late * 0.05, shape: 'triangle', out: this.mixer.signs });
  }

  // ---- The own glider -----------------------------------------------------------------------------------------------

  boost(charge: number): void {
    const full = 0.6 + 0.4 * charge;
    this.mixer.duck(2, 0.2);
    this.bank.play('ignite', { level: 1.35 * full, rate: 1.05, hall: 0.25 });
    this.burst({ from: 240, to: 2600, seconds: 0.75, level: 0.34 * full, q: 0.6, attack: 0.09 });
    this.tone({ from: 44, to: 92, seconds: 0.55, level: 0.5 * full, attack: 0.02 });
    this.bank.play('thump', { level: 0.5 * full, rate: 0.7, hall: 0.2 });
  }

  /** The flame goes out: a breath, and pops when the reserve is empty. */
  boostEnds(empty: boolean): void {
    this.burst({ from: 1900, to: 220, seconds: 0.5, level: 0.12, q: 0.6, attack: 0.02 });
    if (empty) for (let i = 0; i < 4; i++) this.burst({ from: 420, to: 150, seconds: 0.09, level: 0.5 - i * 0.09, q: 0.8, delay: 0.05 + i * 0.11 + Math.random() * 0.05 });
  }

  brake(speed: number): void {
    this.bank.play('flap', { level: 0.9 * speed, rate: 0.75, hall: 0.2 }); this.bank.play('creak', { level: 0.7 * speed, rate: 0.8, delay: 0.05 });
    this.burst({ from: 1700, to: 380, seconds: 0.7, level: 0.34 * speed, q: 0.5, attack: 0.06 });
  }

  roll(side: number): void {
    this.bank.play('swish', { level: 1.3, rate: 0.72, pan: side * 0.7 }); this.bank.play('swish', { level: 1.2, rate: 0.8, pan: side * -0.7, delay: 0.24 });
    this.bank.play('cloth', { level: 0.8, delay: 0.08 }); this.bank.play('flap', { level: 0.8, delay: 0.3 });
  }

  /** The engine catches again after a blow. */
  recover(): void { this.bank.play('ignite', { level: 0.32, rate: 0.8, low: 1500, hold: 0.7 }); this.tone({ from: 36, to: 70, seconds: 0.5, level: 0.3, attack: 0.1 }); }

  // ---- Powers -------------------------------------------------------------------------------------------------------

  power(kind: PowerKind, near: number, pan: number): void {
    const mine = near >= 1;
    if (mine) this.mixer.duck(4, 0.4);
    if (kind === 'gust') {
      this.bank.play('swish', { level: near, rate: 0.5, pan, hall: 0.5 }); this.bank.play('ignite', { level: 0.5 * near, rate: 0.6, low: 900, pan });
      this.burst({ from: 260, to: 1900, seconds: 1.0, level: 0.5 * near, q: 0.7, attack: 0.05, pan, hall: 0.5 });
      this.tone({ from: 130, to: 34, seconds: 0.7, level: 0.75 * near, pan }); this.bank.play('grit', { level: 0.35 * near, delay: 0.2, pan });
    } else if (kind === 'ward') {
      const base = this.conductor.tone(0);
      for (const [n, d] of [[0, 0], [7, 0.06], [12, 0.12]]) this.bank.tone('glassy', base + n, { level: 1.6 * near, pan, delay: d, hold: 1.5, attack: 0.05, hall: 0.6 });
      this.bank.play('chimes_up', { level: 1.7 * near, pan, hall: 0.5, hold: 1.2 }); this.burst({ from: 900, to: 6000, seconds: 0.8, level: 0.14 * near, attack: 0.25, pan, hall: 0.6 });
    } else {
      this.bank.play('flare', { level: 1.6 * near, pan, hall: 0.4 }); this.burst({ from: 3200, to: 420, seconds: 0.9, level: 0.42 * near, q: 0.7, pan, hall: 0.4 });
      this.tone({ from: 820, to: 170, seconds: 0.6, level: 0.09 * near, shape: 'sawtooth', pan });
    }
  }

  /** broken: it took a blow. Otherwise its time was over. */
  wardEnds(broken: boolean): void {
    if (!broken) { this.bank.play('chimes_down', { level: 0.35, hold: 0.8, hall: 0.5 }); return; }
    this.mixer.duck(5, 0.4);
    this.bank.play('glass', { level: 0.8, rate: 1.15, hall: 0.6 }); this.bank.tone('glassy', this.conductor.tone(4) + 12, { level: 0.6, hold: 0.4, hall: 0.6 }); this.tone({ from: 150, to: 60, seconds: 0.35, level: 0.6 });
  }

  /** A flare is coming: two quick notes from its side, higher and louder as it closes in. */
  warn(close: number, pan: number, ahead: number): void {
    const hz = (ahead < 0 ? 830 : 1050) * (1 + close * 0.45), level = 0.36 + close * 0.2;
    this.mixer.duck(2 + close * 3, 0.12);
    this.tone({ from: hz, to: hz, seconds: 0.09, level, shape: 'triangle', pan, hall: 0.1, out: this.mixer.signs });
    this.tone({ from: hz * 1.335, to: hz * 1.335, seconds: 0.09, level, shape: 'triangle', pan, delay: 0.065, hall: 0.1, out: this.mixer.signs });
    this.burst({ from: 700 + close * 900, to: 500, seconds: 0.18, level: 0.2 + close * 0.6, q: 1.2, pan });
  }

  hit(near: number, pan: number): void {
    if (near >= 1) this.mixer.duck(8, 0.55);
    this.bank.play('ignite', { level: 0.9 * near, rate: 1.3, pan, hall: 0.5 }); this.bank.play('splinter', { level: 0.6 * near, pan });
    this.tone({ from: 160, to: 32, seconds: 0.6, level: 1.1 * near, pan }); this.rider(1, near, pan);
  }

  // ---- Impacts ------------------------------------------------------------------------------------------------------

  /** The body on the deck: cloth, leather and a dull blow. */
  rider(power: number, near: number, pan: number): void {
    this.bank.play('body', { level: (0.35 + 0.55 * power) * near, rate: 0.95, pan, delay: 0.035, hall: 0.15 }); this.bank.play('cloth', { level: (0.25 + 0.4 * power) * near, rate: 0.95, pan, delay: 0.09, hall: 0.1 });
  }

  /** force is the speed into the obstacle, in metres per second. */
  impact(force: number, near: number, pan: number, ground: Ground): void {
    const hard = clamp((force - 12) / 30), f = clamp(0.25 + force / 45) * (1 + hard * 0.5) * near;
    if (near >= 1) this.mixer.duck(3 + hard * 6, 0.25 + hard * 0.4);
    if (ground === 'water') {
      this.burst({ from: 700, to: 260, seconds: 0.5, level: 1.1 * f, q: 0.4, pan, hall: 0.3 }); this.burst({ from: 2600, to: 5200, seconds: 1.3, level: 0.4 * f, q: 0.5, attack: 0.08, pan });
      this.tone({ from: 110, to: 40, seconds: 0.35, level: 0.7 * f, pan }); this.rider(hard, near, pan);
      return;
    }
    this.tone({ from: 125, to: 34, seconds: 0.45, level: 0.8 * f, pan });
    this.bank.play(ground === 'wood' ? 'thump' : 'stone', { level: (ground === 'wood' ? 1.1 : 0.8) * f, rate: 1.1 - hard * 0.25, pan, hall: 0.4 });
    this.bank.play('wood', { level: 0.85 * f, rate: 0.9, pan, hall: 0.25 });
    if (force < 12) { this.bank.play('creak', { level: 0.5 * f, rate: 1.1, pan, delay: 0.05 }); return; }
    // Deck and frame give way a little, metal rings, then grit falls.
    this.bank.play('splinter', { level: (0.4 + 0.6 * hard) * near, pan, delay: 0.015, hall: 0.3 }); this.bank.play('anvil', { level: 0.35 * f, rate: 0.7, pan, delay: 0.01, hall: 0.4 });
    this.bank.play('grit', { level: 0.7 * f, pan: pan * 0.5 + (Math.random() - 0.5) * 0.6, delay: 0.16 }); this.rider(hard, near, pan);
  }

  /** Two riders touch. */
  bump(force: number, near: number, pan: number): void {
    const f = clamp(0.5 + force / 18) * near;
    if (near >= 1) this.mixer.duck(4 + f * 3, 0.25);
    this.bank.play('wood', { level: 1.5 * f, pan, hall: 0.2 }); this.bank.play('brass', { level: 0.8 * f, rate: 1.25, pan, hall: 0.3 }); this.bank.play('cloth', { level: 0.6 * f, pan, delay: 0.03 });
    this.tone({ from: 170, to: 62, seconds: 0.25, level: 0.6 * f, pan });
    if (force > 9) this.bank.play('body', { level: 0.7 * f, pan, delay: 0.04 });
  }

  /** A loose body was struck: pebbles tick on the deck, boulders shake the whole frame. mass in kilograms, force in metres per second. */
  knock(force: number, mass: number, near: number, pan: number): void {
    const size = clamp((Math.log10(Math.max(1, mass)) - 0.7) / 3), felt = clamp((force * mass) / (mass + 220) / 38), f = clamp(0.3 + force / 50) * near;
    if (near >= 1 && felt > 0.12) this.mixer.duck(2 + felt * 6, 0.15 + felt * 0.4);
    this.bank.play('stone', { level: (0.35 + 0.65 * size) * f, rate: 1.75 - size, pan, hall: 0.35, low: size < 0.3 ? 6000 : undefined });
    this.bank.play('wood', { level: (0.9 - 0.3 * size) * f, rate: 1.4 - size * 0.5, pan, hall: 0.15 });
    if (felt > 0.15) { this.tone({ from: 90 + 60 * (1 - size), to: 34, seconds: 0.25 + size * 0.3, level: felt * near, pan }); this.rider(felt, near * 0.9, pan); }
    if (felt > 0.45) this.bank.play('splinter', { level: 0.75 * felt * near, pan, delay: 0.02 });
    if (size > 0.35) this.bank.play('grit', { level: 0.7 * f, pan: pan + (Math.random() - 0.5) * 0.5, delay: 0.12 });
  }

  shatter(kind: 'lantern' | 'stone', near: number, pan: number, distance: number): void {
    // Far away it arrives later and duller.
    const delay = Math.min(1.2, distance / 343), low = distance > 40 ? Math.max(700, 9000 - distance * 45) : undefined, hall = 0.4 + Math.min(0.5, distance / 200);
    if (kind === 'lantern') {
      this.bank.play('glass', { level: 1.7 * near, pan, delay, low, hall }); this.bank.play('glass', { level: 1.0 * near, rate: 1.35, pan: pan + 0.25, delay: delay + 0.07, low, hall });
      this.bank.play('anvil', { level: 0.45 * near, rate: 1.2, pan, delay, low, hall }); this.bank.play('chimes_down', { level: 0.55 * near, pan: pan - 0.2, delay: delay + 0.1, low, hall, hold: 1.4 });
      this.burst({ from: 1500, to: 300, seconds: 0.4, level: 0.35 * near, pan, delay, hall: 0.3 });
    } else {
      this.bank.play('stone', { level: 1.25 * near, rate: 0.72, pan, delay, low, hall }); this.bank.play('stone', { level: 0.8 * near, rate: 0.95, pan: pan + 0.2, delay: delay + 0.13, low, hall });
      this.bank.play('grit', { level: 1.1 * near, rate: 0.85, pan, delay: delay + 0.2, low, hall }); this.bank.play('grit', { level: 0.8 * near, pan: pan - 0.3, delay: delay + 0.55, low, hall });
      this.tone({ from: 74, to: 28, seconds: 0.9, level: 0.9 * near, pan, delay });
    }
  }

  // ---- Passing by ---------------------------------------------------------------------------------------------------

  /** Air cut by something close. close 0..1. */
  whoosh(level: number, pan: number, low = 320): void {
    this.bank.play('swish', { level: level * 1.7, rate: 0.6 + low / 900, pan, hall: 0.35 });
    this.burst({ from: low * 5, to: low * 0.8, seconds: 0.4, level: level * 0.7, q: 1.1, attack: 0.05, pan });
  }

  /** Stone, a pillar or a tree beside, or a roof overhead, at its closest moment. */
  pass(close: number, pan: number, above: boolean, leafy: boolean): void {
    const level = close * close * 1.1;
    if (leafy && !above) { this.burst({ from: 5200, to: 1500, seconds: 0.35, level: level * 0.4, q: 0.6, attack: 0.05, pan, hall: 0.3 }); this.bank.play('swish', { level: level * 0.6, rate: 1.05, pan }); return; }
    this.bank.play('swish', { level, rate: above ? 0.55 : 0.78, pan, hall: above ? 0.8 : 0.5 });
    this.burst({ from: above ? 420 : 900, to: 140, seconds: above ? 0.6 : 0.32, level: level * 0.55, q: 0.7, attack: 0.03, pan, hall: 0.5 });
  }

  overtake(level: number, pan: number, boosting: boolean): void {
    this.bank.play('swish', { level: level * 0.9, rate: 0.9, pan });
    if (boosting) this.bank.play('ignite', { level: level * 0.45, rate: 1.4, pan, hold: 0.5 });
    this.burst({ from: 1500, to: 300, seconds: 0.45, level: level * 0.3, q: 0.9, attack: 0.04, pan });
  }

  /** strength 0..1, distance in metres. Light first, sound at 343 m/s. */
  thunder(strength: number, distance: number, pan: number): void {
    const delay = Math.min(5, distance / 343), near = clamp(1.25 - distance / 1500) * (0.5 + 0.5 * strength);
    if (near > 0.45) {
      // The channel tears the air first: a dry crack of many small strokes, then the body.
      for (let i = 0; i < 7; i++) this.burst({ from: 5200 - i * 500, to: 700, seconds: 0.09 + i * 0.03, level: near * (0.7 - i * 0.07), q: 0.4, delay: delay + i * 0.045 + Math.random() * 0.03, pan: pan + (Math.random() - 0.5) * 0.3, hall: 0.6 });
      this.bank.play('thunder', { level: 1.15 * near, delay: delay + 0.05, pan: pan * 0.6, hall: 0.6 }); this.tone({ from: 62, to: 26, seconds: 2.2, level: near, delay, pan: pan * 0.3 });
    } else this.bank.play('thunder', { level: 0.5 + near, rate: 0.8, low: 900, delay, pan: pan * 0.7, attack: 0.25, hall: 0.7 });
    this.bank.play('thunder_far', { level: 0.45 + near * 0.5, rate: 0.9, low: 1500, delay: delay + 0.9 + Math.random(), pan: -pan * 0.5, attack: 0.6, hall: 0.6 });
  }

  // ---- Menu ---------------------------------------------------------------------------------------------------------

  private tick(level: number, hz: number): void { this.tone({ from: hz, to: hz * 0.985, seconds: 0.05, level, hall: 0.2, out: this.mixer.signs }); this.bank.play('wood', { level: level * 2.2, rate: 2.2, high: 900, hold: 0.05, hall: 0.05, out: this.mixer.signs }); }
  focus(): void { const now = this.mixer.ctx.currentTime; if (now - this.lastFocus < 0.045) return; this.lastFocus = now; this.tick(0.05, 880); }
  /** A slider or a choice moved; at is where it stands, 0..1. */
  slide(at: number): void { const now = this.mixer.ctx.currentTime; if (now - this.lastFocus < 0.045) return; this.lastFocus = now; this.tick(0.06, 620 + at * 560); }
  press(): void { this.chime('harp', this.conductor.tone(3), 0, 0.8, this.signs); this.chime('harp', this.conductor.tone(5), 0.05, 0.65, this.signs); }
  back(): void { this.chime('harp', this.conductor.tone(4), 0, 0.65, this.signs); this.chime('harp', this.conductor.tone(2), 0.05, 0.6, this.signs); }
  /** A star is won, a record falls. */
  star(delay: number): void { for (let i = 0; i < 3; i++) this.chime('glock', this.conductor.tone(3 + i), delay + i * 0.06, 0.7, this.signs); this.bank.play('chimes_up', { level: 0.5, delay, hold: 0.7, hall: 0.5, out: this.mixer.signs }); }
  pause(on: boolean): void { this.bank.play('scrape', { level: 0.18, rate: on ? 0.8 : 1.3, hold: 0.35, out: this.mixer.signs }); }
}
