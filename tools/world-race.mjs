// Carries the camera once round the route during a race and logs frame times by region (about 80 s): node tools/world-race.mjs [riders, 0 for none] [free|vsync|finish]
// free: no frame limit, the GPU queue may burst. vsync: as a player sees it. finish: waits for the GPU every frame, so times are true cost.
// Timings only count when no headless Blender shares the GPU; the report says so.
import { takeGpu } from './gpu-lock.mjs';
import { setTimeout as pause } from 'node:timers/promises';
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
const riders = process.argv[2] ?? '8', mode = process.argv[3] ?? 'vsync';
await takeGpu(); setTimeout(() => process.exit(1), 130_000).unref();
const bakes = () => { try { return Number(execSync('powershell -NoProfile -c "@(Get-CimInstance Win32_Process -Filter \\"Name=\'blender.exe\'\\" | Where-Object { $_.CommandLine -match \' (-b|--background) \' }).Count"').toString()); } catch { return -1; } };
const before = bakes();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', ...(mode === 'vsync' ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit'])] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('console', (m) => { if (m.text().startsWith('slow')) console.log(m.text()); });
page.on('pageerror', (e) => console.log('exception', e.stack.slice(0, 500)));
await page.goto(`http://localhost:5203/?${riders === '0' ? '' : `riders=${riders}&`}quality=high`); await page.waitForFunction(() => window.__aether?.ready, null, { timeout: 120000 }); await pause(2500);
// The camera is carried along the whole route at 115 m/s; every frame is timed.
const programs = () => page.evaluate(() => { const i = window.__aether.game.renderer.info; return `${i.programs.length} programs, ${i.memory.geometries} geometries, ${i.memory.textures} textures`; });
// GPU state once a second, with the browsers and Blenders that are alive beside this one.
const gpu = [], watch = spawn('nvidia-smi', ['--query-gpu=memory.used,clocks.sm,clocks.mem,utilization.gpu,temperature.gpu,clocks_throttle_reasons.active', '--format=csv,noheader,nounits', '-l', '1']);
watch.stdout.on('data', (d) => gpu.push(...d.toString().trim().split(/\r?\n/)));
const others = () => { try { return execSync('powershell -NoProfile -c "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq \'chrome.exe\' -and $_.CommandLine -match \'remote-debugging\' -and $_.CommandLine -notmatch \'--type=\') -or $_.Name -eq \'blender.exe\' } | ForEach-Object { $_.Name + \' \' + $_.ProcessId }"').toString().trim().split(/\r?\n/).join(', '); } catch { return 'unknown'; } };
const alive = others();
console.log('before:', await programs());
const rows = await page.evaluate((mode) => new Promise((done) => {
  const a = window.__aether, c = a.game.course, slow = [], out = c.regions.map((r) => ({ region: r.name, times: [], work: [], calls: 0, triangles: 0 }), mode); const gl = a.game.renderer.getContext(), pixel = new Uint8Array(4), draw = a.renderer.draw.bind(a.renderer); let along = 0, begun = 0, cpu = 0;
  const known = new Set(a.game.renderer.info.programs.map((x) => x.cacheKey)), fresh = [];
  a.renderer.draw = (g) => { draw(g); cpu = performance.now() - begun; const list = g.renderer.info.programs; if (list.length !== known.size) for (const x of list) if (!known.has(x.cacheKey)) { known.add(x.cacheKey); fresh.push(`${Math.round(along)} m: ${x.name || x.type} ${x.cacheKey.slice(0, 160)}`); } if (mode === 'finish') { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); } };
  let last = performance.now(), n = 0;
  a.view = () => { const now = performance.now(), work = cpu; begun = now; const dt = now - last; last = now; along += 0.115 * Math.min(dt, 100); if (along >= c.length) { a.view = null; console.warn('slow frames ' + slow.join(' ')); console.warn('slow: programs built on the way: ' + (fresh.join(' | ') || 'none')); done(out.map((r) => { r.times.sort((x, y) => x - y); r.work.sort((x, y) => x - y); const q = (p) => r.times[Math.floor(p * (r.times.length - 1))]; return { region: r.region, fps: Math.round(1000 / (r.times.reduce((s, t) => s + t, 0) / r.times.length)), median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), worst: +q(1).toFixed(0), over25: r.times.filter((t) => t > 25).length, frames: r.times.length, cpu95: +r.work[Math.floor(0.95 * (r.work.length - 1))].toFixed(1), cpuWorst: +r.work.at(-1).toFixed(0), calls: r.calls, triangles: +(r.triangles / 1e6).toFixed(2), peakAt: r.peakAt }; })); return; }
    const f = c.frame(along), g = c.frame(along + 60), r = out[c.regions.indexOf(c.regionAt(along))], i = a.game.renderer.info.render; if (n++ > 3) { r.times.push(dt); r.work.push(work); if (dt > 50) slow.push(`${Math.round(along)}:${Math.round(dt)}(cpu ${Math.round(work)})`); } r.calls = Math.max(r.calls, i.calls); if (i.triangles > r.triangles) { r.triangles = i.triangles; r.peakAt = Math.round(along); }
    a.game.camera.position.set(f.position.x, f.position.y + 3, f.position.z); a.game.camera.lookAt(g.position); };
}));
console.table(rows); console.log('after:', await programs());
watch.kill(); console.log('MiB, core MHz, memory MHz, use %, C, throttle:', gpu.filter((_, i) => i % 8 === 0).join(' | '));
console.log(`automated browsers and Blender at start: ${alive}; at end: ${others()}`);
console.log(`headless Blender at start ${before}, at end ${bakes()}`);
await browser.close(); process.exit(0);
