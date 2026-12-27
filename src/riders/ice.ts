import { BackSide, FrontSide, Material, Mesh, type BufferGeometry, type MeshStandardMaterial, type Object3D, type Side } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const ICE_MODELS = ['ice_1', 'ice_2'] as const;

/** One cluster of crystals: geometry per level and its material. */
export interface IceKit { levels: BufferGeometry[]; material: MeshStandardMaterial }

export function iceKit(gltf: GLTF, name: string): IceKit {
  const meshes = [0, 1, 2].map((i) => {
    const mesh = gltf.scene.getObjectByName(`${name}_lod${i}`) as Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
    if (!mesh?.isMesh) throw new Error(`${name}.glb has no level ${i}`);
    return mesh;
  });
  return { levels: meshes.map((m) => m.geometry), material: meshes[0].material };
}

/** Seconds in which the crystals shoot up, and in which the last of them is gone. */
const GROW = 0.2, GONE = 0.08;

const VERTEX = /* glsl */`#include <begin_vertex>
{
  // uv1.x says when a crystal starts. All of them come from the deck, so each grows by scaling from there, a little too far first.
  float k = clamp((iceGrow * 1.45 - uv1.x) / 0.75, 0.0, 1.0);
  transformed *= k * (1.0 + 0.55 * k * (1.0 - k)) + 0.0001;
  vIceAlong = uv1.y;
}`;

const FRAGMENT_PARS = /* glsl */`#include <common>
uniform float iceFade, iceStrain;
varying float vIceAlong;`;

/** Clear where one looks straight in, thick and bright at flat angles, white where frost or a crack is. Reflections stay whole on clear ice. */
const OPAQUE = /* glsl */`
{
  // No facet is a perfect mirror: the sun may blaze on it, but never as one flat white sheet.
  totalSpecular /= 1.0 + 0.55 * max(totalSpecular.r, max(totalSpecular.g, totalSpecular.b));
  float flat_ = 1.0 - abs(dot(normal, normalize(vViewPosition))), white = smoothstep(0.30, 0.85, diffuseColor.r);
  float strain = iceStrain * smoothstep(0.42, 0.62, diffuseColor.r + 0.25 * iceStrain);
  float body = clamp(0.17 + 0.50 * flat_ * flat_ + 0.50 * white + 0.10 * (1.0 - vIceAlong) + 0.5 * strain, 0.0, 0.94);
  if (!gl_FrontFacing) body *= 0.55;
  // Light that has gone through the ice comes out blue.
  vec3 kept = (totalDiffuse * mix(vec3(0.30, 0.85, 1.35), vec3(1.0), white) + totalEmissiveRadiance * (0.55 + 0.9 * flat_)) * body + totalSpecular * (gl_FrontFacing ? 1.25 : 0.6);
  kept += vec3(0.45, 0.80, 1.0) * (0.30 * flat_ * flat_ * flat_ + 0.35 * strain);
  float cover = clamp(body + 0.25 * dot(totalSpecular, vec3(0.3333)), 0.05, 0.96);
  outgoingLight = kept / cover;
  diffuseColor.a = cover * iceFade;
}
#include <opaque_fragment>`;

/** The ice around one rider. It is always in the scene, so that nothing has to be compiled or sent when a blizzard comes. */
export class IceShell {
  /** Per level: the far walls of the crystals, then the near ones. */
  private readonly levels: Mesh[][];
  private readonly materials: MeshStandardMaterial[];
  private readonly grow = { value: 0 };
  private readonly fade = { value: 1 };
  private readonly strain = { value: 0 };

  constructor(kit: IceKit, parent: Object3D, turn: number) {
    // One material per side: a single two-sided one would be set up anew twice for every draw.
    this.materials = [BackSide, FrontSide].map((side) => this.clear(kit.material, side));
    this.levels = kit.levels.map((g) => this.materials.map((material, i) => {
      const mesh = new Mesh(g, material);
      mesh.visible = false; mesh.renderOrder = 3 + i; mesh.rotation.y = turn; parent.add(mesh);
      return mesh;
    }));
  }

  private clear(source: MeshStandardMaterial, side: Side): MeshStandardMaterial {
    const material = source.clone();
    material.transparent = true; material.depthWrite = false; material.side = side; material.envMapIntensity = 1.5;
    material.onBeforeCompile = (shader, renderer) => {
      Material.prototype.onBeforeCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, { iceGrow: this.grow, iceFade: this.fade, iceStrain: this.strain });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float iceGrow;\nattribute vec2 uv1;\nvarying float vIceAlong;')
        .replace('#include <begin_vertex>', VERTEX);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', FRAGMENT_PARS).replace('#include <opaque_fragment>', OPAQUE);
    };
    material.customProgramCacheKey = () => 'aetherwood-ice';
    return material;
  }

  /** frozen: seconds left in the ice. */
  update(frozen: number, level: number, dt: number): void {
    if (frozen > 0) {
      this.grow.value = Math.min(1, (this.fade.value < 1 ? 0 : this.grow.value) + dt / GROW); this.fade.value = 1;
      const s = Math.max(0, 1 - frozen / 1.1); this.strain.value = s * s;
    } else if (this.grow.value > 0) {
      this.fade.value = Math.max(0, this.fade.value - dt / GONE);
      if (this.fade.value === 0) { this.grow.value = 0; this.fade.value = 1; }
    }
    for (let i = 0; i < this.levels.length; i++) for (const mesh of this.levels[i]) mesh.visible = this.grow.value > 0 && i === level;
  }

  dispose(): void { for (const m of this.materials) m.dispose(); }
}
