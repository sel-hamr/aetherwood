import {
  DepthTexture, HalfFloatType, LinearFilter, Matrix4, NearestFilter, RedFormat, FloatType, RGBAFormat, RGBFormat, UnsignedByteType,
  UnsignedInt101111Type, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderTarget, type Data3DTexture, type PerspectiveCamera, type ShaderMaterial, type Texture,
} from 'three';
import type { Game, Quality } from '../shared/types';
import { thinning, withAir } from './air';
import type { Mood } from './looks';
import type { Meter } from './meter';
import { AIM, COMPOSE, DEVELOP, FINISH, HALVE, LENS, MELT, MIST, OCCLUSION, SHRINK, SMOOTH, SPREAD } from './passes';
import { fill, screen, standAt } from './screen';
import type { Sun } from './shadows';
import { blizzard, effectScene, effectUniforms, ferns, impact, lenses, MOST_LENSES } from './stage';

export interface Recipe {
  /** Pixels rendered per screen pixel, along one side. */
  scale: number;
  samples: number;
  /** Search directions and steps for occlusion; 0 leaves it out. */
  slices: number; taps: number;
  /** Steps through the mist and the divisor of its size; 0 leaves it out. */
  steps: number; mistScale: number;
  blur: boolean;
  /** Reflections on water, and depth of field. */
  mirror: boolean; lens: boolean;
  /** Smallest share of the full resolution, along one side, that a slow machine may fall back to. */
  least: number;
}

export const RECIPES: Record<Quality, Recipe> = {
  low: { scale: 0.75, samples: 0, slices: 0, taps: 0, steps: 0, mistScale: 4, blur: false, mirror: false, lens: false, least: 0.67 },
  medium: { scale: 0.85, samples: 2, slices: 1, taps: 3, steps: 12, mistScale: 4, blur: true, mirror: false, lens: true, least: 0.6 },
  high: { scale: 1, samples: 4, slices: 2, taps: 3, steps: 16, mistScale: 3, blur: true, mirror: true, lens: true, least: 0.6 },
  ultra: { scale: 1.25, samples: 4, slices: 3, taps: 4, steps: 32, mistScale: 2, blur: true, mirror: true, lens: true, least: 0.6 },
};

const BLOOM_LEVELS = 6;
/** Sharpening at full size; a smaller inner picture gets more. */
const SHARP = 0.35;

/** How this frame is taken. */
export interface Exposure {
  /** Share of the last frame's motion to blur. */
  shutter: number;
  /** Strength of the depth of field, distance of its subject in metres (0: the middle of the picture), and how fast the focus follows. */
  depth: number; subject: number; follow: number;
}

/** Every target and pass for one picture size. The game keeps one; a still builds a second one the size of a tile. */
export class Chain {
  /** Offset of this target in the whole picture, and the size of the whole picture, in pixels. */
  readonly frame = new Vector4();
  private readonly scene: WebGLRenderTarget;
  private readonly lit: WebGLRenderTarget;
  private readonly ldr: WebGLRenderTarget;
  /** The blurred picture at half size, twice, and the focus distance of this frame and the last. */
  private readonly soft: WebGLRenderTarget[] = [];
  private readonly aims: WebGLRenderTarget[] = [];
  private readonly fit = new Vector2(1, 1);
  private readonly whole = new Vector2(1, 1);
  private readonly project = new Matrix4();
  private readonly lens = Array.from({ length: MOST_LENSES }, () => new Vector4());
  private readonly lensWay = Array.from({ length: MOST_LENSES }, () => new Vector4());
  private readonly spot = new Vector3();
  private readonly tip = new Vector3();
  private readonly subject = new Vector2();
  private scale = 1;
  private readonly near: WebGLRenderTarget | null;
  private readonly mistNear: WebGLRenderTarget | null;
  private readonly occlusion: WebGLRenderTarget[] = [];
  private readonly mist: WebGLRenderTarget[] = [];
  private readonly down: WebGLRenderTarget[] = [];
  private readonly up: WebGLRenderTarget[] = [];
  private readonly targets: WebGLRenderTarget[] = [];
  private readonly passes: Record<'halve' | 'thin' | 'occlude' | 'smooth' | 'bank' | 'compose' | 'aim' | 'lens' | 'melt' | 'first' | 'shrink' | 'spread' | 'develop' | 'finish', ShaderMaterial>;
  private readonly unproject = new Matrix4();
  private readonly toWorld = new Matrix4();
  private readonly before = new Matrix4();
  private readonly clip = new Vector2();
  private readonly toShadow = [new Matrix4(), new Matrix4(), new Matrix4()];
  private readonly low = new Vector3();
  private readonly high = new Vector3();
  private readonly grade = new Vector4();
  private readonly bank = new Vector4();
  private readonly power = new Vector2();
  private fresh = true;

  constructor(private readonly game: Game, readonly width: number, readonly height: number, private readonly recipe: Recipe, private readonly sun: Sun, noise: Data3DTexture, private readonly meter: Meter) {
    this.frame.set(0, 0, width, height);
    const half = { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter };
    const small = { type: UnsignedInt101111Type, format: RGBFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter } as const;
    this.scene = this.make(width, height, { ...half, depthBuffer: true, samples: recipe.samples });
    this.scene.depthTexture = new DepthTexture(width, height, UnsignedIntType);
    this.lit = this.make(width, height, half);
    this.ldr = this.make(width, height, { ...half, type: UnsignedByteType });
    if (recipe.lens) for (let i = 0; i < 2; i++) this.soft.push(this.make(width >> 1, height >> 1, half));
    const flat = { type: FloatType, format: RedFormat, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter } as const;
    for (let i = 0; i < 2; i++) this.aims.push(this.make(1, 1, flat));
    const share = recipe.mistScale === 2;
    const w2 = width >> 1, h2 = height >> 1;
    this.near = recipe.slices || (recipe.steps && share) ? this.make(w2, h2, flat) : null;
    this.mistNear = !recipe.steps ? null : share ? this.near : this.make(Math.floor(width / recipe.mistScale), Math.floor(height / recipe.mistScale), flat);
    if (recipe.slices) for (let i = 0; i < 2; i++) this.occlusion.push(this.make(w2, h2, { ...flat, type: UnsignedByteType }));
    if (this.mistNear) for (let i = 0; i < 2; i++) this.mist.push(this.make(this.mistNear.width, this.mistNear.height, half));
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const w = Math.max(1, width >> (i + 1)), h = Math.max(1, height >> (i + 1));
      this.down.push(this.make(w, h, small));
      if (i < BLOOM_LEVELS - 1) this.up.push(this.make(w, h, small));
    }

    const depth = { value: this.scene.depthTexture }, near = { value: this.near?.texture ?? null }, mistNear = { value: this.mistNear?.texture ?? null };
    const fit = { value: this.fit }, aperture = { value: 0 };
    const view = { unproject: { value: this.unproject }, toWorld: { value: this.toWorld }, clip: { value: this.clip }, frame: { value: this.frame }, fit };
    this.passes = {
      halve: screen(HALVE, { ...view, depth }, { SCALE: 2 }),
      // Its own material: SCALE is compiled in, so one material cannot serve both sizes.
      thin: screen(HALVE, { ...view, depth }, { SCALE: recipe.mistScale }),
      occlude: screen(OCCLUSION, { ...view, frame: { value: new Vector4() }, near, texel: { value: new Vector2(1 / w2, 1 / h2) }, pixels: { value: 1 } }, { SLICES: Math.max(1, recipe.slices), TAPS: Math.max(1, recipe.taps) }),
      smooth: screen(SMOOTH, { fit, near: { value: null }, map: { value: null } }),
      bank: screen(MIST, withAir({ ...view, frame: { value: new Vector4() }, near: mistNear, noise: { value: noise }, shadow0: { value: null }, shadow1: { value: null }, shadow2: { value: null }, toShadow: { value: this.toShadow }, power: { value: this.power }, bank: { value: this.bank }, front: { value: new Vector3() }, frontAt: { value: blizzard.at } }), { STEPS: Math.max(1, recipe.steps), AE_COARSE: 1 }),
      compose: screen(COMPOSE, withAir({
        ...view, depth, near, mistNear, noise: { value: noise }, project: { value: this.project }, lens: { value: this.lens }, lensWay: { value: this.lensWay }, lensCount: { value: 0 },
        scene: { value: this.scene.texture }, occlusion: { value: this.occlusion[1]?.texture ?? null }, mist: { value: this.mist[1]?.texture ?? null },
      }), {
        ...(recipe.slices ? { OCCLUDE: 1 } : {}), ...(recipe.steps ? { BANKS: 1 } : {}), ...(recipe.mirror && this.near ? { MIRROR: 1 } : {}),
      }),
      aim: screen(AIM, { ...view, depth, before: { value: null }, subject: { value: this.subject } }),
      lens: screen(LENS, { ...view, frame: { value: new Vector4() }, depth, map: { value: this.lit.texture }, aim: { value: null }, aperture }),
      melt: screen(MELT, { fit, map: { value: this.soft[0]?.texture ?? null } }),
      first: screen(SHRINK, { fit, map: { value: this.lit.texture }, texel: { value: new Vector2(1 / width, 1 / height) } }, { FIRST: 1 }),
      shrink: screen(SHRINK, { fit, map: { value: null }, texel: { value: new Vector2() } }),
      spread: screen(SPREAD, { fit, map: { value: null }, wide: { value: null }, texel: { value: new Vector2() }, amount: { value: 0.62 } }),
      develop: screen(DEVELOP, {
        ...view, depth, scene: { value: this.lit.texture }, bloom: { value: this.up[0].texture }, before: { value: this.before }, grade: { value: this.grade }, low: { value: this.low }, high: { value: this.high },
        speed: { value: 0 }, storm: { value: new Vector3() }, frost: { value: new Vector4() }, ferns, clock: { value: 0 }, glowFit: { value: this.fit }, soft: { value: this.soft[1]?.texture ?? null }, aim: { value: null }, aperture,
      }, { ...(recipe.blur ? { BLUR: 1 } : {}), ...(recipe.lens ? { LENS: 1 } : {}) }),
      finish: screen(FINISH, { fit, map: { value: this.ldr.texture }, texel: { value: new Vector2(1 / width, 1 / height) }, sharp: { value: SHARP }, clock: { value: 0 }, frame: { value: this.frame } }),
    };
  }

  /** The finished glow of the whole picture; tiles borrow it so the glow crosses their borders. */
  get glow(): Texture { return this.up[0].texture; }

  /** Where the scene and the effects are drawn, for warming up. */
  get stages(): { scene: WebGLRenderTarget; lit: WebGLRenderTarget } { return { scene: this.scene, lit: this.lit }; }
  /** Holds the focus distance. */
  get aim(): Texture { return this.aims[0].texture; }

  /** Uses only a part of every target: the inner resolution changes at no cost. */
  setScale(scale: number): void {
    if (scale === this.scale) return;
    this.scale = scale;
    for (const t of this.targets) t.viewport.set(0, 0, Math.ceil(t.width * scale), Math.ceil(t.height * scale));
    this.fit.set(scale, scale);
    this.passes.finish.uniforms.sharp.value = SHARP + (1 - scale) * 0.9;
    this.frame.set(0, 0, this.width * scale, this.height * scale);
    (this.passes.occlude.uniforms.texel.value as Vector2).set(1 / ((this.width >> 1) * scale), 1 / ((this.height >> 1) * scale));
  }

  /** With a borrowed glow this chain skips its own; the same goes for the focus. */
  draw(camera: PerspectiveCamera, mood: Mood, out: WebGLRenderTarget | null, exposure: Exposure, glow?: Texture, aim?: Texture): void {
    const { renderer, scene } = this.game, { passes: p, meter, recipe } = this;
    meter.run('scene and shadows', () => { renderer.setRenderTarget(this.scene); renderer.render(scene, camera); });
    standAt(camera);

    this.unproject.copy(camera.projectionMatrixInverse); this.toWorld.copy(camera.matrixWorld); this.clip.set(camera.near, camera.far); this.project.copy(camera.projectionMatrix);
    if (this.near) meter.run('half depth', () => fill(renderer, p.halve, this.near));
    if (recipe.slices) meter.run('occlusion', () => {
      p.occlude.uniforms.pixels.value = (this.frame.w * 0.25) / Math.tan((camera.fov * Math.PI) / 360);
      (p.occlude.uniforms.frame.value as Vector4).copy(this.frame).multiplyScalar(0.5);
      fill(renderer, p.occlude, this.occlusion[0]);
      this.smooth(this.near!, this.occlusion);
    });
    if (this.mistNear) meter.run('mist and shafts', () => {
      if (this.mistNear !== this.near) fill(renderer, p.thin, this.mistNear);
      this.sun.lights.forEach((l, i) => { p.bank.uniforms[`shadow${i}`].value = l.shadow.map?.depthTexture ?? null; this.toShadow[i].copy(l.shadow.matrix); });
      this.power.set(1, 0.00009 * mood.level('shafts'));
      this.bank.set(0.0022 * mood.level('banks') * thinning(this.game.camera.position.y, mood.level('mistBase')), mood.level('mistBase'), 1 / (mood.level('mistHeight') * 1.15), 0);
      (p.bank.uniforms.front.value as Vector3).set(150, blizzard.radius, blizzard.wall);
      (p.bank.uniforms.frame.value as Vector4).copy(this.frame).divideScalar(recipe.mistScale);
      fill(renderer, p.bank, this.mist[0]);
      this.smooth(this.mistNear!, this.mist);
    });
    meter.run('compose', () => { this.bend(camera); fill(renderer, p.compose, this.lit); });

    meter.run('effects', () => {
      effectUniforms.sceneColour.value = this.scene.texture; effectUniforms.sceneDepth.value = this.scene.depthTexture;
      effectUniforms.clip.value.copy(this.clip); effectUniforms.target.value.set(this.width, this.height);
      const clear = renderer.autoClear;
      renderer.autoClear = false; renderer.setRenderTarget(this.lit); renderer.render(effectScene, camera); renderer.autoClear = clear;
    });

    p.lens.uniforms.aperture.value = this.soft.length && exposure.depth > 0.01 ? 0.075 * exposure.depth : 0;
    if (this.soft.length && (exposure.depth > 0.01 || this.fresh)) meter.run('depth of field', () => {
      if (!aim) {
        this.subject.set(exposure.subject, this.fresh ? 1 : exposure.follow);
        p.aim.uniforms.before.value = this.aims[0].texture;
        fill(renderer, p.aim, this.aims[1]); this.aims.reverse();
      }
      p.lens.uniforms.aim.value = p.develop.uniforms.aim.value = aim ?? this.aim;
      (p.lens.uniforms.frame.value as Vector4).copy(this.frame).multiplyScalar(0.5);
      fill(renderer, p.lens, this.soft[0]); fill(renderer, p.melt, this.soft[1]);
    });
    if (!glow) meter.run('bloom', () => this.bloom());
    meter.run('develop', () => {
      const u = p.develop.uniforms;
      u.bloom.value = glow ?? this.glow; u.glowFit.value = glow ? this.whole : this.fit; u.clock.value = this.game.clock; // The surge streaks the picture by itself; both together would double every bright line.
      u.speed.value = this.fresh ? 0 : exposure.shutter * (1 - 0.75 * impact.surge);
      this.grade.set(mood.level('exposure'), mood.level('contrast'), mood.level('saturation'), mood.level('bloom'));
      mood.tone('low', this.low); mood.tone('high', this.high);
      (u.storm.value as Vector3).set(impact.surge, impact.flash, impact.gloom); (u.frost.value as Vector4).set(impact.frost, impact.ice, impact.crack, impact.strain);
      fill(renderer, p.develop, this.ldr);
    });
    p.finish.uniforms.clock.value = this.game.clock;
    meter.run('finish', () => fill(renderer, p.finish, out));
    this.before.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.fresh = false;
  }

  dispose(): void {
    this.scene.depthTexture?.dispose();
    this.targets.forEach((t) => t.dispose());
    Object.values(this.passes).forEach((p) => p.dispose());
  }

  /** Projects the bent places onto this picture. */
  private bend(camera: PerspectiveCamera): void {
    const u = this.passes.compose.uniforms, high = camera.projectionMatrix.elements[5] * 0.5;
    let n = 0;
    for (let i = 0; i < lenses.count; i++) {
      const l = lenses.pool[i], away = -this.spot.copy(l.at).applyMatrix4(camera.matrixWorldInverse).z;
      if (away < 0.5) continue;
      this.tip.copy(l.at).add(l.way).project(camera); this.spot.copy(l.at).project(camera);
      const x = this.spot.x * 0.5 + 0.5, y = this.spot.y * 0.5 + 0.5, size = high / away;
      this.lens[n].set(x, y, l.radius * size, l.strength * (l.width > 0 ? 1 : Math.min(1, size * 1.6)));
      this.lensWay[n].set(((this.tip.x - this.spot.x) * 0.5 * this.frame.z) / this.frame.w, (this.tip.y - this.spot.y) * 0.5, l.width * size, away);
      n++;
    }
    u.lensCount.value = n;
  }

  private make(w: number, h: number, options: ConstructorParameters<typeof WebGLRenderTarget>[2]): WebGLRenderTarget {
    const target = new WebGLRenderTarget(w, h, options);
    this.targets.push(target);
    return target;
  }

  private smooth(guide: WebGLRenderTarget, pair: WebGLRenderTarget[]): void {
    const u = this.passes.smooth.uniforms;
    u.near.value = guide.texture; u.map.value = pair[0].texture;
    fill(this.game.renderer, this.passes.smooth, pair[1]);
  }

  private bloom(): void {
    const { renderer } = this.game, { first, shrink, spread } = this.passes, last = BLOOM_LEVELS - 1;
    fill(renderer, first, this.down[0]);
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      const from = this.down[i - 1];
      shrink.uniforms.map.value = from.texture; (shrink.uniforms.texel.value as Vector2).set(1 / from.width, 1 / from.height);
      fill(renderer, shrink, this.down[i]);
    }
    for (let i = last - 1; i >= 0; i--) {
      const wide = i === last - 1 ? this.down[last] : this.up[i + 1];
      spread.uniforms.map.value = this.down[i].texture; spread.uniforms.wide.value = wide.texture;
      (spread.uniforms.texel.value as Vector2).set(1 / wide.width, 1 / wide.height);
      fill(renderer, spread, this.up[i]);
    }
  }
}
