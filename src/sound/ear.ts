import { Vector3 } from 'three';
import type { Racer } from '../shared/types';

/** Where the listener is: at the player's glider, looking along the camera, so that looking back turns the sound too. */
export class Ear {
  readonly at = new Vector3();
  private readonly right = new Vector3(); private readonly back = new Vector3();

  move(player: Racer | null, camera: { matrixWorld: { elements: ArrayLike<number> } }): void {
    const e = camera.matrixWorld.elements;
    this.right.set(e[0], e[1], e[2]); this.back.set(e[8], e[9], e[10]);
    if (player) this.at.copy(player.position); else this.at.set(e[12], e[13], e[14]);
  }

  /** -0.95 left to 0.95 right. Close things do not jump from ear to ear. */
  side(p: Vector3): number {
    const x = p.x - this.at.x, y = p.y - this.at.y, z = p.z - this.at.z, across = x * this.right.x + y * this.right.y + z * this.right.z;
    return Math.max(-0.95, Math.min(0.95, across / (Math.sqrt(x * x + y * y + z * z) * 0.85 + 6)));
  }

  /** 1 in front, -1 behind. */
  ahead(p: Vector3): number {
    const x = p.x - this.at.x, y = p.y - this.at.y, z = p.z - this.at.z;
    return -(x * this.back.x + y * this.back.y + z * this.back.z) / (Math.sqrt(x * x + y * y + z * z) + 0.01);
  }

  distance(p: Vector3): number { return p.distanceTo(this.at); }
  /** Loudness of an event: full close by, a quarter at `half` times the square root of three, silent when far. */
  nearness(p: Vector3, half = 28, end = 260): number { const d = this.distance(p); return d > end ? 0 : 1 / (1 + (d / half) ** 2); }
}
