// Frame time with each part of the world hidden in turn: node tools/world-cost.mjs <along> [port]
import { takeGpu } from './gpu-lock.mjs';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';
const along = Number(process.argv[2] ?? 700), port = process.argv[3] ?? 5203;
await takeGpu();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(`http://localhost:${port}/`); await page.waitForFunction(() => window.__aether?.ready, null, { timeout: 120000 });
await page.evaluate((a) => { document.querySelector('#hud').style.display = 'none'; window.__aether.lookAlong(a, 4); }, along);
await pause(2500);
const rate = async (ms = 2300) => { await pause(ms); return page.evaluate(() => { const { fps, game } = window.__aether, r = game.renderer.info.render; return `${(1000 / fps).toFixed(1)} ms, ${r.calls} calls, ${(r.triangles / 1e6).toFixed(2)} M`; }); };
console.log('everything'.padEnd(16), await rate());
for (const name of ['terrain', 'sea', 'meadow', 'sand', 'trees', 'rock', 'shadows']) {
  await page.evaluate((n) => { const { scene } = window.__aether.game, off = (o) => { o.userData.mask = o.layers.mask; o.layers.mask = 0; };
    if (n === 'shadows') { scene.traverse((o) => { if (o.isMesh && o.castShadow) { o.castShadow = false; o.userData.cast = true; } }); return; }
    scene.traverse((o) => { if (!o.isMesh) return; const m = o.name; if (n === 'trees' ? /^(round|spire|kelp|shrub)/.test(m) : n === 'rock' ? /^(stone|shard|boulder|cliff|pillar|stalk|lantern)/.test(m) : n === 'meadow' ? /_tiles_/.test(m) : m === n) off(o); }); }, name);
  console.log(`without ${name}`.padEnd(16), await rate());
  await page.evaluate(() => window.__aether.game.scene.traverse((o) => { if (o.userData.mask) { o.layers.mask = o.userData.mask; delete o.userData.mask; } if (o.userData.cast) { o.castShadow = true; delete o.userData.cast; } }));
}
console.log('world CPU', await page.evaluate(() => { const { world, game } = window.__aether, t = performance.now(); for (let i = 0; i < 200; i++) world.update(game); return `${((performance.now() - t) / 200).toFixed(2)} ms`; }));
await browser.close(); process.exit(0);
