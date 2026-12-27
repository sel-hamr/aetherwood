// Pictures and checks of the finished GLBs in Three.js. Start `PORT=5202 npx vite` first.
//   node tools/blender/models_shoot.mjs <out.png> <columns> <name[,key=value...]> ...   keys: lod yaw pitch far up zoom fov region n gap x z
//   node tools/blender/models_shoot.mjs --audit
// SIZE=1920x1080 changes the picture size. Shares the capture lock of tools/shoot.mjs.
import { takeGpu } from '../gpu-lock.mjs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const [out, columns, ...specs] = process.argv.slice(2), { PORT = '5202', SIZE = '1920x1080' } = process.env;
mkdirSync('shots', { recursive: true });
await takeGpu();
const [width, height] = SIZE.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', (m) => { if (m.type() === 'error') console.log(m.type(), m.text().slice(0, 600)); });
  page.on('pageerror', (e) => console.log('exception', e.stack.slice(0, 900)));
  await page.goto(`http://localhost:${PORT}/tools/blender/models_view.html`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60_000 });
  if (out === '--audit') console.log(JSON.stringify(await page.evaluate(() => window.audit()), null, 1));
  else {
    const cells = specs.map((s) => { const [name, ...rest] = s.split(','); return { name, ...Object.fromEntries(rest.map((r) => { const [k, v] = r.split('='); return [k, Number(v)]; })) }; });
    console.log(out, JSON.stringify(await page.evaluate(([c, n]) => window.draw(c, n), [cells, Number(columns)])));
    mkdirSync(dirname(out), { recursive: true });
    await page.screenshot({ path: out });
  }
} finally { await browser.close(); }
process.exit(0);
