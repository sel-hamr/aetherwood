// Screenshot / probe the running dev server on the real GPU. One instance at a time (file lock) so fps numbers are honest.
// node tools/shot.mjs --port 5181 --query "auto=1&racers=8" --out shots/a.png [--wait 3000] [--size 1600x900]
//   [--eval "js run after ready; window.__sky available"] [--settle 1000] [--frames 6 --interval 200] [--keys "KeyW:2000,Space:500"] [--print "js expr"]
import { chromium } from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path';
const a = {}; for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].slice(2)] = process.argv[i + 1];
const [w, h] = (a.size || '1600x900').split('x').map(Number);
const lock = 'shots/.gpu.lock'; fs.mkdirSync('shots', { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
for (;;) { try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch { try { const p = Number(fs.readFileSync(lock, 'utf8')); if (p && !alive(p)) fs.rmSync(lock, { force: true }); } catch {} await sleep(500); } }
const drop = () => { try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.rmSync(lock); } catch {} };
process.on('exit', drop);
setTimeout(() => { console.error('shot.mjs: 180 s timeout'); process.exit(2); }, 180000).unref();
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-frame-rate-limit', '--disable-gpu-vsync'] });
try {
  const page = await b.newPage({ viewport: { width: w, height: h } });
  const seen = new Set();
  const log = (s) => { if (!seen.has(s) && seen.size < 40) { seen.add(s); console.log(s.slice(0, 1500)); } };
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => log(`[pageerror] ${e.stack || e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) log(`[http ${r.status()}] ${r.url()}`); });
  await page.goto(`http://localhost:${a.port || 5173}/${a.path || ''}?${a.query || ''}`);
  if (!a.path) await page.waitForFunction(() => window.__sky?.ready, null, { timeout: 120000 });
  await sleep(Number(a.wait || 1500));
  if (a.eval) await page.evaluate(a.eval);
  await sleep(Number(a.settle || 1200));
  if (a.keys) for (const k of a.keys.split(',')) { const [code, ms] = k.split(':'); await page.keyboard.down(code); await sleep(Number(ms)); await page.keyboard.up(code); }
  const n = Number(a.frames || 1), out = a.out || 'shots/shot.png'; fs.mkdirSync(path.dirname(out), { recursive: true });
  for (let i = 0; i < n; i++) { const f = n > 1 ? out.replace(/\.png$/, `_${i}.png`) : out; await page.screenshot({ path: f }); console.log('saved', f); if (n > 1) await sleep(Number(a.interval || 200)); }
  if (a.print) console.log('print:', JSON.stringify(await page.evaluate(a.print)));
  if (!a.path) console.log('stats:', JSON.stringify(await page.evaluate(() => { const s = window.__sky; const i = s.ctx.renderer.info; return { fps: Math.round(s.fps), calls: i.render.calls, tris: i.render.triangles, tex: i.memory.textures, geo: i.memory.geometries, phase: s.ctx.phase }; })));
} finally { await b.close(); drop(); }
process.exit(0);
