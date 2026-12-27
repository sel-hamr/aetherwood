// Download files over HTTPS: node tools/world-fetch.mjs <folder> <name=url> ...
import { mkdirSync, writeFileSync } from 'node:fs';
const [folder, ...items] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
await Promise.all(items.map(async (item) => {
  const at = item.indexOf('='), name = item.slice(0, at), url = item.slice(at + 1);
  const reply = await fetch(url, { headers: { 'user-agent': 'aetherwood-asset-fetch' } });
  if (!reply.ok) { console.error(name, reply.status); return; }
  writeFileSync(`${folder}/${name}`, Buffer.from(await reply.arrayBuffer()));
}));
