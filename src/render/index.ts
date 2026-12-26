import { Color, DirectionalLight, FogExp2, HemisphereLight } from 'three';
import type { GameContext, RenderSystem, VfxSystem } from '../core/types';
export async function createRenderSystem(ctx: GameContext): Promise<RenderSystem> {
  ctx.scene.background = new Color('#9fb0b4'); ctx.scene.fog = new FogExp2('#9fb0b4', 0.0006);
  const sun = new DirectionalLight('#ffe2b8', 3); sun.position.copy(ctx.shared.uSunDir.value); ctx.scene.add(sun, new HemisphereLight('#bcd', '#443', 1));
  return {
    render: (c, cam) => c.renderer.render(c.scene, cam),
    resize: (w, h) => ctx.renderer.setSize(w, h, false),
    setQuality() {},
    captureStill: (c) => new Promise((res) => (c.renderer.domElement as HTMLCanvasElement).toBlob((b) => res(b!))),
  };
}
export async function createVfx(_ctx: GameContext): Promise<VfxSystem> { return { attach() {}, update() {}, clear() {} }; }
