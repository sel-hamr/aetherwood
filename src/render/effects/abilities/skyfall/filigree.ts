import { DynamicDrawUsage, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, Vector3, Vector4, type InstancedBufferGeometry, type ShaderMaterial } from 'three';
import { effectScene } from '../../../stage';
import { effectMaterial, quads } from '../../shared';
import { roll } from '../arcs';

const STRIDE = 8;
/** A channel of generation 0 has 128 pieces, its children 64, 32 and 16; and so many children has each. */
const PIECES = [128, 64, 32, 16], CHILDREN = [4.4, 2.5, 1.1, 0], LAST = PIECES.length - 1;
export const GROUPS = 6;

/** How a tree of channels grows. follow: how far its start and end move along with the caster, 0..1. order: when the current gets there. */
export interface Growth { width: number; power: number; rough: number; followFrom: number; followTo: number; orderFrom: number; orderTo: number; /** 1: thins out to nothing. */ open: number; children: number }

const spread = (): number => roll() + roll() - 1;
const lines = PIECES.map((n) => new Float32Array((n + 1) * 3));

/** Fine channels that branch three or four times and taper to nothing. They are built once and then live on the graphics card. */
export class Filigree {
  /** Per group: brightness, how far the current has run, how far it has fallen apart, width. */
  readonly cues = Array.from({ length: GROUPS }, () => new Vector4());
  readonly shifts = Array.from({ length: GROUPS }, () => new Vector3());
  readonly wide = { value: 1 };
  /** Per group, 1: pale close to the camera, so that nothing covers the way of the rider it follows. */
  readonly clear = new Float32Array(GROUPS).fill(1);
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private used = 0;
  private sent = 0;
  private group = 0;

  constructor(private readonly capacity: number) {
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE); this.buffer.setUsage(DynamicDrawUsage);
    const g = quads();
    ['a', 'b', 'c', 'd'].forEach((name, i) => {
      g.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, i * STRIDE)); g.setAttribute(`${name}Trait`, new InterleavedBufferAttribute(this.buffer, 4, i * STRIDE + 4));
    });
    const m = effectMaterial(VERTEX, FRAGMENT, { cues: { value: this.cues }, shifts: { value: this.shifts }, wide: this.wide, clear: { value: this.clear } });
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6;
    effectScene.add(this.mesh);
  }

  show(on: boolean): void { this.mesh.visible = on && this.used > 3; }
  begin(): void { this.used = this.sent = 0; this.buffer.clearUpdateRanges(); this.mesh.geometry.instanceCount = 0; }
  /** What grows from here on belongs to this group. */
  enter(group: number): void { this.group = group; }

  /** Sends what was built since the last time. */
  send(): void {
    if (this.used === this.sent) return;
    // The quads before a new part look at its first points.
    const from = Math.max(0, this.sent - 3);
    this.buffer.addUpdateRange(from * STRIDE, (this.used - from) * STRIDE); this.buffer.needsUpdate = true;
    this.sent = this.used; this.mesh.geometry.instanceCount = Math.max(0, this.used - 3);
  }

  private put(x: number, y: number, z: number, width: number, power: number, order: number, follow: number, generation: number): void {
    const o = this.used++ * STRIDE, d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = width; d[o + 4] = power; d[o + 5] = order; d[o + 6] = follow; d[o + 7] = this.group + generation * 0.2;
  }

  /** Halves the way again and again and pushes every middle aside: sweep, kink and tremble in one curve. bulge bends the whole. */
  grow(from: Vector3, to: Vector3, generation: number, g: Growth, bulge: Vector3 | null = null): void { this.limb(from.x, from.y, from.z, to.x, to.y, to.z, generation, g, g.width, g.power, g.followFrom, g.followTo, g.orderFrom, g.orderTo, g.open, bulge); }

  private limb(ax: number, ay: number, az: number, bx: number, by: number, bz: number, generation: number, g: Growth, width: number, power: number, follow0: number, follow1: number, order0: number, order1: number, open: number, bulge: Vector3 | null): void {
    const n = PIECES[generation], p = lines[generation];
    if (this.used + n + 3 > this.capacity) return;
    p[0] = ax; p[1] = ay; p[2] = az; p[n * 3] = bx; p[n * 3 + 1] = by; p[n * 3 + 2] = bz;
    for (let step = n; step > 1; step >>= 1) for (let i = step >> 1; i < n; i += step) {
      const l = (i - (step >> 1)) * 3, r = (i + (step >> 1)) * 3, k = 0.38 + 0.24 * roll(), far = Math.hypot(p[r] - p[l], p[r + 1] - p[l + 1], p[r + 2] - p[l + 2]) * g.rough, o = i * 3;
      p[o] = p[l] + (p[r] - p[l]) * k + spread() * far; p[o + 1] = p[l + 1] + (p[r + 1] - p[l + 1]) * k + spread() * far; p[o + 2] = p[l + 2] + (p[r + 2] - p[l + 2]) * k + spread() * far;
      if (bulge && step === n) { p[o] += bulge.x; p[o + 1] += bulge.y; p[o + 2] += bulge.z; }
    }
    this.put(p[0], p[1], p[2], -1, 0, 0, 0, 0);
    let swell = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n, left = 1 - open * t; swell += (spread() * 1.9 - swell) * 0.35;
      this.put(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], width * (0.12 + 0.88 * left) * Math.exp(swell * 0.8), power * (0.25 + 0.75 * Math.sqrt(left)) * (i === n && open > 0.5 ? 0 : 1), order0 + (order1 - order0) * t, follow0 + (follow1 - follow0) * t, generation);
    }
    this.put(p[n * 3], p[n * 3 + 1], p[n * 3 + 2], -1, 0, 0, 0, 0);
    if (generation >= LAST) return;
    const long = Math.hypot(bx - ax, by - ay, bz - az), born = Math.round(CHILDREN[generation] * g.children * (0.7 + 0.6 * roll()));
    for (let c = 0; c < born; c++) {
      const i = 1 + Math.floor(roll() * (n - 2)), o = i * 3, t = i / n, back = Math.max(0, i - (n >> 3)) * 3, on = Math.min(n, i + (n >> 3)) * 3;
      // It leaves in the direction of its parent, turned aside by up to 70 degrees.
      let dx = p[on] - p[back], dy = p[on + 1] - p[back + 1], dz = p[on + 2] - p[back + 2]; const l0 = Math.hypot(dx, dy, dz) || 1;
      dx = dx / l0 + spread() * 1.5; dy = dy / l0 + spread() * 1.3; dz = dz / l0 + spread() * 1.5; const l1 = Math.hypot(dx, dy, dz) || 1, far = (long * (0.14 + 0.36 * roll()) * (1 - 0.45 * t)) / l1;
      const order = order0 + (order1 - order0) * t, follow = follow0 + (follow1 - follow0) * t;
      this.limb(p[o], p[o + 1], p[o + 2], p[o] + dx * far, p[o + 1] + dy * far, p[o + 2] + dz * far, generation + 1, g, width * (0.12 + 0.88 * (1 - open * t)) * (0.3 + 0.25 * roll()), power * (0.55 + 0.3 * roll()), follow, follow, order, order + (order1 - order0) * 0.35, 1, null);
    }
  }
}

const VERTEX = /* glsl */`
uniform vec4 aeAir[12];
attribute vec4 a, b, c, d, aTrait, bTrait, cTrait, dTrait;
uniform vec4 cues[${GROUPS}];
uniform vec3 shifts[${GROUPS}];
uniform float wide, clear[${GROUPS}];
varying vec2 vAt;
varying vec4 vOwn, vNext, vWide;
varying vec3 vLight;
const float NEAR = -0.4, LEAST = 0.6;
vec3 dice(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
vec3 stand(vec4 p, vec4 trait) {
  vec3 q = p.xyz + shifts[int(trait.w)] * trait.z;
  // It trembles thirty times a second, thick pieces farther than thin ones.
  return (viewMatrix * vec4(q + (dice(p.xyz * 7.0 + floor(aeAir[0].w * 30.0) * 3.7) - 0.5) * (0.06 + max(p.w, 0.0) * 1.3), 1.0)).xyz;
}
vec2 flat2(vec3 v) { return v.xy / -v.z * projectionMatrix[1][1] * 540.0; }
float burn(vec4 p, vec4 trait, vec4 cue) {
  float behind = cue.y - trait.y, left = 1.0;
  if (cue.z > 0.0) { float luck = dice(floor(p.xyz / 2.6) + 0.5).x; left = 1.0 - smoothstep(luck - 0.3, luck, cue.z * 1.3); }
  return trait.x * cue.x * left * smoothstep(0.0, 0.03, behind) * (1.0 + 2.2 * exp(-max(behind, 0.0) * 22.0));
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vWorld = b.xyz; vAway = 1.0;
  vec4 cue = cues[int(bTrait.w)];
  if (b.w < 0.0 || c.w < 0.0 || cue.x < 0.004) return;
  float light1 = burn(b, bTrait, cue), light2 = burn(c, cTrait, cue);
  if (light1 + light2 < 0.01) return;
  vec3 p = stand(b, bTrait), q = stand(c, cTrait);
  if (p.z > NEAR || q.z > NEAR) return;
  float k = 540.0 * projectionMatrix[1][1], big = cue.w * mix(1.0, wide, exp(-fract(bTrait.w) * 3.0)), r1 = b.w * big * k / -p.z, r2 = c.w * big * k / -q.z;
  vec2 fair = vec2(smoothstep(8.0, 52.0, -p.z), smoothstep(8.0, 52.0, -q.z)); fair = mix(vec2(1.0), 0.07 + 0.93 * fair, clear[int(bTrait.w)]);
  r1 *= fair.x; r2 *= fair.y;
  vLight = vec3(light1 * fair.x * sqrt(min(1.0, r1 / LEAST)), light2 * fair.y * sqrt(min(1.0, r2 / LEAST)), fract(bTrait.w) * 5.0);
  // What comes too near would be a blurred tube: it stays a thread.
  r1 = clamp(r1, LEAST, 7.5); r2 = clamp(r2, LEAST, 7.5);
  vec2 s = flat2(p), e = flat2(q), run = e - s; float len = length(run), far = max(r1, r2) * 3.2 + 2.0;
  run = len > 0.01 ? run / len : vec2(1.0, 0.0);
  vOwn = vec4(s, e); vWide = vec4(r1, r2, a.w < 0.0 ? 0.0 : 1.0, d.w < 0.0 ? 0.0 : 1.0); vNext = vec4(s, e);
  if (a.w >= 0.0) { vec3 o = stand(a, aTrait); if (o.z < NEAR) vNext.xy = flat2(o); }
  if (d.w >= 0.0) { vec3 o = stand(d, dTrait); if (o.z < NEAR) vNext.zw = flat2(o); }
  float side = position.y * 0.5 + 0.5;
  vAt = mix(s, e, side) + run * position.y * far + vec2(-run.y, run.x) * position.x * far;
  vWorld = (vec4(mix(p, q, side), 0.0) * viewMatrix).xyz + cameraPosition; vAway = -mix(p.z, q.z, side);
  gl_Position = vec4(vAt / (vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0) * 540.0), 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */`
varying vec2 vAt;
varying vec4 vOwn, vNext, vWide;
varying vec3 vLight;
vec2 gap(vec2 p, vec2 a, vec2 b) { vec2 w = b - a, o = p - a; float h = clamp(dot(o, w) / max(dot(w, w), 1e-4), 0.0, 1.0); return vec2(length(o - w * h), h); }
void main() {
  vec2 own = gap(vAt, vOwn.xy, vOwn.zw);
  float r = mix(vWide.x, vWide.y, own.y), x = own.x / r, ends = 3.2 + 1.6 / r;
  if (x > ends) discard;
  if (vWide.z > 0.5 && gap(vAt, vNext.xy, vOwn.xy).x < own.x - 0.01) discard;
  if (vWide.w > 0.5 && gap(vAt, vOwn.zw, vNext.zw).x <= own.x + 0.01) discard;
  float shown = soften(0.6); if (shown <= 0.0) discard;
  float edge = 1.0 - x / ends; edge *= edge;
  float core = exp(-x * x * 1.2), halo = edge / (1.0 + x * x * 0.5), power = mix(vLight.x, vLight.y, own.y) * shown * exp(-aeDepth(cameraPosition, vWorld - cameraPosition) * 0.45);
  // The finer, the bluer.
  float fine = clamp(vLight.z * 0.3, 0.0, 1.0);
  vec3 light = mix(vec3(0.85, 0.94, 1.0), vec3(0.42, 0.72, 1.0), fine) * core * 4.2 + mix(vec3(0.1, 0.4, 1.0), vec3(0.17, 0.27, 1.0), fine) * halo * 1.7;
  gl_FragColor = vec4(light * power, min(0.7, (core + halo * 0.35) * min(power, 1.0)));
}`;
