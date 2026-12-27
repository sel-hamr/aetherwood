import { type Bone, type Matrix4, type Object3D, Quaternion, Skeleton, Vector3 } from 'three';

/** A sphere attached to a bone that keeps cloth and hands out of the body. Positions are in model space. */
export interface Ball { at: Vector3; radius: number }

/** Orientation of a bone relative to the model, from the current local rotations. */
export function modelTurn(bone: Object3D, out: Quaternion): Quaternion {
  out.copy(bone.quaternion);
  for (let p = bone.parent; p && (p as Bone).isBone; p = p.parent) out.premultiply(p.quaternion);
  return out;
}

export function modelPosition(bone: Object3D, out: Vector3): Vector3 {
  out.copy(bone.position);
  for (let p = bone.parent; p && (p as Bone).isBone; p = p.parent) out.applyQuaternion(p.quaternion).add(p.position);
  return out;
}

/** A skeleton in model space. It lives outside the scene and is only worked out again after settle() was called. */
export class RiderSkeleton extends Skeleton {
  private stale = true;
  constructor(bones: Bone[], inverses: Matrix4[], private readonly top: Object3D) { super(bones, inverses); }
  /** Call after moving bones. */
  settle(): void { this.top.updateMatrixWorld(true); this.stale = true; }
  update(): void { if (this.stale) { this.stale = false; super.update(); } }
}

/** A damped spring towards a goal that moves. Stable for any time step. */
export class Spring {
  value = 0;
  speed = 0;
  constructor(private readonly rate: number, private readonly damping: number) {}
  step(goal: number, dt: number): number {
    const { rate, damping } = this, f = 1 + 2 * dt * damping * rate, k = dt * rate * rate, det = 1 / (f + dt * k);
    this.speed = (this.speed + k * (goal - this.value)) * det;
    this.value += this.speed * dt;
    return this.value;
  }
  reset(): void { this.value = this.speed = 0; }
}
