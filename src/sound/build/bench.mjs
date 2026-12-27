// Renders the game's sound offline, faster than real time, without drawing. Needs a running dev server.
//   node src/sound/build/bench.mjs --port 5207 --out shots/race12 --options '{"seconds":100,"riders":12,"sky":"storm"}'
// Writes <out>.wav (32 bit float, 48 kHz) and <out>.json with the events. Options are explained in bench-page.mjs; measure.py reads both files.
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const text = (value) => ({ type: 'string', default: value });
const { values: o } = parseArgs({ options: { port: text('5207'), out: text('shots/sound'), options: text('{"seconds":60}') } });
const wav = (data) => {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(48000, 24); h.writeUInt32LE(384000, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
};
const heard = [];
const server = createServer((q, s) => {
  const parts = []; s.setHeader('access-control-allow-origin', '*'); s.setHeader('access-control-allow-headers', '*');
  q.on('data', (d) => parts.push(d)).on('end', () => { if (q.method === 'POST') heard.push(Buffer.concat(parts)); s.end(); });
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 400)); });
  page.on('pageerror', (e) => console.log('exception', e.stack?.slice(0, 600)));
  await page.goto(`http://localhost:${o.port}/src/sound/build/bench.html`);
  await page.waitForFunction(() => window.benchReady, null, { timeout: 60_000 });
  const report = await page.evaluate((x) => window.bench(x), { ...JSON.parse(o.options), to: `http://127.0.0.1:${server.address().port}/` });
  mkdirSync(dirname(o.out), { recursive: true });
  writeFileSync(`${o.out}.wav`, wav(Buffer.concat(heard))); writeFileSync(`${o.out}.json`, JSON.stringify(report));
  console.log(`${o.out}: clean ${report.clean}, audio thread ${report.audioCpu} % of one core, update ${report.jsMean} ms mean, ${report.jsWorst} ms worst, ${report.events.length} events`);
  const tally = {}; for (const [, name] of report.cues) tally[name] = (tally[name] ?? 0) + 1;
  console.log('cues', JSON.stringify(tally));
} finally { await browser.close(); server.close(); }
