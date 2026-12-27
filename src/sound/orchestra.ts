import { type Bank, fetchPack } from './bank';
import { calm, type Mixer } from './mixer';

interface Sample { pitch: number; at: number; size: number; loop?: number; end?: number; gain?: number; buffer?: AudioBuffer }

/** Seat of each instrument: left to right, level, share of hall, attack and release in seconds. */
const SEATS = {
  violins: [-0.35, 0.95, 0.5, 0.07, 0.16], violas: [0.12, 0.85, 0.5, 0.08, 0.18], cellos: [0.38, 0.95, 0.45, 0.06, 0.16], basses: [0.5, 0.95, 0.35, 0.05, 0.14],
  tremolo: [-0.3, 0.75, 0.6, 0.12, 0.25], horns: [-0.22, 0.95, 0.7, 0.035, 0.14], trombones: [0.3, 0.75, 0.6, 0.02, 0.1],
  flute: [-0.1, 0.9, 0.65, 0.03, 0.12], oboe: [0.1, 0.8, 0.6, 0.02, 0.1], clarinet: [0.05, 0.85, 0.6, 0.03, 0.12],
  violins_short: [-0.4, 0.62, 0.4, 0, 0.1], violas_short: [0.1, 0.62, 0.4, 0, 0.1], cellos_short: [0.36, 0.72, 0.35, 0, 0.12], basses_short: [0.48, 0.82, 0.3, 0, 0.12],
  harp: [-0.5, 0.85, 0.55, 0, 0.5], glock: [0.25, 0.42, 0.7, 0, 0.6],
  timpani: [0.18, 0.75, 0.5, 0, 0.6], timpani_soft: [0.18, 0.8, 0.55, 0, 0.6], timpani_roll: [0.18, 0.8, 0.5, 0.3, 0.3],
  bass_drum: [0, 0.8, 0.35, 0, 0.8], bass_drum_soft: [0, 0.9, 0.4, 0, 0.8], tenor: [-0.2, 0.55, 0.4, 0, 0.4], tenor_soft: [0.22, 0.75, 0.45, 0, 0.4],
  mallet_drum: [0.08, 0.62, 0.4, 0, 0.5], cymbal_swell: [-0.1, 0.8, 0.5, 0, 0.3], cymbal: [-0.1, 0.75, 0.5, 0, 1], cymbal_soft: [0.15, 0.8, 0.5, 0, 1], triangle: [0.4, 0.8, 0.6, 0, 0.8],
  choir: [0, 1.05, 0.8, 0.22, 0.3],
} as const;
export type Voice = keyof typeof SEATS;

/** Plays the recorded orchestra. Until the samples have arrived it stays silent. */
export class Orchestra {
  ready = false;
  private index: Partial<Record<Voice, Sample[]>> = {};
  private readonly seats = {} as Record<Voice, GainNode>;
  private turn = 0;
  /** Held notes of the music, so that a scene can end. */
  private readonly held = new Set<{ gain: AudioParam; source: AudioBufferSourceNode; at: number }>();

  constructor(private readonly mixer: Mixer, bank: Bank) {
    const { ctx } = mixer;
    for (const [name, [pan, level, hall]] of Object.entries(SEATS)) {
      const input = ctx.createGain(), place = ctx.createStereoPanner(), send = ctx.createGain();
      input.gain.value = level; calm(place.pan).value = pan; send.gain.value = hall;
      input.connect(place); place.connect(mixer.music); place.connect(send).connect(mixer.musicHall);
      this.seats[name as Voice] = input;
    }
    void this.load(bank).catch((error: unknown) => console.error('The orchestra could not be loaded.', error));
  }

  private async load(bank: Bank): Promise<void> {
    const index: Partial<Record<Voice, Sample[]>> = await fetchPack<Sample>(this.mixer.ctx, 'orchestra');
    await bank.ready;
    index.choir = bank.takes('choir');
    this.index = index;
    this.ready = true;
  }

  /** The recorded note closest to a pitch. Repeated notes take turns between takes. */
  private pick(voice: Voice, pitch: number): Sample | null {
    const list = this.index[voice];
    if (!list) return null;
    let best: Sample | null = null, distance = Infinity;
    const start = ++this.turn % list.length;
    for (let i = 0; i < list.length; i++) {
      const s = list[(start + i) % list.length], d = Math.abs(s.pitch - pitch);
      if (d < distance - 0.6) { best = s; distance = d; }
    }
    return best;
  }

  /**
   * pitch is a MIDI note, seconds the written length, level 0..1. Drums without pitch ignore the note.
   * out sends the note somewhere else than the music bus, for effects that use the orchestra.
   */
  play(voice: Voice, pitch: number, when: number, seconds: number, level: number, out?: AudioNode): void {
    const s = this.pick(voice, pitch), { ctx } = this.mixer;
    if (!s?.buffer || level <= 0.01) return;
    const [, , , attack, release] = SEATS[voice], source = ctx.createBufferSource(), gain = ctx.createGain(), g = gain.gain;
    source.buffer = s.buffer;
    if (s.pitch > 0 && pitch > 0) source.playbackRate.value = 2 ** ((pitch - s.pitch) / 12);
    const at = Math.max(ctx.currentTime, when), top = level * (s.gain ?? 1), end = at + Math.max(seconds, attack + 0.03);
    if (s.loop !== undefined && s.end !== undefined) { source.loop = true; source.loopStart = s.loop; source.loopEnd = s.end; }
    if (attack > 0) { g.setValueAtTime(0, at); g.linearRampToValueAtTime(top, at + attack); } else g.setValueAtTime(top, at);
    g.setTargetAtTime(0, end, release);
    source.connect(gain).connect(out ?? this.seats[voice]);
    source.start(at); source.stop(end + release * 6);
    const note = { gain: g, source, at }, gone = out && this.mixer.keep(out, g, source, at);
    if (!out) this.held.add(note);
    source.onended = () => { gain.disconnect(); this.held.delete(note); gone?.(); };
  }

  /** Lets everything that sounds or is already written fade out. */
  hush(seconds: number): void {
    const now = this.mixer.ctx.currentTime;
    for (const { gain, source, at } of this.held) {
      if (at > now) { source.stop(); continue; }
      // Not every browser can hold a value in the middle of a ramp; there the notes simply end by themselves.
      if (!('cancelAndHoldAtTime' in gain)) return;
      gain.cancelAndHoldAtTime(now); gain.setTargetAtTime(0, now, seconds / 4); source.stop(now + seconds * 1.6);
    }
    this.held.clear();
  }
}
