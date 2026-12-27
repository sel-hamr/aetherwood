import { MathUtils, NoToneMapping, PerspectiveCamera, RGBAFormat, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget, Fog, type Data3DTexture } from 'three';
import type { Game, Mode, Quality, Renderer } from '../shared/types';
import { installAir, updateAir } from './air';
import { Chain, RECIPES, type Exposure } from './chain';
import { Mood } from './looks';
import { Meter } from './meter';
import { bakeNoise } from './noise';
import { Sun } from './shadows';
import { Sky } from './sky';
import { afterDraw, effectScene, effectUniforms, focus } from './stage';
import { Storm } from './storm';
import { Pace } from './pace';
import { WarmUp } from './warm';

/** Size of a tile without its overlap. Small, so a still fits beside the world on a 6 GB card. */
const TILE_W = 1280, TILE_H = 720;
const GLOW_W = 1920;
/** Reach of the occlusion search in a still, as a share of the picture height; tiles overlap by this much. */
const OVERLAP = 0.09;
/** Strength of the depth of field in each mode. A race stays sharp from front to back. */
const DEPTH: Partial<Record<Mode, number>> = { title: 1, flyby: 0.8, results: 1, photo: 0.7 };

class AetherRenderer implements Renderer {
  /** GPU time per pass, for tuning. */
  readonly meter: Meter;
  private readonly sun: Sun;
  private chain: Chain;
  private readonly screenSize = new Vector2(1, 1);
  private quality: Quality;
  private readonly warmth: WarmUp;
  private readonly storm = new Storm();
  private readonly pace: Pace;
  private readonly exposure: Exposure = { shutter: 0, depth: 0, subject: 0, follow: 1 };
  private last = performance.now();

  constructor(private readonly game: Game, readonly mood: Mood, private readonly sky: Sky, private readonly noise: Data3DTexture) {
    this.meter = new Meter(game.renderer.getContext() as WebGL2RenderingContext);
    this.sun = new Sun(game);
    this.quality = game.quality;
    this.warmth = new WarmUp(game.renderer);
    this.pace = new Pace(game.renderer.getContext() as WebGL2RenderingContext);
    this.sun.setQuality(game.quality);
    game.renderer.getSize(this.screenSize);
    this.chain = this.build();
  }

  resize(width: number, height: number): void {
    this.game.renderer.setSize(width, height, false);
    this.screenSize.set(Math.max(2, width), Math.max(2, height));
    this.rebuild();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.sun.setQuality(q);
    this.rebuild();
  }

  /** Loads and compiles everything that is in the two scenes by now, while the page stays alive. */
  async prepare(): Promise<void> {
    const { scene, lit } = this.chain.stages, { camera } = this.game;
    this.light();
    await Promise.all([this.warmth.load(this.game.scene, camera, scene), this.warmth.load(effectScene, camera, lit)]);
  }

  draw(game: Game): void {
    const { exposure: e, chain } = this, now = performance.now(), passed = Math.min(0.1, (now - this.last) / 1000);
    game.renderer.info.reset();
    this.light();
    this.warm();
    chain.setScale(this.pace.follow(game.options.adaptive && game.mode !== 'photo', (now - this.last) / 1000, RECIPES[this.quality].least));
    this.last = now;
    // Half a shutter at 60 frames per second, whatever the real rate is.
    e.shutter = game.options.motionBlur && game.dt > 0 ? 0.5 / 60 / game.dt : 0;
    e.depth = MathUtils.damp(e.depth, DEPTH[game.mode] ?? 0, game.mode in DEPTH ? 2.5 : 6, passed);
    e.subject = this.subject();
    e.follow = 1 - Math.exp(-passed * 5);
    const draw = () => chain.draw(game.camera, this.mood, null, e);
    if (this.meter.on) draw(); else this.pace.measure(draw);
    game.renderer.setRenderTarget(null);
    afterDraw.run?.();
  }

  /** Distance of the focus along the view, the same measure as the depth picture; 0 without a subject. */
  private subject(): number {
    return focus.on ? Math.max(0.5, -this.gaze.copy(focus.at).applyMatrix4(this.game.camera.matrixWorldInverse).z) : 0;
  }
  private readonly gaze = new Vector3();

  /** What appeared since the last frame is drawn once out of sight, before it is needed. */
  private warm(): void {
    const { scene, lit } = this.chain.stages, { game, sun, warmth } = this;
    if (warmth.run(game.scene, game.camera, scene, () => sun.refresh())) sun.refresh();
    effectUniforms.sceneDepth.value = scene.depthTexture;
    warmth.run(effectScene, game.camera, lit, () => {});
  }

  async still(game: Game, width: number, height: number): Promise<Blob> {
    const { renderer } = game;
    const camera = new PerspectiveCamera().copy(game.camera, false);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    game.camera.updateMatrixWorld();
    camera.matrixAutoUpdate = false; camera.matrix.copy(game.camera.matrixWorld);

    const margin = Math.ceil((height * OVERLAP) / 8) * 8, columns = Math.ceil(width / TILE_W), rows = Math.ceil(height / TILE_H);
    const wide = TILE_W + margin * 2, tall = TILE_H + margin * 2;
    this.chain.dispose();
    this.sun.still(true); this.light();
    // The whole picture once at screen size: its glow is shared by all tiles.
    const whole = new Chain(game, GLOW_W, Math.round((GLOW_W * height) / width), RECIPES.high, this.sun, this.noise, this.meter);
    const chain = new Chain(game, wide, tall, { ...RECIPES.ultra, blur: false }, this.sun, this.noise, this.meter);
    const out = new WebGLRenderTarget(wide, tall, { format: RGBAFormat, type: UnsignedByteType, depthBuffer: false });
    const picture = new OffscreenCanvas(width, height), ink = picture.getContext('2d', { alpha: false })!;
    try {
      const e: Exposure = { ...this.exposure, shutter: 0, subject: 0, follow: 1 };
      e.subject = this.subject();
      whole.draw(camera, this.mood, out, e);
      for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
        const x = column * TILE_W, y = row * TILE_H, w = Math.min(TILE_W, width - x), h = Math.min(TILE_H, height - y);
        camera.setViewOffset(width, height, x - margin, y - margin, wide, tall);
        chain.frame.set(x - margin, height - (y - margin) - tall, width, height);
        chain.draw(camera, this.mood, out, e, whole.glow, whole.aim);
        const tile = new ImageData(w, h), from = margin + TILE_H - h, row4 = w * 4, data = new Uint8Array(row4 * h);
        renderer.readRenderTargetPixels(out, margin, from, w, h, data);
        for (let line = 0; line < h; line++) tile.data.set(data.subarray((h - 1 - line) * row4, (h - line) * row4), line * row4);
        ink.putImageData(tile, x, y);
      }
    } finally {
      whole.dispose(); chain.dispose(); out.dispose();
      this.sun.still(false); this.chain = this.build();
      renderer.setRenderTarget(null);
    }
    return picture.convertToBlob({ type: 'image/png' });
  }

  private light(): void {
    this.sky.turn();
    this.mood.at(this.game.camera.getWorldPosition(this.eye));
    this.storm.update(this.game, this.mood);
    updateAir(this.game, this.mood);
    this.sky.update();
    this.sun.update(this.mood);
  }
  private readonly eye = new Vector3();

  private build(): Chain {
    const recipe = RECIPES[this.quality];
    return new Chain(this.game, Math.round(this.screenSize.x * recipe.scale), Math.round(this.screenSize.y * recipe.scale), recipe, this.sun, this.noise, this.meter);
  }

  private rebuild(): void { this.chain.dispose(); this.chain = this.build(); }
}

let current: AetherRenderer | null = null;
/** The mood at the camera, brought up to date with every picture. */
export const currentMood = (): Mood => current!.mood;
/** Makes everything built so far ready to be drawn. */
export const prepare = async (): Promise<void> => { await current?.prepare(); };

export async function createRenderer(game: Game): Promise<Renderer> {
  installAir();
  const { renderer, scene } = game;
  renderer.toneMapping = NoToneMapping;
  renderer.info.autoReset = false;
  scene.fog = new Fog(0xffffff); // switches the shared haze on in every material
  const mood = new Mood(game.course), noise = bakeNoise(renderer);
  effectUniforms.noise.value = noise;
  updateAir(game, mood);
  const sky = await Sky.create(game, noise, mood);
  return (current = new AetherRenderer(game, mood, sky, noise));
}
