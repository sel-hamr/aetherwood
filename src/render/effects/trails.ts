import {
  BufferAttribute, BufferGeometry, Color, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, MathUtils, Mesh, NearestFilter, Object3D, Quaternion, RGBAFormat, SkinnedMesh, Vector3,
  type InstancedBufferGeometry, type ShaderMaterial,
} from 'three';
import type { Game, Racer, RiderModel } from '../../shared/types';
import { effectScene, lenses } from '../stage';
import { effectMaterial, quads } from './shared';

/** Three engines and two wing tips per racer. */
const ROWS = 5, RIDERS = 12, RIBBONS = RIDERS * ROWS, FLAMES = RIDERS * 3, LONG = 40;
/** Seconds between two points of a ribbon. */
const BEAT = 1 / 36;
/** Riders closer than this get shimmering air behind their engines. */
const HAZE = 45;

/** Finds where a wing ends: the bone that carries it, and the outermost point of the skin in that bone's space. */
function tipsOf(model: RiderModel): { bone: Object3D; at: Vector3 }[] {
  const found: { bone: Object3D; at: Vector3 }[] = [];
  model.root.traverse((o) => {
    if (found.length || !(o instanceof SkinnedMesh)) return;
    const { bones, boneInverses } = o.skeleton, left = bones.findIndex((b) => b.name === 'wing_l_2'), right = bones.findIndex((b) => b.name === 'wing_r_2');
    const skin = o.geometry.getAttribute('skinIndex'), weight = o.geometry.getAttribute('skinWeight'), p = o.geometry.getAttribute('position');
    if (left < 0 || right < 0 || !skin) return;
    for (const b of [left, right]) {
      const far = new Vector3(), v = new Vector3();
      for (let i = 0; i < p.count; i += 3) {
        if (skin.getX(i) !== b || weight.getX(i) < 0.6) continue;
        v.fromBufferAttribute(p, i);
        if (Math.abs(v.x) > Math.abs(far.x)) far.copy(v);
      }
      if (far.lengthSq() > 0.01) found.push({ bone: bones[b], at: far.applyMatrix4(boneInverses[b]) });
    }
    if (found.length < 2) found.length = 0;
  });
  return found;
}

/** Light and vapour behind every glider. Points live in a small texture; a static strip reads them. */
export class Trails {
  private readonly points = new Float32Array(LONG * RIBBONS * 4);
  private readonly map = new DataTexture(this.points, LONG, RIBBONS, RGBAFormat, FloatType);
  private readonly tints = Array.from({ length: RIDERS }, () => new Color());
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly glow: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly spots = new InstancedBufferAttribute(new Float32Array(FLAMES * 2 * 4), 4).setUsage(DynamicDrawUsage);
  private readonly aims = new InstancedBufferAttribute(new Float32Array(FLAMES * 2 * 4), 4).setUsage(DynamicDrawUsage);
  private readonly hues = new InstancedBufferAttribute(new Float32Array(FLAMES * 2 * 3), 3).setUsage(DynamicDrawUsage);
  private readonly heat = new Float32Array(RIDERS);
  private readonly kick = new Float32Array(RIDERS);
  private readonly vapour = new Float32Array(RIDERS);
  private readonly fresh = new Uint8Array(RIDERS).fill(1);
  private readonly beat = { value: 0 };
  private tips: { bone: Object3D; at: Vector3 }[][] = [];
  private count = 0;
  private readonly at = new Vector3();
  private readonly back = new Vector3();
  private readonly turn = new Quaternion();

  constructor() {
    this.map.minFilter = this.map.magFilter = NearestFilter;
    const spot = new Float32Array(RIBBONS * LONG * 2 * 3), index: number[] = [];
    for (let r = 0; r < RIBBONS; r++) for (let i = 0; i < LONG; i++) {
      const v = (r * LONG + i) * 2;
      spot.set([i, r, -1, i, r, 1], v * 3);
      if (i < LONG - 1) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    const strip = new BufferGeometry();
    strip.setAttribute('position', new BufferAttribute(spot, 3)); strip.setIndex(index);
    this.mesh = new Mesh(strip, effectMaterial(RIBBON_VERTEX, RIBBON_FRAGMENT, { points: { value: this.map }, tints: { value: this.tints }, beat: this.beat }));
    this.mesh.renderOrder = 3;
    const g = quads();
    g.setAttribute('spot', this.spots); g.setAttribute('aim', this.aims); g.setAttribute('hue', this.hues);
    this.glow = new Mesh(g, effectMaterial(GLOW_VERTEX, GLOW_FRAGMENT));
    this.glow.renderOrder = 4;
    for (const m of [this.mesh, this.glow]) { m.frustumCulled = false; m.visible = false; effectScene.add(m); }
  }

  follow(racers: Racer[], models: RiderModel[]): void {
    this.count = Math.min(RIDERS, racers.length);
    racers.slice(0, RIDERS).forEach((r, i) => this.tints[i].set(r.outfit.glow));
    this.tips = models.slice(0, RIDERS).map(tipsOf);
    this.fresh.fill(1); this.heat.fill(0.5); this.kick.fill(0); this.vapour.fill(0);
    this.mesh.geometry.setDrawRange(0, this.count * ROWS * (LONG - 1) * 6);
    this.glow.geometry.instanceCount = this.count * 6;
    this.mesh.visible = this.glow.visible = this.count > 0;
  }

  /** A short burst of flame on top of what the engine does. */
  flare(i: number, power: number): void { this.kick[i] = Math.max(this.kick[i], power); }

  update(game: Game, racers: Racer[], models: RiderModel[]): void {
    if (!this.count) return;
    this.beat.value += game.dt;
    const push = this.beat.value >= BEAT;
    if (push) this.beat.value %= BEAT;
    for (let i = 0; i < this.count; i++) {
      const r = racers[i], model = models[i], speed = r.velocity.length();
      const want = r.out ? 0 : r.stunned > 0 ? 0.1 : r.rev > 0 ? 0.35 + r.rev * 0.9 : r.braking ? 0.3 : r.boosting ? 1.45 : speed < 12 ? 0.34 : 0.62;
      this.heat[i] += (want - this.heat[i]) * Math.min(1, game.dt * 7);
      this.kick[i] *= Math.exp(-game.dt * 5);
      const heat = this.heat[i] + this.kick[i];
      // Air pressed off the wings condenses when they work hard.
      const load = r.stunned > 0 || r.out ? 0 : Math.max(Math.abs(r.turn), Math.max(0, r.pitch) * 0.9) * MathUtils.smoothstep(speed, 48, 92) + (r.spin > 0 ? 0.7 : 0);
      this.vapour[i] += (MathUtils.smoothstep(load, 0.4, 0.85) - this.vapour[i]) * Math.min(1, game.dt * 5);
      model.root.getWorldQuaternion(this.turn);
      this.back.set(0, 0, 1).applyQuaternion(this.turn);
      const fresh = this.fresh[i] === 1;
      for (let e = 0; e < 3; e++) {
        const engine = model.engines[Math.min(e, model.engines.length - 1)];
        engine.updateWorldMatrix(true, false);
        this.at.setFromMatrixPosition(engine.matrixWorld);
        this.ribbon(i * ROWS + e, push, fresh, heat);
        this.flame((i * 3 + e) * 2, heat * (e ? 0.62 : 1), this.tints[i]);
        if (!e && heat > 0.2 && this.at.distanceToSquared(game.camera.position) < HAZE * HAZE) {
          this.back.multiplyScalar(1.6 + heat * 2.2); lenses.add(this.at, this.back, 0.62, 0, 0.0055 * Math.min(1.5, heat)); this.back.normalize();
        }
      }
      for (let e = 0; e < 2; e++) {
        const tip = this.tips[i][e];
        if (tip) { tip.bone.updateWorldMatrix(true, false); this.at.copy(tip.at).applyMatrix4(tip.bone.matrixWorld); }
        this.ribbon(i * ROWS + 3 + e, push, fresh, tip ? this.vapour[i] : 0);
      }
      this.fresh[i] = 0;
    }
    this.map.needsUpdate = true;
    this.spots.needsUpdate = this.aims.needsUpdate = this.hues.needsUpdate = true;
  }

  private ribbon(row: number, push: boolean, fresh: boolean, heat: number): void {
    const p = this.points, o = row * LONG * 4, { x, y, z } = this.at;
    // Put back on the route after a fall: start over instead of drawing a line across the land.
    const jumped = (p[o] - x) ** 2 + (p[o + 1] - y) ** 2 + (p[o + 2] - z) ** 2 > 900;
    if (fresh || jumped) for (let i = 0; i < LONG; i++) { p[o + i * 4] = x; p[o + i * 4 + 1] = y; p[o + i * 4 + 2] = z; p[o + i * 4 + 3] = 0; }
    else if (push) p.copyWithin(o + 4, o, o + (LONG - 1) * 4);
    p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = heat;
  }

  private flame(slot: number, heat: number, hue: Color): void {
    for (let k = 0; k < 2; k++) {
      this.spots.setXYZW(slot + k, this.at.x, this.at.y, this.at.z, heat);
      this.aims.setXYZW(slot + k, this.back.x, this.back.y, this.back.z, k);
      this.hues.setXYZ(slot + k, hue.r, hue.g, hue.b);
    }
  }
}

const RIBBON_VERTEX = /* glsl */`
uniform highp sampler2D points;
uniform highp sampler3D noise;
uniform vec3 tints[${RIDERS}];
uniform float beat;
varying vec4 vSpot;
varying vec4 vTint;
varying float vRun;
vec4 point(int i, int row) { return texelFetch(points, ivec2(clamp(i, 0, ${LONG - 1}), row), 0); }
void main() {
  int i = int(position.x), row = int(position.y), part = row % ${ROWS};
  vec4 p = point(i, row), a = point(i - 1, row), b = point(i + 1, row);
  vec3 way = a.xyz - b.xyz;
  float len = length(way);
  way = len > 1e-4 ? way / len : vec3(0.0, 0.0, 1.0);
  // Age of this point as a share of the whole ribbon; the first one is always the engine itself.
  float age = i == 0 ? 0.0 : (float(i - 1) + beat * ${(1 / BEAT).toFixed(1)}) / ${(LONG - 2).toFixed(1)};
  vec3 side = cross(way, p.xyz - cameraPosition);
  side /= max(length(side), 1e-4);
  // A flame draws together behind the engine, then frays and thins to nothing. Vapour spreads instead.
  float wide = part == 0 ? 0.2 * exp(-age * 9.0) + 0.1 + 0.26 * sqrt(age) : part < 3 ? 0.07 * exp(-age * 9.0) + 0.035 + 0.1 * sqrt(age) : 0.035 + 0.5 * age;
  vec3 curl = texture(noise, p.xyz / 23.0).gba - 0.55;
  vec3 at = p.xyz + curl * age * (part < 3 ? 1.5 : 0.7);
  wide = atLeast(wide * (1.0 - age * age), 0.7, at);
  float shown = part == 0 ? smoothstep(0.4, 1.4, p.w) * 0.75 + 0.1 : part < 3 ? 0.04 + p.w * 0.2 : p.w;
  vSpot = vec4(position.z, age, part < 3 ? 0.0 : 1.0, p.w);
  vTint = vec4(tints[row / ${ROWS}], shown * smoothstep(0.02, 0.25, p.w));
  vRun = dot(p.xyz, vec3(0.71, 0.4, 0.58)) * 0.05 + float(row) * 3.1;
  finish(at + side * position.z * wide);
}`;

const RIBBON_FRAGMENT = /* glsl */`
varying vec4 vSpot;
varying vec4 vTint;
varying float vRun;
void main() {
  float x = abs(vSpot.x), age = min(vSpot.y, 1.0), near = smoothstep(6.0, 24.0, vAway), left = 1.0 - age;
  float silk = texture(noise, vec3(vSpot.x * 0.09 + vRun * 0.02, vRun, vRun * 0.11)).a;
  if (vSpot.z > 0.5) {
    // Vapour: thin cloud, lit like cloud.
    float a = exp(-x * x * 5.0) * left * left * smoothstep(0.0, 0.03, age) * smoothstep(0.25, 0.7, silk + left * 0.35) * vTint.a * 0.8 * smoothstep(1.5, 6.0, vAway) * soften(0.4);
    gl_FragColor = fade(vec4((mix(aeAir[1].rgb, aeAir[2].rgb, 0.4) * 1.2 + aeAir[7].rgb * 0.09) * a, a));
    return;
  }
  // The core cools from the middle outwards; the tail breaks into threads.
  float torn = mix(1.0, smoothstep(0.42, 0.78, silk + left * 0.12) * 1.25, smoothstep(0.03, 0.3, age));
  float core = exp(-x * x * 26.0) * exp(-age * 7.0), halo = exp(-x * x * 5.0) * (1.0 - x * x), tail = left * left * left * torn;
  vec3 hot = mix(vTint.rgb, vec3(1.0), 0.3) * core * 1.5, cool = vTint.rgb * mix(vec3(1.0), vTint.rgb, age) * halo * 0.85;
  gl_FragColor = fade(vec4((hot + cool) * tail * vTint.a, 0.0) * soften(0.3) * near);
}`;

const GLOW_VERTEX = /* glsl */`
attribute vec4 spot, aim;
attribute vec3 hue;
varying vec2 vAt;
varying vec4 vHue;
varying float vPart;
void main() {
  vec3 p = spot.xyz, at;
  float heat = spot.w;
  if (aim.w < 0.5) {
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float size = atLeast(0.26 + 0.2 * heat, 2.6, p);
    at = p + (right * position.x + up * position.y) * size + aim.xyz * 0.08;
  } else {
    float len = 0.3 + 1.55 * heat * (0.9 + 0.1 * sin(aeAir[0].w * 71.0 + aim.x * 40.0 + hue.r * 9.0));
    vec3 side = normalize(cross(aim.xyz, p - cameraPosition));
    at = p + aim.xyz * ((position.y * 0.5 + 0.47) * len - 0.1) + side * position.x * (0.1 + 0.045 * heat);
  }
  vAt = position.xy; vHue = vec4(hue, heat); vPart = aim.w;
  finish(at);
}`.replace('attribute vec4 spot', 'uniform vec4 aeAir[12];\nattribute vec4 spot');

const GLOW_FRAGMENT = /* glsl */`
varying vec2 vAt;
varying vec4 vHue;
varying float vPart;
void main() {
  float heat = vHue.w;
  vec3 c;
  if (vPart < 0.5) {
    float r = dot(vAt, vAt);
    if (r > 1.0) discard;
    c = vHue.rgb * (exp(-r * 8.0) * 0.42 + exp(-r * 70.0) * 1.3) * (1.0 - r);
  } else {
    // Tongues run down the jet and tear its edge; close to the nozzle it is nearly white, at the tip only the outfit colour is left.
    float y = vAt.y * 0.5 + 0.5, time = aeAir[0].w;
    float lick = texture(noise, vec3(vAt.x * 0.07, y * 0.3 - time * 2.7, vHue.r * 3.0 + time * 0.2)).r, fine = texture(noise, vec3(vAt.x * 0.19, y * 0.7 - time * 5.3, vHue.g * 5.0)).b;
    float x = (abs(vAt.x) + (lick - 0.5) * 0.5 * y) / mix(0.85, 0.3, y);
    float body = exp(-x * x * 3.4) * pow(1.0 - y, 1.25) * smoothstep(0.0, 0.03, y) * smoothstep(y * 0.75 - 0.15, y * 0.75 + 0.3, lick * 0.65 + fine * 0.45);
    float shock = 0.8 + 0.4 * pow(0.5 + 0.5 * cos(y * 30.0), 3.0) * smoothstep(0.8, 1.4, heat) * (1.0 - y);
    vec3 deep = vHue.rgb * vHue.rgb * 0.7 + vHue.rgb * 0.3;
    c = mix(mix(deep, vHue.rgb, 1.0 - y), vec3(1.0), exp(-x * x * 8.0) * (1.0 - y) * (1.0 - y) * 0.7) * 3.0 * body * shock;
  }
  gl_FragColor = fade(vec4(c * heat * soften(0.35), 0.0));
}`;
