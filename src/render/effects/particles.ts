import { Color, DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, type InstancedBufferGeometry, Vector3, type ShaderMaterial } from 'three';
import { effectScene } from '../stage';
import { effectMaterial, quads } from './shared';

const CAPACITY = 7000, STRIDE = 16;

/** streak: a line along its motion. puff: lit smoke, dust or mist. spot: a soft light. leaf: a tumbling leaf or petal. chip: a splinter of stone or metal. */
export const SHAPE = { streak: 0, puff: 1, spot: 2, leaf: 3, chip: 4 } as const;

export interface Grain {
  shape: number; life: number; size: number;
  /** Size added per second, speed lost per second, metres per second squared downwards. */
  grow: number; drag: number; fall: number;
  colour: Color;
  /** Brightness of lights, opacity of puffs. */
  strength: number;
}

/** Every spark, puff and spot is written once and then moves on the GPU; nothing is touched again until its slot is reused. */
export class Particles {
  private readonly data = new Float32Array(CAPACITY * STRIDE);
  private readonly buffer = new InstancedInterleavedBuffer(this.data, STRIDE);
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly clock = { value: 0 };
  /** Velocity of the camera: streaks show motion as it is seen. */
  readonly pace = { value: new Vector3() };
  private next = 0;
  private written = 0;
  private ends = 0;

  constructor() {
    this.buffer.setUsage(DynamicDrawUsage);
    const g = quads();
    ['start', 'motion', 'tint', 'trait'].forEach((name, i) => g.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.mesh = new Mesh(g, effectMaterial(VERTEX, FRAGMENT, { clock: this.clock, pace: this.pace }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 2;
    effectScene.add(this.mesh);
  }

  add(g: Grain, at: Vector3, vx: number, vy: number, vz: number, vary = 0.3): void {
    const o = this.next * STRIDE, d = this.data, k = 1 - vary * Math.random(), life = g.life * k;
    d[o] = at.x; d[o + 1] = at.y; d[o + 2] = at.z; d[o + 3] = this.clock.value;
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
    d[o + 8] = g.colour.r * g.strength; d[o + 9] = g.colour.g * g.strength; d[o + 10] = g.colour.b * g.strength; d[o + 11] = g.size * k;
    d[o + 12] = g.shape + (g.shape === SHAPE.puff ? Math.min(0.99, g.strength) : 0); d[o + 13] = g.grow; d[o + 14] = g.drag; d[o + 15] = g.fall;
    this.next = (this.next + 1) % CAPACITY; this.written++;
    this.ends = Math.max(this.ends, this.clock.value + life);
  }

  update(clock: number): void {
    this.clock.value = clock;
    if (this.written) {
      const n = Math.min(this.written, CAPACITY), from = (this.next - n + CAPACITY) % CAPACITY, first = Math.min(n, CAPACITY - from);
      this.buffer.addUpdateRange(from * STRIDE, first * STRIDE);
      if (n > first) this.buffer.addUpdateRange(0, (n - first) * STRIDE);
      this.buffer.needsUpdate = true; this.written = 0;
      this.mesh.geometry.instanceCount = Math.max(this.mesh.geometry.instanceCount, n > first ? CAPACITY : this.next);
    }
    this.mesh.visible = clock < this.ends;
    if (!this.mesh.visible) { this.next = 0; this.mesh.geometry.instanceCount = 0; }
  }

  clear(): void {
    this.data.fill(0); this.next = this.written = 0; this.ends = 0;
    this.buffer.needsUpdate = true; this.mesh.geometry.instanceCount = 0;
  }
}

const VERTEX = /* glsl */`
uniform vec4 aeAir[12];
attribute vec4 start, motion, tint, trait;
uniform float clock;
uniform vec3 pace;
varying vec2 vAt;
varying float vSun;
varying vec4 vTint;
varying vec3 vKind;
void main() {
  float age = clock - start.w, t = age / max(motion.w, 1e-4);
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float drag = max(trait.z, 1e-3), kept = exp(-drag * age), shape = floor(trait.x);
  vec3 p = start.xyz + motion.xyz * (1.0 - kept) / drag, v = motion.xyz * kept;
  p.y -= 0.5 * trait.w * age * age; v.y -= trait.w * age;
  float size = tint.w + trait.y * age, seed = fract(start.x * 7.31 + start.z * 3.77 + start.w * 91.7);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), at;
  if (shape < 0.5) {
    vec3 way = (v - pace * 0.9) * 0.011, eye = p - cameraPosition;
    float len = clamp(length(way), size, 0.16 + size * 7.0);
    way = normalize(way + vec3(0.0, 1e-4, 0.0));
    vec3 side = normalize(cross(way, eye));
    float wide = atLeast(size * (1.0 - t * 0.6), 0.8, p);
    at = p + way * position.y * len + side * position.x * wide;
  } else if (shape > 2.5) {
    // Turns about two axes at its own pace, slower as it settles.
    float a = seed * 6.2832 + age * (4.0 + 9.0 * seed) * (0.4 + 0.6 * kept), b = seed * 40.0 + age * (3.0 + 7.0 * fract(seed * 7.0)) * (0.4 + 0.6 * kept);
    vec3 u = vec3(cos(a), sin(a) * sin(b), sin(a) * cos(b)), w = vec3(0.0, cos(b), -sin(b));
    if (shape < 3.5) p += vec3(sin(age * 2.3 + seed * 20.0), 0.35 * sin(age * 3.1 + seed * 9.0), cos(age * 1.9 + seed * 30.0)) * min(age, 1.0) * 0.8;
    at = p + (u * position.x * (shape < 3.5 ? 0.6 : 0.85) + w * position.y) * atLeast(size, 0.9, p);
    vec3 n = normalize(cross(u, w));
    vSun = shape < 3.5 ? 0.25 + 0.75 * abs(dot(n, aeAir[0].xyz)) : max(dot(n * sign(dot(n, cameraPosition - p)), aeAir[0].xyz), 0.0);
  } else {
    float a = seed * 6.2832 + age * (seed - 0.5) * 1.6, c = cos(a), s = sin(a);
    vec2 q = shape < 1.5 ? mat2(c, s, -s, c) * position.xy : position.xy;
    at = p + (right * q.x + up * q.y) * size;
  }
  vAt = position.xy; vTint = vec4(tint.rgb, t); vKind = vec3(shape, fract(trait.x), seed);
  finish(at);
}`;

const FRAGMENT = /* glsl */`
varying vec2 vAt;
varying vec4 vTint;
varying vec3 vKind;
varying float vSun;
void main() {
  float t = vTint.w, r = dot(vAt, vAt), clear = vKind.x < 0.5 ? smoothstep(2.5, 9.0, vAway) : smoothstep(0.6, vKind.x > 1.5 && vKind.x < 2.5 ? 8.0 : 3.0, vAway);
  vec4 c;
  if (vKind.x < 0.5) {
    float body = exp(-vAt.x * vAt.x * 5.0) * (1.0 - vAt.y * vAt.y);
    c = vec4(mix(vTint.rgb, vec3(dot(vTint.rgb, vec3(0.4))), exp(-t * 9.0) * 0.35) * body * (1.0 - t * t), 0.0) * soften(0.15);
  } else if (vKind.x < 1.5) {
    if (r > 1.0) discard;
    vec3 n = texture(noise, vec3(vAt * 0.22 + vKind.z * 7.0, vKind.z + t * 0.16)).rgb;
    float body = smoothstep(0.1, 0.75, (1.0 - r) * (n.r * 0.9 + n.b * 0.5) - t * 0.22);
    float a = body * vKind.y * smoothstep(0.0, 0.08, t) * (1.0 - t) * (1.0 - t) * soften(1.6) * smoothstep(1.0, 9.0, vAway);
    vec3 ray = normalize(vWorld - cameraPosition);
    float through = pow(max(dot(ray, aeAir[0].xyz), 0.0), 5.0);
    vec3 light = mix(aeAir[1].rgb, aeAir[2].rgb, 0.35) * (0.62 + 0.3 * vAt.y) + aeAir[7].rgb * (0.09 + 0.28 * through) * aeDapple(vWorld);
    c = vec4(vTint.rgb / max(vKind.y, 0.01) * light * a, a);
  } else if (vKind.x > 2.5) {
    float edge = vKind.x < 3.5 ? length(vec2(vAt.x * (1.0 + 0.6 * vAt.y), vAt.y)) : max(abs(vAt.x) * (0.8 + 0.4 * vKind.z), abs(vAt.y)) + 0.35 * abs(vAt.x + vAt.y * (vKind.z - 0.5));
    float a = smoothstep(1.0, 0.8, edge) * smoothstep(1.0, 0.75, t);
    if (a < 0.01) discard;
    float vein = vKind.x < 3.5 ? 0.75 + 0.35 * smoothstep(0.0, 0.18, abs(vAt.x)) : 0.7 + 0.5 * fract(vKind.z * 13.0);
    c = vec4(vTint.rgb * vein * (aeAir[1].rgb * 0.75 + aeAir[7].rgb * 0.3 * vSun * aeDapple(vWorld)) * a, a) * soften(0.05);
  } else {
    float body = exp(-r * 5.0) * (1.0 - r);
    if (r > 1.0) discard;
    c = vec4(vTint.rgb * body * (1.0 - t) * (1.0 - t), 0.0) * soften(1.0);
  }
  gl_FragColor = fade(c * clear);
}`;
