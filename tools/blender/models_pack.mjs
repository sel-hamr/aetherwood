// Turns source_assets/models/build/* (written by models_lib.py) into public/models/*.glb, shared WebP textures and index.json.
//   node tools/blender/models_pack.mjs [name ...]
// GLBs hold geometry only and point at public/models/textures/*.webp, so models that share a material share the images.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const BUILD = 'source_assets/models/build', OUT = 'public/models';
mkdirSync(`${OUT}/textures`, { recursive: true });
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const STRIDE = { position: 3, normal: 3, uv: 2, uv1: 2, color: 3 };
const TYPE = [null, 'SCALAR', 'VEC2', 'VEC3', 'VEC4'];
const SEMANTIC = { position: 'POSITION', normal: 'NORMAL', uv: 'TEXCOORD_0', uv1: 'TEXCOORD_1', color: 'COLOR_0' };

function read(name) {
  const info = JSON.parse(readFileSync(`${BUILD}/${name}.json`));
  const raw = readFileSync(`${BUILD}/${name}.bin`), bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
  const lods = info.lods.map((level) => level.map((part) => {
    const out = { material: part.material, index: new Uint32Array(bytes, part.index.at, part.index.count) };
    for (const key of Object.keys(STRIDE)) if (part[key]) {
      out[key] = new Float32Array(bytes, part[key].at, part[key].count * STRIDE[key]);
    }
    return out;
  }));
  return { ...info, lods };
}

/** One simplified copy of a part, seams kept unless the target is far out of reach. */
function simplify(part, share) {
  const n = part.position.length / 3, wanted = Math.max(12, Math.round((part.index.length * share) / 3)) * 3;
  const width = 8, data = new Float32Array(n * width);
  for (let i = 0; i < n; i++) {
    data.set(part.normal.subarray(i * 3, i * 3 + 3), i * width);
    data.set(part.uv.subarray(i * 2, i * 2 + 2), i * width + 3);
    data.set(part.color.subarray(i * 3, i * 3 + 3), i * width + 5);
  }
  const weights = [0.4, 0.4, 0.4, 0.15, 0.15, 0.2, 0.2, 0.2];
  let [index] = MeshoptSimplifier.simplifyWithAttributes(part.index, part.position, 3, data, width, weights, null, wanted, 1, []);
  if (index.length > wanted * 1.25) [index] = MeshoptSimplifier.simplifyWithAttributes(part.index, part.position, 3, data, width, weights, null, wanted, 1, ['Permissive']);
  return { ...part, index };
}

/** Drops unused vertices and orders the rest for the vertex cache. */
function tidy(part) {
  const [remap, count] = MeshoptEncoder.reorderMesh(part.index.slice(), true, true);
  const index = new Uint32Array(part.index.length), position = part.position.length / 3;
  const out = { material: part.material };
  for (let i = 0; i < index.length; i++) index[i] = remap[part.index[i]];
  for (const key of Object.keys(STRIDE)) if (part[key]) {
    const stride = part[key].length / position, a = new Float32Array(count * stride);
    for (let i = 0; i < position; i++) if (remap[i] !== 0xffffffff) for (let k = 0; k < stride; k++) a[remap[i] * stride + k] = part[key][i * stride + k];
    out[key] = a;
  }
  out.index = count < 65535 ? new Uint16Array(index) : index;
  return out;
}

const snap = (a, grid) => a.map((x) => Math.round(x / grid) * grid);
const bytes = (a, scale, Type) => Type.from(a, (x) => Math.round(Math.min(1, Math.max(-1, x)) * scale));

async function writeModel(model) {
  // Only plants carry sway and phase. Everything else gets plain grey occlusion, so a loader that multiplies by COLOR_0 is right too.
  if (!model.plant) for (const part of model.lods.flat()) for (let i = 0; i < part.color.length; i += 3) part.color[i] = part.color[i + 1] = part.color[i + 2];
  const lods = [...model.lods];
  const base = model.lods[0].reduce((s, p) => s + p.index.length / 3, 0);
  for (let i = lods.length; i < 3; i++) lods.push(model.lods[model.lods.length - 1].map((p) => simplify(p, model.targets[i] / base)));
  let low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const p of lods[0]) for (let i = 0; i < p.position.length; i++) { low[i % 3] = Math.min(low[i % 3], p.position[i]); high[i % 3] = Math.max(high[i % 3], p.position[i]); }
  const size = high.map((h, i) => h - low[i]), grid = Math.max(...size) / 65536;

  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene(model.name);
  const materials = {};
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const triangles = lods.map((level, l) => {
    const mesh = doc.createMesh(`${model.name}_lod${l}`);
    scene.addChild(doc.createNode(`${model.name}_lod${l}`).setMesh(mesh));
    let total = 0;
    for (const raw of level) {
      const part = tidy(raw), primitive = doc.createPrimitive();
      materials[part.material] ??= doc.createMaterial(part.material);
      const data = {
        position: snap(part.position, grid), normal: bytes(part.normal, 127, Int8Array), uv: snap(part.uv, 1 / 8192),
        uv1: part.uv1 && snap(part.uv1, 1 / 8192), color: bytes(part.color, 255, Uint8Array),
      };
      for (const [key, array] of Object.entries(data)) if (array) {
        const accessor = doc.createAccessor().setBuffer(buffer).setArray(array).setType(TYPE[part[key].length / (part.position.length / 3)]);
        primitive.setAttribute(SEMANTIC[key], accessor.setNormalized(key === 'normal' || key === 'color'));
      }
      primitive.setIndices(doc.createAccessor().setBuffer(buffer).setArray(part.index).setType('SCALAR')).setMaterial(materials[part.material]);
      mesh.addPrimitive(primitive);
      total += part.index.length / 3;
    }
    return total;
  });
  const glb = addTextures(await io.writeBinary(doc), model.materials);
  writeFileSync(`${OUT}/${model.name}.glb`, glb);
  const round = (x) => Math.round(x * 100) / 100;
  return { entry: { size: size.map(round), low: low.map(round), triangles, solids: model.solids, ...(model.plant ? { plant: true } : {}) }, bytes: glb.length };
}

/** Rewrites the JSON chunk so that materials use external images by relative URI. */
function addTextures(glb, table) {
  const view = Buffer.from(glb), length = view.readUInt32LE(12);
  const json = JSON.parse(view.subarray(20, 20 + length).toString());
  json.images = []; json.textures = []; json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  const used = new Map();
  const texture = (name) => {
    if (!used.has(name)) {
      used.set(name, json.textures.length);
      json.images.push({ name, uri: `textures/${name}.webp` });
      json.textures.push({ name, sampler: 0, extensions: { EXT_texture_webp: { source: json.images.length - 1 } } });
    }
    return used.get(name);
  };
  for (const m of json.materials) {
    const t = table[m.name], at = (name, set) => ({ index: texture(name), ...(set ? { texCoord: set } : {}) });
    const pbr = (m.pbrMetallicRoughness = { baseColorFactor: [...(t.tint ?? [1, 1, 1]), 1], metallicFactor: t.metal ?? (t.orm ? 1 : 0), roughnessFactor: t.rough ?? 1 });
    if (t.color) pbr.baseColorTexture = at(t.color);
    if (t.orm) { pbr.metallicRoughnessTexture = at(t.orm); m.occlusionTexture = at(t.orm); }
    if (t.occlusion) m.occlusionTexture = at(t.occlusion, 1);
    if (t.normal) m.normalTexture = { ...at(t.normal), scale: t.bump ?? 1 };
    if (t.emissive) m.emissiveTexture = at(t.emissive, t.emissiveSet ?? 0);
    if (t.glow) m.emissiveFactor = t.glow;
    if (t.strength) { m.extensions = { KHR_materials_emissive_strength: { emissiveStrength: t.strength } }; json.extensionsUsed.push('KHR_materials_emissive_strength'); }
    if (t.cutout) { m.alphaMode = 'MASK'; m.alphaCutoff = t.cutout; }
    if (t.twoSided) m.doubleSided = true;
  }
  if (!json.textures.length) { delete json.images; delete json.textures; delete json.samplers; }
  else for (const list of ['extensionsUsed', 'extensionsRequired']) json[list] = [...new Set([...(json[list] ?? []), 'EXT_texture_webp'])];
  json.extensionsUsed = [...new Set(json.extensionsUsed)];
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const rest = view.subarray(20 + length), head = Buffer.alloc(20);
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12); head.write('JSON', 16);
  return Buffer.concat([head, text, rest]);
}

const chosen = process.argv.slice(2);
const names = readdirSync(BUILD).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => !chosen.length || chosen.includes(n));
const indexPath = `${OUT}/index.json`, index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath)) : {};
const needed = new Set();
for (const name of names) {
  const model = read(name), { entry, bytes: size } = await writeModel(model);
  index[name] = entry;
  for (const m of Object.values(model.materials)) for (const k of ['color', 'normal', 'orm', 'occlusion', 'emissive']) if (m[k]) needed.add(m[k]);
  console.log(name.padEnd(14), entry.triangles.join(' / ').padEnd(24), entry.size.join(' x ').padEnd(28), `${(size / 1024).toFixed(0)} KB`);
}
for (const name of needed) {
  const from = `${BUILD}/textures/${name}.png`, to = `${OUT}/textures/${name}.webp`;
  if (existsSync(to) && statSync(to).mtimeMs > statSync(from).mtimeMs) continue;
  const image = sharp(from), { channels } = await image.stats(), solid = channels.length < 4 || channels[3].min === 255;
  const { width } = await image.metadata();
  if (name.endsWith('_orm') && width > 1024) image.resize(width / 2); // occlusion and roughness are soft: half size saves 16 MB of memory per set
  await (solid ? image.removeAlpha() : image).webp({ quality: name.endsWith('_normal') ? 90 : 86, smartSubsample: true, effort: 5, alphaQuality: 95 }).toFile(to);
}
const lines = Object.keys(index).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(index[k])}`);
writeFileSync(indexPath, `{\n${lines.join(',\n')}\n}\n`);
const total = [OUT, `${OUT}/textures`].flatMap((d) => readdirSync(d).map((f) => statSync(`${d}/${f}`))).filter((s) => s.isFile()).reduce((s, f) => s + f.size, 0);
console.log(`${Object.keys(index).length} models, ${(total / 1048576).toFixed(1)} MB with textures`);
