import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardMaterial, type Frustum, Box3, Vector2, type Vector3 } from 'three';
import { extend, GROWTH_GLSL, type LandUniforms } from './ground';
import { TOWER_SEAT } from './layout';
import { FAR, NEAR, type LandMap } from './map';

const GRID = 32, LEAF = 64, LEVELS = 9, MOST = 900;

/** Chooses ground materials for a point and mixes them by relief. Eight layers, three samples at most. */
const GROUND_GLSL = /* glsl */`
uniform sampler2D uSlope; uniform sampler2D uFarSlope;
uniform mediump sampler2DArray uGround; uniform mediump sampler2DArray uDetail;
uniform vec2 uTower;
struct Soil { vec3 colour; float height; vec3 bump; float rough; };
const float SCALE[8] = float[8](1.0/17.0, 1.0/7.0, 1.0/6.0, 1.0/13.0, 1.0/15.0, 1.0/6.0, 1.0/19.0, 1.0/8.0);
const vec3 TINT[8] = vec3[8](vec3(0.92,0.80,0.62), vec3(0.62,0.74,0.50), vec3(0.66,0.68,0.58), vec3(0.86,0.90,0.93), vec3(1.5,1.6,1.7), vec3(1.5,1.46,1.38), vec3(0.84,0.90,0.80), vec3(1.05,0.98,0.92));
vec4 pickSoil(sampler2DArray map, vec2 uv, float layer, vec2 a, vec2 b, vec2 dx, vec2 dy, float f) {
  return mix(textureGrad(map, vec3(uv + a, layer), dx, dy), textureGrad(map, vec3(uv + b, layer), dx, dy), f);
}
/** Two shifted copies chosen by slow noise, so a tile never repeats side by side. */
void soilAt(vec2 uv, float layer, vec2 dx, vec2 dy, float k, out vec4 c, out vec4 d) {
  float i = k * 8.0, base = floor(i), f = smoothstep(0.25, 0.75, i - base);
  vec2 a = fract(sin(vec2(3.0, 7.0) * (base + layer * 3.0)) * 437.5), b = fract(sin(vec2(3.0, 7.0) * (base + 1.0 + layer * 3.0)) * 437.5);
  c = pickSoil(uGround, uv, layer, a, b, dx, dy, f); d = pickSoil(uDetail, uv, layer, a, b, dx, dy, f);
}
Soil soil(int layer, vec3 p, vec3 n, float k, float wide) {
  float s = SCALE[layer]; Soil o; vec4 c, d; vec3 q = p * s;
  bool steep = layer == 3 || layer == 4 || layer == 6;
  vec3 w = steep ? pow(abs(n), vec3(5.0)) : vec3(0.0, 1.0, 0.0); w = max(w - 0.04, 0.0); w /= w.x + w.y + w.z;
  vec3 dx = dFdx(q), dy = dFdy(q); o.colour = vec3(0.0); o.height = 0.0; o.bump = vec3(0.0); o.rough = 0.0;
  if (w.y > 0.0) { soilAt(q.xz, float(layer), dx.xz, dy.xz, k, c, d); vec2 b = d.xy * 2.0 - 1.0; o.colour += c.rgb * w.y; o.height += c.a * w.y; o.bump += vec3(b.x, 0.0, -b.y) * w.y; o.rough += d.b * w.y; }
  if (w.x > 0.0) { soilAt(vec2(q.z, -q.y), float(layer), vec2(dx.z, -dx.y), vec2(dy.z, -dy.y), k, c, d); vec2 b = d.xy * 2.0 - 1.0; o.colour += c.rgb * w.x; o.height += c.a * w.x; o.bump += vec3(0.0, b.y, b.x) * w.x; o.rough += d.b * w.x; }
  if (w.z > 0.0) { soilAt(vec2(q.x, -q.y), float(layer), vec2(dx.x, -dx.y), vec2(dy.x, -dy.y), k, c, d); vec2 b = d.xy * 2.0 - 1.0; o.colour += c.rgb * w.z; o.height += c.a * w.z; o.bump += vec3(b.x, b.y, 0.0) * w.z; o.rough += d.b * w.z; }
  // far away a coarser copy takes over, which hides the grid of tiles
  if (wide > 0.0) { vec2 u = (steep && w.y < 0.6 ? vec2(p.x + p.z, -p.y) : p.zx) * s * 0.17; vec4 g = texture(uGround, vec3(u, float(layer))); o.colour = mix(o.colour, g.rgb, wide * 0.65); o.height = mix(o.height, g.a, wide * 0.65); }
  if (steep) o.colour = mix(vec3(dot(o.colour, vec3(0.3, 0.55, 0.15))), o.colour, 0.38); // cool grey stone
  if (layer == 2) o.colour = mix(vec3(dot(o.colour, vec3(0.3, 0.55, 0.15))), o.colour, 0.6);
  o.colour *= TINT[layer]; return o;
}
/** Slope of two noise scales in one projection plane. */
vec2 ruggedAt(vec2 p) {
  vec2 e = vec2(1.0 / 512.0, 0.0), u = p / 150.0, v = p.yx / 43.0; float a = texture(uNoise, u).g, b = texture(uNoise, v).g;
  return vec2(texture(uNoise, u + e.xy).g - a, texture(uNoise, u + e.yx).g - a) * 9.0 + vec2(texture(uNoise, v + e.yx).g - b, texture(uNoise, v + e.xy).g - b) * 6.0;
}
vec3 landGradient(vec2 p) { float k = inside(p); vec2 g = mix(texture(uFarSlope, farUv(p)).rg, texture(uSlope, nearUv(p)).rg, k); return normalize(vec3(-g.x, 1.0, -g.y)); }
`;

const PAINT_GLSL = /* glsl */`
  vec3 landN = landGradient(vLand.xz); float landFar = distance(vLand, cameraPosition);
  vec4 surf = mix(vec4(0.85, 0.2, 0.3, 0.5), texture(uSurface, maskUv(vLand.xz)), inside(vLand.xz));
  vec4 zone = texture(uRegion, maskUv(vLand.xz)); if (inside(vLand.xz) < 0.01) zone = vec4(0.2, 0.0, 0.0, 0.1);
  vec4 na = texture(uNoise, vLand.xz / 610.0), nb = texture(uNoise, vLand.zx / 97.0), nc = texture(uNoise, vLand.xz / 23.0);
  float broad = na.r, mid = nb.r, fine = nc.r, slope = 1.0 - landN.y;
  float forest = clamp(1.0 - zone.r - zone.g - zone.b, 0.0, 1.0);
  float rock = smoothstep(0.13, 0.27, slope + (mid - 0.5) * 0.16 + (fine - 0.5) * 0.07 + (surf.b - 0.3) * 0.12);
  float beach = smoothstep(5.5, 1.2, vLand.y + (mid - 0.5) * 5.0);
  float dark = clamp(zone.r * 1.15 + zone.b * 0.45 + smoothstep(9.0, 0.0, vLand.y) * 0.5 + zone.g * 0.3, 0.0, 1.0);
  float w[8];
  w[3] = rock * (1.0 - dark); w[4] = rock * dark + (1.0 - rock) * zone.r * smoothstep(0.40, 0.6, mid * 0.6 + nb.g * 0.4) * 0.9;
  float open = (1.0 - rock) * (1.0 - beach);
  w[5] = beach * (1.0 - rock) + open * smoothstep(0.55, 0.85, surf.g) * 0.8;
  w[6] = open * smoothstep(0.03, 0.12, slope + (fine - 0.5) * 0.05) * (0.45 + 0.6 * (1.0 - zone.b));
  float grass = open * (1.0 - zone.b * 0.8) * (1.0 - zone.g * 0.55);
  float gold = goldness(vLand.xz);
  w[0] = grass * gold * 1.05; w[1] = grass * (1.0 - gold);
  w[2] = open * (0.16 + zone.g * 0.6 + smoothstep(0.56, 0.7, nb.g) * 0.8);
  w[7] = open * zone.b * 1.1;
  vec4 cover = texture(uCover, maskUv(vLand.xz)) * inside(vLand.xz); float canopy = cover.r;
  // trodden earth: worn ruts in the middle, grass creeping in from the sides
  float path = smoothstep(0.10, 0.36, cover.g + (fine - 0.5) * 0.5 + (nc.g - 0.5) * 0.4) * step(0.004, cover.g) * (1.0 - rock);
  float ruts = path * (smoothstep(0.13, 0.04, abs(cover.g - 0.70 + (nc.g - 0.5) * 0.12)));
  w[2] = max(w[2], canopy * open * 0.85); // leaf mould under the trees
  w[0] *= 1.0 - path; w[1] *= 1.0 - path; w[7] *= 1.0 - path * 0.5; w[2] = mix(w[2], 0.45 * open, path); w[5] = max(w[5], path * 0.95);
  int a = 0, b = 1, c = 2; float wa = -1.0, wb = -1.0, wc = -1.0;
  for (int i = 0; i < 8; i++) { float v = w[i]; if (v > wa) { wc = wb; c = b; wb = wa; b = a; wa = v; a = i; } else if (v > wb) { wc = wb; c = b; wb = v; b = i; } else if (v > wc) { wc = v; c = i; } }
  float shiftK = nb.g * 0.7 + na.g * 0.3, wide = smoothstep(60.0, 420.0, landFar);
  Soil sa = soil(a, vLand, landN, shiftK, wide), sb = sa, sc = sa; if (wb > 0.04) sb = soil(b, vLand, landN, shiftK, wide); if (wc > 0.1) sc = soil(c, vLand, landN, shiftK, wide);
  float ha = wa + sa.height * 0.55, hb = wb > 0.04 ? wb + sb.height * 0.55 : -1.0, hc = wc > 0.1 ? wc + sc.height * 0.55 : -1.0;
  float top = max(ha, max(hb, hc)) - 0.16; vec3 share = max(vec3(ha, hb, hc) - top, 0.0); share /= share.x + share.y + share.z;
  vec3 paint = sa.colour * share.x + sb.colour * share.y + sc.colour * share.z;
  vec3 bump = sa.bump * share.x + sb.bump * share.y + sc.bump * share.z; float rough = sa.rough * share.x + sb.rough * share.y + sc.rough * share.z;
  float relief = sa.height * share.x + sb.height * share.y + sc.height * share.z;
  paint *= 1.0 - ruts * 0.30; rough = mix(rough, rough * 0.62, ruts); relief *= 1.0 - ruts * 0.5; // wheel tracks hold the water
  // within a few steps the ground gets a second, finer grain and loose gravel, so that it never looks like a stretched picture
  float close = smoothstep(62.0, 12.0, landFar);
  if (close > 0.0 && slope < 0.5) {
    vec2 g = vLand.xz * SCALE[a] * 5.3 + 0.37; vec4 grit = textureLod(uGround, vec3(g, float(a)), max(0.0, log2(landFar / 7.0))), knobs = textureLod(uDetail, vec3(g, float(a)), max(0.0, log2(landFar / 7.0)));
    paint *= mix(1.0, 0.55 + 0.9 * grit.a, close * 0.75); bump += vec3(knobs.x * 2.0 - 1.0, 0.0, 1.0 - knobs.y * 2.0) * close * 0.75;
    vec2 q = vLand.xz / 5.2; vec4 pebble = textureLod(uNoise, q, 0.0); vec2 e = vec2(1.0 / 512.0, 0.0);
    float bare = max(max(path * 0.9, zone.b * 0.8), max(beach, zone.r * 0.7)) * (1.0 - rock), kept = step(1.0 - bare * 0.62, pebble.a) * smoothstep(0.10, 0.55, pebble.b) * close;
    if (kept > 0.0) {
      bump += vec3(pebble.b - textureLod(uNoise, q + e.xy, 0.0).b, 0.0, pebble.b - textureLod(uNoise, q + e.yx, 0.0).b) * kept * 9.0;
      paint = mix(paint, vec3(0.115, 0.11, 0.10) * (0.55 + 1.5 * fract(pebble.a * 13.0)) * (0.55 + 0.6 * pebble.b), kept * 0.85); relief = mix(relief, 0.7, kept);
    }
  }
  // relief too fine for the height map: ledges and gullies that still read a kilometre away
  float turnX = smoothstep(-0.12, 0.12, abs(landN.x) - abs(landN.z)), wall = smoothstep(0.25, 0.5, slope);
  vec3 rugged = vec3(0.0);
  if (wall < 1.0) { vec2 g = ruggedAt(vLand.xz); rugged += vec3(g.x, 0.0, g.y) * (1.0 - wall); }
  if (wall * turnX > 0.0) { vec2 g = ruggedAt(vLand.zy); rugged += vec3(0.0, g.y, g.x) * wall * turnX; }
  if (wall * (1.0 - turnX) > 0.0) { vec2 g = ruggedAt(vLand.xy); rugged += vec3(g.x, g.y, 0.0) * wall * (1.0 - turnX); }
  bump -= rugged * (0.12 + rock * 0.75) * (0.35 + 0.65 * wide);
  float bed = vLand.y / 7.0 + mid * 5.0 + broad * 3.0, bedK = fract(bed), bedV = mix(fract(sin(floor(bed) * 12.99) * 437.5), fract(sin(floor(bed + 1.0) * 12.99) * 437.5), smoothstep(0.7, 1.0, bedK));
  paint *= mix(1.0, 0.72 + 0.5 * bedV, rock * (0.35 + 0.5 * wide)); bump.y += (bedV - 0.5) * rock * 0.5;
  // broad colour drift, crimson moss, damp shore
  paint *= mix(vec3(0.72, 0.76, 0.80), vec3(1.22, 1.16, 1.02), smoothstep(0.25, 0.75, broad * 0.6 + mid * 0.4)) * (0.82 + 0.36 * nb.g);
  float moss = zone.a * (1.0 - zone.b * 0.7) * open * smoothstep(0.42, 0.62, mid * 0.5 + fine * 0.3 + nc.g * 0.3);
  paint = mix(paint, vec3(0.20, 0.020, 0.026) * (0.5 + dot(paint, vec3(1.4))), moss * 0.9);
  float damp = max(smoothstep(3.4, 0.2, vLand.y + (fine - 0.5) * 1.5), zone.r * 0.55 * smoothstep(0.35, 0.65, broad) + smoothstep(0.62, 0.9, surf.g) * 0.5);
  paint *= 1.0 - damp * 0.38; rough = mix(rough, rough * 0.36, damp);
  
  paint = mix(paint, paint * vec3(0.62, 0.58, 0.5), canopy);
  diffuseColor.rgb = paint * (1.0 - 0.62 * canopy * smoothstep(250.0, 700.0, landFar));
  float landOpen = surf.r * surf.r * (0.55 + 0.45 * smoothstep(0.1, 0.6, relief)) * (1.0 - 0.5 * canopy);
  vec3 landBump = normalize(landN + bump * (1.25 - 0.55 * wide));
  // golden fissures of the burnt highland
  vec2 crackP = vLand.xz / 260.0 + (nb.rg - 0.5) * 0.02; float crackField = zone.b * smoothstep(0.56, 0.66, texture(uNoise, vLand.xz / 430.0 + 0.3).r + smoothstep(170.0, 60.0, distance(vLand.xz, uTower)) * 0.07)
    * smoothstep(0.2, 0.06, slope) * smoothstep(420.0, 150.0, distance(vLand.xz, uTower));
  float crack = texture(uNoise, crackP).b, vein = smoothstep(0.12, 0.01, crack + (fine - 0.5) * 0.08) * crackField, halo = smoothstep(0.5, 0.0, crack) * crackField;
  float beat = 0.75 + 0.25 * sin(uTime * 0.7 + na.g * 40.0);
`;

/** The whole land in one draw call: a quadtree of equal patches, displaced and morphed in the vertex shader. */
export class Terrain {
  readonly mesh: Mesh;
  private readonly patches = new Float32Array(MOST * 4);
  private readonly attribute: InstancedBufferAttribute;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly low: Float32Array[] = []; private readonly high: Float32Array[] = [];
  private readonly box = new Box3();
  private readonly range = { value: 190 };
  private count = 0;

  constructor(private readonly map: LandMap, land: LandUniforms) {
    // one ring of extra vertices hangs down around every patch and closes the gaps between levels
    const n = GRID + 3, grid = new Float32Array(n * n * 3), index: number[] = [], inner = (v: number) => Math.min(GRID, Math.max(0, v - 1));
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid.set([inner(i), i === 0 || j === 0 || i === n - 1 || j === n - 1 ? -1 : 0, inner(j)], (j * n + i) * 3);
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; if ((i + j) % 2) index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); else index.push(a, a + n, a + n + 1, a, a + n + 1, a + 1); }
    this.geometry.setAttribute('position', new BufferAttribute(grid, 3)); this.geometry.setIndex(index);
    this.attribute = new InstancedBufferAttribute(this.patches, 4); this.attribute.setUsage(DynamicDrawUsage); this.geometry.setAttribute('patchAt', this.attribute);
    const material = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
    extend(material, 'world-terrain', { ...land, uRange: this.range, uTower: { value: new Vector2(TOWER_SEAT.x, TOWER_SEAT.z) } }, (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
        attribute vec4 patchAt; uniform float uRange;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <begin_vertex>', `float cell = patchAt.z / ${GRID}.0; vec2 at = patchAt.xy + position.xz * cell;
          float reach = uRange * patchAt.w, away = distance(uEye, vec3(at.x, landHeight(at), at.y)), morph = clamp((away / reach - 0.72) / 0.24, 0.0, 1.0);
          at -= fract(position.xz * 0.5) * 2.0 * cell * morph;
          vec3 transformed = vec3(at.x, landHeight(at) + position.y * cell * 3.0, at.y);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${GROWTH_GLSL}\n${GROUND_GLSL}`)
        .replace('#include <map_fragment>', PAINT_GLSL)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(rough, 0.18, 1.0);')
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize((viewMatrix * vec4(landBump, 0.0)).xyz); vec3 nonPerturbedNormal = normalize((viewMatrix * vec4(landN, 0.0)).xyz);')
        .replace('#include <normal_fragment_maps>', '')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(1.0, 0.50, 0.10) * beat * (vein * 9.0 + halo * halo * 0.35) + diffuseColor.rgb * vec3(1.0, 0.52, 0.19) * cover.b * uMood.w * uMood.w * 9.0;')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= landOpen; reflectedLight.indirectSpecular *= landOpen * landOpen;');
    });
    this.mesh = new Mesh(this.geometry, material); this.mesh.name = 'terrain'; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true;
    this.measure();
  }

  setReach(metres: number): void { this.range.value = metres; }

  /** Lowest and highest ground of every quadtree node. */
  private measure(): void {
    const side = (FAR.size * FAR.cell) / LEAF; let low = new Float32Array(side * side).fill(1e4), high = new Float32Array(side * side).fill(-1e4);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const x = FAR.x + i * LEAF, z = FAR.z + j * LEAF, inner = x >= NEAR.x && z >= NEAR.z && x < NEAR.x + 4096 && z < NEAR.z + 4096, step = inner ? 4 : FAR.cell;
      for (let v = 0; v <= LEAF; v += step) for (let u = 0; u <= LEAF; u += step) { const h = this.map.height(x + u, z + v), o = j * side + i; low[o] = Math.min(low[o], h - 2); high[o] = Math.max(high[o], h + 2); }
    }
    this.low.push(low); this.high.push(high);
    for (let level = 1; level < LEVELS; level++) {
      const s = side >> level, l = new Float32Array(s * s).fill(1e4), h = new Float32Array(s * s).fill(-1e4);
      for (let j = 0; j < s * 2; j++) for (let i = 0; i < s * 2; i++) { const o = (j >> 1) * s + (i >> 1); l[o] = Math.min(l[o], low[j * s * 2 + i]); h[o] = Math.max(h[o], high[j * s * 2 + i]); }
      this.low.push(l); this.high.push(h); low = l; high = h;
    }
  }

  update(eye: Vector3, frustum: Frustum): void {
    this.count = 0; this.visit(LEVELS - 1, 0, 0, eye, frustum);
    this.geometry.instanceCount = this.count; this.attribute.clearUpdateRanges(); this.attribute.addUpdateRange(0, this.count * 4); this.attribute.needsUpdate = true;
  }

  private visit(level: number, i: number, j: number, eye: Vector3, frustum: Frustum): void {
    const size = LEAF * 2 ** level, side = (FAR.size * FAR.cell) / size, x = FAR.x + i * size, z = FAR.z + j * size, low = this.low[level][j * side + i], high = this.high[level][j * side + i];
    this.box.min.set(x, low, z); this.box.max.set(x + size, high, z + size);
    if (high < -45 || !frustum.intersectsBox(this.box)) return;
    if (level > 0 && this.box.distanceToPoint(eye) < this.range.value * 2 ** (level - 1)) { for (let k = 0; k < 4; k++) this.visit(level - 1, i * 2 + (k & 1), j * 2 + (k >> 1), eye, frustum); return; }
    if (this.count >= MOST) return;
    const o = this.count++ * 4; this.patches[o] = x; this.patches[o + 1] = z; this.patches[o + 2] = size; this.patches[o + 3] = 2 ** level;
  }
}
