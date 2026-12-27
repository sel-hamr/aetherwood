import { type Bone, Quaternion, Vector3 } from 'three';
import type { Ball } from './bones';

export interface Air { flow: Vector3; gravity: Vector3; gust: number; time: number; turned: Quaternion }

interface Joint { bone: Bone; rest: Quaternion; length: number; tip: Vector3; before: Vector3 }

const AXIS = new Vector3(0, 1, 0);
/** Cloth lies on the deck instead of sinking into it. */
const DECK = { top: 0.15, side: 0.72, back: 0.42 };
const head = new Vector3(), aim = new Vector3(), next = new Vector3(), push = new Vector3(), side = new Vector3();
const parentTurn = new Quaternion(), turn = new Quaternion(), swing = new Quaternion(), inverse = new Quaternion();

/** A row of cloth bones swung by air, gravity and inertia, simulated in the space of the glider. */
export class Chain {
  private readonly joints: Joint[];
  private started = false;
  private lastStep = 0;

  /** phase shifts the flutter; panels that lie on each other share it, so they move together. */
  constructor(bones: Bone[], private readonly stiffness: number, private readonly reach: number, private readonly phase: number) {
    this.joints = bones.map((bone, i) => ({
      bone, rest: bone.quaternion.clone(), length: (bones[i + 1] ?? bone).position.length(), tip: new Vector3(), before: new Vector3(),
    }));
  }

  /** anchor and anchorTurn describe the parent bone of the first joint in model space. */
  update(dt: number, anchor: Vector3, anchorTurn: Quaternion, air: Air, balls: Ball[]): void {
    parentTurn.copy(anchorTurn); head.copy(this.joints[0].bone.position).applyQuaternion(anchorTurn).add(anchor);
    // The last movement is scaled, because far riders are worked out less often.
    const keep = Math.exp(-5.5 * dt) * (this.lastStep > 0 ? dt / this.lastStep : 1), step = dt * dt;
    this.lastStep = dt;
    for (let i = 0; i < this.joints.length; i++) {
      const j = this.joints[i];
      turn.copy(parentTurn).multiply(j.rest);
      aim.copy(AXIS).applyQuaternion(turn);
      if (!this.started) { j.tip.copy(head).addScaledVector(aim, j.length); j.before.copy(j.tip); }
      j.tip.applyQuaternion(air.turned); j.before.applyQuaternion(air.turned);
      const flutter = air.time * 11 - i * 1.15 + this.phase;
      side.crossVectors(aim, air.flow).normalize();
      push.copy(air.gravity).add(air.flow).addScaledVector(aim, this.stiffness)
        .addScaledVector(side, Math.sin(flutter * 0.73) * air.gust * 0.8)
        .addScaledVector(AXIS, (Math.sin(flutter) + 0.5 * Math.sin(flutter * 1.9 + 1)) * air.gust * (0.4 + 0.2 * i));
      next.copy(j.tip).sub(j.before).multiplyScalar(keep).add(j.tip).addScaledVector(push, step);
      for (const ball of balls) {
        side.copy(next).sub(ball.at);
        const d = side.length();
        if (d < ball.radius) next.addScaledVector(side, (ball.radius - d) / Math.max(d, 1e-4));
      }
      if (next.y < DECK.top && Math.abs(next.x) < DECK.side && Math.abs(next.z) < DECK.back) next.y = DECK.top;
      next.sub(head).normalize();
      const angle = Math.acos(Math.min(1, Math.max(-1, next.dot(aim))));
      if (angle > this.reach) next.lerp(aim, 1 - this.reach / angle).normalize();
      j.before.copy(j.tip); j.tip.copy(head).addScaledVector(next, j.length);
      swing.setFromUnitVectors(aim, next);
      turn.premultiply(swing);
      j.bone.quaternion.copy(inverse.copy(parentTurn).invert()).multiply(turn);
      parentTurn.copy(turn); head.copy(j.tip);
    }
    this.started = true;
  }
}
