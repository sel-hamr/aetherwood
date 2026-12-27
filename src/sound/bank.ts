import { calm, type Mixer } from './mixer';

interface Take { at: number; size: number; pitch?: number; loop?: number; end?: number; gain?: number; buffer?: AudioBuffer }
export type Bed = 'birds' | 'insects' | 'leaves' | 'surf' | 'sea' | 'rain' | 'timber' | 'lava' | 'embers' | 'storm' | 'whistle' | 'sand' | 'roar' | 'flutter' | 'hum'
  | 'arcs' | 'turbine' | 'buzz' | 'sparks' | 'gale' | 'howl' | 'sleet' | 'quake';
export type Shot = 'wren' | 'gull' | 'thunder' | 'thunder_far' | 'stone' | 'grit' | 'glass' | 'wood' | 'thump' | 'splinter' | 'body' | 'cloth' | 'flap' | 'creak' | 'swish'
  | 'ignite' | 'flare' | 'gong' | 'scrape' | 'anvil' | 'brass' | 'chimes_down' | 'chimes_up' | 'growl'
  | 'zap' | 'discharge' | 'charge' | 'bolt' | 'roll' | 'inhale' | 'tube' | 'ice' | 'ice_groan' | 'freeze' | 'ice_burst';
export type Tuned = 'bell' | 'glassy' | 'choir';

export interface Cue {
  level: number; pan?: number;
  /** Playback speed: below 1 deeper and larger. */
  rate?: number;
  delay?: number;
  /** Share that goes to the room. */
  hall?: number;
  /** Cuts the treble above, for distance and walls. */
  low?: number;
  /** Cuts the bass below. */
  high?: number;
  /** Starts later inside the recording, in seconds. */
  skip?: number;
  /** Fades out after so many seconds. */
  hold?: number;
  attack?: number;
  out?: AudioNode;
  /** Exactly at the given speed, without the small difference from one time to the next. */
  exact?: boolean;
  /** Too important to be left out when everything sounds at once. */
  key?: boolean;
}

/** A looped recording. Silent beds are unplugged, so they cost nothing. */
export class Loop {
  readonly gain: GainNode;
  readonly filter: BiquadFilterNode;
  private source: AudioBufferSourceNode | null = null;
  private quiet = 0;
  private rate = 1;

  constructor(private readonly ctx: AudioContext, private readonly bank: Bank, private readonly name: Bed, private readonly out: AudioNode, type: BiquadFilterType, hz: number) {
    this.gain = ctx.createGain(); this.gain.gain.value = 0;
    this.filter = ctx.createBiquadFilter(); this.filter.type = type; calm(this.filter.frequency).value = hz; this.filter.Q.value = 0.5;
    this.filter.connect(this.gain);
  }

  set(level: number, pace = 0.1, rate = 1, hz?: number): void {
    const now = this.ctx.currentTime;
    if (level > 0.002) {
      this.quiet = now + pace * 6 + 0.3;
      if (!this.source && !this.start()) return;
    } else if (this.source && now > this.quiet) { this.source.stop(); this.source.disconnect(); this.gain.disconnect(); this.source = null; return; }
    if (!this.source) return;
    this.gain.gain.setTargetAtTime(level > 0.002 ? level : 0, now, pace);
    if (Math.abs(rate - this.rate) > 0.002) { this.rate = rate; this.source.playbackRate.setTargetAtTime(rate, now, pace); }
    if (hz) this.filter.frequency.setTargetAtTime(hz, now, pace);
  }

  private start(): boolean {
    const t = this.bank.take(this.name);
    if (!t?.buffer) return false;
    const s = this.source = this.ctx.createBufferSource();
    s.buffer = t.buffer; s.loop = true; s.loopStart = t.loop ?? 0; s.loopEnd = t.end ?? t.buffer.duration; s.playbackRate.value = this.rate;
    s.connect(this.filter); this.gain.connect(this.out);
    s.start(this.ctx.currentTime, Math.random() * (s.loopEnd - s.loopStart));
    return true;
  }
}

const MOST = 40, KEYS = 12;

/** Recorded sounds of nature, wood, stone, glass, cloth and fire. */
export class Bank {
  private readonly index: Partial<Record<Bed | Shot | Tuned, Take[]>> = {};
  private readonly last = new Map<string, number>();
  private sounding = 0;

  /** Never fails: without the recordings the game plays on with the computed sounds. */
  readonly ready: Promise<void>;

  constructor(private readonly mixer: Mixer) {
    this.ready = Promise.all(['effects', 'abilities'].map((name) => fetchPack<Take>(mixer.ctx, name).then((index) => { Object.assign(this.index, index); }, (error: unknown) => console.error(`The sounds of ${name} could not be loaded.`, error)))).then(() => {});
  }

  takes(name: Tuned): (Take & { pitch: number })[] { return (this.index[name] ?? []) as (Take & { pitch: number })[]; }

  loop(name: Bed, out: AudioNode, type: BiquadFilterType = 'lowpass', hz = 20000): Loop { return new Loop(this.mixer.ctx, this, name, out, type, hz); }

  /** Another take each time. */
  take(name: Bed | Shot | Tuned, pitch?: number): Take | null {
    const list = this.index[name];
    if (!list?.length) return null;
    if (pitch !== undefined) return list.reduce((a, b) => (Math.abs(b.pitch! - pitch) < Math.abs(a.pitch! - pitch) ? b : a));
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === this.last.get(name)) i = (i + 1) % list.length;
    this.last.set(name, i);
    return list[i];
  }

  play(name: Shot | Bed, c: Cue): void { const t = this.take(name); if (t) this.sound(t, (c.rate ?? 1) * (c.exact ? 1 : 0.96 + Math.random() * 0.08), c); }

  /** A tone at a MIDI pitch. Voices with a loop hold as long as wanted. */
  tone(name: Tuned, pitch: number, c: Cue): void { const t = this.take(name, pitch); if (t) this.sound(t, 2 ** ((pitch - t.pitch!) / 12), c); }

  private sound(t: Take, rate: number, c: Cue): void {
    const { ctx } = this.mixer;
    if (!t.buffer || c.level < 0.004 || this.sounding >= MOST + (c.key ? KEYS : 0)) return;
    const at = ctx.currentTime + (c.delay ?? 0), source = ctx.createBufferSource(), gain = ctx.createGain(), place = ctx.createStereoPanner(), top = c.level * (t.gain ?? 1), attack = c.attack ?? 0;
    source.buffer = t.buffer; source.playbackRate.value = rate;
    let node: AudioNode = source, filter: BiquadFilterNode | null = null;
    for (const [type, hz] of [['lowpass', c.low], ['highpass', c.high]] as const) if (hz) { filter = ctx.createBiquadFilter(); filter.type = type; calm(filter.frequency).value = hz; filter.Q.value = 0.4; node.connect(filter); node = filter; }
    if (attack > 0) { gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(top, at + attack); } else gain.gain.setValueAtTime(top, at);
    let end = at + (t.buffer.duration - (c.skip ?? 0)) / rate;
    if (c.hold !== undefined && (t.end !== undefined || at + c.hold < end)) {
      const fade = Math.min(0.35, c.hold * 0.3);
      if (t.end !== undefined) { source.loop = true; source.loopStart = t.loop ?? 0; source.loopEnd = t.end; }
      gain.gain.setTargetAtTime(0, at + Math.max(attack, c.hold), fade); end = at + c.hold + fade * 7;
    }
    calm(place.pan).value = Math.max(-1, Math.min(1, c.pan ?? 0));
    const out = c.out ?? this.mixer.events, gone = this.mixer.keep(out, gain.gain, source, at);
    node.connect(gain).connect(place).connect(out);
    let send: GainNode | null = null;
    if (c.hall !== 0) { send = ctx.createGain(); send.gain.value = c.hall ?? 0.3; place.connect(send).connect(this.mixer.eventsHall); }
    source.start(at, c.skip ?? 0); source.stop(end);
    this.sounding++;
    source.onended = () => { gone(); this.sounding--; source.disconnect(); gain.disconnect(); place.disconnect(); send?.disconnect(); };
  }
}

/** Reads public/sound/<name>.json and .pack, and decodes a few pieces at a time so that decoding never competes with the first frames of the title. */
export async function fetchPack<T extends { at: number; size: number; buffer?: AudioBuffer }>(ctx: AudioContext, name: string): Promise<Record<string, T[]>> {
  const get = async (file: string) => { const r = await fetch(`${import.meta.env.BASE_URL}sound/${file}`); if (r.status !== 200) throw new Error(`${file}: ${r.status}`); return r; };
  const [index, pack] = await Promise.all([get(`${name}.json`).then((r) => r.json() as Promise<Record<string, T[]>>), get(`${name}.pack`).then((r) => r.arrayBuffer())]);
  const all = Object.values(index).flat();
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < all.length) { const s = all[next++]; s.buffer = await ctx.decodeAudioData(pack.slice(s.at, s.at + s.size)); } }));
  return index;
}
