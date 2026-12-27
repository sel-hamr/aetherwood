import {
  BufferAttribute, BufferGeometry, IcosahedronGeometry, Mesh, MeshStandardMaterial, Quaternion, Texture, Vector3, type Object3D,
} from 'three';
import { GLTFLoader, type GLTFLoaderPlugin, type GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { isPlant, type Catalog, type Entry, type SolidShape } from './catalog';
import { ridged } from './noise';

export interface Part { geometry: BufferGeometry; material: MeshStandardMaterial }
/** Parts of the three levels of detail. */
export type Levels = [Part[], Part[], Part[]];

const plain = (a: BufferAttribute | { count: number; itemSize: number; getComponent(i: number, k: number): number }) => {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return new BufferAttribute(out, a.itemSize);
};

/** Loads models once, bakes node transforms into the geometry and shares images between models. */
export class Library {
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private readonly images = new Map<string, Promise<Texture | null>>();
  private readonly models = new Map<string, Promise<Levels>>();

  constructor(private readonly catalog: Catalog) {
    // Models that share a material also share its images: one request, one decode, one upload. Must come before the built-in WebP handler.
    (this.loader as unknown as { pluginCallbacks: ((p: GLTFParser) => GLTFLoaderPlugin)[] }).pluginCallbacks.unshift((parser) => ({
      name: 'world-shared-images',
      loadTexture: (index: number) => {
        const { textures, images } = parser.json as { textures: { extensions: { EXT_texture_webp: { source: number } } }[]; images: { uri: string }[] }, source = textures[index].extensions.EXT_texture_webp.source, { uri } = images[source];
        let image = this.images.get(uri);
        if (!image) this.images.set(uri, (image = parser.loadTextureImage(index, source, parser.textureLoader)));
        return image as Promise<Texture>;
      },
    }));
  }

  /** Loads a model, or returns it when it was asked for before. */
  levels(name: string): Promise<Levels> {
    let model = this.models.get(name); if (!model) this.models.set(name, (model = this.read(name))); return model;
  }

  private async read(name: string): Promise<Levels> {
    if (!this.catalog.entry(name).ready) return standIn(name, this.catalog.entry(name));
    const { scene } = await this.loader.loadAsync(`/models/${name}.glb`);
    scene.updateMatrixWorld(true);
    const levels = [0, 1, 2].map((l) => {
      const root: Object3D | undefined = scene.getObjectByName(`${name}_lod${l}`), parts: Part[] = [];
      root?.traverse((o) => { if (o instanceof Mesh) parts.push(this.part(o)); });
      return parts;
    });
    for (let l = 1; l < 3; l++) if (!levels[l].length) levels[l] = levels[l - 1];
    if (!levels[0].length) throw new Error(`${name}.glb has no mesh ${name}_lod0`);
    return levels as Levels;
  }

  private part(mesh: Mesh): Part {
    const geometry = new BufferGeometry(), from = mesh.geometry as BufferGeometry;
    for (const key of ['position', 'normal', 'uv', 'uv1']) if (from.attributes[key]) geometry.setAttribute(key, plain(from.attributes[key] as BufferAttribute));
    geometry.setIndex(from.index);
    // the colour attribute carries sway, phase and occlusion, not a tint
    const paint = from.attributes.color as BufferAttribute | undefined, count = from.attributes.position.count, sway = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) sway[i * 3 + k] = paint ? paint.getComponent(i, k) * 255 : k === 2 ? 255 : 0;
    geometry.setAttribute('sway', new BufferAttribute(sway, 3, true));
    geometry.applyMatrix4(mesh.matrixWorld);
    const material = mesh.material as MeshStandardMaterial;
    material.vertexColors = false;
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const) { const t = material[slot]; if (t) t.anisotropy = 4; }
    return { geometry, material };
  }
}

/** Stand-in for a model that has not been delivered yet: one rough body per collision shape, or one of the listed size. */
function standIn(name: string, { size, solids }: Entry): Levels {
  const colour = isPlant(name) ? (/red/.test(name) ? '#6e1016' : /gold/.test(name) ? '#a08a3c' : '#3d5a2c') : '#55524c', turn = new Quaternion(), up = new Vector3(0, 1, 0);
  const shapes: SolidShape[] = solids.length ? solids : [{ kind: 'block', at: [0, /^serpent/.test(name) ? 0 : size[1] / 2, 0], half: size.map((s) => s / 2) }];
  const make = (detail: number): Part[] => shapes.map((s) => {
    const geometry = new IcosahedronGeometry(1, detail), p = geometry.attributes.position, sway = new Uint8Array(p.count * 3), v = new Vector3();
    const from = s.kind === 'pill' ? new Vector3().fromArray(s.a) : new Vector3().fromArray(s.at), to = s.kind === 'pill' ? new Vector3().fromArray(s.b) : from;
    const long = from.distanceTo(to) / 2; if (s.kind === 'pill') turn.setFromUnitVectors(up, v.subVectors(to, from).normalize()); else if (s.kind === 'block' && s.turn) turn.fromArray(s.turn); else turn.identity();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); const rough = 0.94 + ridged(v.x * 2 + v.y, v.z * 2 - v.y, 3, 9) * 0.12, edge = 1 / Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
      if (s.kind === 'block') v.multiplyScalar(edge * rough).multiply(new Vector3().fromArray(s.half)); else { const lift = Math.sign(v.y) * long; v.multiplyScalar(s.r * rough); v.y += lift; }
      v.applyQuaternion(turn).addScaledVector(from, 0.5).addScaledVector(to, 0.5); p.setXYZ(i, v.x, v.y, v.z);
      sway[i * 3 + 2] = 220;
    }
    geometry.computeVertexNormals(); geometry.setAttribute('sway', new BufferAttribute(sway, 3, true));
    return { geometry, material: new MeshStandardMaterial({ color: colour, roughness: 0.9 }) };
  });
  return [make(5), make(3), make(2)];
}
