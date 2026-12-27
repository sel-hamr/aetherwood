import { BufferGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, type Camera, type OrthographicCamera, Sphere, Vector3, type Frustum, type WebGLRenderer } from 'three';
import { isPlant, isTree, type Catalog } from './catalog';
import type { Quality } from '../shared/types';
import { extend, LEAF_LIGHT, LEAF_NORMAL, type LandUniforms } from './ground';
import type { Placement } from './layout';
import { createImpostor } from './impostor';
import type { Library, Part } from './library';
import { NEAR } from './map';
import { DRIFT_GLSL } from './solids';

const CELL = 128, SIDE = 32;

/** Metres at which each level ends, where the model disappears, whether it casts shadows, and the share of a distance over which levels change. */
interface Reach { near: number; far: number; photo: number; end: number; shadow: boolean; soft: number; farShadow: boolean }
function reachOf(name: string, size: number): Reach {
  const reach = (near: number, far: number, end: number, shadow = true, soft = 0.14, photo = Infinity): Reach => ({ near, far, photo, end, shadow, soft, farShadow: end > 1200 });
  if (name === 'oldtree') return reach(46, 118, 3400, true, 0.35, 250);
  if (isTree(name)) return reach(30, 82, 3400, true, 0.35, 190);
  if (name === 'shrub') return reach(20, 70, 380, false, 0.3);
  if (name === 'thicket') return reach(28, 90, 620, true, 0.3);
  if (name === 'log' || name === 'stump') return reach(24, 80, 420, true, 0.3);
  if (name === 'kelp') return reach(30, 110, 800, true, 0.3);
  if (name.startsWith('stone')) return reach(45, 160, 1500, false);
  if (name.startsWith('lantern')) return reach(45, 170, 1100, false);
  if (name.startsWith('boulder')) return reach(35, 130, 1600);
  if (name.startsWith('pillars') || name.startsWith('cliff')) return reach(62, 175, 7000);
  if (name === 'pillar_arch' || name === 'stalk_island') return reach(130, 420, 7000);
  if (name.startsWith('shard')) return reach(260, 900, 7000, false);
  return reach(size * 2.6, size * 9, 7000);
}

/** Radius of the largest shadow map of which nothing nearer than `NEAR_MAPS` metres needs to be a part: the smaller maps cover that. */
const WIDEST = 1000, NEAR_MAPS = 112;
/** How far the middle map reaches from the eye. In every list the instances nearer than this come first, so that map can stop after them. */
const MIDDLE_MAP = 430;

/** Lets a material sway, drift, fade between levels and glow through leaves. */
export function dress(source: MeshStandardMaterial, land: LandUniforms, o: { plant: boolean; drift: boolean; fade: Float32Array; end: number; grainOut: boolean; island?: boolean }): MeshStandardMaterial {
  const material = source.clone(); if (o.island) material.normalScale.multiplyScalar(1.5);
  const glow = source.name === 'lamp' ? 'vec3(1.0, 0.56, 0.20) * 15.0 * uMood.w * uMood.w' : source.name === 'glass' ? 'totalEmissiveRadiance + vec3(1.0, 0.60, 0.24) * 8.5 * uMood.w * uMood.w' : '', leaf = o.plant && (source.alphaTest > 0 || source.transparent);
  if (leaf) { material.transparent = false; material.alphaTest = 0.42; material.alphaToCoverage = true; material.side = DoubleSide; }
  extend(material, `world-${o.plant ? 'plant' : 'solid'}-${leaf ? 'leaf' : 'hard'}-${o.drift ? 'drift' : 'still'}-${o.grainOut}-${glow && source.name}-${!!o.island}`, { ...land, uFade: { value: o.fade }, uEnd: { value: o.end } }, (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 sway; attribute vec2 motion; varying float vFade; varying float vOpen; uniform vec4 uFade; uniform float uEnd; ${DRIFT_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        #if defined(USE_INSTANCING) && ${o.drift ? 1 : 0}
          mat3 tumble = motion.x > 2.5 ? tumbling(motion.y, uTime) : mat3(1.0); objectNormal = tumble * objectNormal;
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #if defined(USE_INSTANCING) && ${o.drift ? 1 : 0}
          transformed = tumble * transformed;
        #endif
        #ifdef USE_INSTANCING
          vec3 root = (modelMatrix * instanceMatrix[3]).xyz; float away = distance(root, uEye), big = length(instanceMatrix[1].xyz);
          transformed *= 1.0 - smoothstep(uEnd * 0.82, uEnd, away); // shrink out of sight instead of popping
          vFade = clamp((away - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0); float leaving = clamp((away - uFade.z) / (uFade.w - uFade.z), 0.0, 1.0);
          ${o.plant ? `// a plant changes level one clump at a time: a clump leaves here in the moment its twin appears in the next level
          float turn = fract(sway.g + root.x * 0.37 + root.z * 0.23) * 0.98 + 0.01;
          if (vFade < turn${o.grainOut ? '' : ' || leaving >= turn'}) transformed = vec3(0.0); vFade = 1.0;${o.grainOut ? ' vFade = 1.0 + leaving;' : ''}` : 'if (leaving > 0.0) vFade = 1.0 + leaving;'}
          ${o.plant ? `vec3 blow = inverse(mat3(instanceMatrix)) * normalize(uWind) * big; float gust = texture(uNoise, root.xz / 260.0 - uBlown * 0.012).r * 1.5 - 0.25;
          float beat = sin(uTime * 1.7 + root.x * 0.13 + root.z * 0.11) * 0.45 + sin(uTime * 4.3 + sway.g * 6.283 + root.x) * 0.22;
          transformed += blow * sway.r * (gust + beat * (0.35 + gust * 0.5)) * 0.75 * uMood.z; transformed.y += sin(uTime * 5.1 + sway.g * 12.0) * sway.r * 0.07 * uMood.z;` : ''}
        #endif
        vOpen = sway.b;`)
      .replace('#include <project_vertex>', o.drift ? `
        #ifdef USE_INSTANCING
          vec3 drift = inverse(mat3(modelMatrix)) * driftOffset(motion.x, motion.y, uTime);
          mat4 moved = instanceMatrix; moved[3].xyz += drift;
          vec4 mvPosition = modelViewMatrix * moved * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition; vLand = (modelMatrix * moved * vec4(transformed, 1.0)).xyz;
        #else
          vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;
        #endif` : '$&');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade; varying float vOpen;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float grainy = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (${leaf ? 'false' : o.plant ? 'vFade > 1.6' : 'vFade < 1.0 ? vFade <= grainy : vFade - 1.0 > grainy'}) discard;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= vOpen; reflectedLight.indirectSpecular *= vOpen;${leaf ? ' reflectedLight.directSpecular *= 0.4;' : ''}`);
    // an island in the sky hangs in light from all sides: haze and land shine up at its underside
    if (o.island) s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
        { vec3 islandN = (vec4(normal, 0.0) * viewMatrix).xyz, from = mix(mix(vec3(1.05, 1.02, 0.92), vec3(0.80, 0.56, 0.50), uMood.x), vec3(0.44, 0.52, 0.58), uMood.y);
        reflectedLight.indirectDiffuse += material.diffuseColor * from * (0.16 + 0.62 * smoothstep(0.35, -0.9, islandN.y) + 0.30 * pow(1.0 - abs(islandN.y), 2.0) * (0.5 + 0.5 * islandN.x)); }`);
    // lamps burn low by day and flicker a little when the evening comes
    if (glow) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `float flame = 0.86 + 0.14 * sin(uTime * 7.3 + vLand.x * 1.7) * sin(uTime * 4.1 + vLand.z * 2.3); totalEmissiveRadiance = (${glow}) * flame;`);
    if (leaf) s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', LEAF_LIGHT).replace('#include <normal_fragment_begin>', LEAF_NORMAL)
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n diffuseColor.a *= 1.0 - smoothstep(1.45, 2.0, vFade);');
  });
  return material;
}

/** The lists of a level for a second eye. Its meshes carry them as `userData.spare`. */
export interface Spare { matrix: InstancedBufferAttribute; colour: InstancedBufferAttribute; motion: InstancedBufferAttribute; count: number }

interface Kind { name: string; due: boolean; reach: Reach; full: Reach; fades: Float32Array[]; shadowEdges: { starts: number[]; stops: number[] }; lists: { meshes: InstancedMesh[]; shadows: InstancedMesh[]; count: number; close: number; spare: Spare }[]; matrix: Float32Array; tint: Float32Array; motion: Float32Array; bound: Float32Array }

/** Every placed model: cells for culling, three levels of detail, one instanced mesh per part. */
export class Scatter {
  readonly root = new Group();
  /** True while everything is being drawn once behind the loading page. */
  warming = true;
  private readonly kinds: Kind[] = [];
  /** cells[cell] = pairs of kind index and its instances. */
  private readonly cells: { kind: Kind; ids: Uint32Array }[][] = Array.from({ length: SIDE * SIDE }, () => []);
  private readonly bounds: Sphere[] = [];
  private readonly ball = new Sphere();
  /** True while the lists are filled for the second eye. */
  private aside = false;
  private frame = 0;
  /** Eye and view of the last few frames, to notice a cut of the camera. */
  private readonly from = new Vector3(Infinity, 0, 0); private readonly ahead = new Vector3();

  static async build(placements: Placement[], library: Library, catalog: Catalog, land: LandUniforms, renderer: WebGLRenderer): Promise<Scatter> {
    const scatter = new Scatter(), groups = new Map<string, Placement[]>();
    for (const p of placements) { const g = groups.get(p.model); if (g) g.push(p); else groups.set(p.model, [p]); }
    await Promise.all([...groups].map(async ([name, list]) => {
      const levels: Part[][] = await library.levels(name), size = catalog.entry(name).size;
      if (isTree(name)) levels.push([createImpostor(renderer, levels[1], size, land, reachOf(name, 0).end)]);
      scatter.add(name, list, levels, size, land);
    }));
    scatter.seal(); return scatter;
  }

  private constructor() { this.root.name = 'scatter'; }

  private add(name: string, list: Placement[], levels: Part[][], size: number[], land: LandUniforms): void {
    const n = list.length, matrix = new Float32Array(n * 16), tint = new Float32Array(n * 3), motion = new Float32Array(n * 2), bound = new Float32Array(n * 4);
    const m = new Matrix4(), at = new Vector3(), q = new Quaternion(), s = new Vector3(), radius = Math.hypot(size[0], size[1], size[2]) * 0.55, floats = /^(stone|shard|lantern)/.test(name);
    const cells = new Map<number, number[]>();
    list.forEach((p, i) => {
      m.compose(at.set(p.x, p.y, p.z), q.set(p.qx, p.qy, p.qz, p.qw), s.setScalar(p.scale)).toArray(matrix, i * 16);
      tint.set(p.tint, i * 3); motion[i * 2] = p.drift; motion[i * 2 + 1] = p.phase;
      bound[i * 4] = p.x; bound[i * 4 + 1] = p.y + (floats ? 0 : size[1] * 0.5 * p.scale); bound[i * 4 + 2] = p.z; bound[i * 4 + 3] = radius * p.scale + (p.drift ? 3 : 0);
      const c = cellOf(p.z, NEAR.z) * SIDE + cellOf(p.x, NEAR.x), ids = cells.get(c); if (ids) ids.push(i); else cells.set(c, [i]);
    });
    const reach = reachOf(name, Math.max(...size)), drift = list.some((p) => p.drift > 0), plant = isPlant(name);
    const kind: Kind = { name, due: true, reach: { ...reach }, full: reach, fades: [], shadowEdges: { starts: [], stops: [] }, matrix, tint, motion, bound, lists: [] };
    levels.forEach((parts, level) => {
      const fade = new Float32Array(4); kind.fades.push(fade);
      const instance = new InstancedBufferAttribute(new Float32Array(n * 16), 16), colour = new InstancedBufferAttribute(new Float32Array(n * 3), 3), move = new InstancedBufferAttribute(new Float32Array(n * 2), 2);
      for (const a of [instance, colour, move]) a.setUsage(DynamicDrawUsage);
      const meshes = parts.map(({ geometry, material }, part) => {
        const own = share(geometry); own.setAttribute('motion', move);
        const mesh = new InstancedMesh(own, level === 3 ? material : dress(material, land, { plant, drift, fade, end: reach.end, grainOut: level === 2 && levels.length > 3, island: name.startsWith('shard') }), 0);
        if (level === 3) (material.userData.fade as { value: Float32Array }).value = fade;
        mesh.instanceMatrix = instance; mesh.instanceColor = colour; mesh.frustumCulled = false; mesh.name = `${name}_lod${level}`;
        mesh.castShadow = level < 3 && reach.shadow && (level < 2 || (reach.farShadow && (!isTree(name) || part === 0))); // of a far tree only the crown
        mesh.receiveShadow = true; this.root.add(mesh); return mesh;
      });
      const [matrix2, colour2, motion2] = [16, 3, 2].map((size) => new InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(DynamicDrawUsage) as InstancedBufferAttribute), spare: Spare = { matrix: matrix2, colour: colour2, motion: motion2, count: 0 }; for (const m of meshes) m.userData.spare = spare;
      kind.lists.push({ meshes, shadows: [], count: 0, close: 0, spare });
    });
    const heavy = Math.max(...size) > 20 && !plant;
    if ((plant || heavy) && reach.shadow) for (const level of [0, 1]) { // the next level is fine enough to cast the shadow of this one
      const { meshes, shadows } = kind.lists[level], [first] = meshes; for (const m of meshes) m.castShadow = false;
      for (const next of kind.lists[level + 1].meshes) {
        const own = share(next.geometry); own.setAttribute('motion', first.geometry.attributes.motion);
        const mesh = new InstancedMesh(own, next.material, 0); mesh.instanceMatrix = first.instanceMatrix; mesh.frustumCulled = false; mesh.castShadow = true; mesh.name = `${name}_shadow${level}`;
        shadows.push(mesh); this.root.add(mesh);
      }
    }
    // each shadow map takes only the levels that can fall into it: a third of all triangles was drawn into maps that never showed them
    const { starts, stops } = kind.shadowEdges;
    kind.lists.slice(0, 3).forEach((list, level) => {
      const within = (camera: Camera) => {
        const map = camera as OrthographicCamera; if (this.warming) return Math.max(1, list.count); // a first draw must be a real one, or it stalls the race later
        return map.right > WIDEST ? (stops[level] > NEAR_MAPS ? list.count : 0) : starts[level] - radius < map.right * 1.75 ? list.close : 0;
      };
      for (const mesh of list.meshes) if (mesh.castShadow) { mesh.onBeforeShadow = (_r, _o, _c, map) => { mesh.count = within(map); }; mesh.onAfterShadow = () => { mesh.count = list.count; }; }
      // no instances in the picture itself, all of them in the shadow maps
      for (const mesh of list.shadows) { mesh.onBeforeShadow = (_r, _o, _c, map) => { mesh.count = within(map); }; mesh.onAfterShadow = () => { mesh.count = 0; }; }
    });
    this.kinds.push(kind); stretch(kind, 1);
    for (const [c, ids] of cells) this.cells[c].push({ kind, ids: Uint32Array.from(ids) });
  }

  private seal(): void {
    for (const cell of this.cells) {
      const low = new Vector3(Infinity, Infinity, Infinity), high = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const { kind, ids } of cell) for (const i of ids) { const [x, y, z, r] = kind.bound.subarray(i * 4, i * 4 + 4); low.set(Math.min(low.x, x - r), Math.min(low.y, y - r), Math.min(low.z, z - r)); high.set(Math.max(high.x, x + r), Math.max(high.y, y + r), Math.max(high.z, z + r)); }
      const s = new Sphere(); if (cell.length) { s.center.addVectors(low, high).multiplyScalar(0.5); s.radius = low.distanceTo(high) / 2; } else s.radius = -1; this.bounds.push(s);
    }
  }

  /** Moves the distances at which models change their level. */
  setQuality(q: Quality): void { for (const k of this.kinds) stretch(k, { low: 0.5, medium: 0.75, high: 1, ultra: 1.5 }[q]); }

  /**
   * Fills the instance lists for this view. Things close by stay in, so their shadows do too. A third of the kinds is renewed in each
   * frame: sending every list every time is a megabyte per frame, and the driver stalls on it now and then. The lists are therefore
   * a little too long at every edge; the shader hides what is not to be seen yet.
   */
  update(eye: Vector3, frustum: Frustum): void {
    const look = frustum.planes[5].normal, step = this.from.distanceTo(eye), cut = this.warming || step > 9 || look.dot(this.ahead) < 0.992; // a cut of the camera, or a very quick turn
    this.from.copy(eye); this.ahead.copy(look); this.frame++;
    const slack = 3 + step * 2.5;
    for (let k = 0; k < this.kinds.length; k++) { const kind = this.kinds[k]; kind.due = cut || (this.frame + k) % 3 === 0; if (kind.due) for (const l of kind.lists) { l.count = 0; l.close = 0; } }
    this.fill(eye, frustum, slack);
    for (const k of this.kinds) if (k.due) for (const l of k.lists) for (let m = 0; m < l.shadows.length; m++) l.shadows[m].visible = l.count > 0;
    for (const k of this.kinds) if (k.due) for (const l of k.lists) for (let m = 0; m < l.meshes.length; m++) {
      const mesh = l.meshes[m]; mesh.count = l.count; mesh.visible = l.count > 0;
      if (m === 0 && l.count > 0) { touchUp(mesh.instanceMatrix, l.count); touchUp(mesh.instanceColor!, l.count); touchUp(mesh.geometry.attributes.motion as InstancedBufferAttribute, l.count); }
    }
  }

  /** Fills the spare lists for a second eye. What the race sees stays as it is. */
  look(eye: Vector3, frustum: Frustum): void {
    for (const k of this.kinds) { k.due = true; for (const l of k.lists) l.spare.count = 0; }
    this.aside = true; this.fill(eye, frustum, 3); this.aside = false;
    for (const k of this.kinds) for (const { spare: { matrix, colour, motion, count } } of k.lists) if (count > 0) { touchUp(matrix, count); touchUp(colour, count); touchUp(motion, count); }
  }

  private fill(eye: Vector3, frustum: Frustum, slack: number): void {
    for (let c = 0; c < this.cells.length; c++) {
      const s = this.bounds[c]; if (s.radius < 0) continue;
      const gap = s.distanceToPoint(eye); this.ball.center.copy(s.center); this.ball.radius = s.radius + slack + Math.max(0, gap) * 0.05; if (gap >= 60 && !frustum.intersectsSphere(this.ball)) continue;
      const cell = this.cells[c];
      for (let g = 0; g < cell.length; g++) {
        const kind = cell[g].kind; if (!kind.due) continue;
        const ids = cell[g].ids, b = kind.bound, { near: a, far: z, photo, end } = kind.reach, wide = 1 + kind.reach.soft;
        for (let j = 0; j < ids.length; j++) {
          const i = ids[j], o = i * 4, dx = kind.matrix[i * 16 + 12] - eye.x, dy = kind.matrix[i * 16 + 13] - eye.y, dz = kind.matrix[i * 16 + 14] - eye.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d > end) continue;
          this.ball.center.set(b[o], b[o + 1], b[o + 2]); this.ball.radius = b[o + 3] + slack + d * 0.05;
          if (d - b[o + 3] > 60 && !frustum.intersectsSphere(this.ball)) continue;
          if (d < a * wide + slack) this.push(kind, 0, i, d);
          if (d >= a - slack && d < z * wide + slack) this.push(kind, 1, i, d);
          if (d >= z - slack && d < photo * wide + slack) this.push(kind, 2, i, d);
          if (d >= photo - slack) this.push(kind, 3, i, d);
        }
      }
    }
  }

  /** Draws one empty instance of everything that is out of view, so shaders and textures are ready before they are needed. */
  warm(): void {
    for (const { lists } of this.kinds) for (const list of lists) {
      if (list.count > 0) continue;
      list.count = list.close = 1; for (const o of list.shadows) o.visible = true;
      for (const o of list.meshes) { o.instanceMatrix.array.fill(0, 0, 16); touchUp(o.instanceMatrix, 1); o.count = 1; o.visible = true; }
    }
  }

  private push(kind: Kind, level: number, i: number, d: number): void {
    const list = kind.lists[level], mesh = list.meshes[0], { spare } = list, aside = this.aside;
    const to = (aside ? spare.matrix : mesh.instanceMatrix).array, c = (aside ? spare.colour : mesh.instanceColor!).array, m = (aside ? spare.motion : mesh.geometry.attributes.motion).array; let n = aside ? spare.count++ : list.count++;
    if (!aside && d - kind.bound[i * 4 + 3] < MIDDLE_MAP) { // takes the place of the first far one, which moves to the end
      const k = list.close++;
      if (k < n) { for (let a = 0; a < 16; a++) to[n * 16 + a] = to[k * 16 + a]; for (let a = 0; a < 3; a++) c[n * 3 + a] = c[k * 3 + a]; m[n * 2] = m[k * 2]; m[n * 2 + 1] = m[k * 2 + 1]; n = k; }
    }
    for (let k = 0, a = n * 16, b = i * 16; k < 16; k++) to[a + k] = kind.matrix[b + k];
    c[n * 3] = kind.tint[i * 3]; c[n * 3 + 1] = kind.tint[i * 3 + 1]; c[n * 3 + 2] = kind.tint[i * 3 + 2]; m[n * 2] = kind.motion[i * 2]; m[n * 2 + 1] = kind.motion[i * 2 + 1];
  }
}

/** Another geometry over the same buffers, so nothing is copied or uploaded twice. */
function share(from: BufferGeometry): BufferGeometry {
  const g = new BufferGeometry(); for (const [key, a] of Object.entries(from.attributes)) g.setAttribute(key, a); g.setIndex(from.index); return g;
}

function stretch(kind: Kind, k: number): void {
  const { full, reach, fades, shadowEdges: { starts, stops } } = kind, wide = 1 + full.soft, near = full.near * k, far = full.far * k, photo = full.photo * k, end = full.end < 1200 ? full.end * Math.min(1, 0.4 + k * 0.6) : full.end;
  Object.assign(reach, { near, far, photo, end });
  [[-2, -1, near, near * wide], [near, near * wide, far, far * wide], [far, far * wide, Math.min(photo, 1e7), Math.min(photo, 1e7) * wide], [Math.min(photo, 1e7), Math.min(photo, 1e7) * wide, 2e7, 3e7]].forEach((edge, level) => fades[level]?.set(edge));
  [0, near, far].forEach((d, i) => { starts[i] = d; }); [near * wide, far * wide, Infinity].forEach((d, i) => { stops[i] = d; });
}

const cellOf = (v: number, origin: number) => Math.min(SIDE - 1, Math.max(0, Math.floor((v - origin) / CELL)));
function touchUp(a: InstancedBufferAttribute, count: number): void {
  if (a.updateRanges.length) a.updateRanges[0].count = count * a.itemSize; else a.addUpdateRange(0, count * a.itemSize);
  a.updateRanges[0].start = 0; a.needsUpdate = true;
}
