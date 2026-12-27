import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Sphere, type Frustum, type Vector3 } from 'three';
import type { Quality } from '../shared/types';
import { extend, GROWTH_GLSL, LEAF_NORMAL, type LandUniforms } from './ground';
import type { Library, Part } from './library';
import { NEAR, type LandMap } from './map';
import { dice, smooth } from './noise';

/** What the masks say about a place. The shader works out the same numbers. */
interface Site { open: number; gold: number; coast: number; patchy: number; shade: number; red: number; ember: number; ground: number }
/**
 * One species of low growth. `rule` is its density in the shader, `grows` a slightly generous copy that finds the tiles worth drawing.
 * `levels` names the model level for near, middle and far; far may be missing. Spacing in metres per level.
 */
interface Species { name: string; rule: string; grows(s: Site): boolean; scale: number; spacing: [number, number, number]; levels: [number, number, number?] }
const SPECIES: Species[] = [
  { name: 'grass', rule: 'open * (1.0 - gold * 0.8) * (0.15 + 0.85 * smoothstep(0.40, 0.58, tuft))', grows: (s) => s.open * (1 - s.gold * 0.8) > 0.12, scale: 1.2, spacing: [0.75, 0.85, 1.6], levels: [0, 1, 2] },
  { name: 'grass_gold', rule: 'open * gold * (0.12 + 0.88 * smoothstep(0.38, 0.56, tuft))', grows: (s) => s.open * s.gold > 0.12, scale: 1.35, spacing: [0.75, 0.85, 1.6], levels: [0, 1, 2] },
  { name: 'redflower', rule: '(open * 0.4 + coast * 0.9 * smoothstep(4.0, 9.0, ground)) * smoothstep(0.52, 0.64, patchy)', grows: (s) => (s.open * 0.4 + s.coast * 0.9) * smooth(0.51, 0.64, s.patchy) > 0.03, scale: 1.4, spacing: [0.9, 1.3, 3.2], levels: [1, 1, 2] },
  { name: 'daisy', rule: 'open * 0.8 * smoothstep(0.47, 0.36, patchy) * smoothstep(0.42, 0.6, tuft)', grows: (s) => s.open * smooth(0.48, 0.36, s.patchy) > 0.05, scale: 1.3, spacing: [0.9, 1.2, 2.8], levels: [0, 1, 2] },
  { name: 'fern', rule: 'shade * (1.0 - zone.b) * (1.0 - coast * 0.6) * smoothstep(0.36, 0.56, tuft * 0.5 + patchy * 0.5)', grows: (s) => s.shade * (1 - s.ember) > 0.12, scale: 1.7, spacing: [1.7, 1.9, 3.6], levels: [0, 1, 2] },
  { name: 'litter', rule: 'shade * (1.0 - zone.a * 0.8) * (1.0 - zone.b)', grows: (s) => s.shade * (1 - s.red * 0.8) * (1 - s.ember) > 0.15, scale: 1.5, spacing: [1.5, 2.1, 0], levels: [0, 1] },
  { name: 'litter_red', rule: 'shade * smoothstep(0.4, 0.8, zone.a) * (1.0 - zone.b)', grows: (s) => s.shade * smooth(0.38, 0.8, s.red) > 0.1, scale: 1.5, spacing: [1.5, 2.1, 0], levels: [0, 1] },
  { name: 'pebbles', rule: 'max(max(coast * 0.75, zone.b * 0.8), max(path * 0.7, smoothstep(6.0, 2.0, ground))) * smoothstep(0.38, 0.6, tuft + patchy * 0.3)', grows: (s) => Math.max(s.coast, s.ember, smooth(6.5, 2, s.ground)) > 0.15, scale: 1.7, spacing: [1.5, 2.6, 0], levels: [1, 2] },
];
const TILE = 16, FAR_TILE = 32, MOST = 420;

/** Grass and flowers as tiles of ready-made clumps around the camera. Every clump finds its own ground in the vertex shader. */
export class Meadow {
  readonly root = new Group();
  private readonly layers: { mesh: Mesh; geometry: InstancedBufferGeometry; tiles: InstancedBufferAttribute; kind: number; level: number }[] = [];
  private readonly ends = [16, 66, 240];
  private readonly reach = { value: 240 };
  private readonly ball = new Sphere();
  /** Tiles to draw, per species and level. */
  private readonly lists = SPECIES.map(() => [0, 1, 2].map(() => ({ at: new Float32Array(MOST * 2), count: 0 })));
  /** Which species grow in each far tile, one bit each. */
  private readonly grows: Uint8Array;

  static async build(library: Library, map: LandMap, land: LandUniforms): Promise<Meadow> {
    const meadow = new Meadow(map, survey(map, land.uNoise.value.image.data as Uint8Array, land.uCover.value.image.data as Uint8Array));
    await Promise.all(SPECIES.map(async (s, i) => meadow.add(s, i, await library.levels(s.name), land)));
    return meadow;
  }
  private constructor(private readonly map: LandMap, grows: Uint8Array) { this.grows = grows; this.root.name = 'meadow'; }

  private add(species: Species, kind: number, levels: Part[][], land: LandUniforms): void {
    species.levels.forEach((pick, level) => levels[pick!].forEach(({ geometry, material: source }) => {
      const tiled = tile(geometry, level === 2 ? FAR_TILE : TILE, species.spacing[level], level + 11), tiles = new InstancedBufferAttribute(new Float32Array(MOST * 2), 2);
      tiles.setUsage(DynamicDrawUsage); tiled.setAttribute('tileAt', tiles);
      const material = source.clone(), cut = source.alphaTest > 0 || source.transparent;
      if (cut) { material.transparent = false; material.alphaTest = 0.35; material.alphaToCoverage = true; material.side = DoubleSide; }
      extend(material, `world-meadow-${species.name}`, { ...land, uReach: this.reach }, (s) => {
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
          attribute vec3 sway; attribute vec4 clump; attribute vec2 tileAt; uniform float uReach; uniform sampler2D uSlope; varying vec3 vTint; ${GROWTH_GLSL}`)
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mix(normal, vec3(0.0, 1.0, 0.0), 0.65));')
          .replace('#include <begin_vertex>', `
            vec2 p = tileAt + clump.xy; vec4 zone = textureLod(uRegion, maskUv(p), 0.0); float ground = landHeight(p); vec2 tilt = textureLod(uSlope, nearUv(p), 1.0).rg;
            float coast = zone.r, gold = goldness(p), tuft = textureLod(uNoise, p / 31.0, 0.0).r, patchy = textureLod(uNoise, p / 140.0 + 0.4, 0.0).r;
            vec4 cover = textureLod(uCover, maskUv(p), 0.0); float shade = cover.r, path = smoothstep(0.12, 0.4, cover.g), dry = smoothstep(0.17, 0.08, 1.0 - 1.0 / sqrt(1.0 + dot(tilt, tilt)));
            float open = (1.0 - coast) * (1.0 - zone.b * 0.93) * (1.0 - zone.g * 0.75) * dry * smoothstep(3.0, 6.0, ground) * (1.0 - path) * (1.0 - shade * 0.55);
            float grow = clamp((${species.rule}) * smoothstep(0.9, 1.6, ground) * max(dry, 0.0), 0.0, 1.0), size = grow > clump.w ? (0.55 + 0.6 * fract(clump.w * 13.7) + 0.35 * tuft) * ${species.scale.toFixed(2)} : 0.0;
            float away = distance(vec3(p.x, ground, p.y), uEye); size *= 1.0 - smoothstep(uReach * 0.7, uReach, away);
            float gust = textureLod(uNoise, p / 120.0 - uBlown * 0.02, 0.0).r;
            vec3 transformed = position * size * vec3(1.0 + away * 0.008, 1.0, 1.0 + away * 0.008);
            transformed.xz += normalize(uWind.xz) * sway.r * size * ((gust - 0.3) * 0.9 + sin(uTime * 3.1 + p.x * 0.7 + p.y * 0.5) * 0.12) * min(uMood.z, 1.9);
            transformed += vec3(p.x, ground - 0.04 + dot(tilt, transformed.xz), p.y);
            vTint = mix(vec3(0.8, 0.86, 0.84), vec3(1.15, 1.08, 0.94), patchy) * mix(0.55, 1.0, sway.b);
            if (size <= 0.0) transformed = vec3(0.0, -1e4, 0.0);`);
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTint;').replace('#include <color_fragment>', 'diffuseColor.rgb *= vTint;').replace('#include <normal_fragment_begin>', LEAF_NORMAL)
          .replace('#include <aomap_fragment>', 'reflectedLight.directSpecular *= 0.12; reflectedLight.indirectSpecular *= 0.3;'); // blades scatter light, they do not mirror the low sun
      });
      const mesh = new Mesh(tiled, material); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.name = `${species.name}_tiles_${level}`;
      this.root.add(mesh); this.layers.push({ mesh, geometry: tiled, tiles, kind, level });
    }));
  }

  setQuality(q: Quality): void { const k = { low: 0.55, medium: 0.8, high: 1, ultra: 1.5 }[q]; this.ends.splice(0, 3, 16 * k, 66 * k, 240 * k); this.reach.value = 240 * k; }

  update(eye: Vector3, frustum: Frustum): void {
    for (const kind of this.lists) for (const l of kind) l.count = 0;
    const far = this.ends[2], x0 = Math.floor((eye.x - far) / FAR_TILE), x1 = Math.floor((eye.x + far) / FAR_TILE), z0 = Math.floor((eye.z - far) / FAR_TILE), z1 = Math.floor((eye.z + far) / FAR_TILE);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const bits = this.grows[tileIndex(i * FAR_TILE, j * FAR_TILE)]; if (!bits) continue;
      const d = this.seen(i * FAR_TILE, j * FAR_TILE, FAR_TILE, eye, frustum); if (d > far) continue;
      if (d > this.ends[1]) { this.put(bits, 2, i * FAR_TILE, j * FAR_TILE); continue; }
      for (let k = 0; k < 4; k++) { const x = i * FAR_TILE + (k & 1) * TILE, z = j * FAR_TILE + (k >> 1) * TILE, e = this.seen(x, z, TILE, eye, frustum); if (e < 1e9) this.put(bits, e < this.ends[0] ? 0 : 1, x, z); }
    }
    for (const l of this.layers) {
      const { at, count } = this.lists[l.kind][l.level]; l.mesh.visible = count > 0; l.geometry.instanceCount = count; if (!count) continue;
      const to = l.tiles.array; for (let i = 0; i < count * 2; i++) to[i] = at[i];
      l.tiles.needsUpdate = true;
    }
  }

  /** Same as Scatter.warm: one tile far below the ground. */
  warm(): void { for (const l of this.layers) if (!l.mesh.visible) { l.tiles.array.fill(-9000, 0, 2); l.tiles.needsUpdate = true; l.geometry.instanceCount = 1; l.mesh.visible = true; } }

  /** Distance of a tile from the eye, or infinity when it is out of view. */
  private seen(x: number, z: number, size: number, eye: Vector3, frustum: Frustum): number {
    const h = this.map.height(x + size / 2, z + size / 2); if (h < 0.5) return 1e9;
    this.ball.center.set(x + size / 2, h, z + size / 2); this.ball.radius = size * 0.95;
    return frustum.intersectsSphere(this.ball) ? Math.max(0, this.ball.center.distanceTo(eye) - size * 0.5) : 1e9;
  }
  private put(bits: number, level: number, x: number, z: number): void {
    for (let k = 0; k < this.lists.length; k++) { const l = this.lists[k][level]; if (bits & (1 << k) && l.count < MOST) { l.at[l.count * 2] = x; l.at[l.count * 2 + 1] = z; l.count++; } }
  }
}

const TILES = 128;
const tileIndex = (x: number, z: number) => { const i = Math.floor((x + TILES * FAR_TILE / 2) / FAR_TILE), j = Math.floor((z + TILES * FAR_TILE / 2) / FAR_TILE); return i < 0 || j < 0 || i >= TILES || j >= TILES ? 0 : j * TILES + i; };

/** Applies the rules on a 4 m grid to find the tiles worth drawing. */
function survey(map: LandMap, noise: Uint8Array, cover: Uint8Array): Uint8Array {
  const out = new Uint8Array(TILES * TILES), red = (u: number, v: number) => { const i = Math.floor((u - Math.floor(u)) * 512), j = Math.floor((v - Math.floor(v)) * 512); return noise[(j * 512 + i) * 4] / 255; }, all = (1 << SPECIES.length) - 1;
  const site: Site = { open: 0, gold: 0, coast: 0, patchy: 0, shade: 0, red: 0, ember: 0, ground: 0 };
  for (let j = 0; j < TILES; j++) for (let i = 0; i < TILES; i++) {
    let bits = 0;
    for (let b = 0; b <= FAR_TILE && bits !== all; b += 4) for (let a = 0; a <= FAR_TILE; a += 4) {
      const x = (i - TILES / 2) * FAR_TILE + a, z = (j - TILES / 2) * FAR_TILE + b, h = map.height(x, z); if (h < 0.9 || map.slope(x, z) > 0.19) continue;
      const u = Math.floor((x - NEAR.x) / 2), v = Math.floor((z - NEAR.z) / 2);
      site.ground = h; site.coast = map.mask(x, z, 0); site.ember = map.mask(x, z, 2); site.red = map.mask(x, z, 3); site.shade = u >= 0 && v >= 0 && u < 2048 && v < 2048 ? cover[(v * 2048 + u) * 4] / 255 : 0;
      site.open = h < 3 ? 0 : (1 - site.coast) * (1 - site.ember * 0.93) * (1 - map.mask(x, z, 1) * 0.75); site.gold = smooth(0.41, 0.59, red(x / 610, z / 610) * 0.45 + red(z / 97, x / 97) * 0.55); site.patchy = red(x / 140 + 0.4, z / 140 + 0.4);
      SPECIES.forEach((s, k) => { if (s.grows(site)) bits |= 1 << k; });
    }
    out[j * TILES + i] = bits;
  }
  out[0] = 0; return out;
}

/** Repeats a clump over a square, each copy turned; `clump` holds its place and two random numbers. */
function tile(from: BufferGeometry, size: number, spacing: number, seed: number): InstancedBufferGeometry {
  const side = Math.round(size / spacing), copies = side * side, roll = dice(seed), p = from.attributes.position, n = from.attributes.normal, uv = from.attributes.uv, sway = from.attributes.sway, count = p.count;
  const index = from.index ? Array.from(from.index.array) : Array.from({ length: count }, (_, i) => i);
  const position = new Float32Array(count * copies * 3), normal = new Float32Array(count * copies * 3), uvs = new Float32Array(count * copies * 2), sways = new Float32Array(count * copies * 3), clump = new Float32Array(count * copies * 4), all = new Uint32Array(index.length * copies);
  for (let c = 0; c < copies; c++) {
    const x = ((c % side) + 0.5 + (roll() - 0.5) * 0.95) * (size / side), z = (Math.floor(c / side) + 0.5 + (roll() - 0.5) * 0.95) * (size / side), a = roll() * 6.283, cos = Math.cos(a), sin = Math.sin(a), g = roll(), h = roll() * 0.98 + 0.01;
    for (let i = 0; i < count; i++) {
      const o = c * count + i;
      position.set([p.getX(i) * cos + p.getZ(i) * sin, p.getY(i), p.getZ(i) * cos - p.getX(i) * sin], o * 3); normal.set([n.getX(i) * cos + n.getZ(i) * sin, n.getY(i), n.getZ(i) * cos - n.getX(i) * sin], o * 3);
      if (uv) uvs.set([uv.getX(i), uv.getY(i)], o * 2);
      sways.set([sway.getX(i), sway.getY(i), sway.getZ(i)], o * 3); clump.set([x, z, g, h], o * 4);
    }
    for (let i = 0; i < index.length; i++) all[c * index.length + i] = index[i] + c * count;
  }
  const out = new InstancedBufferGeometry();
  out.setAttribute('position', new BufferAttribute(position, 3)); out.setAttribute('normal', new BufferAttribute(normal, 3)); out.setAttribute('uv', new BufferAttribute(uvs, 2));
  out.setAttribute('sway', new BufferAttribute(sways, 3)); out.setAttribute('clump', new BufferAttribute(clump, 4)); out.setIndex(new BufferAttribute(all, 1)); return out;
}
