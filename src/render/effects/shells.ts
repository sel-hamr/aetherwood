import { Color, DynamicDrawUsage, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Vector3, type ShaderMaterial } from 'three';
import { effectScene, lenses } from '../stage';
import { effectMaterial } from './shared';

const WARDS = 12, WAVES = 12, TOTAL = WARDS + WAVES;

/** shock is only bent air; the others also shine. */
export type WaveKind = 'gust' | 'blast' | 'ripple' | 'shock';
interface Wave { at: Vector3; colour: Color; age: number; life: number; reach: number; kind: number; follow: Vector3 | null }
const WAVE_KIND: Record<WaveKind, number> = { gust: 1, blast: 2, ripple: 3, shock: 4 };
/** Width of the pressure front as a share of its reach, and how hard it bends the view. */
const FRONT: Record<number, [number, number]> = { 1: [0.16, 0.03], 2: [0.3, 0.02], 3: [0.2, 0.012], 4: [0.14, 0.034] };

/** Bodies of light: the ward around a rider, and waves that race outwards from gusts, blasts and breaking wards. One draw call. */
export class Shells {
  private readonly place = new InstancedBufferAttribute(new Float32Array(TOTAL * 4), 4).setUsage(DynamicDrawUsage);
  private readonly tint = new InstancedBufferAttribute(new Float32Array(TOTAL * 4), 4).setUsage(DynamicDrawUsage);
  private readonly mode = new InstancedBufferAttribute(new Float32Array(TOTAL * 2), 2).setUsage(DynamicDrawUsage);
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly waves: Wave[] = Array.from({ length: WAVES }, () => ({ at: new Vector3(), colour: new Color(), age: 1, life: 0, reach: 1, kind: 1, follow: null }));
  private next = 0;
  private used = 0;

  constructor() {
    const ball = new IcosahedronGeometry(1, 12), g = new InstancedBufferGeometry();
    g.setAttribute('position', ball.getAttribute('position'));
    g.setAttribute('place', this.place); g.setAttribute('tint', this.tint); g.setAttribute('mode', this.mode);
    this.mesh = new Mesh(g, effectMaterial(VERTEX, FRAGMENT));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.visible = false;
    effectScene.add(this.mesh);
  }

  /** follow keeps the wave centred on something that moves. */
  wave(kind: WaveKind, at: Vector3, colour: Color, reach: number, life: number, follow: Vector3 | null = null): void {
    const w = this.waves[this.next];
    this.next = (this.next + 1) % WAVES;
    w.at.copy(at); w.colour.copy(colour); w.age = 0; w.life = life; w.reach = reach; w.kind = WAVE_KIND[kind]; w.follow = follow;
  }

  begin(): void { this.used = 0; }

  ward(at: Vector3, colour: Color, strength: number, seed: number): void {
    if (this.used < WARDS) this.put(at, 2.15 + 0.2 * (1 - strength), colour, strength, 0, seed);
  }

  finish(dt: number): void {
    for (const w of this.waves) {
      if (w.age >= w.life) continue;
      w.age += dt;
      const t = Math.min(1, w.age / w.life), radius = w.reach * (1 - (1 - t) ** 3) + 0.01, left = (1 - t) ** 1.5, [wide, bend] = FRONT[w.kind];
      lenses.add(w.follow ?? w.at, null, radius, w.reach * wide, bend * left);
      if (w.kind !== WAVE_KIND.shock) this.put(w.follow ?? w.at, radius, w.colour, left, w.kind, t);
    }
    this.mesh.geometry.instanceCount = this.used; this.mesh.visible = this.used > 0;
    if (this.used) this.place.needsUpdate = this.tint.needsUpdate = this.mode.needsUpdate = true;
  }

  clear(): void { for (const w of this.waves) w.age = w.life; }

  private put(at: Vector3, radius: number, colour: Color, strength: number, kind: number, seed: number): void {
    if (this.used === TOTAL) return;
    const i = this.used++;
    this.place.setXYZW(i, at.x, at.y, at.z, radius); this.tint.setXYZW(i, colour.r, colour.g, colour.b, strength); this.mode.setXY(i, kind, seed);
  }
}

const VERTEX = /* glsl */`
attribute vec4 place, tint;
attribute vec2 mode;
varying vec4 vTint;
varying vec2 vMode;
varying vec3 vNormal2;
varying float vRadius;
void main() {
  vTint = tint; vMode = mode; vNormal2 = position; vRadius = place.w;
  vec3 stretch = mode.x < 0.5 ? vec3(1.12, 0.9, 1.0) : vec3(1.0);
  finish(place.xyz + (mode.x < 0.5 ? vec3(0.0, 0.75, 0.0) : vec3(0.0)) + position * stretch * place.w);
}`;

const FRAGMENT = /* glsl */`
varying vec4 vTint;
varying vec2 vMode;
varying vec3 vNormal2;
varying float vRadius;
void main() {
  vec3 n = normalize(vNormal2), eye = normalize(cameraPosition - vWorld);
  float facing = abs(dot(n, eye)), rim = pow(1.0 - facing, 3.0), time = aeAir[0].w;
  bool front = dot(n, eye) > 0.0;
  vec3 light; float cover = 0.0;
  if (vMode.x < 0.5) {
    // Ward: a film of slow fire that thickens at its rim, with fine veins.
    vec3 q = n * 0.17 + vec3(vMode.y, time * 0.045, 0.0);
    vec3 bend = texture(noise, q * 1.3 + time * 0.02).gba - 0.5;
    float vein = pow(clamp(texture(noise, q * 1.7 + bend * 0.13).a * 1.14, 0.0, 1.0), 12.0), mist = texture(noise, q * 0.9 - bend * 0.2).r;
    // The film is never closed: it burns in patches that wander, so the figure inside stays clear and the outline breaks.
    float burn = smoothstep(0.38, 0.68, mist * 0.75 + bend.x * 0.5 + 0.12), thick = pow(1.0 - facing, 1.7);
    light = vTint.rgb * (thick * burn * 0.85 + rim * 0.16 + vein * (0.2 + thick * 1.3)) + vec3(1.0, 0.95, 0.85) * (rim * rim * burn * 0.3 + vein * thick * 0.55);
    light *= front ? 1.0 : 0.45;
    light *= smoothstep(0.0, 0.25, vTint.a) * (vTint.a < 0.22 ? 0.6 + 0.4 * sin(time * 34.0) : 1.0);
  } else if (vMode.x < 1.5) {
    // Gust: a wall of torn air. It bends light at the edge and carries streaks of mist.
    vec3 q = n * vec3(1.1, 2.4, 1.1) * 0.5 + vec3(0.0, vMode.y * 0.35, 0.0);
    float torn = smoothstep(0.42, 0.8, texture(noise, q).r * 0.6 + texture(noise, q * 3.1).g * 0.4);
    float edge = pow(1.0 - facing, 2.6), body = (edge * 0.8 + 0.025) * torn + rim * rim * 0.32;
    cover = body * vTint.a * 0.42;
    light = (aeHaze(-eye) * 1.3 + vTint.rgb * 0.22) * body * vTint.a;
  } else if (vMode.x < 2.5) {
    // Blast: fire that tears open as it grows.
    vec3 q = n * 0.4 + vec3(vMode.y * 0.2);
    float torn = texture(noise, q).r * 0.65 + texture(noise, q * 2.7).b * 0.5, left = smoothstep(0.42 + vMode.y * 0.45, 0.72 + vMode.y * 0.45, torn);
    light = mix(vTint.rgb, vec3(1.5, 0.95, 0.5), left * (1.0 - vMode.y)) * left * (0.12 + 0.5 * pow(1.0 - facing, 1.5)) * vTint.a * 0.9;
  } else {
    // Ripple: a skin of light that opens into threads.
    float web = texture(noise, n * 0.42 + vMode.y * 0.18).a, open = smoothstep(vMode.y * 0.7, vMode.y * 0.7 + 0.35, web);
    light = vTint.rgb * (pow(1.0 - facing, 2.5) * 0.5 + pow(1.0 - facing, 8.0)) * open * vTint.a * 0.75;
  }
  gl_FragColor = fade(vec4(light, cover) * soften(vMode.x < 0.5 ? 0.25 : 2.5) * smoothstep(0.3, 3.5, vAway));
}`;
