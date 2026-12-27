// Screenshot and measure the running game on the real GPU.
//   node tools/shoot.mjs --port 5201 --query "riders=8" --out shots/me/a.png
// Options: --size 1920x1080  --wait ms after ready (2000)  --run "js before the shot"  --settle ms after run (1000)
//          --hold "KeyW:1500,Space:400"  --count n --every ms  --print "js expression"
// window.__aether offers look(from,to), lookAlong(metres,up), freeze, view=null, game, race, world, renderer, actions.
// A lock lets one capture run at a time, so frame rates stay comparable.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { takeGpu } from './gpu-lock.mjs';

const text = (value) => ({ type: 'string', default: value });
const { values: o } = parseArgs({ options: {
  port: text('5200'), query: text(''), out: text('shots/shot.png'), size: text('1920x1080'), wait: text('2000'), run: text(''),
  settle: text('1000'), hold: text(''), count: text('1'), every: text('250'), print: text(''),
} });

mkdirSync(dirname(o.out), { recursive: true });
await takeGpu();
setTimeout(() => { console.error('gave up after 4 minutes'); process.exit(1); }, 240_000).unref();

const [width, height] = o.size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 1200)); });
  // A module that is missing or does not compile means the game can never start: stop at once and free the lock for others.
  let broken;
  const cannotStart = new Promise((_, reject) => { broken = reject; });
  cannotStart.catch(() => {});
  page.on('pageerror', (e) => console.log('exception', e.stack));
  page.on('response', (r) => { if (r.status() >= 400 && new URL(r.url()).pathname.startsWith('/src/')) broken(new Error(`game cannot start: ${r.status()} ${r.url()} (someone may be mid-edit; do other work and retry in a minute)`)); });
  await page.goto(`http://localhost:${o.port}/?${o.query}`);
  await Promise.race([cannotStart, page.waitForFunction(() => window.__aether?.ready, null, { timeout: 90_000 })]);
  await pause(Number(o.wait));
  if (o.run) await page.evaluate(o.run);
  await pause(Number(o.settle));
  for (const step of o.hold.split(',').filter(Boolean)) {
    const [key, ms] = step.split(':');
    await page.keyboard.down(key); await pause(Number(ms)); await page.keyboard.up(key);
  }
  for (let i = 0; i < Number(o.count); i++) {
    const path = Number(o.count) > 1 ? o.out.replace('.png', `-${i}.png`) : o.out;
    await page.screenshot({ path }); console.log(path);
    if (Number(o.count) > 1) await pause(Number(o.every));
  }
  if (o.print) console.log('value', JSON.stringify(await page.evaluate(o.print)));
  console.log(JSON.stringify(await page.evaluate(() => {
    const { game, fps } = window.__aether, { render, memory } = game.renderer.info;
    return { fps: Math.round(fps), calls: render.calls, triangles: render.triangles, textures: memory.textures, mode: game.mode };
  })));
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await browser.close(); }
process.exit();
