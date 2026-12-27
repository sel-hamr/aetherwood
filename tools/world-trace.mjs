// Plays a real race and explains its slow frames and its heaviest ones: node tools/world-trace.mjs [--sky day] [--until metres] [--trace yes] [--hud no] [--off light|pattern] [--port 5203]
// Every frame is split into race, world, effects and draw. --trace also records what Chrome did: garbage collection, uploads, GPU work.
// For the frame with most triangles in each region the meshes are listed, with what every shadow map drew.
import { readFileSync, rmSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { takeGpu } from './gpu-lock.mjs';

const text = (value) => ({ type: 'string', default: value });
const { values: o } = parseArgs({ options: { port: text('5203'), sky: text('day'), until: text('2600'), trace: text('no'), limit: text('28'), probe: text(''), hud: text('yes'), off: text('') } });
await takeGpu(); setTimeout(() => { console.error('gave up'); process.exit(1); }, 240_000).unref();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('exception', e.stack?.slice(0, 500)));
await page.addInitScript(() => localStorage.setItem('aetherwood.options', JSON.stringify({ adaptive: false })));
const file = 'shots/upgrade/world/trace.json', began = Date.now();
await page.goto(`http://localhost:${o.port}/?riders=8&laps=1&skill=keen&quality=high&sky=${o.sky}`);
await page.waitForFunction(() => window.__aether?.ready, null, { timeout: 120_000 }); console.log(`ready after ${((Date.now() - began) / 1000).toFixed(1)} s`);
if (o.hud === 'no') await page.addStyleTag({ content: '#hud { display: none !important }' }); // is a stall painted by the page or by WebGL?
if (o.trace === 'yes') await browser.startTracing(page, { path: file, categories: ['v8', 'v8.gc', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-v8.gc', 'gpu', 'blink.user_timing', 'toplevel'] });
await page.evaluate(([limit, probe, off]) => {
  const { game, race, world, renderer } = window.__aether, held = new Set(), log = (window.__log = { slow: [], peaks: {}, parts: [] }), gl = game.renderer;
  const spent = { race: 0, world: 0, draw: 0 };
  const time = (owner, key, name) => { const f = owner[key].bind(owner); owner[key] = (...a) => { const t = performance.now(); f(...a); spent[name] = performance.now() - t; }; };
  time(race, 'update', 'race'); time(world, 'update', 'world'); time(renderer, 'draw', 'draw');
  const key = (code, down) => { if (down === held.has(code)) return; if (down) held.add(code); else held.delete(code); window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true, cancelable: true })); };
  // the scene is drawn once per shadow map and once for the picture: count each separately
  const buckets = new Map(); let bucket = ''; const draw = gl.renderBufferDirect.bind(gl);
  gl.renderBufferDirect = (camera, scene, geometry, material, object, group) => { const i = gl.info.render, a = i.triangles, c = i.calls; draw(camera, scene, geometry, material, object, group); if (i.triangles === a && i.calls === c) return; bucket = `${object.name || object.parent?.name || object.type} | ${camera.isOrthographicCamera ? `map ${Math.round(camera.right)}` : 'picture'}`; const b = buckets.get(bucket) ?? [0, 0]; b[0] += i.triangles - a; b[1] += i.calls - c; buckets.set(bucket, b); };
  // --off light: no blending of the environment map; --off uploads: no buffer updates from 960 to 1500 m; --off <pattern>: without the meshes of that name
  if (off === 'light') renderer.sky.blendEye.update = () => {};
  else if (off === 'uploads') { const g = gl.getContext(), send = g.bufferSubData.bind(g); g.bufferSubData = (...a) => { const at = race.player?.travelled ?? 0; if (at < 960 || at > 1500) send(...a); }; }
  else if (off) { const hide = new RegExp(off); game.scene.traverse((m) => { if (hide.test(m.name)) m.layers.disableAll(); }); }
  // --probe from,to: waits for the GPU process after every draw between these metres and names the draws that stall it. Slow, for one question only.
  const [from, to] = probe.split(',').map(Number); log.stalls = []; const counted = gl.renderBufferDirect.bind(gl), ctx = gl.getContext();
  if (to) gl.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    const at = race.player?.travelled ?? 0; if (at < from || at > to || game.mode !== 'race') { counted(camera, scene, geometry, material, object, group); return; }
    const what = performance.now(); ctx.getError(); const t = performance.now(); if (t - what > 6) log.stalls.push(`${Math.round(at)} m uploads and state before ${object.name || object.type}/${material.name || material.type} ${(t - what).toFixed(0)} ms`);
    counted(camera, scene, geometry, material, object, group); ctx.getError(); const d = performance.now() - t;
    if (d > 6) log.stalls.push(`${Math.round(at)} m ${object.name || object.parent?.name || object.type}/${material.name || material.type} ${camera.isOrthographicCamera ? 'map ' + Math.round(camera.right) : 'picture'} ${d.toFixed(0)} ms, ${object.count ?? 1} instances`);
  };
  // bytes sent to vertex buffers per frame
  { const g = gl.getContext(), send = g.bufferSubData; g.bufferSubData = function (...a) { sent += a[4] ? a[4] * a[2].BYTES_PER_ELEMENT : a[2]?.byteLength ?? 0; return send.apply(g, a); }; }
  let last = performance.now(), memory = 0, before = '', sent = 0;
  const frame = () => {
    const now = performance.now(), p = race.player, heap = performance.memory?.usedJSHeapSize ?? 0;
    if (game.mode === 'race' && p && !p.done) {
      if (now - last > limit) { log.slow.push(`${Math.round(p.travelled)} m ${Math.round(now - last)} ms (race ${spent.race.toFixed(0)} world ${spent.world.toFixed(0)} draw ${spent.draw.toFixed(0)}, ${before} calls the frame before, heap ${((heap - memory) / 1e6).toFixed(1)} MB)`); performance.mark(`slow ${Math.round(p.travelled)}`); }
      const name = game.course.regionAt(p.along).name, i = gl.info.render, peak = (log.peaks[name] ??= { triangles: 0, calls: 0 }); peak.calls = Math.max(peak.calls, i.calls);
      if (i.triangles > peak.triangles) { peak.triangles = i.triangles; peak.at = Math.round(p.travelled); peak.with = i.calls; peak.list = [...buckets].map(([k, [t, c]]) => [k, t, c]); }
    }
    before = `${(sent / 1e6).toFixed(2)} MB sent, ${gl.info.render.calls}, maps ${[...new Set([...buckets.keys()].map((k) => k.split(' | ')[1]))].join('+')}, others ${[...buckets.keys()].filter((k) => k.startsWith('Mesh |')).map((k) => buckets.get(k)[1]).join('+')}`;
    if (race.player && sent > (log.most ?? 0)) { log.most = sent; log.mostAt = `${game.mode} ${Math.round(race.player.travelled)} m`; } if (game.mode === 'race') { log.sum = (log.sum ?? 0) + sent; log.frames = (log.frames ?? 0) + 1; } sent = 0;
    buckets.clear(); memory = heap; last = now; requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setInterval(() => {
    const p = race.player; if (!p) return; if (game.mode === 'flyby') { key('Enter', true); key('Enter', false); return; } if (game.mode !== 'race' || p.done) { [...held].forEach((k) => key(k, false)); return; }
    const ring = game.course.rings[p.nextRing], t = ring.position.clone().addScaledVector(ring.forward, 25).sub(p.position), v = p.velocity;
    let side = Math.atan2(-t.x, -t.z) - Math.atan2(-v.x, -v.z); side -= Math.PI * 2 * Math.round(side / (Math.PI * 2)); side += p.turn * 0.2; const rise = Math.asin(t.y / t.length()) - Math.asin(v.y / Math.max(1, v.length()));
    key('KeyA', side > 0.06); key('KeyD', side < -0.06); key('KeyW', rise > 0.05); key('KeyS', rise < -0.05); key('Space', Math.abs(side) < 0.25 && p.charge > (held.has('Space') ? 0.05 : 0.5));
  }, 50);
}, [Number(o.limit), o.probe, o.off]);
await page.waitForFunction((m) => { const { race, game } = window.__aether; return game.mode === 'results' || (race.player?.travelled ?? 0) > m; }, Number(o.until), { timeout: 200_000, polling: 300 });
if (o.trace === 'yes') await browser.stopTracing();
const log = await page.evaluate(() => window.__log); await browser.close();
if (o.probe) console.log('stalls:', log.stalls.join('; ') || 'none');
console.log(`most sent to buffers in one frame ${(log.most / 1e6).toFixed(2)} MB (${log.mostAt}), mean in the race ${(log.sum / log.frames / 1e6).toFixed(2)} MB`);
console.log('slow frames:', log.slow.join('; ') || 'none');
for (const [region, p] of Object.entries(log.peaks)) {
  const sum = {}; for (const [k, t] of p.list) { const map = k.split(' | ')[1]; sum[map] = (sum[map] ?? 0) + t; }
  console.log(`\n${region}: ${(p.triangles / 1e6).toFixed(2)} M at ${p.at} m with ${p.with} calls, most calls ${p.calls}; ${Object.entries(sum).map(([k, t]) => `${k} ${(t / 1e6).toFixed(2)}`).join(', ')}`);
  console.log(p.list.sort((a, b) => b[1] - a[1]).slice(0, 22).map(([k, t, c]) => `${k} ${Math.round(t / 1000)}k x${c}`).join('; '));
}
if (o.trace === 'yes') {
  const { traceEvents: all } = JSON.parse(readFileSync(file, 'utf8')), names = new Map(all.filter((e) => e.name === 'thread_name').map((e) => [`${e.pid}/${e.tid}`, e.args.name]));
  for (const mark of all.filter((e) => e.name?.startsWith('slow '))) {
    const near = all.filter((e) => e.ph === 'X' && e.dur > 20_000 && e.ts + e.dur > mark.ts - 60_000 && e.ts < mark.ts && !/RunTask|ExecuteDeferred|PutChanged|AsyncFlush|GPUTask|callFunction|FunctionCall/.test(e.name)).sort((a, b) => b.dur - a.dur), said = new Set();
    console.log(`${mark.name} m:`, near.filter((e) => !said.has(e.name) && said.add(e.name)).slice(0, 5).map((e) => `${names.get(`${e.pid}/${e.tid}`)} ${e.name} ${(e.dur / 1000).toFixed(0)} ms`).join(' | ') || 'nothing over 20 ms');
  }
  rmSync(file);
}
process.exit(0);
