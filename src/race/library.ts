import { Box3, BufferAttribute, type BufferGeometry, type InterleavedBufferAttribute, type Material, Mesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface Part { geometry: BufferGeometry; material: Material }
/** Parts of a model per level of detail, finest first. */
export type Model = Part[][];

function unpack(from: BufferAttribute | InterleavedBufferAttribute): BufferAttribute {
  const out = new Float32Array(from.count * from.itemSize);
  for (let i = 0; i < from.count; i++) for (let k = 0; k < from.itemSize; k++) out[i * from.itemSize + k] = from.getComponent(i, k);
  return new BufferAttribute(out, from.itemSize);
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

const loaded = new Map<string, Promise<Model>>();
/** Loads a model of the shared library once. Tumbling bodies are centred on their middle. */
export function loadModel(name: string, centred = false): Promise<Model> {
  let model = loaded.get(name);
  if (!model) loaded.set(name, (model = load(name, centred)));
  return model;
}

async function load(name: string, centred: boolean): Promise<Model> {
  const { scene } = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${name}.glb`);
  scene.updateMatrixWorld(true);
  const levels: Model = [[], [], []];
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    let owner: string | undefined, node: typeof o.parent = o;
    while (node && !owner) { owner = /_lod(\d)/.exec(node.name)?.[1]; node = node.parent; }
    const geometry = (o.geometry as BufferGeometry).clone();
    // Packed integers cannot hold the metres that the node transform brings in.
    for (const key of ['position', 'normal', 'tangent']) {
      const packed = geometry.getAttribute(key);
      if (packed) geometry.setAttribute(key, unpack(packed));
    }
    geometry.applyMatrix4(o.matrixWorld);
    levels[Number(owner ?? 0)].push({ geometry, material: o.material as Material });
  });
  const full = levels.filter((l) => l.length);
  if (!full.length) throw new Error(`${name}.glb holds no mesh`);
  if (centred) {
    const box = new Box3();
    for (const p of full[0]) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox!); }
    const c = box.getCenter(new Vector3());
    for (const level of full) for (const p of level) p.geometry.translate(-c.x, -c.y, -c.z);
  }
  return full;
}
