// Runs the real sound module against a real race simulation inside an OfflineAudioContext. Driven by bench.mjs.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Course } from '../../shared/course';
import { Signals } from '../../shared/signals';
import { Simulation } from '../../race/simulation';
import { createLayout } from '../../world/layout';
import { Catalog } from '../../world/catalog';
import { LandMap } from '../../world/map';
import { WorldSolids } from '../../world/solids';

const RATE = 48000, STEP = 1 / 60;
let seed = 1;
Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const LIVE = window.AudioContext;

async function land(course) {
  const index = await (await fetch('/models/index.json')).json(), catalog = new Catalog(index);
  const map = await LandMap.load(async (n) => (await fetch(`/world/${n}`)).arrayBuffer());
  return new WorldSolids(map, createLayout(course, map, catalog).placements, catalog);
}

/** options: seconds, riders, laps, kind, sky, volumes [master, music, effects], from: region to start in (title and grid are skipped), script: extra events,
 *  script lines are [second, signal, data], [second, 'do', code] or [second, 'use', [rider, ability]], which gives the rider a charge and presses the key.
 *  scripted: orbs and relics are out of reach, so that only the script uses abilities and powers.
 *  still: with from, hangs the field in the air at speed, so that a script is heard without other events, mute: buses to leave out, for example ["music", "flight"]. */
window.bench = async (o) => {
  seed = o.seed ?? 1;
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * o.seconds), RATE), hold = ctx.suspend.bind(ctx), go = ctx.resume.bind(ctx);
  let decoding = 0, idle = 0, clean = true;
  const decode = ctx.decodeAudioData.bind(ctx);
  ctx.decodeAudioData = async (d) => { decoding++; try { return await decode(d); } finally { decoding--; idle = performance.now(); } };
  Object.defineProperty(ctx, 'state', { get: () => 'running' });
  ctx.resume = ctx.suspend = async () => {};
  window.AudioContext = function () { return ctx; };
  // The mixer creates its buses first and in this order; a muted one is left out of the graph.
  const make = ctx.createGain.bind(ctx), order = ['music', 'flight', 'place', 'events', 'magic', 'close', 'signs', 'musicHall', 'eventsHall'], mute = o.mute ?? [];
  let made = 0;
  ctx.createGain = () => { const g = make(), name = order[made++]; if (mute.includes(name)) g.connect = (to) => to; return g; };
  const { createSound } = await import('../index.ts');
  // Every cue that is really played, with its time.
  const { Strikes } = await import('../strikes.ts'), { Abilities } = await import('../abilities.ts'), cues = [];
  const trace = (type, names) => { for (const name of names) {
    const own = type.prototype[name];
    if (own.traced) continue;
    type.prototype[name] = Object.assign(function (...a) { cues.push([+ctx.currentTime.toFixed(2), name, ...a.map((v) => (typeof v === 'number' ? +v.toFixed(2) : v?.name ?? v))]); return own.apply(this, a); }, { traced: true });
  } };
  trace(Strikes, Object.getOwnPropertyNames(Strikes.prototype).filter((n) => !['constructor', 'out', 'burst', 'tone', 'chime', 'rider', 'tick'].includes(n)));
  trace(Abilities, ['collect', 'cast', 'bolt', 'open', 'jump', 'blizzard', 'afflict', 'thaw']);
  const course = new Course(), signals = new Signals(), solids = await land(course);
  const setup = { kind: o.kind ?? 'race', sky: o.sky ?? 'day', event: null, riders: o.riders ?? 12, laps: o.laps ?? 1, skill: 'keen', outfit: 0 };
  const game = { course, signals, sky: setup.sky, quality: 'high', options: {}, mode: 'title', clock: 0, dt: STEP, camera: { matrixWorld: new Matrix4(), position: new Vector3() } };
  const race = { racers: [], player: null, ghost: null, setup: null, elapsed: 0, cut: Infinity, threat: null, begin() {}, end() {}, pause() {}, update() {} };
  const sound = createSound(game), events = [], notes = [];
  sound.setVolume(...(o.volumes ?? [0.8, 0.7, 0.85]));
  while (decoding || performance.now() - idle < 700 || !idle) await new Promise((r) => setTimeout(r, 50));
  for (const n of ['count', 'go', 'ring', 'lap', 'crash', 'bump', 'boost', 'pickup', 'power', 'hit', 'nearMiss', 'rank', 'finish', 'knock', 'shatter', 'knockout', 'split', 'lightning', 'collect', 'ability', 'thunder', 'gate', 'jump', 'blizzard', 'afflict', 'thaw']) signals.on(n, (d) => { if ([d.racer, d.a, d.b].includes(0) || n === 'count' || n === 'go' || n === 'knockout' || n === 'split' || n === 'lightning' || n === 'thunder' || (n === 'shatter' && race.player?.position.distanceTo(d.at) < 60)) events.push([+game.clock.toFixed(3), n, d.kind ?? d.perfect ?? d.force ?? d.on ?? '']); });
  const sim = new Simulation(course, solids, signals, setup, seed, undefined, true), offset = new Vector3(), one = new Vector3(1, 1, 1), turn = new Quaternion();
  const threat = { at: new Vector3(), distance: 0 };
  let stage = 0, left = 4, owed = 0, js = 0, worst = 0, finished = false;
  const camera = () => {
    const p = race.player;
    if (!p) { const f = course.frame(0); game.camera.position.copy(f.position); }
    else { turn.copy(p.orientation); game.camera.position.copy(p.position).add(offset.set(0, 2.5, 9).applyQuaternion(turn)); }
    game.camera.matrixWorld.compose(game.camera.position, turn, one);
  };
  const enter = (mode) => { game.mode = mode; stage = 0; notes.push([+game.clock.toFixed(3), mode]); };
  const titleFor = o.title ?? 0;
  if (o.from !== undefined) for (const [i, f] of sim.flyers.entries()) {
    // Everyone starts in flight in the wanted region, in formation.
    const at = course.regions[o.from].start + 60 - i * 14, w = course.frame(at);
    f.place(w.position.clone().addScaledVector(w.right, (i % 3 - 1) * 7), w.forward, 80); f.racer.travelled = at; f.racer.along = at; f.racer.nextRing = course.rings.findIndex((r) => r.along > at);
  }
  let script = [...(o.script ?? [])];
  const tick = () => {
    game.clock += STEP; stage += STEP;
    if (game.mode === 'title' && stage >= titleFor) { race.setup = setup; race.racers = sim.flyers.map((f) => f.racer); race.player = race.racers[0]; enter(o.from === undefined ? 'flyby' : 'countdown'); if (o.from !== undefined) { sim.start(); signals.send('go', {}); enter('race'); } }
    else if (game.mode === 'flyby' && stage > 3) enter('countdown');
    else if (game.mode === 'countdown') {
      sim.countdown = 3 - stage;
      const now = Math.max(0, 3 - Math.floor(stage));
      if (now < left) { left = now; if (now > 0) signals.send('count', { left: now }); else { sim.start(); signals.send('go', {}); enter('race'); } }
    }
    if (game.mode !== 'title' && !(o.still && game.mode === 'race' && stage > STEP * 2)) {
      if (o.scripted) { for (const orb of sim.abilities.orbs) orb.away = 9; for (const r of race.racers) r.power = null; }
      owed += STEP; while (owed >= 1 / 120) { if (!o.still) sim.step(); owed -= 1 / 120; }
      for (const f of sim.flyers) f.publish(0);
      race.elapsed = sim.time; race.cut = sim.cut;
      const flare = sim.powers.chasing(sim.flyers[0]);
      if (flare) { threat.at.copy(flare.at); threat.distance = flare.at.distanceTo(sim.flyers[0].at); }
      if (!o.still) race.threat = flare ? threat : null;
      if (race.player.done && !finished && game.mode === 'race') { finished = true; stage = 0; }
      if (finished && game.mode === 'race' && stage > 4.2) enter('results');
    }
    camera();
    while (script.length && script[0][0] <= game.clock) { const [, n, d] = script.shift(); if (n === 'do') new Function('game', 'race', 'signals', 'sound', 'Vector3', 'sim', d)(game, race, signals, sound, Vector3, sim); else if (n === 'use') { const f = sim.flyers[d[0]]; f.racer.abilities[d[1]] = 1; f.asked = d[1]; } else signals.send(n, d); }
    const a = performance.now(); sound.update(game, race, { solids, update() {}, setQuality() {} }); const b = performance.now() - a; js += b; worst = Math.max(worst, b);
  };
  let k = 1, outside = 0;
  const next = () => { const t = k++ * STEP; if (t < o.seconds - 0.05) hold(t).then(() => { const a = performance.now(); try { tick(); } catch (e) { console.error(e); clean = false; } next(); outside += performance.now() - a; void go(); }); };
  next();
  const began = performance.now(), out = await ctx.startRendering(), spent = performance.now() - began;
  window.AudioContext = LIVE;
  const l = out.getChannelData(0), r = out.getChannelData(1), both = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { both[2 * i] = l[i]; both[2 * i + 1] = r[i]; }
  for (let i = 0; i < both.length; i += RATE * 40) await fetch(o.to, { method: 'POST', body: both.slice(i, i + RATE * 40) });
  return { clean, cues, events, notes, audioCpu: +((spent - outside) / o.seconds / 10).toFixed(2), jsMean: +(js / k).toFixed(3), jsWorst: +worst.toFixed(2), regions: course.regions.map((x) => x.name) };
};
window.benchReady = true;
