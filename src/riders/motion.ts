import { type AnimationAction, type AnimationClip, type AnimationMixer, AnimationUtils, LoopOnce, LoopRepeat, MathUtils } from 'three';
import type { PowerKind, Racer } from '../shared/types';

const IDLES = ['idle_breathe', 'idle_shift', 'idle_look', 'idle_ready'] as const;
const LOOPS = [...IDLES, 'rev', 'ride', 'ride_check', 'lean_left', 'lean_right', 'climb', 'dive', 'boost', 'brake', 'stunned', 'victory_pump', 'victory_cheer', 'victory_bow', 'defeat'] as const;
const ONCE = ['launch', 'boost_in', 'boost_out', 'brake_in', 'roll_left', 'roll_right', 'roll_out', 'stumble_left', 'stumble_right', 'catch'] as const;
/** Upper body only, over whatever the legs do. */
const CASTS = ['cast_gust', 'cast_ward', 'cast_flare'] as const;
/** Added on top of the pose. */
const EXTRAS = ['lurch_front', 'lurch_back', 'lurch_left', 'lurch_right', 'turn_in_left', 'turn_in_right', 'turn_out_left', 'turn_out_right'] as const;
const BODY = [...LOOPS, ...ONCE] as const;
type BodyClip = (typeof BODY)[number];
type Cast = (typeof CASTS)[number];
type Extra = (typeof EXTRAS)[number];
type ClipName = BodyClip | Cast | Extra;

export type State = 'grid' | 'launch' | 'cruise' | 'boostIn' | 'boost' | 'boostOut' | 'brakeIn' | 'brake' | 'roll' | 'rollOut' | 'stumble' | 'stunned' | 'catch' | 'victory' | 'defeat';
/** How much the eyes, the balance and the turn of the glider still count in a state. */
const WILL: Record<State, number> = {
  grid: 1, launch: 0.5, cruise: 1, boostIn: 0.8, boost: 0.8, boostOut: 0.9, brakeIn: 0.8, brake: 0.9, roll: 0.15, rollOut: 0.6, stumble: 0.05, stunned: 0.1, catch: 0.4, victory: 0.25, defeat: 0.1,
};
const LEGS = /^(pelvis|thigh|calf|foot|ball)/;
const index = Object.fromEntries(BODY.map((name, i) => [name, i])) as Record<BodyClip, number>;

/** Makes the clips of the GLB ready for layering, once for all riders. */
export function prepareClips(clips: AnimationClip[]): Map<string, AnimationClip> {
  const named = new Map(clips.map((c) => [c.name, c]));
  for (const name of [...BODY, ...CASTS, ...EXTRAS]) if (!named.has(name)) throw new Error(`rider.glb has no clip ${name}`);
  // Clips from one file share arrays of equal keys, and making a clip additive writes into them: work on a copy.
  for (const name of EXTRAS) named.set(name, AnimationUtils.makeClipAdditive(named.get(name)!.clone()));
  for (const name of CASTS) { const clip = named.get(name)!; clip.tracks = clip.tracks.filter((t) => !LEGS.test(t.name)); }
  return named;
}

/**
 * The state machine of one rider. Exactly one state is active; its clips take over from whatever was showing with a smooth fade,
 * so a change of mind in the middle of a fade never snaps. Casts replace the upper body, blows and the first beat of a turn are added.
 */
export class Motion {
  state: State = 'grid';
  /** Seconds in this state. */
  since = 0;
  /** Eased WILL of the current state. */
  will = 1;
  private readonly actions = {} as Record<ClipName, AnimationAction>;
  private readonly share = new Float32Array(BODY.length);
  private readonly from = new Float32Array(BODY.length);
  private readonly goal = new Float32Array(BODY.length);
  private fade = 1; private fadeTime = 0.01;
  private idle = 0; private nextIdle = 0; private idleShare = 1; private rev = 0;
  private check = 0; private checking = false; private checkIn: number;
  private turn = 0; private pitch = 0; private slow = 0; private turnRest = 0;
  private fall: 'stumble_left' | 'stumble_right' = 'stumble_left';
  private side: 'roll_left' | 'roll_right' = 'roll_right';
  private cheer: BodyClip = 'victory_pump';
  private cast: Cast | null = null; private castTime = 0; private lastCast = Infinity; private held: PowerKind = 'gust';
  private lastJolt = 0;
  private readonly pace: number;

  constructor(private readonly mixer: AnimationMixer, clips: Map<string, AnimationClip>, private readonly dice: () => number) {
    this.pace = 0.93 + dice() * 0.14; this.checkIn = 4 + dice() * 12;
    this.idle = this.nextIdle = Math.floor(dice() * IDLES.length);
    for (const name of BODY) {
      const action = (this.actions[name] = mixer.clipAction(clips.get(name)!));
      const once = (ONCE as readonly string[]).includes(name);
      action.setLoop(once ? LoopOnce : LoopRepeat, once ? 1 : Infinity); action.clampWhenFinished = once;
      action.timeScale = name.startsWith('roll_') && name !== 'roll_out' ? 0 : this.pace;
      action.play(); action.time = once ? 0 : dice() * action.getClip().duration;
      action.setEffectiveWeight(0); action.enabled = false;
    }
    for (const name of [...CASTS, ...EXTRAS]) {
      const action = (this.actions[name] = mixer.clipAction(clips.get(name)!));
      action.setLoop(LoopOnce, 1); action.clampWhenFinished = true; action.play(); action.setEffectiveWeight(0); action.enabled = false;
    }
    this.share[index[IDLES[this.idle]]] = 1;
    this.write();
  }

  update(racer: Racer, speed: number, dt: number): void {
    this.since += dt;
    this.turn = MathUtils.damp(this.turn, racer.turn, 9, dt); this.pitch = MathUtils.damp(this.pitch, racer.pitch, 5, dt);
    this.decide(racer, speed);
    this.aim(racer, dt);
    this.fade = Math.min(1, this.fade + dt / this.fadeTime);
    const k = this.fade * this.fade * (3 - 2 * this.fade);
    for (let i = 0; i < this.share.length; i++) this.share[i] = this.from[i] + (this.goal[i] - this.from[i]) * k;
    this.will = MathUtils.damp(this.will, WILL[this.state], 9, dt);
    this.turns(racer, dt); this.blows(racer); this.casts(racer, dt);
    this.write();
    this.mixer.update(dt);
  }

  private enter(state: State, seconds: number, clip?: BodyClip): void {
    if (clip) this.actions[clip].reset();
    this.state = state; this.since = 0; this.from.set(this.share); this.fade = 0; this.fadeTime = seconds;
  }

  /** A clip that plays once can only start again when nothing of it is left to see. */
  private free(clip: BodyClip): boolean { return this.share[index[clip]] < 0.03; }

  private over(clip: BodyClip): boolean { const a = this.actions[clip]; return a.time >= a.getClip().duration - 0.02; }

  private decide(racer: Racer, speed: number): void {
    const s = this.state, down = s === 'stumble' || s === 'stunned' || s === 'catch', jolt = racer.jolt.length();
    if (s === 'victory' || s === 'defeat') { if (!racer.done && !racer.out) this.enter('cruise', 0.5); return; }
    if (racer.stunned > 0 ? !down || (s === 'catch' && this.since > 0.45) : !down && jolt > 15 && s !== 'roll' && s !== 'grid') {
      // The upper body stays behind when the glider is knocked aside.
      this.fall = (Math.abs(racer.jolt.x) > 2 ? racer.jolt.x > 0 : this.dice() < 0.5) ? 'stumble_left' : 'stumble_right';
      if (this.free(this.fall)) this.enter('stumble', 0.16, this.fall); else this.enter('stunned', 0.25);
      return;
    }
    if (s === 'stumble') {
      if (racer.stunned > 0.18) { if (this.over(this.fall)) this.enter('stunned', 0.22); }
      else if (this.since > 0.42) this.rise(0.28);
      return;
    }
    if (s === 'stunned') { if (racer.stunned < 0.12) this.rise(0.2); return; }
    if (racer.spin > 0) {
      if (s !== 'roll') { this.side = racer.spinSide > 0 ? 'roll_right' : 'roll_left'; this.enter('roll', 0.12, this.side); }
      return;
    }
    if (s === 'roll') { if (this.free('roll_out')) this.enter('rollOut', 0.09, 'roll_out'); else this.enter('cruise', 0.35); return; }
    if (racer.out || racer.done) {
      if (s === 'catch' && !this.over('catch')) return;
      const won = !racer.out && racer.rank <= 3;
      if (won) this.cheer = racer.rank === 1 ? (this.dice() < 0.6 ? 'victory_cheer' : 'victory_pump') : this.dice() < 0.5 ? 'victory_bow' : 'victory_pump';
      this.enter(won ? 'victory' : 'defeat', won ? 0.45 : 0.9);
      return;
    }
    if (s === 'grid') { if (speed > 4) this.enter('launch', 0.12, 'launch'); return; }
    if (speed < 1.5 && racer.travelled < 5) { this.enter('grid', 0.6); return; }
    if ((s === 'launch' && !this.over('launch')) || (s === 'catch' && !this.over('catch')) || (s === 'rollOut' && this.since < 0.22)) return;

    if (racer.braking) {
      if (s === 'brakeIn') { if (this.over('brake_in')) this.enter('brake', 0.14); }
      else if (s !== 'brake') { if (this.free('brake_in')) this.enter('brakeIn', 0.12, 'brake_in'); else this.enter('brake', 0.3); }
    } else if (racer.boosting) {
      if (s === 'boostIn') { if (this.over('boost_in')) this.enter('boost', 0.14); }
      else if (s !== 'boost') { if (this.free('boost_in')) this.enter('boostIn', 0.12, 'boost_in'); else this.enter('boost', 0.3); }
    } else if (s === 'boost' && this.free('boost_out')) this.enter('boostOut', 0.12, 'boost_out');
    else if (s === 'boost' || s === 'boostIn' || s === 'brake' || s === 'brakeIn') this.enter('cruise', 0.38);
    else if (s === 'launch' || s === 'catch') this.enter('cruise', 0.2);
    else if ((s === 'boostOut' && this.over('boost_out')) || (s === 'rollOut' && this.over('roll_out'))) this.enter('cruise', 0.2);
  }

  private rise(seconds: number): void { if (this.free('catch')) this.enter('catch', seconds, 'catch'); else this.enter('cruise', 0.4); }

  /** The mix of clips the active state asks for. */
  private aim(racer: Racer, dt: number): void {
    const { goal } = this;
    goal.fill(0);
    if (this.state === 'grid') {
      this.rev = MathUtils.damp(this.rev, racer.rev > 0.02 ? 0.35 + 0.65 * racer.rev : 0, racer.rev > 0.02 ? 9 : 5, dt);
      this.actions.rev.timeScale = this.pace * (0.8 + 1.4 * this.rev);
      const now = IDLES[this.idle], action = this.actions[now], left = action.getClip().duration - action.time;
      // Each rider goes through the variants in an order and at a pace of its own.
      if (this.nextIdle === this.idle && left < 0.9) {
        this.nextIdle = this.dice() < 0.4 ? 0 : 1 + Math.floor(this.dice() * 3);
        if (this.nextIdle !== this.idle) { this.idleShare = 0; this.actions[IDLES[this.nextIdle]].reset(); }
      }
      if (this.nextIdle !== this.idle && (this.idleShare += dt / 0.9) >= 1) { this.idle = this.nextIdle; this.idleShare = 1; }
      const k = this.idleShare * this.idleShare * (3 - 2 * this.idleShare), rest = 1 - this.rev;
      if (this.nextIdle !== this.idle) { goal[index[now]] = rest * (1 - k); goal[index[IDLES[this.nextIdle]]] = rest * k; } else goal[index[now]] = rest;
      goal[index.rev] = this.rev;
      return;
    }
    const only = this.clip();
    if (this.state === 'roll') this.actions[this.side].time = racer.spin * this.actions[this.side].getClip().duration;
    const steers = this.state === 'boost' || this.state === 'brake' || this.state === 'boostIn' || this.state === 'boostOut' ? 0.5 : only ? 0 : 1;
    if (only && !steers) { goal[index[only]] = 1; return; }

    const lean = steers * Math.min(1, Math.abs(this.turn)), tilt = steers * Math.min(1, Math.abs(this.pitch)), sum = Math.max(1, lean + tilt), calm = 1 - (lean + tilt) / sum;
    goal[this.turn < 0 ? index.lean_left : index.lean_right] = lean / sum;
    goal[this.pitch < 0 ? index.dive : index.climb] = tilt / sum;
    if (only) { goal[index[only]] = calm; return; }
    // Now and then a quiet rider looks over the wing and stretches the fingers.
    this.checkIn -= dt;
    if (this.checking) { if (this.actions.ride_check.time > 5.3 || calm < 0.5) this.checking = false; }
    else if (this.checkIn < 0 && calm > 0.8 && this.check < 0.01) { this.checking = true; this.checkIn = 13 + this.dice() * 14; this.actions.ride_check.reset(); }
    this.check = MathUtils.damp(this.check, this.checking ? 1 : 0, 3, dt);
    goal[index.ride] = calm * (1 - this.check); goal[index.ride_check] = calm * this.check;
  }

  /** The single clip of a state, or null when the state mixes several. */
  private clip(): BodyClip | null {
    switch (this.state) {
      case 'launch': return 'launch';
      case 'boostIn': return 'boost_in';
      case 'boost': return 'boost';
      case 'boostOut': return 'boost_out';
      case 'brakeIn': return 'brake_in';
      case 'brake': return 'brake';
      case 'roll': return this.side;
      case 'rollOut': return 'roll_out';
      case 'stumble': return this.fall;
      case 'stunned': return 'stunned';
      case 'catch': return 'catch';
      case 'victory': return this.cheer;
      case 'defeat': return 'defeat';
      default: return null;
    }
  }

  /** The first beat of a turn and the counter-swing when it ends. */
  private turns(racer: Racer, dt: number): void {
    this.slow = MathUtils.damp(this.slow, racer.turn, 3.2, dt); this.turnRest -= dt;
    const kick = racer.turn - this.slow;
    if (this.turnRest > 0 || Math.abs(kick) < 0.36 || this.will < 0.7 || this.state === 'grid') return;
    const into = racer.turn * kick > 0 && Math.abs(racer.turn) > 0.35, right = into ? racer.turn > 0 : this.slow > 0;
    this.add(into ? (right ? 'turn_in_right' : 'turn_in_left') : right ? 'turn_out_right' : 'turn_out_left', Math.min(1, Math.abs(kick) * 1.5));
    this.turnRest = 0.5;
  }

  /** The body stays behind when the glider is thrown: a push to the right leaves it hanging to the left. */
  private blows({ jolt }: Racer): void {
    const force = jolt.length();
    if (force > this.lastJolt + 1.2 && force > 2.5) {
      // A stumble already throws the body: the blow only colours it.
      const k = (Math.min(1.1, 0.25 + force / 16) * (this.state === 'stumble' ? 0.3 : 1)) / force;
      if (Math.abs(jolt.x) * k > 0.12) this.add(jolt.x > 0 ? 'lurch_left' : 'lurch_right', Math.abs(jolt.x) * k);
      if (Math.abs(jolt.z) * k > 0.12) this.add(jolt.z > 0 ? 'lurch_front' : 'lurch_back', Math.abs(jolt.z) * k);
    }
    this.lastJolt = force;
  }

  private add(name: Extra, weight: number): void {
    const action = this.actions[name];
    if (action.enabled && action.time < action.getClip().duration * 0.7) return;
    action.reset(); action.setEffectiveWeight(weight);
  }

  private casts(racer: Racer, dt: number): void {
    const fired = racer.cast < this.lastCast && racer.cast < 0.3;
    this.lastCast = racer.cast;
    // The great abilities have gestures of their own, see gesture.ts.
    const power = racer.casting === null || racer.casting === 'gust' || racer.casting === 'ward' || racer.casting === 'flare';
    if (fired && power && this.will > 0.35 && !this.cast) {
      if (racer.casting) this.held = racer.casting as PowerKind;
      this.cast = `cast_${this.held}`; this.castTime = 0; this.actions[this.cast].reset();
    }
    if (racer.power) this.held = racer.power;
    if (!this.cast) return;
    const action = this.actions[this.cast], length = action.getClip().duration;
    this.castTime += dt * this.pace;
    const wanted = Math.min(MathUtils.smoothstep(this.castTime, 0, 0.09), 1 - MathUtils.smoothstep(this.castTime, length - 0.42, length)) * MathUtils.smoothstep(this.will, 0.1, 0.5);
    // The mixer divides by the sum of weights per bone; the clips of the state add up to one.
    action.setEffectiveWeight(Math.min(40, wanted / Math.max(0.025, 1 - wanted)));
    if (this.castTime >= length) { action.setEffectiveWeight(0); action.enabled = false; this.cast = null; }
  }

  private write(): void {
    for (let i = 0; i < BODY.length; i++) {
      const action = this.actions[BODY[i]], w = this.share[i] < 0.001 ? 0 : this.share[i];
      action.enabled = w > 0; action.setEffectiveWeight(w);
    }
    for (const name of EXTRAS) { const a = this.actions[name]; if (a.enabled && a.paused) { a.enabled = false; a.setEffectiveWeight(0); } }
  }
}
