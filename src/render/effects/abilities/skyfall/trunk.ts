import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Mesh, RGBAFormat, Vector3, type ShaderMaterial } from 'three';
import { effectScene } from '../../../stage';
import { effectMaterial } from '../../shared';
import { roll } from '../arcs';

/** Every return stroke has a shape of its own. A shape is a braid: the main channel, companions that wind around it, and hairs that stray. */
export const SHAPES = 3;
const POINTS = 512, STRANDS = 9, COMPANIONS = 4, KEPT = STRANDS + 1, ROWS = SHAPES * KEPT;
/** Share of the points that lie between the ground and the caster; the rest climb to the cloud, ever farther apart. */
const BELOW = 0.2, FOOT = Math.round(BELOW * (POINTS - 1)), CARDS = 72, SMOOTH = 16;

const swing = (): number => roll() + roll() - 1;
const climb = (s: number): number => (s < BELOW ? s / BELOW - 1 : ((s - BELOW) / (1 - BELOW)) ** 2);

/** Height in metres of every point, below and above the caster, as the shapes are built. */
const high = new Float32Array(POINTS), own = [new Float32Array(POINTS), new Float32Array(POINTS)], hold = new Uint16Array(64);

/** Splits a stretch at a random place near its middle and pushes that place aside, again and again, down to the last point. */
function split(i: number, j: number, rough: number, most: number): void {
  if (j - i < 2) return;
  const m = Math.min(j - 1, Math.max(i + 1, i + Math.round((j - i) * (0.32 + 0.36 * roll())))), span = Math.abs(high[j] - high[i]), k = span > 1e-4 ? (high[m] - high[i]) / (high[j] - high[i]) : 0.5, far = Math.min(most, span * rough * (span > 130 ? 1 : 0.66));
  for (const line of own) line[m] = line[i] + (line[j] - line[i]) * k + swing() * far;
  split(i, m, rough, most); split(m, j, rough, most);
}

/** The channel stands steep over the caster and leans towards the storm higher up: how far it has gone sideways at a height, both 0..1. */
export const sway = (t: number): number => t ** 1.45;

/** The channel itself. One card along its path carries all strands: each pixel finds its distance to them, so close strands melt into one light. */
export class Trunk {
  readonly land = new Vector3();
  readonly foot = new Vector3();
  readonly entry = new Vector3();
  readonly drift = new Vector3();
  readonly power = { value: 0 };
  readonly shape = { value: 0 };
  readonly wide = { value: 1 };
  /** 0: whole. 1: fallen apart into beads. */
  readonly broken = { value: 0 };
  private readonly rows = new Float32Array(ROWS * POINTS * 4);
  private readonly half = new Uint16Array(ROWS * POINTS * 4);
  private readonly map = new DataTexture(this.half, POINTS, ROWS, RGBAFormat, HalfFloatType);
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor() {
    this.map.minFilter = this.map.magFilter = LinearFilter; this.map.wrapS = this.map.wrapT = ClampToEdgeWrapping;
    this.map.needsUpdate = true;
    const spot = new Float32Array(CARDS * 6), index: number[] = [];
    for (let i = 0; i < CARDS; i++) {
      spot.set([i / (CARDS - 1), -1, 0, i / (CARDS - 1), 1, 0], i * 6);
      if (i < CARDS - 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(spot, 3)); g.setIndex(index);
    this.mesh = new Mesh(g, effectMaterial(VERTEX, FRAGMENT, {
      rows: { value: this.map }, land: { value: this.land }, foot: { value: this.foot }, entry: { value: this.entry }, drift: { value: this.drift }, power: this.power, shape: this.shape, wide: this.wide, broken: this.broken,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
    effectScene.add(this.mesh);
  }

  show(on: boolean): void { this.mesh.visible = on; }

  /** Builds one shape for the present places of ground, caster and cloud. */
  build(shape: number): void {
    const { rows } = this, below = Math.max(6, this.foot.y - this.land.y), above = this.entry.y - this.foot.y;
    for (let i = 0; i < POINTS; i++) { const c = climb(i / (POINTS - 1)); high[i] = c < 0 ? c * below : c * above; }
    const main = shape * KEPT * POINTS * 4;
    for (let k = 0; k < STRANDS; k++) {
      const o = main + k * POINTS * 4, hair = k >= COMPANIONS, own0 = own[0], own1 = own[1];
      own0.fill(0); own1.fill(0); if (k) { own0[0] = swing() * 9; own1[0] = swing() * 9; }
      // Where a strand has to touch the channel. The channel itself is held at ground, caster and cloud only.
      let holds = 0; hold[holds++] = 0;
      if (k) for (let i = 14 + Math.floor(roll() * 40); i < FOOT - 12; i += 30 + Math.floor(roll() * 40)) hold[holds++] = i;
      hold[holds++] = FOOT;
      if (k) for (let i = FOOT + 24 + Math.floor(roll() * 50); i < POINTS - 20; i += (hair ? 46 : 26) + Math.floor(roll() * 70)) hold[holds++] = i;
      hold[holds++] = POINTS - 1;
      for (let i = 1; i < holds; i++) split(hold[i - 1], hold[i], k === 0 ? 0.32 : hair ? 0.34 : 0.26, k === 0 ? 46 : hair ? 52 : 17);
      let slow = 0, fast = 0;
      for (let i = 0; i < POINTS; i++) {
        const h = Math.abs(high[i]), q = o + i * 4, m = main + i * 4;
        rows[q] = own0[i] + (k ? rows[m] : 0); rows[q + 1] = own1[i] + (k ? rows[m + 1] : 0);
        // It swells and pinches along its length, in long waves with short ones on top.
        slow += (swing() * 2.4 - slow) * 0.07; fast += (swing() * 1.6 - fast) * 0.4;
        const body = i < FOOT ? 0.3 + 0.95 * (1 - Math.exp(-h / 9)) : 0.24 + 2.3 * (1 - Math.exp(-h / 40));
        rows[q + 2] = body * (k === 0 ? 1 : hair ? 0.05 + 0.03 * roll() : 0.17 + 0.05 * k) * Math.exp(slow * 0.75 + fast * 0.3);
        rows[q + 3] = hair ? 0.5 + 0.3 * roll() : 1;
      }
      // A knot of light sits on every bend, the harder the brighter.
      for (let i = 5; i < POINTS - 5; i++) {
        const q = o + i * 4, dy1 = Math.abs(high[i] - high[i - 5]) + 0.05, dy2 = Math.abs(high[i + 5] - high[i]) + 0.05;
        const bend = Math.abs((rows[q + 20] - rows[q]) / dy2 - (rows[q] - rows[q - 20]) / dy1) + Math.abs((rows[q + 21] - rows[q + 1]) / dy2 - (rows[q + 1] - rows[q - 19]) / dy1);
        const knot = Math.min(1, bend * 0.45); rows[q + 2] *= 0.85 + 0.55 * knot; rows[q + 3] *= 0.8 + 0.9 * knot;
      }
    }
    // The last row is the smoothed sweep of the channel, for the light around it.
    for (let c = 0; c < 3; c++) {
      let sum = 0, n = 0;
      for (let i = -SMOOTH; i < POINTS; i++) {
        if (i + SMOOTH < POINTS) { sum += rows[main + (i + SMOOTH) * 4 + c]; n++; }
        if (i - SMOOTH - 1 >= 0) { sum -= rows[main + (i - SMOOTH - 1) * 4 + c]; n--; }
        if (i >= 0) rows[main + (STRANDS * POINTS + i) * 4 + c] = sum / n;
      }
    }
    for (let i = main; i < main + KEPT * POINTS * 4; i++) this.half[i] = DataUtils.toHalfFloat(rows[i]);
    this.map.needsUpdate = true;
  }

  /** A place on the main channel, t from the caster (0) to the cloud (1), and its half width in metres. */
  spot(shape: number, t: number, out: Vector3): number {
    const i = Math.min(POINTS - 1, FOOT + Math.round(Math.sqrt(t) * (POINTS - 1 - FOOT))), q = (shape * KEPT * POINTS + i) * 4;
    const on = sway(t); out.lerpVectors(this.foot, this.entry, on); out.y = this.foot.y + (this.entry.y - this.foot.y) * t; out.x += this.rows[q]; out.z += this.rows[q + 1];
    return this.rows[q + 2];
  }
}

const PATH = /* glsl */`
uniform vec3 land, foot, entry;
const float BELOW = ${BELOW.toFixed(2)};
float climb(float s) { float t = max(0.0, s - BELOW) / (1.0 - BELOW); return t * t; }`;

const VERTEX = /* glsl */`
${PATH}
uniform float wide;
varying vec4 vOn;
varying vec2 vSide;
void main() {
  float s = position.x, t = climb(s), under = max(0.0, 1.0 - s / BELOW);
  vec3 c = s < BELOW ? mix(foot, land, under) : vec3(mix(foot.xz, entry.xz, pow(t, 1.45)), mix(foot.y, entry.y, t)).xzy, eye = c - cameraPosition;
  vec2 side = normalize(vec2(eye.z, -eye.x) + 1e-5);
  float reach = s < BELOW ? 9.0 + 9.0 * sqrt(under) : 12.0 + 98.0 * smoothstep(0.0, 0.16, t);
  reach *= 0.75 + 0.25 * wide;
  finish(c + vec3(side.x, 0.0, side.y) * reach * position.y);
  vOn = vec4(s, position.y * reach, reach, vAway * 2.0 / (1080.0 * projectionMatrix[1][1])); vSide = side;
}`;

const FRAGMENT = /* glsl */`
${PATH}
#define STRANDS ${STRANDS}
#define POINTS ${POINTS.toFixed(1)}
uniform sampler2D rows;
uniform vec3 drift;
uniform float power, shape, wide, broken;
varying vec4 vOn;
varying vec2 vSide;
vec4 strand(int k, float s) { return textureLod(rows, vec2((s * ${(POINTS - 1).toFixed(1)} + 0.5) / ${POINTS.toFixed(1)}, (shape * ${KEPT.toFixed(1)} + float(k) + 0.5) / ${ROWS.toFixed(1)}), 0.0); }
float metres(float s) { return s < BELOW ? (s / BELOW - 1.0) * (foot.y - land.y) : climb(s) * (entry.y - foot.y); }
void main() {
  float shown = soften(4.0) * smoothstep(1.5, 8.0, vAway);
  if (shown <= 0.0) discard;
  float s = vOn.x, u = vOn.y, pixel = vOn.w, time = aeAir[0].w, y = metres(s), pinch = smoothstep(0.0, 6.0, abs(y));
  vec3 mist = texture(noise, vec3(y / 46.0, 0.37, time * 0.55)).gba - 0.5;
  // The current makes the whole braid shiver; when it dies the wind takes it.
  float shake = (mist.x * 1.1 + mist.y * 2.0) * pinch * (0.55 + 9.0 * broken) + dot(drift.xz, vSide);
  // Metres that one share of the way is long, here.
  float pace = s < BELOW ? (foot.y - land.y) / BELOW : 2.0 * (s - BELOW) / ((1.0 - BELOW) * (1.0 - BELOW)) * (entry.y - foot.y);
  float core = 0.0, near = 0.0, violet = 0.0, gaps = 1.0;
  for (int k = 0; k < STRANDS; k++) {
    vec4 a = strand(k, s); float seed = float(k) * 0.291 + shape * 0.13, r = a.z * wide, bright = a.w, mine = u - shake * (k == 0 ? 0.6 : 1.0);
    // Most strands are too far away to be seen here.
    if (abs(dot(a.xy, vSide) - mine) > max(r, pixel) * 5.5 + 3.0) continue;
    if (broken > 0.0) {
      // Beads: the light gathers where it was thickest, everything between goes out.
      float bead = texture(noise, vec3(y / 38.0 + seed * 3.0, seed, time * 0.12)).b * 0.6 + texture(noise, vec3(y / 9.0, seed * 5.0, 0.4)).g * 0.4;
      float left = smoothstep(broken * 0.78 - 0.06, broken * 0.78 + 0.1, bead);
      r *= 0.25 + 0.75 * left; bright *= left;
    }
    float thick = max(r, pixel * 0.65); bright *= min(1.0, r / thick);
    // The true distance to the line: to the pieces of it that lie around this height.
    float ds = clamp(thick * 0.75 / max(pace, 1.0), 1.0 / POINTS, 0.02), d = 1e5; vec2 last = vec2(0.0);
    int side = k == 0 ? 2 : 1;
    for (int i = -side; i <= side; i++) {
      float at = clamp(s + ds * float(i), 0.0, 1.0); vec2 q = vec2(dot(strand(k, at).xy, vSide) - mine, metres(at) - y);
      if (i > -side) { vec2 w = q - last; float h = clamp(-dot(last, w) / max(dot(w, w), 1e-5), 0.0, 1.0); d = min(d, length(last + w * h)); }
      last = q;
    }
    // The skin of a thick channel is never smooth.
    if (r > pixel * 3.0 && d < r * 3.0) d += (texture(noise, vec3(y / (r * 7.0), (mine - dot(a.xy, vSide)) / (r * 7.0), time * 2.6 + seed)).b - 0.5) * r * 0.6;
    float x = max(d, 0.0) / thick, g = bright / (1.0 + x * x * 0.3);
    core += bright * exp(-x * x * 1.5) * (k == 0 ? 1.0 : 0.8); near += g * g * (k == 0 ? 0.8 : 0.4);
    if (k > 5) violet += g * g;
  }
  // The wide light follows the sweep of the channel only.
  vec4 sweep = strand(STRANDS, s); float from = abs(u - dot(sweep.xy, vSide) - shake * 0.6), body = max(sweep.z * wide, pixel) * 3.0, halo = body / (from + body); halo *= halo;
  float edge = 1.0 - (u * u) / (vOn.z * vOn.z); edge *= edge;
  float boil = 0.45 + 1.3 * texture(noise, vec3(y / 70.0 - time * 0.4, u / 70.0, time * 0.8)).a, fibre = 0.72 + 0.55 * texture(noise, vec3(y / 30.0 - time * 1.7, (u - dot(sweep.xy, vSide)) / 4.0, time * 1.2)).b, top = 1.0 - 0.45 * smoothstep(0.75, 1.0, climb(s));
  float air = exp(-aeDepth(cameraPosition, vWorld - cameraPosition) * 0.4), k = power * shown * top;
  vec3 light = mix(vec3(0.5, 0.76, 1.0), vec3(0.93, 0.97, 1.0), clamp(core - 0.4, 0.0, 1.0)) * min(core, 1.6) * 3.6 * fibre
    + mix(vec3(0.07, 0.3, 1.0), vec3(0.3, 0.2, 1.0), min(violet, 0.6)) * (near * 1.5 * edge + halo * boil * edge * (1.0 - 0.7 * broken) * 1.15);
  gl_FragColor = vec4(light * k * air, min(0.9, (core * 0.9 + (near + halo) * 0.3 * edge) * min(k, 1.0)) * air);
}`;
