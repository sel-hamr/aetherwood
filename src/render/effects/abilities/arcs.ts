import { Color, DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, OneMinusSrcAlphaFactor, Vector3, ZeroFactor, type InstancedBufferGeometry, type ShaderMaterial } from 'three';
import { effectScene } from '../../stage';
import { effectMaterial, quads } from '../shared';

const CAPACITY = 32000, STRIDE = 8, FORKS = 96;

/** Same number in, same row of numbers out: an arc is not stored, it is drawn again from its seed until its beat is over. */
let state = 1;
export const seed = (n: number): void => { state = (Math.imul(n | 0, 0x9e3779b1) ^ 0x5bd1e995) >>> 0; };
export function roll(): number {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), state | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const swing = (): number => roll() * 2 - 1;

/** How an arc looks. width is half of the hot core in metres, wild its sideways swing as a share of its length. */
export interface Spark { colour: Color; width: number; power: number; wild: number; /** Forks per arc, and how often those fork again. */ forks: number; depth: number }

const way = new Vector3(), side = new Vector3(), rise = new Vector3();

/** Every line of lightning in the picture. Lines are written anew each frame into one buffer and drawn with one call. */
export class Arcs {
  private readonly data = new Float32Array(CAPACITY * STRIDE);
  private readonly buffer = new InstancedInterleavedBuffer(this.data, STRIDE);
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private used = 0;
  private readonly hue = new Color();
  /** Forks that still have to be drawn: start, end, width, power, depth. */
  private readonly forks = new Float32Array(FORKS * 9);
  private waiting = 0;

  constructor() {
    this.buffer.setUsage(DynamicDrawUsage);
    const g = quads();
    // Four neighbouring points of the same buffer: the segment from b to c, and what lies before and after it.
    ['a', 'b', 'c', 'd'].forEach((name, i) => {
      g.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * STRIDE));
      g.setAttribute(`${name}Light`, new InterleavedBufferAttribute(this.buffer, 4, i * STRIDE + 4));
    });
    const m = effectMaterial(VERTEX, FRAGMENT);
    // Alpha of the picture falls where lightning is: the speed blur leaves it alone.
    m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneMinusSrcAlphaFactor;
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    effectScene.add(this.mesh);
  }

  begin(): void { this.used = 0; }

  finish(): void {
    this.mesh.geometry.instanceCount = Math.max(0, this.used - 3);
    this.mesh.visible = this.used > 3;
    if (!this.used) return;
    this.buffer.clearUpdateRanges(); this.buffer.addUpdateRange(0, this.used * STRIDE); this.buffer.needsUpdate = true;
  }

  /** A free line: open, any number of points, close. */
  open(colour: Color): void { this.hue.copy(colour); this.first = true; }
  point(x: number, y: number, z: number, width: number, power: number): void {
    if (this.used > CAPACITY - 3) return;
    if (this.first) { this.put(x, y, z, -1, 0); this.first = false; }
    this.put(x, y, z, width, power);
  }
  close(): void {
    if (this.first || this.used > CAPACITY - 1) return;
    const o = (this.used - 1) * STRIDE, d = this.data;
    this.put(d[o], d[o + 1], d[o + 2], -1, 0);
  }
  private first = true;
  private put(x: number, y: number, z: number, width: number, power: number): void {
    const o = this.used++ * STRIDE, d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = width;
    d[o + 4] = this.hue.r; d[o + 5] = this.hue.g; d[o + 6] = this.hue.b; d[o + 7] = power;
  }

  /** A jagged, forking arc between two points. bulge bends its middle. An open end thins out to nothing. */
  bolt(from: Vector3, to: Vector3, s: Spark, open: boolean, bulge: Vector3 | null = null, power = 1): void {
    this.hue.copy(s.colour); this.waiting = 0;
    this.jag(from.x, from.y, from.z, to.x, to.y, to.z, s, s.width, s.power * power, open, s.depth, bulge);
    for (let i = 0; i < this.waiting; i++) {
      const o = i * 9, f = this.forks;
      this.jag(f[o], f[o + 1], f[o + 2], f[o + 3], f[o + 4], f[o + 5], s, f[o + 6], f[o + 7], true, f[o + 8], null);
    }
  }

  private jag(ax: number, ay: number, az: number, bx: number, by: number, bz: number, s: Spark, width: number, power: number, open: boolean, depth: number, bulge: Vector3 | null): void {
    way.set(bx - ax, by - ay, bz - az);
    const long = way.length();
    if (long < 0.02) return;
    way.multiplyScalar(1 / long);
    side.set(way.z, 0, -way.x); if (side.lengthSq() < 0.01) side.set(1, 0, 0); side.normalize(); rise.crossVectors(way, side);
    // Long straight runs between hard corners, with a finer tremble on top.
    const n = 7 + Math.floor(roll() * 5) + (long > 30 ? 8 : 0), wild = long * s.wild;
    let u0 = 0, v0 = 0, u1 = swing() * wild, v1 = swing() * wild, knot = 0, next = 2 + Math.floor(roll() * 3);
    this.first = true;
    for (let i = 0; i <= n; i++) {
      if (i === next) { u0 = u1; v0 = v1; u1 = swing() * wild; v1 = swing() * wild; knot = i; next = i + 1 + Math.floor(roll() * 3.4); }
      const inner = i > 0 && i < n, t = inner ? (i + swing() * 0.32) / n : i / n, k = Math.min(1, (i - knot) / (next - knot)), hold = open ? Math.min(1, t * 3) : Math.min(1, t * 4, (1 - t) * 4);
      const u = inner || open ? (u0 + (u1 - u0) * k + swing() * wild * 0.34) * hold : 0, v = inner || open ? (v0 + (v1 - v0) * k + swing() * wild * 0.34) * hold : 0;
      const b = bulge ? 4 * t * (1 - t) : 0, at = t * long;
      const x = ax + way.x * at + side.x * u + rise.x * v + (bulge ? bulge.x * b : 0), y = ay + way.y * at + side.y * u + rise.y * v + (bulge ? bulge.y * b : 0), z = az + way.z * at + side.z * u + rise.z * v + (bulge ? bulge.z * b : 0);
      const left = open ? 1 - t * t : 1;
      this.point(x, y, z, width * (0.25 + 0.75 * left) * (0.75 + 0.5 * roll()), power * left);
      if (depth >= 1 && inner && this.waiting < FORKS && roll() < s.forks / n) {
        const o = this.waiting++ * 9, f = this.forks, reach = long * (0.18 + 0.3 * roll()), p = swing() * 0.95, q = swing() * 0.95;
        f[o] = x; f[o + 1] = y; f[o + 2] = z;
        f[o + 3] = x + (way.x * 0.7 + side.x * p + rise.x * q) * reach; f[o + 4] = y + (way.y * 0.7 + side.y * p + rise.y * q) * reach; f[o + 5] = z + (way.z * 0.7 + side.z * p + rise.z * q) * reach;
        f[o + 6] = width * 0.5; f[o + 7] = power * 0.6 * left; f[o + 8] = depth - 1;
      }
    }
    this.close();
  }
}

/** How many core widths the glow reaches. Around a channel that fills the picture it ends sooner: its outer part costs most and shows least. */
const REACH = 'float reach(float r) { return mix(9.0, 5.5, smoothstep(12.0, 50.0, r)); }';

const VERTEX = /* glsl */`
attribute vec4 a, b, c, d, bLight, cLight;
varying vec2 vAt;
varying vec4 vOwn, vBefore, vAfter, vBegin, vEnd;
varying vec3 vWide;
const float NEAR = -0.4, LEAST = 0.85;
${REACH}
vec2 flat2(vec3 v) { vec4 p = projectionMatrix * vec4(v, 1.0); return p.xy / p.w * vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0) * 540.0; }
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vWorld = b.xyz; vAway = 1.0;
  if (b.w < 0.0 || c.w < 0.0 || bLight.w + cLight.w < 0.002) return;
  vec3 p = (viewMatrix * vec4(b.xyz, 1.0)).xyz, q = (viewMatrix * vec4(c.xyz, 1.0)).xyz;
  if (p.z > NEAR && q.z > NEAR) return;
  float wide1 = b.w, wide2 = c.w; bool cut1 = p.z > NEAR, cut2 = q.z > NEAR;
  if (cut1) { float t = (NEAR - p.z) / (q.z - p.z); p = mix(p, q, t); wide1 = mix(wide1, wide2, t); }
  if (cut2) { float t = (NEAR - q.z) / (p.z - q.z); q = mix(q, p, t); wide2 = mix(wide2, wide1, t); }
  float k = 540.0 * projectionMatrix[1][1], r1 = wide1 * k / -p.z, r2 = wide2 * k / -q.z;
  // What is thinner than a pixel stays a pixel wide and pales instead.
  vBegin = vec4(bLight.rgb, bLight.w * sqrt(min(1.0, r1 / LEAST))); vEnd = vec4(cLight.rgb, cLight.w * sqrt(min(1.0, r2 / LEAST)));
  r1 = clamp(r1, LEAST, 120.0); r2 = clamp(r2, LEAST, 120.0);
  vec2 s = flat2(p), e = flat2(q), run = e - s;
  float len = length(run), far = max(r1 * reach(r1), r2 * reach(r2)) + 1.5;
  run = len > 0.01 ? run / len : vec2(1.0, 0.0);
  vOwn = vec4(s, e); vWide = vec3(r1, r2, max(b.w, c.w));
  vBefore = vec4(0.0); vAfter = vec4(0.0);
  if (a.w >= 0.0 && !cut1) { vec3 o = (viewMatrix * vec4(a.xyz, 1.0)).xyz; if (o.z < NEAR) vBefore = vec4(flat2(o), 1.0, 1.0 / -p.z); }
  if (d.w >= 0.0 && !cut2) { vec3 o = (viewMatrix * vec4(d.xyz, 1.0)).xyz; if (o.z < NEAR) vAfter = vec4(flat2(o), 1.0, 0.0); }
  vBefore.w = 1.0 / -p.z; vAfter.w = 1.0 / -q.z;
  vAt = mix(s, e, position.y * 0.5 + 0.5) + run * position.y * far + vec2(-run.y, run.x) * position.x * far;
  vWorld = mix(b.xyz, c.xyz, position.y * 0.5 + 0.5);
  gl_Position = vec4(vAt / (vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0) * 540.0), 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */`
varying vec2 vAt;
varying vec4 vOwn, vBefore, vAfter, vBegin, vEnd;
varying vec3 vWide;
${REACH}
vec2 gap(vec2 p, vec2 a, vec2 b) { vec2 w = b - a, o = p - a; float h = clamp(dot(o, w) / max(dot(w, w), 1e-4), 0.0, 1.0); return vec2(length(o - w * h), h); }
void main() {
  vec2 own = gap(vAt, vOwn.xy, vOwn.zw);
  // Every pixel belongs to the nearest piece of its line only, so corners neither open nor burn twice.
  if (vBefore.z > 0.5 && gap(vAt, vBefore.xy, vOwn.xy).x < own.x - 0.01) discard;
  if (vAfter.z > 0.5 && gap(vAt, vOwn.zw, vAfter.xy).x <= own.x + 0.01) discard;
  float r = mix(vWide.x, vWide.y, own.y), x = own.x / r, ends = reach(r);
  if (x > ends) discard;
  float away = 1.0 / mix(vBefore.w, vAfter.w, own.y);
  float z = texture2D(sceneDepth, gl_FragCoord.xy / target).r;
  float there = clip.x * clip.y / (clip.y - z * (clip.y - clip.x)), shown = clamp((there - away) / (0.12 + vWide.z * 2.0) + 0.5, 0.0, 1.0);
  if (shown <= 0.0) discard;
  vec4 light = mix(vBegin, vEnd, own.y);
  float edge = 1.0 - x / ends; edge *= edge;
  // The glow of a thick channel boils.
  float boil = 1.0, fibre = 1.0;
  if (r > 5.0) { vec3 q = vWorld / (vWide.z * 26.0) + vec3(vAt / (r * 34.0), aeAir[0].w * 1.7); boil = 0.45 + 1.1 * texture(noise, q).a;
    // Inside it, brighter threads run along the current.
    vec2 run = normalize(vOwn.zw - vOwn.xy + 1e-4), o = vAt - vOwn.xy;
    float thread = texture(noise, vec3(dot(o, vec2(-run.y, run.x)) / (r * 5.5), dot(o, run) / (r * 42.0) - aeAir[0].w * 2.3, vBegin.w + aeAir[0].w * 1.1)).b;
    fibre = mix(1.0, 0.3 + 2.6 * smoothstep(0.35, 0.85, thread), smoothstep(5.0, 16.0, r)); }
  float core = exp(-pow(x * 1.25, 4.0)), inner = exp(-x * x * 0.34), halo = edge / (1.0 + x * x * 0.3) * boil;
  vec3 warm = pow(light.rgb, vec3(0.42));
  vec3 c = mix(warm, vec3(1.0), 0.55) * core * 5.0 * fibre + mix(light.rgb, warm, 0.3) * inner * 2.5 + light.rgb * halo * (1.5 + min(vWide.z, 1.5));
  float left = exp(-aeDepth(cameraPosition, vWorld - cameraPosition) * 0.45), power = light.w * shown * smoothstep(0.7, 3.2, away);
  // A little cover keeps the colour of the glow in front of a bright sky.
  gl_FragColor = vec4(c * power * left, min(0.75, (inner * 0.6 + halo * 0.5) * min(power, 1.0)) * left);
}`;
