// Turns the raw Blender export into public/riders/rider.glb: three levels of detail per model, WebP textures, meshopt.
// node tools/blender/riders_pack.mjs
import { mkdirSync, statSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune, resample } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const FROM = 'source_assets/riders/build', TO = 'public/riders';
const LEVELS = { rider: [60000, 17000, 4500], glider: [40000, 11000, 3000] };
const QUALITY = { base: 90, normal: 94, orm: 88, mask: 92 };

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(`${FROM}/raw.glb`);
const root = doc.getRoot(), buffer = root.listBuffers()[0], scene = root.listScenes()[0];

function shrink(source, target, keep) {
  const position = source.getAttribute('POSITION').getArray(), normal = source.getAttribute('NORMAL').getArray(), uv = source.getAttribute('TEXCOORD_0').getArray();
  const count = position.length / 3, extra = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    extra.set([normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2], uv[i * 2] * 4, uv[i * 2 + 1] * 4], i * 5);
  }
  const all = new Uint32Array(source.getIndices().getArray());
  if (all.length / 3 <= target) return all;
  // The goggles stay round in close-ups.
  const lock = keep && Uint8Array.from({ length: count }, (_, i) => +keep(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]));
  const [index, error] = MeshoptSimplifier.simplifyWithAttributes(all, position, 3, extra, 5, [0.35, 0.35, 0.35, 0.5, 0.5], lock, target * 3, 0.2, ['Prune']);
  console.log('  simplified to', index.length / 3, 'error', error.toFixed(5));
  return index;
}

const goggles = (x, y, z) => Math.abs(x) < 0.085 && y > 1.645 && y < 1.735 && z < -0.135;

/** New primitive with only the vertices the index uses. */
function extract(source, index) {
  const map = new Map(), order = [];
  const fresh = index.map((v) => { let k = map.get(v); if (k === undefined) { map.set(v, (k = order.length)); order.push(v); } return k; });
  const out = doc.createPrimitive().setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(order.length > 65535 ? new Uint32Array(fresh) : new Uint16Array(fresh)));
  for (const name of source.listSemantics()) {
    const from = source.getAttribute(name), size = from.getElementSize(), data = from.getArray(), copy = new data.constructor(order.length * size);
    order.forEach((v, i) => { for (let k = 0; k < size; k++) copy[i * size + k] = data[v * size + k]; });
    out.setAttribute(name, doc.createAccessor().setType(from.getType()).setNormalized(from.getNormalized()).setBuffer(buffer).setArray(copy));
  }
  return out;
}

// Joints only turn, apart from the hips, and the game drives cloth and glider bones itself: all other channels are dropped.
for (const animation of root.listAnimations()) {
  for (const channel of animation.listChannels()) {
    const path = channel.getTargetPath(), bone = channel.getTargetNode().getName();
    if (path === 'scale' || (path === 'translation' && bone !== 'pelvis') || /^(root|tail|side|scarf|wing|flap|fin|fan|knee|elbow)(_|$)/.test(bone)) {
      const sampler = channel.getSampler(); channel.dispose();
      if (!animation.listChannels().some((c) => c.getSampler() === sampler)) sampler.dispose();
    }
  }
}

const texture = async (name, key) => doc.createTexture(`${name}_${key}`).setMimeType('image/webp')
  .setImage(await sharp(`${FROM}/${name}_${key}.png`).webp({ quality: QUALITY[key], smartSubsample: true, effort: 5 }).toBuffer());

const triangles = {};
for (const [name, targets] of Object.entries(LEVELS)) {
  const node = root.listNodes().find((n) => n.getMesh() && n.getName() === name), mesh = node.getMesh(), source = mesh.listPrimitives()[0];
  if (mesh.listPrimitives().length !== 1) throw new Error(`${name} must be one primitive`);
  console.log(name, source.getIndices().getCount() / 3, 'triangles in Blender');
  // The mask travels in the emissive slot; the game reads it as tint areas and glow.
  const material = doc.createMaterial(name).setBaseColorTexture(await texture(name, 'base')).setNormalTexture(await texture(name, 'normal'))
    .setEmissiveTexture(await texture(name, 'mask')).setRoughnessFactor(1).setMetallicFactor(1).setDoubleSided(true);
  const orm = await texture(name, 'orm');
  material.setMetallicRoughnessTexture(orm).setOcclusionTexture(orm);
  triangles[name] = targets.map((target, level) => {
    const part = extract(source, shrink(source, target, name === 'rider' && level === 0 ? goggles : null)).setMaterial(material);
    const made = doc.createNode(`${name}_lod${level}`).setMesh(doc.createMesh(`${name}_lod${level}`).addPrimitive(part)).setSkin(node.getSkin());
    scene.addChild(made);
    return part.getIndices().getCount() / 3;
  });
  node.dispose(); mesh.dispose();
}
await doc.transform(resample(), prune({ keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeTexcoord: 14, quantizeNormal: 10, quantizationVolume: 'scene' }));
mkdirSync(TO, { recursive: true });
await io.write(`${TO}/rider.glb`, doc);
console.log(triangles, root.listAnimations().map((a) => a.getName()).join(' '), `${(statSync(`${TO}/rider.glb`).size / 1e6).toFixed(1)} MB`);
