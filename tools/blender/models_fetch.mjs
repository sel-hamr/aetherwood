// Downloads the CC0 textures behind the model library into source_assets/models/<asset>/.
//   node tools/blender/models_fetch.mjs
// Then run models_foliage, models_tiles, models_plants, models_basalt, models_rock, models_ruins, models_relics, models_landmarks,
// models_ship and models_serpent in headless Blender (any order after the first two), and finally models_pack.mjs.
// Poly Haven files are checked against the published md5. Files that are already there are skipped.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';

const ROOT = 'source_assets/models';
const HEADERS = { 'User-Agent': 'aetherwood-build' };
const POLY_HAVEN = [
  'rock_face_03', 'mossy_rock', 'aerial_rocks_02', 'aerial_grass_rock', 'dark_rock', 'dark_rock_02', 'seaside_rock', 'marble_cliff_03',
  'quarry_wall_02', 'worn_rock_natural_01', 'bark_brown_02', 'bark_willow_02', 'tree_bark_03',
  'weathered_brown_planks', 'wood_planks_grey', 'rough_linen', 'large_sandstone_blocks_01',
];
const MAPS = { diff: 'Diffuse', nor: 'nor_gl', arm: 'arm', disp: 'Displacement' };
const AMBIENT_CG = ['LeafSet024', 'LeafSet019', 'LeafSet013'];

async function get(url) {
  const reply = await fetch(url, { headers: HEADERS });
  if (!reply.ok) throw new Error(`${reply.status} ${url}`);
  return Buffer.from(await reply.arrayBuffer());
}

for (const name of POLY_HAVEN) {
  const folder = `${ROOT}/${name}`;
  mkdirSync(folder, { recursive: true });
  if (Object.keys(MAPS).every((m) => existsSync(`${folder}/${m}.jpg`))) continue;
  const files = JSON.parse(await get(`https://api.polyhaven.com/files/${name}`));
  for (const [map, key] of Object.entries(MAPS)) {
    const file = files[key]?.['2k']?.jpg;
    if (!file) { console.log(`${name}: no ${map}`); continue; }
    const data = await get(file.url);
    if (createHash('md5').update(data).digest('hex') !== file.md5) throw new Error(`checksum of ${file.url}`);
    writeFileSync(`${folder}/${map}.jpg`, data);
  }
  console.log(name);
}
for (const name of AMBIENT_CG) {
  const folder = `${ROOT}/${name}`;
  mkdirSync(folder, { recursive: true });
  if (readdirSync(folder).some((f) => f.includes('Color'))) continue;
  const archive = `${ROOT}/${name}.zip`;
  writeFileSync(archive, await get(`https://ambientcg.com/get?file=${name}_2K-JPG.zip`));
  execFileSync('C:/Windows/System32/tar.exe', ['-xf', archive, '-C', folder]);
  console.log(name);
}
