import { type AnimationClip, type Bone, MathUtils, Quaternion, type QuaternionKeyframeTrack, Vector3 } from 'three';
import type { Racer } from '../shared/types';
import { type Ball, modelPosition, modelTurn, Spring } from './bones';
import { Gesture } from './gesture';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const parentNew = new Quaternion(), parentOld = new Quaternion(), turned = new Quaternion(), inverse = new Quaternion();
const trunk = new Quaternion(), head = new Quaternion(), share = new Quaternion(), arm = new Quaternion(), part = new Quaternion();
const sway = new Vector3(), point = new Vector3(), shoulder = new Vector3(), target = new Vector3(), away = new Vector3();
/** Hands stay this far above the deck, inside the outline of the glider. */
const DECK = 0.21;

interface Digit { bone: Bone; open: Quaternion; fist: Quaternion; phase: number }
interface Arm { side: 1 | -1; upper: Bone; fore: Bone; hand: Bone; tip: Vector3; raise: Spring; swing: Spring }

/** pitch: backwards, roll: to the right, yaw: to the right; radians, in the space of the glider. */
function tilt(out: Quaternion, pitch: number, roll: number, yaw: number): Quaternion {
  return out.setFromAxisAngle(Y, -yaw).multiply(part.setFromAxisAngle(X, pitch)).multiply(part.setFromAxisAngle(Z, -roll));
}

/** Rotations of the finger bones in the first frame of a clip. */
function firstFrame(clip: AnimationClip, bone: string): Quaternion {
  const track = clip.tracks.find((t) => t.name === `${bone}.quaternion`) as QuaternionKeyframeTrack | undefined;
  if (!track) throw new Error(`${clip.name} does not move ${bone}`);
  return new Quaternion().fromArray(track.values);
}

/**
 * What no clip can know: real acceleration throws the trunk about, the arms balance it, the eyes follow the race, fingers never rest.
 * Works on the pose of the mixer. undo() must run before the mixer, which only writes bones whose value changed.
 */
export class Body {
  private readonly driven: Bone[] = [];
  private readonly poses: Quaternion[] = [];
  private readonly height = new Vector3();
  private readonly spine: Bone[];
  private readonly head: Bone;
  private readonly arms: Arm[];
  private readonly digits: Digit[];
  private readonly pitch = new Spring(10.5, 0.42);
  private readonly roll = new Spring(11, 0.42);
  private readonly heave = new Spring(13, 0.45);
  private readonly look = new Spring(11, 0.8);
  private readonly chest = new Spring(6, 0.9);
  private readonly nod = new Spring(9, 0.6);
  private readonly grip = new Spring(12, 0.8);
  private readonly gesture: Gesture;
  /** A shock runs through the muscles: new goals many times a second, for trunk, side, head and the two arms. */
  private readonly spasm = new Float32Array(6);
  private readonly spasmGoal = new Float32Array(6);
  private spasmIn = 0;
  private readonly fast = new Vector3();
  private readonly mean = new Vector3();
  private readonly last = new Vector3();
  private lastTurn = 0;
  private fresh = true;

  constructor(private readonly pelvis: Bone, bone: (name: string) => Bone, clips: Map<string, AnimationClip>, private readonly phase: number) {
    this.spine = ['spine_01', 'spine_02', 'spine_03', 'neck_01'].map(bone); this.head = bone('head');
    this.arms = (['r', 'l'] as const).map((s) => ({
      side: s === 'r' ? 1 : -1, upper: bone(`upperarm_${s}`), fore: bone(`lowerarm_${s}`), hand: bone(`hand_${s}`),
      tip: bone(`middle_01_${s}`).position.clone().multiplyScalar(1.7), raise: new Spring(7.5, 0.36), swing: new Spring(7, 0.36),
    }));
    this.digits = (['l', 'r'] as const).flatMap((s) => ['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap((f, i) => [1, 2, 3].map((k) => {
      const name = `${f}_0${k}_${s}`;
      return { bone: bone(name), open: firstFrame(clips.get('brake')!, name), fist: firstFrame(clips.get('victory_cheer')!, name), phase: i * 0.9 + k * 0.35 + (s === 'l' ? 2 : 0) };
    })));
    pelvis.traverse((b) => { if (/^(pelvis|spine|neck|head|upperarm|lowerarm|thigh|calf|foot|thumb|index|middle|ring|pinky)/.test(b.name)) { this.driven.push(b as Bone); this.poses.push(b.quaternion.clone()); } });
    this.height.copy(pelvis.position);
    this.gesture = new Gesture(bone);
  }

  undo(): void {
    for (let i = 0; i < this.driven.length; i++) this.driven[i].quaternion.copy(this.poses[i]);
    this.pelvis.position.copy(this.height);
  }

  keep(): void {
    for (let i = 0; i < this.driven.length; i++) this.poses[i].copy(this.driven[i].quaternion);
    this.height.copy(this.pelvis.position);
  }

  /** Acceleration in the axes of the glider without its steady part: only changes throw a rider off balance. */
  private feel(racer: Racer, back: Quaternion, dt: number): void {
    sway.copy(racer.velocity).sub(this.last).divideScalar(dt).applyQuaternion(back).clampLength(0, 90);
    if (this.fresh || this.last.distanceToSquared(racer.velocity) > 3600) { sway.set(0, 0, 0); this.fresh = false; }
    this.last.copy(racer.velocity);
    this.fast.lerp(sway, 1 - Math.exp(-dt * 16)); this.mean.lerp(sway, 1 - Math.exp(-dt * 1.5));
    sway.subVectors(this.fast, this.mean);
  }

  private convulse(shock: number, dt: number): void {
    const { spasm, spasmGoal } = this;
    this.spasmIn -= dt;
    if (this.spasmIn < 0) {
      this.spasmIn = 0.035 + Math.random() * 0.06;
      // The muscles pull back and let go in turn.
      const hard = Math.random() < 0.3 ? 0.3 : 1;
      for (let i = 0; i < spasm.length; i++) spasmGoal[i] = shock > 0 ? (Math.random() * 2 - 1) * hard : 0;
    }
    for (let i = 0; i < spasm.length; i++) spasm[i] = MathUtils.damp(spasm[i], spasmGoal[i] * shock, 42, dt);
  }

  /** back is the inverse orientation of the glider, will says how much of its own mind the rider has. sprint and shock, 0..1: running with the lightning, struck by it. */
  move(racer: Racer, back: Quaternion, will: number, sprint: number, shock: number, time: number, dt: number, hands: boolean): void {
    this.feel(racer, back, dt);
    this.gesture.update(racer, dt); this.convulse(shock, dt);
    const { gesture, spasm } = this;
    const { pitch, roll } = this, soft = 0.45 + 0.55 * will, rate = MathUtils.clamp((racer.turn - this.lastTurn) / dt, -7, 7);
    this.lastTurn = racer.turn;
    // The trunk is thrown back by thrust, and swings into a turn before the glider has banked.
    pitch.step(MathUtils.clamp(-sway.z * 0.011, -0.36, 0.30) * soft, dt);
    roll.step((MathUtils.clamp(-sway.x * 0.010, -0.30, 0.30) + rate * 0.030) * soft, dt);
    const heave = this.heave.step(MathUtils.clamp(-sway.y * 0.0030, -0.085, 0.030) * soft, dt);
    const steady = 0.012 * Math.sin(time * 1.9 + this.phase) + 0.008 * Math.sin(time * 3.7 + 1.3);

    const goal = MathUtils.clamp(racer.glance * 0.85 + racer.turn * 0.32, -2.1, 2.1) * will;
    const chest = this.chest.step(MathUtils.clamp(goal * 0.34, -0.55, 0.55), dt);
    const look = this.look.step(MathUtils.clamp(goal - chest, -1.15, 1.15), dt) + chest;
    this.nod.step(-pitch.value * 0.75, dt);

    // Sprint: hips low and forward over the front foot, chest almost on the knee, head up to see the way.
    const crouch = sprint * (1 - 0.4 * gesture.weight), pulse = Math.sin(time * 21 + this.phase) * 0.012 * crouch;
    this.pelvis.position.y += heave - gesture.sink - crouch * 0.17 + pulse + spasm[0] * 0.02 - shock * 0.05;
    this.pelvis.position.x += roll.value * 0.10 + spasm[1] * 0.02; this.pelvis.position.z += pitch.value * 0.16 - crouch * 0.10;
    parentOld.copy(this.pelvis.parent!.quaternion); parentNew.copy(parentOld);
    const bend = pitch.value - gesture.lean - crouch * 0.62 + spasm[0] * 0.20 + shock * 0.16, side = roll.value + steady + gesture.roll + spasm[1] * 0.18;
    tilt(trunk, bend, side, chest + spasm[2] * 0.16);
    // The head keeps the horizon a little and leads the shoulders.
    tilt(head, pitch.value + this.nod.value + gesture.look * 0.9 - crouch * 0.10 + spasm[3] * 0.30 + shock * 0.30, roll.value * 0.35 + spasm[1] * 0.28, look + spasm[2] * 0.25);
    share.identity().slerp(trunk, 0.22); this.follow(this.pelvis, share);
    for (let i = 0; i < 4; i++) {
      if (i < 3) share.identity().slerp(trunk, 0.22 + 0.26 * (i + 1)); else share.copy(trunk).slerp(head, 0.45);
      this.follow(this.spine[i], share);
    }
    this.follow(this.head, head);

    for (const a of this.arms) {
      const drop = roll.value * -a.side;
      const raise = a.raise.step((Math.max(0, drop) * 2.6 + Math.max(0, -heave) * 2.2 + Math.abs(pitch.value) * 0.25 + 0.05 * Math.sin(time * 2.3 + this.phase + a.side)) * soft, dt);
      const swing = a.swing.step((-pitch.value * 1.5 + 0.05 * Math.sin(time * 1.7 + this.phase * 2 - a.side)) * soft, dt);
      modelTurn(a.upper.parent!, parentNew);
      // Struck: the arms are wrenched up and out. Sprinting: they lie back in the wind.
      const own = spasm[a.side > 0 ? 4 : 5];
      arm.setFromAxisAngle(Z, a.side * (MathUtils.clamp(raise, -0.12, 0.85) + shock * 0.42 + own * 0.38 - crouch * 0.10)).multiply(part.setFromAxisAngle(X, MathUtils.clamp(swing, -0.6, 0.6) - crouch * 1.05 + own * 0.30));
      turned.copy(parentNew).multiply(a.upper.quaternion).premultiply(arm);
      a.upper.quaternion.copy(inverse.copy(parentNew).invert()).multiply(turned);
      // The forearm trails a little more.
      share.identity().slerp(arm, 0.35); parentNew.copy(turned);
      turned.multiply(a.fore.quaternion).premultiply(share);
      a.fore.quaternion.copy(inverse.copy(parentNew).invert()).multiply(turned);
    }
    gesture.pose();
    if (hands) this.fingers(time, dt, shock);
  }

  /** Gives a bone the wanted turn in glider space on top of its clip, whatever its parents did. Must run from the hips upwards. */
  private follow(bone: Bone, extra: Quaternion): void {
    parentOld.multiply(bone.quaternion);
    turned.copy(extra).multiply(parentOld);
    bone.quaternion.copy(inverse.copy(parentNew).invert()).multiply(turned);
    parentNew.copy(turned);
  }

  private fingers(time: number, dt: number, shock: number): void {
    const { gesture } = this, calm = MathUtils.clamp(this.fast.length() * 0.006 - 0.05, 0, 0.32) + shock * (0.55 + 0.4 * this.spasm[4]);
    const grip = this.grip.step(MathUtils.lerp(calm, gesture.grip * 1.3 - 0.35, gesture.weight), dt);
    for (const d of this.digits) {
      const k = grip + 0.07 * Math.sin(time * 1.3 + d.phase + this.phase) + 0.05 * Math.sin(time * 2.9 + d.phase * 2.1);
      d.bone.quaternion.slerp(k > 0 ? d.fist : d.open, Math.min(1, Math.abs(k)));
    }
  }

  /** Keeps elbows, wrists and fingers out of trunk, legs, head and deck by lifting the whole arm away. */
  clear(balls: Ball[]): void {
    for (const a of this.arms) {
      modelPosition(a.upper, shoulder);
      for (let k = 0; k < 5; k++) {
        // Wrist and fingertips in turn: what frees one may push the other in.
        modelPosition(a.hand, point);
        if (k % 2) point.add(target.copy(a.tip).applyQuaternion(modelTurn(a.hand, turned)));
        target.copy(point);
        const own = k % 2 ? 0.02 : 0.05;
        for (const b of balls) {
          away.subVectors(target, b.at);
          const d = away.length(), depth = b.radius + own - d;
          if (depth > 0) { away.x += a.side * 0.04; target.addScaledVector(away.normalize(), depth); }
        }
        if (target.y < DECK && Math.abs(target.x) < 1.1 && Math.abs(target.z) < 0.45) target.y = DECK;
        if (target.distanceToSquared(point) < 1e-7) continue;
        turned.setFromUnitVectors(point.sub(shoulder).normalize(), target.sub(shoulder).normalize());
        modelTurn(a.upper.parent!, parentNew);
        part.copy(parentNew).multiply(a.upper.quaternion).premultiply(turned);
        a.upper.quaternion.copy(parentNew.invert()).multiply(part);
      }
    }
  }
}
