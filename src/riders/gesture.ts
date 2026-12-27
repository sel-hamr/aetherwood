import { type Bone, MathUtils, Quaternion, Vector3 } from 'three';
import type { AbilityKind, Racer } from '../shared/types';
import { modelTurn } from './bones';

/** Directions of an arm in the space of the glider; x points away from the body on both sides. */
type Reach = [upper: [number, number, number], fore: [number, number, number]];
interface Beat {
  at: number;
  right: Reach;
  left: Reach;
  /** Trunk: forwards and to the right, then the head upwards, radians. */
  lean: [number, number, number];
  /** Metres the hips sink. */
  sink: number;
  /** 0 open hand, 1 fist. */
  grip: number;
}

/** What the body does when an ability is called. The bolt of Skyfall lands 0.35 s after the key: the arm comes down with it. */
const BEATS: Record<AbilityKind, Beat[]> = {
  surge: [
    { at: 0, right: [[0.35, -0.75, -0.55], [-0.25, 0.25, -0.95]], left: [[0.35, -0.75, -0.55], [-0.25, 0.25, -0.95]], lean: [0.10, 0, 0], sink: 0.05, grip: 1 },
    { at: 0.13, right: [[0.45, -0.7, -0.35], [-0.35, 0.45, -0.8]], left: [[0.45, -0.7, -0.35], [-0.35, 0.45, -0.8]], lean: [-0.12, 0, 0.1], sink: 0.10, grip: 1 },
    { at: 0.30, right: [[0.55, -0.35, 0.80], [0.45, -0.15, 0.95]], left: [[0.55, -0.35, 0.80], [0.45, -0.15, 0.95]], lean: [0.42, 0, 0.35], sink: 0.12, grip: 0.4 },
    { at: 0.75, right: [[0.50, -0.45, 0.75], [0.40, -0.20, 0.90]], left: [[0.50, -0.45, 0.75], [0.40, -0.20, 0.90]], lean: [0.25, 0, 0.2], sink: 0.08, grip: 0.4 },
  ],
  thunder: [
    { at: 0, right: [[0.5, -0.8, 0.2], [0.1, 0.3, -0.8]], left: [[0.6, -0.7, 0.1], [0.4, -0.6, -0.5]], lean: [0.12, 0, 0], sink: 0.08, grip: 0.7 },
    { at: 0.15, right: [[0.18, 1, -0.06], [-0.05, 1, -0.05]], left: [[0.75, -0.55, 0.45], [0.5, -0.8, 0.2]], lean: [-0.20, -0.10, 0.75], sink: -0.03, grip: 0 },
    { at: 0.36, right: [[0.12, 1, 0.02], [-0.08, 1, 0.0]], left: [[0.80, -0.45, 0.50], [0.6, -0.7, 0.3]], lean: [-0.26, -0.12, 0.85], sink: -0.04, grip: 1 },
    { at: 0.50, right: [[0.55, -0.45, -0.75], [0.1, -0.75, -0.6]], left: [[0.80, -0.25, 0.60], [0.7, 0.1, 0.6]], lean: [0.45, 0.14, -0.1], sink: 0.17, grip: 1 },
    { at: 0.85, right: [[0.6, -0.6, -0.5], [0.2, -0.7, -0.5]], left: [[0.80, -0.4, 0.4], [0.6, -0.3, 0.2]], lean: [0.25, 0.06, 0.1], sink: 0.10, grip: 0.8 },
  ],
  gate: [
    { at: 0, right: [[0.5, -0.5, -0.7], [0, 0.3, -1]], left: [[0.4, -0.6, -0.6], [-0.1, 0.1, -1]], lean: [0.05, 0, 0], sink: 0.03, grip: 0.5 },
    { at: 0.12, right: [[0.38, 0.05, -0.92], [0.1, 0.15, -1]], left: [[0.40, -0.25, -0.90], [-0.05, 0.05, -1]], lean: [0.12, -0.12, 0.08], sink: 0.05, grip: 0.2 },
    { at: 0.72, right: [[0.38, 0.05, -0.92], [0.1, 0.15, -1]], left: [[0.40, -0.20, -0.90], [-0.05, 0.05, -1]], lean: [0.12, -0.12, 0.08], sink: 0.05, grip: 0.2 },
    { at: 0.92, right: [[0.85, 0.05, -0.55], [0.8, 0.2, -0.6]], left: [[0.80, -0.25, -0.55], [0.7, -0.1, -0.7]], lean: [0.18, 0, 0], sink: 0.08, grip: 0 },
  ],
  frost: [
    { at: 0, right: [[0.35, -0.55, -0.65], [-0.75, 0.35, -0.5]], left: [[0.35, -0.55, -0.65], [-0.75, 0.35, -0.5]], lean: [0.20, 0, -0.2], sink: 0.10, grip: 1 },
    { at: 0.18, right: [[0.35, -0.45, -0.75], [-0.80, 0.40, -0.45]], left: [[0.35, -0.45, -0.75], [-0.80, 0.40, -0.45]], lean: [0.28, 0, -0.25], sink: 0.12, grip: 1 },
    { at: 0.38, right: [[0.98, 0.18, 0.10], [0.92, 0.35, -0.15]], left: [[0.98, 0.18, 0.10], [0.92, 0.35, -0.15]], lean: [-0.22, 0, 0.35], sink: -0.02, grip: 0 },
    { at: 0.95, right: [[0.98, 0.10, 0.20], [0.94, 0.28, -0.05]], left: [[0.98, 0.10, 0.20], [0.94, 0.28, -0.05]], lean: [-0.26, 0, 0.40], sink: -0.02, grip: 0 },
  ],
};
/** Seconds until the arms are free again. */
const LENGTH: Record<AbilityKind, number> = { surge: 0.75, thunder: 1.0, gate: 1.0, frost: 1.15 };
const LET_GO = 0.32;

const parent = new Quaternion(), whole = new Quaternion(), swing = new Quaternion(), none = new Quaternion(), inverse = new Quaternion();
const goal = new Vector3(), now = new Vector3();

interface Limb { side: 1 | -1; upper: Bone; fore: Bone; hand: Bone; high: Vector3; low: Vector3 }

/** The body language of the four abilities, laid over whatever the clips do. */
export class Gesture {
  /** Added to the trunk by Body: forwards, to the right, head up, hips down. */
  lean = 0; roll = 0; look = 0; sink = 0;
  grip = 0;
  /** How much of the arms the gesture owns, 0..1. */
  weight = 0;
  private readonly limbs: Limb[];

  constructor(bone: (name: string) => Bone) {
    this.limbs = (['r', 'l'] as const).map((s) => ({
      side: s === 'r' ? 1 : -1, upper: bone(`upperarm_${s}`), fore: bone(`lowerarm_${s}`), hand: bone(`hand_${s}`), high: new Vector3(0, -1, 0), low: new Vector3(0, -1, 0),
    }));
  }

  update(racer: Racer, dt: number): void {
    const kind = racer.casting && racer.casting in BEATS ? (racer.casting as AbilityKind) : null, t = racer.cast;
    const on = kind && t < LENGTH[kind] ? Math.min(MathUtils.smoothstep(t, -0.03, 0.09), 1 - MathUtils.smoothstep(t, LENGTH[kind] - LET_GO, LENGTH[kind])) : 0;
    const fresh = this.weight < 0.02;
    this.weight = MathUtils.damp(this.weight, on, 45, dt);
    if (!kind || this.weight < 0.002) { this.weight = this.lean = this.roll = this.look = this.sink = 0; return; }
    const beats = BEATS[kind];
    let i = 0;
    while (i < beats.length - 2 && beats[i + 1].at < t) i++;
    const a = beats[i], b = beats[i + 1], k = MathUtils.smoothstep(t, a.at, b.at), w = this.weight, follow = fresh ? 1 : 1 - Math.exp(-dt * 38);
    this.lean = MathUtils.lerp(a.lean[0], b.lean[0], k) * w; this.roll = MathUtils.lerp(a.lean[1], b.lean[1], k) * w; this.look = MathUtils.lerp(a.lean[2], b.lean[2], k) * w;
    this.sink = MathUtils.lerp(a.sink, b.sink, k) * w; this.grip = MathUtils.lerp(a.grip, b.grip, k);
    for (const l of this.limbs) {
      const from = l.side > 0 ? a.right : a.left, to = l.side > 0 ? b.right : b.left;
      blend(goal, from[0], to[0], k, l.side); l.high.lerp(goal, follow).normalize();
      blend(goal, from[1], to[1], k, l.side);
      // The right hand draws the ring in the air, faster and faster.
      if (kind === 'gate' && l.side > 0) {
        const s = MathUtils.smoothstep(t, 0.08, 0.2) * (1 - MathUtils.smoothstep(t, 0.72, 0.85)), turn = -7 * t - 13 * t * t;
        goal.x += Math.cos(turn) * 0.62 * s; goal.y += Math.sin(turn) * 0.62 * s;
        l.high.x += Math.cos(turn - 0.4) * 0.16 * s; l.high.y += Math.sin(turn - 0.4) * 0.16 * s; l.high.normalize();
      }
      l.low.lerp(goal.normalize(), follow).normalize();
    }
  }

  /** Lays the arms on their directions. Runs after the trunk has its final turn. */
  pose(): void {
    if (this.weight === 0) return;
    for (const l of this.limbs) {
      modelTurn(l.upper.parent!, parent);
      point(l.upper, l.fore, l.high, this.weight);
      parent.multiply(l.upper.quaternion);
      point(l.fore, l.hand, l.low, this.weight);
    }
  }
}

function blend(out: Vector3, a: readonly number[], b: readonly number[], k: number, side: number): void {
  out.set(MathUtils.lerp(a[0], b[0], k) * side, MathUtils.lerp(a[1], b[1], k), MathUtils.lerp(a[2], b[2], k)).normalize();
}

/** Swings a bone, whose parent stands at `parent`, so that its child lies in this direction. */
function point(bone: Bone, child: Bone, way: Vector3, weight: number): void {
  whole.copy(parent).multiply(bone.quaternion);
  now.copy(child.position).applyQuaternion(whole).normalize();
  whole.premultiply(swing.copy(none).slerp(inverse.setFromUnitVectors(now, way), weight));
  bone.quaternion.copy(inverse.copy(parent).invert()).multiply(whole);
}
