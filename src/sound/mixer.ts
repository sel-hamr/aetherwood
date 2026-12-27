/** Lets a parameter move once per block of 128 samples. Filters, pitch and pan sound the same and cost a fraction. */
export const calm = <T extends AudioParam>(p: T): T => { p.automationRate = 'k-rate'; return p; };

/** The rooms of the course. Each region has its own echo; the music keeps its concert hall. */
export type Room = 'forest' | 'canyon' | 'sea' | 'glade' | 'cavern' | 'passage';

interface RoomShape { seconds: number; decay: number; /** 0 dark, 1 bright. */ air: number; level: number; /** Early reflections: seconds and strength. */ echoes: [number, number][] }
const ROOMS: Record<Room, RoomShape> = {
  // Trunks scatter the sound: many weak reflections, hardly any tail.
  forest: { seconds: 1.3, decay: 6.5, air: 0.5, level: 0.62, echoes: [[0.021, 0.5], [0.034, 0.44], [0.047, 0.4], [0.071, 0.34], [0.093, 0.26], [0.128, 0.2]] },
  // Basalt walls 60 m away on both sides: hard slaps that come back again and again.
  canyon: { seconds: 2.2, decay: 3.2, air: 0.75, level: 1, echoes: [[0.058, 1.2], [0.117, 1.0], [0.181, 0.95], [0.236, 0.7], [0.352, 0.62], [0.474, 0.45], [0.71, 0.26]] },
  sea: { seconds: 0.9, decay: 8, air: 0.35, level: 0.34, echoes: [[0.012, 0.5]] },
  glade: { seconds: 2.6, decay: 2.6, air: 0.95, level: 0.95, echoes: [[0.041, 0.4], [0.083, 0.35], [0.149, 0.3]] },
  cavern: { seconds: 2.4, decay: 2.8, air: 0.12, level: 1, echoes: [[0.033, 0.8], [0.079, 0.7], [0.168, 0.55]] },
  // The inside of a gate: a tube without a place, evenly spaced and glaring.
  passage: { seconds: 1.8, decay: 2.2, air: 1, level: 1.5, echoes: [[0.017, 0.9], [0.034, 0.85], [0.051, 0.8], [0.068, 0.7], [0.085, 0.6], [0.102, 0.5]] },
};

/** Something that sounds or is planned, on a bus that can be silenced. */
interface Voice { gain: AudioParam; source: AudioScheduledSourceNode; at: number }

/**
 * Audio graph. Music and effects have their own volume. Effects are split into flight (own engine and wind), place (the land) and events;
 * important events push the others down for a moment. The last stage cannot clip.
 */
export class Mixer {
  /** A little more latency than the least possible: the graph never runs dry when the machine is busy with the picture. */
  readonly ctx = new AudioContext({ latencyHint: 0.03 });
  readonly music = this.ctx.createGain();
  readonly flight = this.ctx.createGain();
  readonly place = this.ctx.createGain();
  readonly events = this.ctx.createGain();
  /** The great abilities. Nothing on this bus outlives a pause or the end of a race: see release. */
  readonly magic = this.ctx.createGain();
  /** The same, right at the ear: inside the ice, inside the gate. Neither ice nor distance dulls it. */
  readonly close = this.ctx.createGain();
  /** Never pushed down: menu, warnings. */
  readonly signs = this.ctx.createGain();
  /** Reverb inputs, one per bus, so that a silent bus has no tail. */
  readonly musicHall = this.ctx.createGain();
  readonly eventsHall = this.ctx.createGain();
  /** Three seconds of stereo noise shared by every wind, wave and burst. */
  readonly noise: AudioBuffer;
  private readonly held = new Map<AudioNode, Set<Voice>>([[this.magic, new Set()], [this.close, new Set()]]);
  private readonly master = this.ctx.createGain();
  private readonly veil = this.ctx.createBiquadFilter();
  private readonly shade = this.ctx.createBiquadFilter();
  /** The wall of ice between the rider and the world. */
  private readonly shell = this.ctx.createBiquadFilter();
  private readonly wall = this.ctx.createGain();
  private readonly echoShell = this.ctx.createBiquadFilter();
  private readonly musicLevel = this.ctx.createGain();
  private readonly effectsLevel = this.ctx.createGain();
  private readonly musicWet = this.ctx.createGain();
  private readonly effectsWet = this.ctx.createGain();
  private readonly rooms = {} as Record<Room, { send: GainNode; echo: ConvolverNode; out: GainNode; idle: number; plugged: boolean }>;
  private readonly yielding: { gain: AudioParam; share: number }[];
  private room: Room = 'forest';
  private paused = false;
  private iced = 0;
  private low = 0;
  private lowUntil = 0;

  constructor() {
    const { ctx } = this;
    this.noise = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = this.noise.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }

    const hall = ctx.createConvolver(), wet = ctx.createGain();
    hall.normalize = false; hall.buffer = this.echo({ seconds: 2.1, decay: 3.4, air: 0.55, level: 1, echoes: [[0.011, 0.7], [0.019, 0.6], [0.028, 0.5], [0.036, 0.42], [0.053, 0.3]] });
    wet.gain.value = 0.9;
    for (const f of [this.veil, this.shade, this.shell, this.echoShell]) { f.type = 'lowpass'; calm(f.frequency).value = 20000; f.Q.value = 0.3; }
    const musicDuck = ctx.createGain(), flightDuck = ctx.createGain(), placeDuck = ctx.createGain();
    this.yielding = [{ gain: musicDuck.gain, share: 0.75 }, { gain: flightDuck.gain, share: 1 }, { gain: placeDuck.gain, share: 1 }];
    // The voices that never stop stand back, so that events have room above them.
    this.flight.gain.value = 0.78; this.place.gain.value = 1.45; this.music.gain.value = this.musicHall.gain.value = 0.86;
    this.music.connect(this.veil).connect(musicDuck).connect(this.musicLevel);
    this.shell.connect(this.wall).connect(this.effectsLevel);
    this.flight.connect(flightDuck).connect(this.shell);
    this.place.connect(this.shade).connect(placeDuck).connect(this.shell);
    this.events.connect(this.shell); this.magic.connect(this.shell); this.close.connect(this.effectsLevel); this.signs.connect(this.effectsLevel);
    this.musicHall.connect(this.musicWet).connect(hall).connect(wet).connect(this.master);
    this.eventsHall.connect(this.echoShell).connect(this.effectsWet);
    for (const name of Object.keys(ROOMS) as Room[]) {
      const send = ctx.createGain(), echo = ctx.createConvolver(), out = ctx.createGain();
      send.gain.value = 0; echo.normalize = false; echo.buffer = this.echo(ROOMS[name]); out.gain.value = ROOMS[name].level;
      send.connect(echo).connect(out);
      this.rooms[name] = { send, echo, out, idle: 0, plugged: false };
    }
    this.enter('forest', 0.01);

    // Quiet passages stay untouched. Above -9 dB the sum is held; the wave shaper only catches what the first milliseconds let through.
    const limit = ctx.createDynamicsCompressor(), guard = ctx.createWaveShaper(), curve = new Float32Array(4097);
    limit.threshold.value = -9; limit.knee.value = 6; limit.ratio.value = 12; limit.attack.value = 0.002; limit.release.value = 0.14;
    // Straight up to 0.72, then bends over and never passes 0.89 (-1 dB).
    for (let i = 0; i < curve.length; i++) { const x = i / 2048 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.72 ? a : 0.72 + 0.17 * Math.tanh((a - 0.72) / 0.17)); }
    guard.curve = curve;
    this.musicLevel.connect(this.master); this.effectsLevel.connect(this.master);
    this.master.connect(limit).connect(guard).connect(ctx.destination);
  }

  setVolume(master: number, music: number, effects: number): void {
    const now = this.ctx.currentTime, curve = (v: number) => v ** 1.7;
    this.master.gain.setTargetAtTime(curve(master), now, 0.03);
    for (const p of [this.musicLevel.gain, this.musicWet.gain]) p.setTargetAtTime(curve(music), now, 0.03);
    for (const p of [this.effectsLevel.gain, this.effectsWet.gain]) p.setTargetAtTime(curve(effects), now, 0.03);
  }

  /** Makes room for something important: everything that yields falls by so many decibels, holds, and comes back softly. */
  duck(decibels: number, hold: number, delay = 0): void {
    const now = this.ctx.currentTime + delay;
    if (now < this.lowUntil && decibels < this.low) return;
    this.low = decibels; this.lowUntil = now + hold;
    for (const { gain, share } of this.yielding) {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(10 ** ((-decibels * share) / 20), now, 0.018);
      gain.setTargetAtTime(1, now + hold, 0.32);
    }
  }

  /** Pushes music and land behind a curtain, for the pause page. */
  dim(on: boolean): void {
    const now = this.ctx.currentTime, pace = on ? 0.12 : 0.3;
    this.paused = on;
    this.shade.frequency.setTargetAtTime(on ? 700 : 20000, now, pace);
    this.curtain(pace);
  }

  /** The curtain in front of the music, for whichever reason. */
  private curtain(pace: number): void {
    const now = this.ctx.currentTime, { paused, iced } = this;
    this.veil.frequency.setTargetAtTime(paused ? 520 : iced ? 480 : 20000, now, pace);
    this.music.gain.setTargetAtTime(paused ? 0.4 : iced ? 0.62 : 0.86, now, pace); this.musicHall.gain.setTargetAtTime(paused ? 0.15 : iced ? 0.2 : 0.86, now, pace);
  }

  /** 1 while the listener is caught in ice: everything outside is dull and far, and only `close` stays clear. */
  freeze(iced: 0 | 1, pace: number): void {
    if (iced === this.iced) return;
    this.iced = iced;
    const now = this.ctx.currentTime;
    for (const { frequency } of [this.shell, this.echoShell]) { frequency.cancelScheduledValues(now); frequency.setTargetAtTime(iced ? 330 : 20000, now, pace); }
    this.wall.gain.setTargetAtTime(iced ? 0.5 : 1, now, pace);
    this.curtain(pace);
  }

  /** The ears close for a moment and open again. */
  blink(hz: number, hold: number, back: number, delay: number): void {
    if (this.iced) return;
    const now = this.ctx.currentTime + delay;
    this.shell.frequency.cancelScheduledValues(now); this.shell.frequency.setTargetAtTime(hz, now, 0.008); this.shell.frequency.setTargetAtTime(20000, now + hold, back);
  }

  /** Whatever plays into this node is released together with the bus. */
  share(node: AudioNode, bus: AudioNode): void { this.held.set(node, this.held.get(bus)!); }

  /** Remembers a voice for release. Buses that cannot be silenced ignore it. Returns what to call when it has ended. */
  keep(bus: AudioNode, gain: AudioParam, source: AudioScheduledSourceNode, at: number): () => void {
    const set = this.held.get(bus), voice = { gain, source, at };
    set?.add(voice);
    return () => { set?.delete(voice); };
  }

  /** Fades out all that sounds on a bus, and takes back what is planned. */
  release(bus: AudioNode, seconds: number): void {
    const now = this.ctx.currentTime;
    for (const { gain, source, at } of this.held.get(bus) ?? []) {
      if (at > now) { source.stop(); continue; }
      if ('cancelAndHoldAtTime' in gain) gain.cancelAndHoldAtTime(now); else (gain as AudioParam).cancelScheduledValues(now);
      gain.setTargetAtTime(0, now, seconds / 5); source.stop(now + seconds);
    }
  }

  /** Moves the effects into the echo of another room. The old tail rings out, then its convolver is unplugged and costs nothing. */
  enter(room: Room, pace = 0.9): void {
    const now = this.ctx.currentTime;
    this.rooms[this.room].send.gain.setTargetAtTime(0, now, pace);
    this.rooms[this.room].idle = now + pace * 5 + 4;
    this.room = room;
    const r = this.rooms[room];
    if (!r.plugged) { r.plugged = true; this.effectsWet.connect(r.send); r.out.connect(this.master); }
    r.send.gain.setTargetAtTime(1, now, pace);
  }

  /** Another room for a moment, then back to where the listener was. */
  visit(room: Room, seconds: number): void {
    const now = this.ctx.currentTime, there = this.rooms[room], here = this.rooms[this.room];
    if (!there.plugged) { there.plugged = true; this.effectsWet.connect(there.send); there.out.connect(this.master); }
    there.idle = now + seconds + 4;
    for (const [gain, on] of [[there.send.gain, 1], [here.send.gain, 0.1]] as const) { gain.cancelScheduledValues(now); gain.setTargetAtTime(on, now, 0.015); gain.setTargetAtTime(here.send.gain === gain ? 1 : 0, now + seconds, 0.12); }
  }

  /** Housekeeping, a few times a second. */
  tidy(): void {
    const now = this.ctx.currentTime;
    for (const name in this.rooms) {
      const r = this.rooms[name as Room];
      if (r.plugged && name !== this.room && now > r.idle) { r.plugged = false; this.effectsWet.disconnect(r.send); r.out.disconnect(); }
    }
  }

  /** Impulse response: early reflections, then a tail that loses its treble first. */
  private echo({ seconds, decay, air, echoes }: RoomShape): AudioBuffer {
    const rate = this.ctx.sampleRate, n = Math.floor(rate * seconds), out = this.ctx.createBuffer(2, n, rate);
    for (let c = 0; c < 2; c++) {
      const d = out.getChannelData(c);
      let low = 0, sum = 0;
      for (let i = 0; i < n; i++) {
        const t = i / rate, keep = Math.min(0.97, 0.75 - air * 0.6 + t * 0.42 * (1.4 - air * 0.6));
        low = low * keep + (Math.random() * 2 - 1) * (1 - keep);
        d[i] = low * Math.exp(-decay * t) * Math.min(1, t / 0.018) / Math.sqrt((1 - keep) / (1 + keep));
      }
      // Each reflection is a short smear, not a click, and reaches the two ears at different times.
      echoes.forEach(([at, strength], k) => {
        const from = Math.floor(rate * at * (1 + 0.06 * (c ? 1 : -1) * ((k % 2) * 2 - 1))), wide = Math.floor(rate * (0.0012 + at * 0.012));
        let s = 0;
        const dull = 0.3 + (1 - air) * 0.45 + Math.min(0.2, at * 0.3), g = (strength * 9) / Math.sqrt(wide) / Math.sqrt((1 - dull) / (1 + dull));
        for (let i = 0; i < wide * 2 && from + i < n; i++) { s = s * dull + (Math.random() * 2 - 1) * (1 - dull); d[from + i] += s * g * Math.exp((-2.5 * i) / wide); }
      });
      const fade = Math.floor(rate * 0.05);
      for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
      for (let i = 0; i < n; i++) sum += d[i] * d[i];
      const scale = 0.55 / Math.sqrt(sum / 1.4);
      for (let i = 0; i < n; i++) d[i] *= scale;
    }
    return out;
  }
}
