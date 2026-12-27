import { type AnimationClip, type Bone, type BufferGeometry, Matrix4, type MeshStandardMaterial, NoColorSpace, type Object3D, type SkinnedMesh } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Game, RiderWorkshop } from '../shared/types';
import { RiderFigure } from './figure';
import { ICE_MODELS, iceKit, type IceKit } from './ice';
import { prepareClips } from './motion';

/** Everything the riders share: geometry per level, baked materials, the resting skeleton, clips and engine outlets. */
export interface RiderKit {
  levels: { rider: BufferGeometry; glider: BufferGeometry }[];
  rider: MeshStandardMaterial;
  glider: MeshStandardMaterial;
  skeleton: Object3D;
  joints: string[];
  inverses: Matrix4[];
  clips: Map<string, AnimationClip>;
  outlets: Object3D[];
  ice: IceKit[];
}

export async function createRiderWorkshop(game: Game): Promise<RiderWorkshop> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), load = (path: string) => loader.loadAsync(`${import.meta.env.BASE_URL}${path}.glb`);
  const [gltf, ...frozen] = await Promise.all([load('riders/rider'), ...ICE_MODELS.map((name) => load(`models/${name}`))]);
  const find = (name: string): Object3D => {
    const found = gltf.scene.getObjectByName(name);
    if (!found) throw new Error(`rider.glb has no ${name}`);
    return found;
  };
  const mesh = (name: string) => find(name) as SkinnedMesh<BufferGeometry, MeshStandardMaterial>;
  const first = mesh('rider_lod0'), sharpness = Math.min(8, game.renderer.capabilities.getMaxAnisotropy());
  for (const { material: m } of [first, mesh('glider_lod0')]) {
    m.emissiveMap!.colorSpace = NoColorSpace;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap]) {
      if (t) { t.anisotropy = sharpness; game.renderer.initTexture(t); }
    }
  }
  const ice = frozen.map((g, i) => iceKit(g, ICE_MODELS[i]));
  // Both clusters wear the same pictures: one copy on the graphics card is enough.
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const) {
    const t = ice[0].material[key];
    if (t) t.anisotropy = 4;
    for (const { material } of ice) material[key] = t;
  }
  const kit: RiderKit = {
    levels: [0, 1, 2].map((i) => ({ rider: mesh(`rider_lod${i}`).geometry, glider: mesh(`glider_lod${i}`).geometry })),
    rider: first.material, glider: mesh('glider_lod0').material,
    skeleton: find('root'), joints: first.skeleton.bones.map((b: Bone) => b.name), inverses: first.skeleton.boneInverses,
    clips: prepareClips(gltf.animations), outlets: [0, 1, 2].map((i) => find(`engine_${i}`)), ice,
  };
  return { build: (outfit, ghost = false) => new RiderFigure(kit, outfit, game, ghost) };
}
