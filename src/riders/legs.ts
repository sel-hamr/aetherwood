import { type Bone, Quaternion, Vector3 } from 'three';

const hip = new Vector3(), knee = new Vector3(), line = new Vector3(), pole = new Vector3(), wanted = new Vector3(), current = new Vector3();
const thighTurn = new Quaternion(), calfTurn = new Quaternion(), swing = new Quaternion(), inverse = new Quaternion();

/** Pins one foot to its pad after the clips are blended, by solving thigh and calf. All in model space. */
export class Leg {
  readonly pad = new Vector3();
  readonly padTurn = new Quaternion();
  private readonly straight: Quaternion;
  private readonly upper: number;
  private readonly lower: number;

  /** cap is the knee plate, which turns half as far as the calf. All bones must be at rest here. */
  constructor(readonly thigh: Bone, readonly calf: Bone, readonly foot: Bone, readonly cap: Bone) {
    this.straight = calf.quaternion.clone();
    this.upper = calf.position.length(); this.lower = foot.position.length();
  }

  /** Remember where the foot is now; the clips keep it there in every frame. */
  remember(pelvis: Vector3, pelvisTurn: Quaternion): void {
    this.trace(pelvis, pelvisTurn);
    this.pad.copy(this.foot.position).applyQuaternion(calfTurn).add(knee);
    this.padTurn.copy(calfTurn).multiply(this.foot.quaternion);
  }

  private trace(pelvis: Vector3, pelvisTurn: Quaternion): void {
    hip.copy(this.thigh.position).applyQuaternion(pelvisTurn).add(pelvis);
    thighTurn.copy(pelvisTurn).multiply(this.thigh.quaternion);
    knee.copy(this.calf.position).applyQuaternion(thighTurn).add(hip);
    calfTurn.copy(thighTurn).multiply(this.calf.quaternion);
  }

  /** Metres by which the pelvis stands too far away for a foot on its pad with a slightly bent knee. */
  excess(pelvis: Vector3, pelvisTurn: Quaternion): number {
    return hip.copy(this.thigh.position).applyQuaternion(pelvisTurn).add(pelvis).distanceTo(this.pad) - (this.upper + this.lower) * 0.985;
  }

  solve(pelvis: Vector3, pelvisTurn: Quaternion): void {
    this.trace(pelvis, pelvisTurn);
    line.copy(this.pad).sub(hip);
    const { upper, lower } = this, d = Math.min(line.length(), (upper + lower) * 0.9995);
    line.normalize();
    current.copy(knee).sub(hip);
    pole.copy(current).addScaledVector(line, -current.dot(line)).normalize();
    const along = (upper * upper + d * d - lower * lower) / (2 * upper * d);
    wanted.copy(line).multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, 1 - along * along)));
    thighTurn.premultiply(swing.setFromUnitVectors(current.normalize(), wanted));
    knee.copy(wanted).multiplyScalar(upper).add(hip);
    calfTurn.copy(thighTurn).multiply(this.calf.quaternion);
    current.copy(this.foot.position).applyQuaternion(calfTurn).normalize();
    calfTurn.premultiply(swing.setFromUnitVectors(current, wanted.copy(this.pad).sub(knee).normalize()));
    this.thigh.quaternion.copy(inverse.copy(pelvisTurn).invert()).multiply(thighTurn);
    this.calf.quaternion.copy(inverse.copy(thighTurn).invert()).multiply(calfTurn);
    this.cap.quaternion.copy(this.straight).slerp(this.calf.quaternion, 0.5);
    this.foot.quaternion.copy(inverse.copy(calfTurn).invert()).multiply(this.padTurn);
  }
}
