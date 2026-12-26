import { Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import type { GameContext, WorldSystem } from '../core/types';
export async function createWorld(ctx: GameContext): Promise<WorldSystem> {
  const m = new Mesh(new PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: '#3a4a4a' }));
  ctx.scene.add(m);
  return {
    collision: {
      heightAt: () => 0,
      sphere(c, r, out) { if (c.y >= r) return false; out.point.set(c.x, 0, c.z); out.normal.set(0, 1, 0); out.depth = r - c.y; return true; },
      ray: (_o, _d, max) => max,
    },
    update() {}, setQuality() {},
  };
}
