// Plays a whole race with real key events and measures every frame, region by region.
//   node tools/playtest.mjs --riders 8 --laps 1 --skill keen --quality high --out shots/lead/race8 [--port 5200] [--size 1920x1080] [--shots yes]
// Display sync stays on, as for a player: without it frames queue up and arrive in bursts. Screenshots cause pauses, so do not trust timings with --shots yes.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { takeGpu } from './gpu-lock.mjs';

const text = (value) => ({ type: 'string', default: value });
const { values: o } = parseArgs({ options: { port: text('5200'), riders: text('8'), laps: text('1'), skill: text('keen'), quality: text('high'), out: text('shots/lead/race'), size: text('1920x1080'), shots: text('no'), kind: text('race'), sky: text('day'), adaptive: text('yes') } });
const [width, height] = o.size.split('x').map(Number);
mkdirSync(dirname(o.out), { recursive: true });
await takeGpu();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const problems = new Set();
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.add(`${m.type()}: ${m.text().slice(0, 240)}`); });
  page.on('pageerror', (e) => problems.add(`exception: ${e.stack?.slice(0, 400)}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.add(`${r.status()} ${r.url()}`); });
  // --adaptive no: full inner resolution all the time, so that runs can be compared.
  if (o.adaptive === 'no') await page.addInitScript(() => localStorage.setItem('aetherwood.options', JSON.stringify({ adaptive: false })));
  const began = Date.now();
  await page.goto(`http://localhost:${o.port}/?riders=${o.riders}&laps=${o.laps}&skill=${o.skill}&quality=${o.quality}&kind=${o.kind}&sky=${o.sky}`);
  await page.waitForFunction(() => window.__aether?.ready, null, { timeout: 120_000 });
  console.log(`ready after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await page.evaluate(() => {
    const { game, race } = window.__aether, held = new Set(), log = (window.__play = { regions: {}, slow: [], events: {} });
    const key = (code, down) => { if (down === held.has(code)) return; if (down) held.add(code); else held.delete(code); window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true, cancelable: true })); };
    for (const name of ['ring', 'crash', 'bump', 'hit', 'pickup', 'power', 'nearMiss']) game.signals.on(name, (d) => { if ((d.racer ?? d.a) === 0) log.events[name] = (log.events[name] ?? 0) + 1; });
    let last = performance.now();
    const frame = () => {
      const now = performance.now(), p = race.player;
      if (game.mode === 'race' && p && !p.done) {
        const name = game.course.regionAt(p.along).name, r = (log.regions[name] ??= { times: [], calls: 0, triangles: 0 }), i = game.renderer.info.render;
        r.times.push(now - last); r.calls = Math.max(r.calls, i.calls); r.triangles = Math.max(r.triangles, i.triangles);
        if (now - last > 40) log.slow.push(`${Math.round(p.travelled)}m:${Math.round(now - last)}`);
      }
      last = now; requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    setInterval(() => {
      const p = race.player; if (!p) return;
      if (game.mode === 'flyby') { key('Enter', true); key('Enter', false); return; }
      if (game.mode !== 'race' || p.done) { [...held].forEach((k) => key(k, false)); return; }
      const ring = game.course.rings[p.nextRing], t = ring.position.clone().addScaledVector(ring.forward, 25).sub(p.position), v = p.velocity;
      let side = Math.atan2(-t.x, -t.z) - Math.atan2(-v.x, -v.z); side -= Math.PI * 2 * Math.round(side / (Math.PI * 2)); side += p.turn * 0.2;
      const rise = Math.asin(t.y / t.length()) - Math.asin(v.y / Math.max(1, v.length()));
      key('KeyA', side > 0.06); key('KeyD', side < -0.06); key('KeyW', rise > 0.05); key('KeyS', rise < -0.05);
      key('Space', Math.abs(side) < 0.25 && p.charge > (held.has('Space') ? 0.05 : 0.5));
      if (p.power && Math.random() < 0.02) { key('KeyF', true); key('KeyF', false); }
    }, 50);
  });
  const shot = new Set(), end = Date.now() + 1000 * (60 + 150 * Number(o.laps));
  for (;;) {
    const s = await page.evaluate(() => { const { game, race } = window.__aether, p = race.player; return { mode: game.mode, region: p && game.course.regionAt(p.along), along: p?.along, done: p?.done }; });
    if (o.shots === 'yes' && s.mode === 'race' && s.region && !shot.has(s.region.name) && s.along > s.region.start + (s.region.end - s.region.start) * 0.45) { shot.add(s.region.name); await page.screenshot({ path: `${o.out}-${shot.size}.jpg`, type: 'jpeg', quality: 88 }); }
    if (s.mode === 'results' || Date.now() > end) { console.log('ended in', s.mode); break; }
    await pause(250);
  }
  await pause(3000); await page.screenshot({ path: `${o.out}-results.jpg`, type: 'jpeg', quality: 88 });
  const r = await page.evaluate(() => { const { race } = window.__aether, p = race.player, l = window.__play; return { rank: p.rank, time: p.totalTime, done: p.done, events: l.events, slow: l.slow, regions: l.regions }; });
  const all = [];
  console.table(Object.entries(r.regions).map(([region, v]) => { all.push(...v.times); const t = v.times.sort((a, b) => a - b), at = (q) => +t[Math.floor(q * (t.length - 1))].toFixed(1); return { region, fps: Math.round(1000 / (t.reduce((a, b) => a + b, 0) / t.length)), median: at(0.5), p95: at(0.95), p99: at(0.99), worst: at(1), over20: t.filter((x) => x > 20).length, over33: t.filter((x) => x > 33).length, frames: t.length, calls: v.calls, Mtri: +(v.triangles / 1e6).toFixed(2) }; }));
  console.log(`overall ${Math.round(1000 / (all.reduce((a, b) => a + b, 0) / all.length))} fps; rank ${r.rank} of ${o.riders}, ${r.time.toFixed(1)} s, finished ${r.done}`);
  console.log('events', JSON.stringify(r.events)); console.log('slow', r.slow.join(' ') || 'none'); console.log('problems', [...problems].join('\n') || 'none');
} finally { await browser.close(); }
