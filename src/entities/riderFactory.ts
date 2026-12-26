import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D } from 'three';
import type { GameContext, RiderFactory } from '../core/types';
export function createRiderFactory(_ctx: GameContext): RiderFactory {
  return {
    async preload() {},
    create(livery) {
      const root = new Group();
      const board = new Mesh(new BoxGeometry(3, 0.15, 0.9), new MeshStandardMaterial({ color: livery.secondary, emissive: livery.glow, emissiveIntensity: 0.3 }));
      const body = new Mesh(new BoxGeometry(0.5, 1.7, 0.4), new MeshStandardMaterial({ color: livery.primary })); body.position.y = 0.95;
      const nozzles = [-0.7, 0.7, 0].map((x) => { const o = new Object3D(); o.position.set(x, 0, 0.5); root.add(o); return o; });
      root.add(board, body);
      return { root, nozzles, update(s) { root.position.copy(s.pos); root.quaternion.copy(s.quat); }, dispose() { root.removeFromParent(); } };
    },
  };
}
