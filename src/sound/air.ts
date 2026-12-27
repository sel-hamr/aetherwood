import { Vector3 } from 'three';
import type { Racer, Solids } from '../shared/types';
import type { Bank, Loop } from './bank';
import type { Conductor } from './conductor';
import type { Ear } from './ear';
import { calm, type Mixer } from './mixer';
import type { Strikes } from './strikes';

const RIVALS = 4, HEAR = 110, TURN = 1 / 30;

interface Hum { a: OscillatorNode; b: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode; jet: BiquadFilterNode; who: number; ahead: number; /** 1 in the open, less behind rock. */ clear: number; plugged: boolean }
/** One feeler towards the surroundings: distance now, the smallest since something came close, and when the last sound was made. */
interface Feeler { x: number; y: number; reach: number; distance: number; least: number; near: boolean; rest: number }

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));

/** The player's engine, wings and wind, and the engines of the riders nearby. */
export class Air {
  private readonly ctx: AudioContext;
  private readonly body: GainNode;
  private readonly slap: GainNode;
  private readonly engine: { a: OscillatorNode; b: OscillatorNode; sub: OscillatorNode; whine: OscillatorNode; beat: OscillatorNode; depth: GainNode; filter: BiquadFilterNode; whineGain: GainNode };
  private readonly wind: { filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode; hiss: BiquadFilterNode; hissGain: GainNode; deep: BiquadFilterNode; deepGain: GainNode };
  private readonly floor: { filter: BiquadFilterNode; gain: GainNode };
  private readonly walls: { filter: BiquadFilterNode; gain: GainNode }[];
  private readonly ring: { a: OscillatorNode; b: OscillatorNode; gain: GainNode; pan: StereoPannerNode };
  private readonly hums: Hum[];
  private readonly level: GainNode;
  private readonly roar: Loop; private readonly flutter: Loop; private readonly leaves: Loop; private readonly dive: Loop;
  private readonly to = new Vector3(); private readonly nose = new Vector3(); private readonly right = new Vector3(); private readonly up = new Vector3();
  private readonly last = new Vector3(); private readonly pull = new Vector3();
  private readonly near: { racer: Racer | null; distance: number }[] = Array.from({ length: RIVALS }, () => ({ racer: null, distance: Infinity }));
  private readonly feelers: Feeler[] = [[-1, 0, 80], [1, 0, 80], [0, 1, 80], [-0.7, 0.7, 70], [0.7, 0.7, 70]].map(([x, y, reach]) => ({ x, y, reach, distance: reach, least: reach, near: false, rest: 0 }));
  private turnOf = 0;
  /** Engine speed, boost flame, forward push and sideways load in g, all with inertia. */
  private spin = 0.3; private heat = 0; private push = 0; private load = 1;
  private who: Racer | null = null; private was = { boosting: false, braking: false, stunned: false, spin: 0, warded: 0 };
  private creakAt = 0; private clothAt = 0; private stutter = 1; private warnAt = 0;

  constructor(mixer: Mixer, private readonly bank: Bank, private readonly strikes: Strikes, private readonly conductor: Conductor, private readonly ear: Ear) {
    const ctx = this.ctx = mixer.ctx, noise = () => { const n = ctx.createBufferSource(); n.buffer = mixer.noise; n.loop = true; n.start(0, Math.random() * 2); return n; };
    const osc = (type: OscillatorType, hz: number) => { const o = ctx.createOscillator(); o.type = type; calm(o.frequency).value = hz; o.start(); return o; };
    const gain = (v: number) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filter = (type: BiquadFilterType, hz: number, q: number) => { const f = ctx.createBiquadFilter(); f.type = type; calm(f.frequency).value = hz; f.Q.value = q; return f; };
    const pan = (v = 0) => { const p = ctx.createStereoPanner(); calm(p.pan).value = v; return p; };
    this.level = gain(0); this.level.connect(mixer.flight);

    // Engine: two reeds a little out of tune, a deep octave and a turbine tone, all pulsed by the blades.
    this.body = gain(0); this.slap = gain(0);
    const tone = filter('lowpass', 500, 1.1), warm = ctx.createWaveShaper(), curve = new Float32Array(1025), pulse = gain(0.75), depth = gain(0.22);
    for (let i = 0; i < 1025; i++) curve[i] = Math.tanh((i / 512 - 1) * 2.2);
    warm.curve = curve;
    const a = osc('sawtooth', 70), b = osc('sawtooth', 70.7), sub = osc('sine', 35), whine = osc('triangle', 420), beat = osc('sine', 21), whineGain = gain(0.02);
    a.connect(gain(0.3)).connect(warm); b.connect(gain(0.3)).connect(warm); sub.connect(gain(0.24)).connect(warm);
    beat.connect(depth).connect(pulse.gain);
    warm.connect(tone).connect(pulse).connect(this.body); whine.connect(whineGain).connect(this.body);
    this.body.connect(this.level); this.body.connect(this.slap).connect(mixer.eventsHall);
    this.engine = { a, b, sub, whine, beat, depth, filter: tone, whineGain };

    this.wind = { filter: filter('bandpass', 500, 0.55), gain: gain(0), pan: pan(), hiss: filter('highpass', 3200, 0.4), hissGain: gain(0), deep: filter('lowpass', 120, 0.7), deepGain: gain(0) };
    noise().connect(this.wind.filter).connect(this.wind.gain).connect(this.wind.pan);
    noise().connect(this.wind.hiss).connect(this.wind.hissGain).connect(this.wind.pan);
    noise().connect(this.wind.deep).connect(this.wind.deepGain).connect(this.wind.pan);
    this.wind.pan.connect(this.level);
    this.floor = { filter: filter('bandpass', 260, 0.7), gain: gain(0) };
    noise().connect(this.floor.filter).connect(this.floor.gain).connect(this.level);
    // Wind thrown back by a wall comes from the side of the wall.
    this.walls = [-0.85, 0.85].map((side) => { const w = { filter: filter('bandpass', 900, 1.1), gain: gain(0) }; noise().connect(w.filter).connect(w.gain).connect(pan(side)).connect(this.level); return w; });

    this.ring = { a: osc('sine', 440), b: osc('triangle', 660), gain: gain(0), pan: pan() };
    this.ring.a.connect(this.ring.gain); this.ring.b.connect(gain(0.35)).connect(this.ring.gain); this.ring.gain.connect(this.ring.pan).connect(this.level);

    this.roar = bank.loop('roar', this.level); this.flutter = bank.loop('flutter', this.level, 'highpass', 200); this.leaves = bank.loop('leaves', this.level); this.dive = bank.loop('whistle', this.level, 'highpass', 400);

    this.hums = this.near.map(() => {
      const h: Hum = { a: osc('sawtooth', 80), b: osc('triangle', 160), filter: filter('lowpass', 900, 0.8), gain: gain(0), pan: pan(), jet: filter('bandpass', 900, 0.8), who: -1, ahead: 0, clear: 1, plugged: false };
      h.a.connect(gain(0.35)).connect(h.filter); h.b.connect(gain(0.3)).connect(h.filter); noise().connect(h.jet).connect(gain(0.55)).connect(h.filter);
      h.filter.connect(h.gain).connect(h.pan);
      return h;
    });
  }

  private glide(p: AudioParam, v: number, pace = 0.06): void { p.setTargetAtTime(v, this.ctx.currentTime, pace); }

  /** forest: how much of the surroundings are leaves, 0..1. */
  update(player: Racer | null, racers: Racer[], solids: Solids, ring: Vector3 | null, clock: number, dt: number, active: boolean, forest: number): void {
    this.glide(this.level.gain, active && player ? 1 : 0, 0.12); if (!active || !player) this.glide(this.slap.gain, 0);
    if (!active || !player || dt === 0) { for (const l of [this.roar, this.flutter, this.leaves, this.dive]) l.set(0); if (!player) this.who = null; return; }
    const now = this.ctx.currentTime, speed = player.velocity.length(), s = clamp(speed / 95, 0, 1.35), { was } = this;
    this.nose.set(0, 0, -1).applyQuaternion(player.orientation); this.right.set(1, 0, 0).applyQuaternion(player.orientation); this.up.set(0, 1, 0).applyQuaternion(player.orientation);
    if (this.who !== player) { this.who = player; this.last.copy(player.velocity); this.spin = 0.3; this.heat = 0; Object.assign(was, { boosting: false, braking: false, stunned: false, spin: 0, warded: 0 }); }
    // What the wings carry: change of velocity, plus the weight they always hold.
    this.pull.subVectors(player.velocity, this.last).multiplyScalar(1 / Math.max(dt, TURN)); this.last.copy(player.velocity);
    if (this.pull.lengthSq() < 160 * 160) {
      const along = this.pull.dot(this.nose);
      this.push += (along - this.push) * 0.25;
      this.load += (this.pull.addScaledVector(this.nose, -along).addScaledVector(this.up, 4).length() / 9.81 - this.load) * 0.3;
    }
    const slide = speed > 8 ? clamp(this.right.dot(player.velocity) / speed, -1, 1) : 0, strain = clamp((this.load - 1) / 4.5), iced = player.frozen > 0, stunned = player.stunned > 0 || iced;

    // Engine. It takes time to wind up and longer to fall; load pulls it down and makes it growl; a blow makes it cough.
    const effort = clamp(0.5 + this.push / 40 + strain * 0.4 + this.nose.y * 0.5 - (player.braking ? 0.5 : 0));
    const wanted = iced ? 0 : stunned ? 0.16 : speed < 12 ? 0.26 + player.rev * 0.85 : (0.4 + s * 0.5 + effort * 0.12 + (player.boosting ? 0.34 : 0)) * (player.braking ? 0.72 : 1);
    this.spin += (wanted - this.spin) * (wanted > this.spin ? (player.boosting || player.rev > 0.1 ? 0.17 : 0.075) : stunned ? 0.3 : 0.06);
    this.heat += ((player.boosting ? 1 : player.rev * 0.45) - this.heat) * (player.boosting ? 0.2 : 0.11);
    // An empty reserve splutters, a stunned engine misses beats.
    this.stutter = (player.boosting && player.charge < 0.16) || stunned ? (Math.random() < 0.34 ? 0.25 : 1) : 1;
    const e = this.engine, hz = (34 + this.spin * 60) * (1 - strain * 0.07), work = 0.35 + effort * 0.65;
    this.glide(e.a.frequency, hz); this.glide(e.b.frequency, hz * 1.009 + 0.4); this.glide(e.sub.frequency, hz * 0.5); this.glide(e.whine.frequency, 210 + this.spin * 640, 0.1); this.glide(e.beat.frequency, 9 + this.spin * 17);
    this.glide(e.depth.gain, 0.16 + strain * 0.22 + (player.braking ? 0.12 : 0));
    this.glide(e.filter.frequency, 190 + this.spin ** 2 * 560 + work * 260 + this.heat * 700 + strain * 380);
    this.glide(e.whineGain.gain, 0.008 + this.spin * 0.022 + this.heat * 0.022);
    this.glide(this.body.gain, (0.07 + this.spin * 0.075 + this.heat * 0.07 + strain * 0.03) * this.stutter, 0.035);
    this.roar.set(this.heat * 0.85 * this.stutter, 0.05, 0.82 + this.spin * 0.22, 1400 + this.heat * 5200);

    this.air(player, solids, clock, s, slide, strain, forest, now);
    this.wings(player, s, strain, now);
    this.others(player, racers, solids);

    // The next ring sings a note of the music, louder as it comes.
    const far = ring ? ring.distanceTo(player.position) : Infinity;
    if (ring && far < 170) {
      const midi = this.conductor.tone(3), note = 440 * 2 ** ((midi - (midi > 76 ? 12 : 0) - 69) / 12);
      this.glide(this.ring.a.frequency, note, 0.03); this.glide(this.ring.b.frequency, note * 1.498, 0.03); this.glide(this.ring.pan.pan, this.ear.side(ring));
    }
    this.glide(this.ring.gain.gain, far < 170 ? 0.045 * (1 - far / 170) ** 2 : 0, 0.05);

    // Changes of state.
    if (player.boosting && !was.boosting) this.strikes.boost(player.charge);
    if (!player.boosting && was.boosting) this.strikes.boostEnds(player.charge < 0.03);
    if (player.braking && !was.braking && s > 0.35) this.strikes.brake(s);
    if (player.spin > 0 && was.spin === 0) this.strikes.roll(player.spinSide);
    if (!stunned && was.stunned) this.strikes.recover();
    if (player.warded <= 0 && was.warded > 0) this.strikes.wardEnds(was.warded > 0.12);
    was.boosting = player.boosting; was.braking = player.braking; was.stunned = stunned; was.spin = player.spin; was.warded = player.warded;
  }

  /** A flare is on its way: pulses from its direction, faster the closer it is. */
  warn(threat: { at: Vector3; distance: number } | null): void {
    const now = this.ctx.currentTime;
    if (!threat || now < this.warnAt) return;
    const close = clamp(1 - threat.distance / 280);
    this.warnAt = now + 0.5 - close * 0.39;
    this.strikes.warn(close, this.ear.side(threat.at), this.ear.ahead(threat.at));
  }

  private air(player: Racer, solids: Solids, clock: number, s: number, slide: number, strain: number, forest: number, now: number): void {
    // Wind grows with the square of speed; slow swells keep it alive; flying sideways and braking tear it.
    const swell = 1 + 0.16 * Math.sin(clock * 0.83) + 0.11 * Math.sin(clock * 2.17 + 1.3), w = this.wind, torn = 1 + Math.abs(slide) * 1.6 + strain * 0.5 + (player.braking ? 0.9 : 0) + (player.spin > 0 ? 0.7 : 0), q = s * s;
    this.glide(w.gain.gain, Math.min(0.3, q * 0.085 * swell * torn)); this.glide(w.filter.frequency, 250 + s * 640 + (player.braking ? 300 : 0) + Math.abs(slide) * 700);
    this.glide(w.hissGain.gain, q * 0.02 * swell * torn); this.glide(w.deepGain.gain, q * 0.1 * (1 + strain + (player.braking ? 1.4 : 0))); this.glide(w.deep.frequency, 70 + s * 70);
    this.glide(w.pan.pan, clamp(player.turn * 0.25 + slide * 0.9, -0.7, 0.7), 0.1);
    this.dive.set(clamp((-this.nose.y - 0.18) * 1.6) * q * 0.4, 0.2, 0.9 + s * 0.35);

    const ground = solids.ground(player.position.x, player.position.z), low = clamp(1 - (player.position.y - ground) / 36), water = ground <= 0.5;
    this.glide(this.floor.gain.gain, low * low * q * (water ? 0.2 : 0.26)); this.glide(this.floor.filter.frequency, water ? 1500 + s * 1500 : 170 + s * 260);

    // Two feelers each turn: left and right always alternate with the three that look up.
    let leaf = low * 0.6, hug = 0;
    for (let k = 0; k < 2; k++) {
      const f = this.feelers[k === 0 ? this.turnOf % 2 : 2 + (this.turnOf % 3)];
      this.to.copy(this.right).multiplyScalar(f.x).addScaledVector(this.up, f.y).addScaledVector(this.nose, 0.12).normalize();
      const d = solids.cast(player.position, this.to, f.reach), before = f.distance;
      f.distance = d;
      if (!f.near && d < f.reach * 0.8 && before > d + 6) { f.near = true; f.least = d; }
      else if (f.near) {
        f.least = Math.min(f.least, d);
        // The closest moment has just passed.
        if (d > f.least + 3 || d >= f.reach) { f.near = false; if (now > f.rest && s > 0.3) { f.rest = now + 0.4; this.strikes.pass((1 - f.least / f.reach) * Math.min(1, s), f.x * 0.9, f.y > 0.5, forest > 0.5); } }
      }
    }
    this.turnOf++;
    for (const f of this.feelers) hug = Math.max(hug, 1 - f.distance / f.reach);
    this.walls.forEach((wall, i) => {
      const c = clamp(1 - this.feelers[i].distance / 70);
      leaf = Math.max(leaf, c);
      this.glide(wall.gain.gain, c * c * q * 0.34 * (1 - forest * 0.6), 0.05); this.glide(wall.filter.frequency, 620 + s * 500 + c * 700);
    });
    this.glide(this.slap.gain, 0.05 + 0.6 * hug);
    this.leaves.set(water ? 0 : forest * leaf * s * 0.5, 0.06, 0.8 + s * 0.4);
  }

  /** Wood and feathers under load, and the cloak in the wind. */
  private wings(player: Racer, s: number, strain: number, now: number): void {
    this.flutter.set((strain * strain * 0.42 + (player.braking ? 0.32 : 0) + (player.spin > 0 ? 0.4 : 0)) * Math.min(1, s), 0.05, 0.9 + s * 0.4);
    if (strain > 0.22 && now > this.creakAt) { this.creakAt = now + 0.45 + Math.random() * 1.5 * (1.3 - strain); this.bank.play('creak', { level: 0.12 + strain * 0.42, rate: 0.75 + Math.random() * 0.5, pan: clamp(player.turn, -1, 1) * 0.35, hall: 0.12, out: this.level }); }
    if (s > 0.5 && now > this.clothAt) { this.clothAt = now + 0.7 + Math.random() * 3.2 / (0.4 + s); this.bank.play(Math.random() < 0.6 ? 'cloth' : 'flap', { level: 0.05 + 0.1 * s * (0.5 + strain), rate: 1 + Math.random() * 0.4, pan: Math.random() * 0.4 - 0.2, hall: 0.05, out: this.level }); }
  }

  private others(player: Racer, racers: Racer[], solids: Solids): void {
    for (const n of this.near) { n.racer = null; n.distance = Infinity; }
    for (const r of racers) {
      if (r === player) continue;
      const d = r.position.distanceTo(player.position);
      if (d > HEAR) continue;
      for (let i = 0; i < RIVALS; i++) if (d < this.near[i].distance) {
        const last = this.near[RIVALS - 1];
        for (let k = RIVALS - 1; k > i; k--) this.near[k] = this.near[k - 1];
        last.racer = r; last.distance = d; this.near[i] = last;
        break;
      }
    }
    // A voice keeps its rider while that rider stays near, so that engines never swap in mid-air.
    for (const h of this.hums) if (!this.near.some((n) => n.racer?.id === h.who)) {
      if (h.who === -1) { if (h.plugged) { h.plugged = false; h.pan.disconnect(); } } else { h.who = -1; this.glide(h.gain.gain, 0, 0.01); }
    }
    this.near.forEach((n, i) => {
      const r = n.racer;
      if (!r) return;
      let h = this.hums.find((x) => x.who === r.id);
      if (!h) { h = this.hums.find((x) => x.who === -1)!; h.who = r.id; h.ahead = 0; h.clear = 1; if (!h.plugged) { h.plugged = true; h.pan.connect(this.level); } }
      const d = Math.max(3, n.distance), rel = this.to.subVectors(r.position, player.position), v = r.velocity.length();
      const closing = -((r.velocity.x - player.velocity.x) * rel.x + (r.velocity.y - player.velocity.y) * rel.y + (r.velocity.z - player.velocity.z) * rel.z) / d;
      const doppler = 343 / (343 - clamp(closing, -90, 90)), ahead = rel.dot(this.nose) > 0 ? 1 : -1;
      // One look at one rider each turn is enough to know who is behind rock.
      if (this.turnOf % RIVALS === i) h.clear = d < 12 || solids.cast(player.position, rel.multiplyScalar(1 / d), d - 4) >= d - 4.01 ? 1 : 0.3;
      const pan = this.ear.side(r.position), near = 1 / (1 + (d / 15) ** 2), hz = (r.rev > 0.05 && v < 12 ? 46 + r.rev * 60 : 46 + v * 0.62) * doppler + (r.id % 5) * 4, open = h.clear * (this.ear.ahead(r.position) < 0 ? 0.62 : 1);
      this.glide(h.a.frequency, hz); this.glide(h.b.frequency, hz * 2.01); this.glide(h.filter.frequency, (320 + 3000 * near + (r.boosting ? 900 : 0)) * open, 0.09); this.glide(h.jet.frequency, 700 * doppler + (r.boosting ? 500 : 0));
      this.glide(h.gain.gain, near * (r.boosting ? 0.42 : 0.27) * (0.4 + 0.6 * h.clear) * (r.out ? 0.6 : 1)); this.glide(h.pan.pan, pan, 0.05);
      // The moment one rider passes the other.
      if (h.ahead !== 0 && ahead !== h.ahead && d < 24) this.strikes.overtake(Math.min(1, 0.35 + Math.abs(v - player.velocity.length()) / 35) * (1 - d / 28), pan, r.boosting);
      h.ahead = ahead;
    });
  }
}
