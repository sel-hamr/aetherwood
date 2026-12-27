// Downloads the CC0 recordings behind the effects pack from the Internet Archive and the VCSL repository.
//   node src/sound/build/fetch.mjs source_assets/sound
// sources.json names each collection and a part of each file name. Files that are already there are kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const target = process.argv[2], agent = { headers: { 'user-agent': 'AetherwoodAudioBuild/1.0' } };
const { VCSL = [], ...archive } = JSON.parse(readFileSync(new URL('sources.json', import.meta.url), 'utf8'));
const get = async (url) => { const r = await fetch(url, agent); if (!r.ok) throw new Error(`${r.status} ${url}`); return r; };
const log = [];

async function save(folder, name, url) {
  const file = join(target, folder, name.replace(/[^\w.-]+/g, '_'));
  log.push(`${file} <- ${url}`);
  if (existsSync(file)) return;
  mkdirSync(join(target, folder), { recursive: true });
  writeFileSync(file, Buffer.from(await (await get(url)).arrayBuffer()));
}

for (const [id, parts] of Object.entries(archive)) {
  const { metadata, files } = await (await get(`https://archive.org/metadata/${id}`)).json();
  if (!/publicdomain\/zero/.test(metadata.licenseurl)) throw new Error(`${id} is not CC0`);
  for (const part of parts) {
    const f = files.find((x) => x.source === 'original' && /\.(wav|flac|mp3)$/i.test(x.name) && x.name.includes(part));
    if (!f) throw new Error(`${id}: nothing matches "${part}"`);
    await save(id, f.name.split('/').pop(), `https://archive.org/download/${id}/${f.name.split('/').map(encodeURIComponent).join('/')}`);
  }
}
for (const path of VCSL) await save('VCSL', path.split('/').slice(-2).join('_'), `https://raw.githubusercontent.com/sgossner/VCSL/master/${path.split('/').map(encodeURIComponent).join('/')}`);
writeFileSync(join(target, 'sources.txt'), log.join('\n'));
console.log(log.length, 'recordings');
