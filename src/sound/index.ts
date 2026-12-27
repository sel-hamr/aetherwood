import type { Vector3 } from 'three';
import type { Game, Mode, Race, Racer, Sound, World } from '../shared/types';
import { Abilities } from './abilities';
import { Air } from './air';
import { Bank } from './bank';
import { Conductor } from './conductor';
import { Ear } from './ear';
import { Mixer } from './mixer';
import { Orchestra } from './orchestra';
import { Places } from './places';
import { Strikes } from './strikes';

const FLYING: Partial<Record<Mode, boolean>> = { countdown: true, race: true, results: true, photo: true };

export function createSound(game: Game): Sound {
  const mixer = new Mixer(), bank = new Bank(mixer), band = new Orchestra(mixer, bank), conductor = new Conductor(mixer, band), ear = new Ear();
  const strikes = new Strikes(mixer, band, bank, conductor), air = new Air(mixer, bank, strikes, conductor, ear), places = new Places(mixer, bank, band, conductor, strikes, ear, game.course), abilities = new Abilities(mixer, bank, band, strikes, conductor, ear);
  let world: World | null = null, racers: Racer[] = [], player: Racer | null = null, laps = 1, mode: Mode = 'loading', region = '', nextTurn = 0, lastTurn = 0, tidyAt = 0, beatAt = 0, rankAt = 0, kind = 'race', shown = Infinity;

  const running = () => mixer.ctx.state === 'running';
  const wake = async () => { if (!running() && !document.hidden) await mixer.ctx.resume(); };
  // Browsers allow sound only after the first press or click. The menu keeps its key presses to itself, but not the releases.
  for (const type of ['pointerdown', 'keydown', 'keyup'] as const) addEventListener(type, () => void wake(), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void mixer.ctx.suspend(); else void wake(); });

  const mine = (id: number) => player?.id === id;
  /** Loudness 0..1 and side of something that a rider does. Nothing is heard before the player takes part. */
  const heard = (id: number): [near: number, pan: number] => {
    const r = racers.find((x) => x.id === id);
    if (!r || !player || !running()) return [0, 0];
    return r === player ? [1, 0] : [ear.nearness(r.position, 26, 160) * 0.8, ear.side(r.position)];
  };
  /** The same for a place in the world. The player's own events are always close. */
  const heardAt = (racer: number, at: Vector3): [number, number] => (mine(racer) ? [1, ear.side(at) * 0.6] : [running() && player ? ear.nearness(at, 26, 160) * 0.8 : 0, ear.side(at)]);
  /** A gust can throw eleven riders at once: only the first three of them are heard. */
  let crowd = 0, crowdUntil = 0;
  const crowded = (near: number) => { const now = mixer.ctx.currentTime; if (near >= 1) return false; if (now > crowdUntil) { crowd = 0; crowdUntil = now + 0.12; } return ++crowd > 3; };
  const { signals, course } = game;

  signals.on('count', ({ left }) => { conductor.count = left; if (running()) strikes.count(left); });
  signals.on('go', () => {
    if (running()) strikes.go();
    // The grid stands just before the line, in the last region, but the race opens with the forest.
    region = player ? course.regionAt(player.along).name : '';
    conductor.region('Whispering Forest'); conductor.begin('race');
  });
  signals.on('ring', ({ racer, perfect }) => { if (mine(racer) && running()) strikes.ring(perfect); });
  signals.on('pickup', ({ racer }) => { if (mine(racer) && running()) strikes.pickup(); });
  signals.on('power', ({ racer, kind }) => { const [near, pan] = heard(racer); if (near > 0.03) strikes.power(kind, near, pan); });
  signals.on('hit', ({ racer }) => { const [near, pan] = heard(racer); if (near > 0.03 && !crowded(near)) strikes.hit(near, pan); });
  signals.on('crash', ({ racer, at, force }) => { const [near, pan] = heardAt(racer, at); if (near > 0.04 && world && !crowded(near)) strikes.impact(force, near, pan, places.ground(at, world.solids)); });
  signals.on('knock', ({ racer, at, force, mass }) => { const [near, pan] = heardAt(racer, at); if (near > 0.04 && !crowded(near)) strikes.knock(force, mass, near, pan); });
  signals.on('bump', ({ a, b, force }) => { const [near, pan] = heard(mine(a) ? b : a); if (near > 0.04 && !crowded(near)) strikes.bump(force, mine(a) || mine(b) ? 1 : near, pan); });
  signals.on('shatter', ({ kind, at }) => { if (!player || !running()) return; const near = ear.nearness(at, 45, 420); if (near > 0.015) strikes.shatter(kind, near, ear.side(at), ear.distance(at)); });
  signals.on('nearMiss', ({ racer }) => { if (mine(racer) && running()) strikes.whoosh(0.9, Math.random() < 0.5 ? -0.5 : 0.5, 420); });
  signals.on('rank', ({ racer, from, to }) => { const now = mixer.ctx.currentTime; if (mine(racer) && mode === 'race' && running() && now > rankAt) { rankAt = now + 1.5; strikes.rank(to < from); } });
  // lap is the one just flown. The last of a race ends in the finish, which has its own sound.
  signals.on('lap', ({ racer, lap }) => { if (mine(racer) && running() && (kind === 'knockout' || lap < laps)) strikes.lap(kind !== 'knockout' && lap === laps - 1); });
  signals.on('split', ({ gap }) => { if (running()) strikes.split(gap); });
  signals.on('knockout', ({ racer, left }) => { if (running()) strikes.knockout(left, mine(racer)); });
  signals.on('lightning', ({ at, strength }) => { if (running() && mode !== 'paused') strikes.thunder(strength, ear.distance(at), ear.side(at)); });
  // The great abilities belong to the race alone.
  const flying = () => running() && mode === 'race' && !!player;
  signals.on('collect', ({ racer, kind, full }) => { if (mine(racer) && flying()) abilities.collect(kind, full); });
  signals.on('ability', ({ racer, kind }) => {
    const r = racers.find((x) => x.id === racer);
    if (!r || !flying()) return;
    const near = r === player ? 1 : ear.nearness(r.position, 40, 420) * 0.85;
    if (near > 0.03) abilities.cast(kind, near, r === player ? 0 : ear.side(r.position), r === player ? 0 : ear.distance(r.position));
  });
  signals.on('thunder', ({ at }) => { if (flying()) abilities.bolt(at); });
  signals.on('gate', ({ racer, at, exit }) => { if (flying()) abilities.open(racer, at, exit, mine(racer) ? player!.position.distanceTo(at) / Math.max(20, player!.velocity.length()) : null); });
  signals.on('jump', ({ racer, from, to }) => { if (flying()) abilities.jump(racer, mine(racer), from, to); });
  signals.on('blizzard', ({ racer, at, seconds }) => { if (flying()) abilities.blizzard(at, seconds, mine(racer)); });
  signals.on('afflict', ({ racer, kind }) => { const r = racers.find((x) => x.id === racer); if (r && flying()) abilities.afflict(kind, r, r === player); });
  signals.on('thaw', ({ racer }) => { const r = racers.find((x) => x.id === racer); if (r && flying()) abilities.thaw(r, r === player); });
  signals.on('finish', ({ racer, rank: place }) => {
    if (!mine(racer)) return;
    // Out of a knockout race is a defeat, whatever the place; a trial has no loser.
    const rank = player?.out ? 99 : kind === 'trial' ? 1 : place;
    if (running() && !player?.out) strikes.finish(rank === 1);
    conductor.begin(rank <= 3 ? 'victory' : 'defeat');
  });

  // The menu. Pages say nothing about themselves, so the sounds follow the focus, the presses and the values that change.
  const page = document.querySelector('#hud');
  page?.addEventListener('focusin', () => { if (running()) strikes.focus(); });
  page?.addEventListener('click', (e) => { if (running() && (e.target as Element).closest('button')) strikes.press(); });
  addEventListener('keyup', (e) => { if (e.code === 'Escape' && running() && mode === 'title') strikes.back(); });
  if (page) new MutationObserver((changes) => {
    const el = changes[changes.length - 1].target as Element;
    if (running() && mode !== 'race' && el === document.activeElement) strikes.slide(Number(el.getAttribute('aria-valuenow')) / Number(el.getAttribute('aria-valuemax') ?? 1));
  }).observe(page, { subtree: true, attributes: true, attributeFilter: ['aria-valuenow'] });

  const change = (to: Mode) => {
    if (mode === 'paused' || to === 'paused') { mixer.dim(to === 'paused'); strikes.pause(to === 'paused'); }
    if (to !== 'race') { abilities.release(); if (to !== 'paused' && to !== 'photo') abilities.forget(); }
    if (to === 'results') shown = mixer.ctx.currentTime + 0.7;
    if (to === 'title') conductor.begin('title');
    else if (to === 'flyby' || to === 'countdown') { if (to === 'flyby') conductor.count = 4; conductor.begin('gather'); }
    mode = to;
  };

  /** What the race is about right now, for the music. */
  const follow = (r: Race, p: Racer) => {
    const last = p.lap >= laps && laps > 1 && r.setup?.kind !== 'knockout';
    let close = Infinity;
    for (const o of racers) if (o !== p && !o.done) close = Math.min(close, Math.abs(o.travelled - p.travelled));
    const behind = racers.reduce((n, o) => n + (o !== p && !o.done && o.travelled < p.travelled ? 1 : 0), 0), risk = r.cut < 14 && behind < 2 ? (1 - r.cut / 14) * (behind === 0 ? 1 : 0.45) : 0;
    const goal = 0.46 + (p.boosting ? 0.12 : 0) + (close < 45 ? 0.16 : 0) + (last ? 0.22 : 0) + (p.rank <= 3 && racers.length > 3 ? 0.08 : 0) + risk * 0.2 - (p.stunned > 0 ? 0.15 : 0);
    conductor.tension += (Math.min(1, goal) - conductor.tension) * 0.012;
    conductor.duel += ((close < 14 ? 1 : 0) - conductor.duel) * 0.03; conductor.danger += (risk - conductor.danger) * 0.08;
    // The last lap goes up a whole tone.
    conductor.lift = last ? 2 : 0;
    if (p.surged > 0) conductor.tension = Math.max(conductor.tension, 0.85);
    conductor.closing = p.travelled > laps * course.length - 420 && r.setup?.kind !== 'knockout';
    const now = mixer.ctx.currentTime;
    if (behind === 0 && r.cut < 10 && racers.length > 1 && now > beatAt) { beatAt = now + 0.45 + Math.max(0, r.cut) * 0.055; strikes.danger(r.cut); }
  };

  return {
    wake,
    setVolume: (master, music, effects) => mixer.setVolume(master, music, effects),
    update(g, r: Race, w: World) {
      racers = r.racers; player = r.player; laps = r.setup?.laps ?? 1; kind = r.setup?.kind ?? 'race'; world = w;
      if (!running()) return;
      if (g.mode !== mode) change(g.mode);
      conductor.update();
      // Thirty updates per second are enough for sounds that glide.
      const now = mixer.ctx.currentTime;
      if (now < nextTurn) return;
      nextTurn = now + 0.033;
      const dt = g.dt > 0 ? Math.min(0.1, g.clock - lastTurn) : 0; lastTurn = g.clock;
      if (now > tidyAt) { tidyAt = now + 0.5; mixer.tidy(); }
      ear.move(player, g.camera);
      const at = mode === 'countdown' ? 0 : player && mode !== 'flyby' ? player.along : course.nearest(g.camera.position), name = course.regionAt(at).name, here = Places.region(name);
      if (name !== region) { region = name; if (mode === 'race') conductor.region(name); }
      if (mode === 'race' && player && !player.done) follow(r, player);
      const solids = w.solids, ring = player && mode === 'race' && !player.done ? course.rings[player.nextRing % course.rings.length].position : null;
      air.update(player, racers, solids, ring, g.clock, dt, !!FLYING[mode], places.share[0]);
      abilities.update(player, racers, g.clock, dt, mode === 'race' && !!player);
      air.warn(mode === 'race' ? r.threat : null);
      places.update(here, g.sky, player, solids, mode === 'race' ? 0.8 : mode === 'paused' ? 0.35 : 1, mode === 'title' || mode === 'flyby');
      // Every new star on the results page rings, one after the other.
      if (now > shown) { shown = Infinity; page?.querySelectorAll('.fresh').forEach((_, i) => strikes.star(i * 0.35)); }
    },
  };
}
