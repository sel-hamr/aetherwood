// Records the sound of the running game while a driver plays it with real key events. Needs a dev server and shares the GPU lock of tools/shoot.mjs.
//   node src/sound/build/record.mjs --port 5207 --query "riders=12&laps=1&sky=storm" --races 1 --out shots/live [--limit 200] [--size 1280x720] [--abilities]
// With --abilities the driver has all four abilities in store all the time and uses one every few seconds.
// Writes <out>.wav and <out>.json for measure.py, and prints underruns, running sources, living audio nodes and memory after every race, and the cost of the sound updates.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { takeGpu } from '../../../tools/gpu-lock.mjs';

const text = (value) => ({ type: 'string', default: value });
const { values: o } = parseArgs({ options: { port: text('5207'), query: text('riders=8&laps=1'), races: text('1'), out: text('shots/live'), limit: text('200'), abilities: { type: 'boolean', default: false }, size: text('1280x720') } });
mkdirSync(dirname(o.out), { recursive: true });
await takeGpu();
const parts = [];
const server = createServer((q, s) => { const got = []; s.setHeader('access-control-allow-origin', '*'); s.setHeader('access-control-allow-headers', '*'); q.on('data', (d) => got.push(d)).on('end', () => { if (q.method === 'POST') parts.push(Buffer.concat(got)); s.end(); }); }).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const [width, height] = o.size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const problems = new Set();
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.add(`${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => problems.add(`exception: ${e.stack?.slice(0, 500)}`));
  await page.addInitScript((to) => {
    // A tap on the way to the speakers, and a count of everything that sounds.
    const connect = AudioNode.prototype.connect, tap = (window.__tap = { sources: 0, most: 0, sent: 0, ctx: null, nodes: 0, slow: [], time: 0 });
    const gone = new FinalizationRegistry(() => tap.nodes--);
    for (const name of Object.getOwnPropertyNames(BaseAudioContext.prototype)) if (/^create/.test(name) && !/Buffer$|PeriodicWave/.test(name)) { const own = BaseAudioContext.prototype[name]; BaseAudioContext.prototype[name] = function (...a) { const n = own.apply(this, a); tap.nodes++; gone.register(n); return n; }; }
    const code = 'registerProcessor("tap", class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(96000); this.n = 0; } process([i]) { const l = i[0], r = i[1] ?? l; for (let k = 0; k < 128; k++) { this.b[this.n++] = l ? l[k] : 0; this.b[this.n++] = r ? r[k] : 0; } if (this.n >= 96000) { this.port.postMessage({ b: this.b, t: currentTime }); this.b = new Float32Array(96000); this.n = 0; } return true; } });';
    AudioNode.prototype.connect = function (target, ...rest) {
      if (target === this.context.destination && !tap.ctx) {
        tap.ctx = this.context;
        this.context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))).then(() => {
          const w = new AudioWorkletNode(this.context, 'tap', { channelCount: 2, channelCountMode: 'explicit' }); let line = Promise.resolve();
          w.port.onmessage = ({ data }) => { if (!tap.sent) tap.start = data.t - 1; tap.sent++; line = line.then(() => fetch(to, { method: 'POST', body: data.b })); };
          connect.call(this, w); connect.call(w, this.context.destination);
        });
      }
      return connect.call(this, target, ...rest);
    };
    const start = AudioScheduledSourceNode.prototype.start;
    for (const T of [AudioBufferSourceNode, OscillatorNode]) { const own = T.prototype.start ?? start; T.prototype.start = function (...a) { tap.sources++; tap.most = Math.max(tap.most, tap.sources); this.addEventListener('ended', () => tap.sources--); return own.apply(this, a); }; }
  }, `http://127.0.0.1:${server.address().port}/`);
  await page.goto(`http://localhost:${o.port}/?${o.query}`);
  await page.waitForFunction(() => window.__aether?.ready, null, { timeout: 120_000 });
  // Main thread time of the three parts of the sound update.
  await page.evaluate(async () => {
    const tap = window.__tap;
    for (const [file, name] of [['conductor', 'Conductor'], ['air', 'Air'], ['places', 'Places']]) {
      const type = (await import(`/src/sound/${file}.ts`))[name], own = type.prototype.update;
      type.prototype.update = function (...a) { const t = performance.now(), r = own.apply(this, a), d = performance.now() - t; if (window.__aether.game.mode === 'race') { tap.time += d; if (d > 3) tap.slow.push(`${name} ${d.toFixed(1)} ms at ${Math.round(window.__aether.race.player?.travelled ?? 0)} m`); } return r; };
    }
  });
  await page.evaluate((abilities) => {
    const { game, race } = window.__aether, held = new Set(), log = (window.__log = { events: [], notes: [], frames: [], hitch: [], tally: {} }), now = () => window.__tap.ctx.currentTime - (window.__tap.start ?? 0);
    const key = (code, down) => { if (down === held.has(code)) return; if (down) held.add(code); else held.delete(code); window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code, bubbles: true, cancelable: true })); };
    for (const name of ['count', 'go', 'ring', 'lap', 'crash', 'bump', 'boost', 'pickup', 'power', 'hit', 'nearMiss', 'rank', 'finish', 'knock', 'shatter', 'knockout', 'split', 'lightning', 'collect', 'ability', 'thunder', 'gate', 'jump', 'blizzard', 'afflict', 'thaw']) game.signals.on(name, (d) => {
      const mine = [d.racer, d.a, d.b].includes(0) || ['count', 'go', 'knockout', 'split', 'lightning', 'thunder'].includes(name) || (name === 'shatter' && race.player?.position.distanceTo(d.at) < 60);
      log.tally[name] = (log.tally[name] ?? 0) + 1;
      if (mine) log.events.push([+now().toFixed(2), name, d.kind ?? d.perfect ?? d.on ?? d.force ?? '']);
    });
    let turn = performance.now() + 6000, turns = 0;
    let mode = '', last = performance.now();
    const frame = () => { const t = performance.now(); if (game.mode === 'race') { log.frames.push(t - last); if (t - last > 40) log.hitch.push(`${Math.round(race.player.travelled)}m:${Math.round(t - last)}`); } last = t; if (game.mode !== mode) { mode = game.mode; log.notes.push([+now().toFixed(2), mode]); } requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    // Underruns so far, every five seconds.
    setInterval(() => { const x = window.__tap.ctx.playbackStats; if (x) (log.dry ??= []).push(`${game.mode[0]}${x.underrunEvents}`); }, 5000);
    setInterval(() => {
      const p = race.player;
      if (!p || game.mode !== 'race' || p.done) { if (game.mode === 'countdown') key('Space', true); else [...held].forEach((k) => key(k, false)); return; }
      const ring = game.course.rings[p.nextRing], t = ring.position.clone().addScaledVector(ring.forward, 25).sub(p.position), v = p.velocity;
      let side = Math.atan2(-t.x, -t.z) - Math.atan2(-v.x, -v.z); side -= Math.PI * 2 * Math.round(side / (Math.PI * 2)); side += p.turn * 0.2;
      const rise = Math.asin(t.y / t.length()) - Math.asin(v.y / Math.max(1, v.length()));
      key('KeyA', side > 0.06); key('KeyD', side < -0.06); key('KeyW', rise > 0.05); key('KeyS', rise < -0.05);
      key('Space', Math.abs(side) < 0.25 && p.charge > (held.has('Space') ? 0.05 : 0.5));
      if (p.power && Math.random() < 0.02) { key('KeyF', true); key('KeyF', false); }
      if (!abilities) return;
      for (const k in p.abilities) p.abilities[k] = 2;
      if (p.frozen > 0) { const k = Math.random() < 0.5 ? 'KeyA' : 'KeyD'; key(k, !held.has(k)); }
      else if (performance.now() > turn) { turn = performance.now() + 4500; const k = `Digit${(turns++ % 4) + 1}`; key(k, true); setTimeout(() => key(k, false), 60); }
    }, 50);
  }, o.abilities);
  const end = Date.now() + Number(o.limit) * 1000;
  for (let n = 1; n <= Number(o.races); n++) {
    await page.waitForFunction(() => window.__aether.game.mode === 'results', null, { timeout: Math.max(1, end - Date.now()) }).catch(() => problems.add('time was up before the results'));
    await pause(7000);
    const s = await page.evaluate(async () => { for (let i = 0; i < 4; i++) { window.gc(); await new Promise((r) => setTimeout(r, 120)); } const { sources, most, ctx, nodes } = window.__tap, x = ctx.playbackStats ?? ctx.playoutStats; return { sources, most, nodes, heap: Math.round(performance.memory.usedJSHeapSize / 1e6), stats: x ? { underrun: x.underrunDuration ?? x.fallbackFramesDuration, events: x.underrunEvents ?? x.fallbackFramesEvents, total: x.totalDuration ?? x.totalFramesDuration } : null, latency: ctx.baseLatency }; });
    console.log(`race ${n}:`, JSON.stringify(s));
    if (n < Number(o.races)) { await page.evaluate(() => { const { actions, race } = window.__aether; actions.begin({ ...race.setup }); }); await pause(1500); }
  }
  const log = await page.evaluate(() => { const l = window.__log, f = l.frames.sort((a, b) => a - b); return { events: l.events, notes: l.notes, tally: l.tally, dry: l.dry, hitch: l.hitch, frame: { median: f[f.length >> 1], p95: f[Math.floor(f.length * 0.95)] } }; });
  const data = Buffer.concat(parts), h = Buffer.alloc(44), rate = await page.evaluate(() => window.__tap.ctx.sampleRate);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  writeFileSync(`${o.out}.wav`, Buffer.concat([h, data])); writeFileSync(`${o.out}.json`, JSON.stringify(log));
  console.log('update', JSON.stringify(await page.evaluate(() => ({ msPerFrame: +(window.__tap.time / window.__log.frames.length).toFixed(3), slow: window.__tap.slow }))));
  console.log('signals', JSON.stringify(log.tally)); console.log('underruns', log.dry?.join(' ')); console.log('hitches', log.hitch.join(' ') || 'none'); console.log('frame ms', JSON.stringify(log.frame)); console.log('problems', [...problems].join('\n') || 'none');
} finally { await browser.close(); server.close(); }
