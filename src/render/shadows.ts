import { DirectionalLight, Matrix4, PCFShadowMap, Vector3 } from 'three';
import type { Game, Quality } from '../shared/types';
import type { Mood } from './looks';
import { impact, veil } from './stage';

/** Radius in metres, frames between updates, and how far ahead of the camera each cascade sits (share of its radius). */
const CASCADES = [
  { radius: 48, every: 1, ahead: 0.72, bias: -0.00022, normalBias: 0.05 },
  { radius: 240, every: 3, ahead: 0.7, bias: -0.0003, normalBias: 0.22 },
  { radius: 1350, every: 15, ahead: 0.55, bias: -0.0007, normalBias: 1.3 },
];
const SIZES: Record<Quality, number[]> = { low: [1024, 1024, 1024], medium: [1536, 1536, 1536], high: [2048, 2048, 2048], ultra: [4096, 3072, 3072] };
const STILL = [4096, 3072, 3072];
const BACK = 1700;
/** Layer of everything that can stand in the nearest map. warm.ts sorts new things into it. */
export const NEAR_SHADOWS = 30;
const UP = new Vector3(0, 1, 0);

/** Sun with three shadow maps of growing size. Each one moves in whole texels, so edges never crawl. */
export class Sun {
  readonly lights: DirectionalLight[];
  private readonly centre = new Vector3();
  private readonly view = new Matrix4();
  private readonly inverse = new Matrix4();
  private readonly placed = CASCADES.map(() => new Vector3(Infinity, 0, 0));
  private frame = 0;
  private quality: Quality = 'high';

  constructor(private readonly game: Game) {
    game.renderer.shadowMap.enabled = true;
    game.renderer.shadowMap.type = PCFShadowMap;
    this.lights = CASCADES.map((c, i) => {
      const light = new DirectionalLight(0xffffff, i ? 0 : 1), cam = light.shadow.camera;
      light.name = `sun-${i}`; light.castShadow = true;
      light.shadow.autoUpdate = false; light.shadow.bias = c.bias; light.shadow.normalBias = c.normalBias;
      cam.left = cam.bottom = -c.radius; cam.right = cam.top = c.radius; cam.near = 1; cam.far = BACK * 2;
      cam.updateProjectionMatrix();
      if (i === 0) cam.layers.set(NEAR_SHADOWS);
      game.scene.add(light, light.target);
      return light;
    });
  }

  setQuality(q: Quality): void { this.quality = q; this.resize(SIZES[q]); }

  /** Sharper maps, all of them fresh, while a still is taken. */
  still(on: boolean): void { this.resize(on ? STILL : SIZES[this.quality]); }

  /** Draws every map again in the next picture. */
  refresh(): void { for (const l of this.lights) l.shadow.needsUpdate = true; }

  update(mood: Mood): void {
    const { camera, uniforms } = this.game, sun = uniforms.sunDirection.value;
    mood.tone('sun', this.lights[0].color); this.lights[0].color.multiplyScalar(1 - 0.6 * impact.gloom);
    this.view.lookAt(sun, this.centre.set(0, 0, 0), UP);
    this.inverse.copy(this.view).invert();
    this.frame++;
    CASCADES.forEach((c, i) => {
      if (veil.frames > 0 && i !== CASCADES.length - veil.frames) return;
      const light = this.lights[i], shadow = light.shadow;
      camera.getWorldDirection(this.centre).multiplyScalar(c.radius * c.ahead).add(camera.position);
      const moved = this.centre.distanceTo(this.placed[i]);
      if ((this.frame + i) % c.every !== 0 && moved < c.radius * 0.12) return;
      this.placed[i].copy(this.centre);
      const texel = (c.radius * 2) / shadow.mapSize.x;
      this.centre.applyMatrix4(this.inverse);
      this.centre.x = Math.round(this.centre.x / texel) * texel;
      this.centre.y = Math.round(this.centre.y / texel) * texel;
      this.centre.applyMatrix4(this.view);
      light.target.position.copy(this.centre);
      light.position.copy(this.centre).addScaledVector(sun, BACK);
      light.target.updateMatrixWorld(); light.updateMatrixWorld();
      shadow.needsUpdate = true;
    });
    if (veil.frames > 0) veil.frames--;
  }

  private resize(sizes: number[]): void {
    this.lights.forEach((light, i) => {
      light.shadow.mapSize.set(sizes[i], sizes[i]);
      this.placed[i].setX(Infinity);
    });
  }
}
