// Fetches the CC0 ground materials and packs them into public/world: node tools/world-textures.mjs
// ground_colour.webp  one square per layer, stacked: colour      ground_height.webp  relief
// ground_detail.webp  normal x, normal y, roughness (lossless so the normals stay clean)
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const LAYERS = ['aerial_grass_rock', 'forrest_ground_01', 'forest_ground_04', 'rock_face_03', 'dark_rock', 'low_tide_rocks', 'aerial_rocks_02', 'burned_ground_01'];
const SIZE = 1024, colour = [], height = [], detail = [];
for (const [i, name] of LAYERS.entries()) {
  const folder = `source_assets/world_ground/${name}`;
  if (!existsSync(`${folder}/disp.png`)) {
    const f = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
    execFileSync('node', ['tools/world-fetch.mjs', folder, `colour.jpg=${f.Diffuse['2k'].jpg.url}`, `normal.jpg=${f.nor_gl['2k'].jpg.url}`, `rough.jpg=${f.Rough['2k'].jpg.url}`, `disp.png=${f.Displacement['2k'].png.url}`], { stdio: 'inherit' });
  }
  const top = i * SIZE, fit = (file) => sharp(`${folder}/${file}`).resize(SIZE, SIZE, { kernel: 'lanczos3' });
  colour.push({ input: await fit('colour.jpg').removeAlpha().png().toBuffer(), top, left: 0 });
  height.push({ input: await fit('disp.png').toColourspace('b-w').normalise().toFormat('png').toBuffer(), top, left: 0 });
  const n = await fit('normal.jpg').removeAlpha().raw().toBuffer(), r = await fit('rough.jpg').toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(SIZE * SIZE * 3);
  for (let p = 0; p < SIZE * SIZE; p++) { out[p * 3] = n[p * 3]; out[p * 3 + 1] = n[p * 3 + 1]; out[p * 3 + 2] = r.data[p * r.info.channels]; }
  detail.push({ input: await sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png().toBuffer(), top, left: 0 });
}
const sheet = (parts) => sharp({ create: { width: SIZE, height: SIZE * LAYERS.length, channels: 3, background: '#000' }, limitInputPixels: false }).composite(parts);
await sheet(colour).webp({ quality: 90 }).toFile('public/world/ground_colour.webp');
await sheet(height).webp({ quality: 88 }).toFile('public/world/ground_height.webp');
await sheet(detail).webp({ lossless: true, effort: 4 }).toFile('public/world/ground_detail.webp');
