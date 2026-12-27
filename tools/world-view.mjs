// Many pictures and measurements from one page load: node tools/world-view.mjs <tag> [--port 5203] [--query q] [--size WxH] [--cost] view ...
// A view is metres along the route ("2080" or "2080:12" for a height above it) or "x,y,z>x,y,z" for eye and target.
// --cost also lists the heaviest meshes. Prints fps, draw calls and triangles for each. Shares the capture lock of tools/shoot.mjs.
import { mkdirSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { takeGpu } from './gpu-lock.mjs';

const { values: o, positionals: [tag, ...views] } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '5203' }, query: { type: 'string', default: '' }, size: { type: 'string', default: '1920x1080' }, settle: { type: 'string', default: '1700' }, cost: { type: 'boolean', default: false } } });
mkdirSync('shots/upgrade/world', { recursive: true });
await takeGpu();
setTimeout(() => { console.error('gave up after 4 minutes'); process.exit(1); }, 240_000).unref();
const [width, height] = o.size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
try {
  const page = await browser.newPage({ viewport: { width, height } }), seen = new Set();
  const say = (s) => { if (!seen.has(s)) { seen.add(s); console.log(s); } };
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) say(`${m.type()} ${m.text().slice(0, 1800)}`); });
  page.on('pageerror', (e) => say(`exception ${e.stack.slice(0, 900)}`));
  // sound has no picture: leave it out, so a half-saved sound module cannot stop a view
  await page.route('**/src/sound/index.ts*', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export const createSound = () => ({ wake: async () => {}, setVolume() {}, update() {} });' }));
  const start = Date.now(); await page.goto(`http://localhost:${o.port}/?${o.query}`);
  await Promise.race([page.waitForFunction(() => window.__aether?.ready, null, { timeout: 90_000 }), new Promise((_, no) => page.on('pageerror', (e) => setTimeout(no, 3000, e)))]);
  console.log(`ready after ${((Date.now() - start) / 1000).toFixed(1)} s`);
  await page.evaluate(() => { document.querySelector('#hud').style.display = 'none'; window.__aether.game.options.adaptive = false; });
  for (const [i, view] of views.entries()) {
    await page.evaluate((v) => {
      const a = window.__aether; if (v.includes('>')) { const [f, t] = v.split('>').map((s) => s.split(',').map(Number)); a.look(f, t); } else { const [m, up] = v.split(':').map(Number); a.lookAlong(m, up || 4); }
    }, view);
    await pause(Number(o.settle));
    const path = `shots/upgrade/world/${tag}-${view.includes('>') ? `v${i}` : view.replace(':', 'u')}.png`;
    const now = await page.evaluate(() => { const { game, fps } = window.__aether, { render, memory } = game.renderer.info; return { fps: Math.round(fps), calls: render.calls, triangles: render.triangles, textures: memory.textures }; });
    await page.screenshot({ path }); console.log(path, JSON.stringify(now));
    if (o.cost) console.log(await page.evaluate(() => { const rows = []; window.__aether.game.scene.traverseVisible((m) => { if (!m.isMesh) return; const n = (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3, c = m.isInstancedMesh ? m.count : m.geometry.isInstancedBufferGeometry ? m.geometry.instanceCount : 1; rows.push([m.name || m.type, c, Math.round(n * c / 1000), m.castShadow]); });
      return rows.sort((a, b) => b[2] - a[2]).slice(0, 14).map(([n, c, k, s]) => `${n} x${c} ${k}k${s ? ' +shadow' : ''}`).join(', '); }));
  }
} finally { await browser.close(); }
process.exit(0);
