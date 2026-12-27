import type { Tour } from '../career';
import { ABILITIES } from '../shared/abilities';
import type { Game, Hud, HudActions, Mode, Race, RaceSetup } from '../shared/types';
import { Backdrop } from './backdrop';
import { cap, caps, device } from './controls';
import { draw, make } from './dom';
import { Flight } from './flight';
import { Loading } from './loading';
import { Pad, stepForKey, type Page, type Step } from './menu';
import { QUILL } from './ornament';
import { readSetup } from './parts';
import { Photo } from './photo';
import { recordsPage } from './records';
import { Results } from './results';
import { readVolumes, settingsPage } from './settings';
import { riderPage, SetupPage } from './setup';
import { brief, pausePage, titlePage } from './title';
import { TourPage } from './tour';
import './style.css';

/** Where the player goes after a race has been taken down. */
type Exit = () => Page;

export function createHud(root: HTMLElement, game: Game, actions: HudActions, career: Tour): Hud {
  let race: Race | null = null, mode: Mode | null = null, page: Page | null = null, asleep = false, exit: Exit | null = null;

  const loading = new Loading(), backdrop = new Backdrop(root), flight = new Flight(game, career);
  const veil = make('div', 'veil', draw('0 0 620 48', QUILL, 'quill'));
  const introBrief = make('div', 'brief'), introKey = make('p', 'row-note'), intro = make('div', 'intro', introBrief, introKey);

  /** again: the player comes back, so the page keeps its place. */
  const open = (next: Page | null, again = false) => { if (next === page) return; page?.close(); page = next; page?.relabel(); page?.open(again); };
  /** The race is built behind a veil, so the work never shows as a frozen picture. */
  const behindVeil = (work: () => void) => {
    if (asleep) return;
    asleep = true;
    veil.classList.add('on');
    setTimeout(() => { open(null); work(); requestAnimationFrame(() => requestAnimationFrame(() => { asleep = false; veil.classList.remove('on'); })); }, 260);
  };
  const begin = (setup: RaceSetup) => behindVeil(() => { actions.begin(setup); if (race) flight.reset(race); });
  const again = () => { if (race?.setup) begin({ ...race.setup, outfit: readSetup().outfit }); };
  const leave = (then: Exit) => behindVeil(() => { exit = then; actions.leave(); });

  const settings = settingsPage(game, actions, { back: () => open(game.mode === 'paused' ? pause : title, true), sized: () => fit(), hints: () => flight.hints.again() });
  const photo = new Photo(game, actions, () => { photo.close(); actions.photo(false); });
  const toPhoto = () => { open(null); actions.photo(true); };
  const home = () => open(title, true);
  const setup = new SetupPage(game, actions, career, begin, home), rider = riderPage(actions, () => open(tour.page, true));
  const tour = new TourPage(career, begin, () => open(rider), home), records = recordsPage(career, home);
  const toTour = (stage = career.next()) => tour.point(stage);
  const title: Page = titlePage(career, {
    begin, tour: () => open(toTour(), true), race: () => open(setup.prepare(false), true), trial: () => open(setup.prepare(true), true),
    records: () => open(records), settings: () => open(settings), photo: toPhoto,
  });
  const pause = pausePage(career, { resume: actions.resume, restart: again, settings: () => open(settings), photo: toPhoto, leave: () => { const stage = career.stage(career.tally.setup?.event ?? null); leave(() => (stage ? toTour(stage) : title)); } });
  const results = new Results(career, {
    again, next: (stage) => leave(() => toTour(stage)), tour: () => leave(() => toTour()), setup: (trial) => leave(() => setup.prepare(trial)), photo: toPhoto, title: () => leave(() => title),
  });

  root.classList.add('aether');
  root.append(flight.el, intro, ...[title, setup.page, rider, tour.page, records, settings, pause, results.page].map((p) => p.el), photo.el, veil, loading.el);
  flight.el.hidden = intro.hidden = true;
  void flight.rehearse();

  /** One em is 16 px at 1920 x 1080 and follows the window, with a floor that keeps small windows readable. */
  const fit = () => {
    const em = 16 * Math.max(0.8, Math.min(innerWidth / 1920, innerHeight / 1080)) * game.options.textSize;
    root.style.fontSize = `${em.toFixed(2)}px`; root.style.setProperty('--u', `${em.toFixed(2)}px`);
    backdrop.fit(em);
    if (!flight.el.hidden) flight.resize();
  };
  addEventListener('resize', fit);
  fit();

  /** Labels follow the device in use. */
  const using = (pad: boolean) => {
    root.classList.add('by-key');
    if (device.pad === pad) return;
    device.pad = pad; page?.relabel(); labelIntro();
  };
  const labelIntro = () => introKey.replaceChildren(caps(cap('Enter', 'A')), 'Skip');
  labelIntro();

  const flying = (m: Mode) => m === 'race' || m === 'countdown' || m === 'flyby';
  const hold = () => { if (race && flying(game.mode) && !asleep) race.pause(true); };
  const step = (s: Step) => { if (page && !asleep) page.step(s); };
  // Registered before the race module listens, so a key that worked a menu never also flies the glider.
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    using(false);
    let used = false;
    if (game.mode === 'photo') used = photo.key(e.code, true);
    else if (page) {
      const s = stepForKey(e.code);
      used = s !== undefined;
      if (s && !(e.repeat && (s === 'press' || s === 'back'))) step(s);
    } else if (flying(game.mode) && !e.repeat && (e.code === 'Escape' || e.code === 'KeyP')) { hold(); used = true; }
    // Race flies on this key; the bar only looks on.
    if (!page && game.mode === 'race' && !e.repeat) { const i = ABILITIES.findIndex((a) => a.code === e.code || `Numpad${a.key}` === e.code); if (i >= 0) flight.abilities.press(i); }
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  addEventListener('keyup', (e) => { photo.key(e.code, false); }, true);
  addEventListener('pointermove', () => root.classList.remove('by-key'), { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) hold(); });

  const pad = new Pad();
  const enter = (next: Mode, r: Race) => {
    const before = mode;
    mode = next; pad.handOver();
    flight.el.hidden = !(next === 'countdown' || next === 'race');
    intro.hidden = next !== 'flyby';
    root.dataset.mode = next;
    if (before === 'photo') photo.el.hidden = true;
    if (next === 'flyby') introBrief.replaceChildren(...brief(career));
    if (!flight.el.hidden) { if (before !== 'paused' && before !== 'countdown') flight.reset(r); flight.resize(); }
    if (next === 'title') { const to = exit?.() ?? title; exit = null; open(to, before === 'photo' || to !== title); }
    else if (next === 'paused') open(pause, before === 'photo');
    else if (next === 'results') { results.show(r); open(results.page, true); } else open(null);
    if (next === 'photo') photo.open();
    else if (!page) (document.activeElement as HTMLElement | null)?.blur();
  };

  let resultsAt = 0;
  return {
    progress(fraction, text) {
      if (!loading.progress(fraction, text)) return;
      const v = readVolumes();
      actions.setVolume(v.master, v.music, v.effects);
    },
    update(g, r) {
      race = r;
      const now = performance.now();
      // The gamepad comes first: a press can change the mode, and the new mode must be entered before it is updated.
      const p = pad.read(now, step);
      if (pad.active) using(true);
      if (g.mode !== mode) enter(g.mode, r);
      if (pad.ability >= 0 && g.mode === 'race') flight.abilities.press(pad.ability);
      if (g.mode === 'photo') { if (pad.back) { photo.close(); actions.photo(false); } else photo.update(now, p); }
      else if (g.mode === 'race' || g.mode === 'countdown') flight.update(r, now, g.mode === 'race');
      else if (g.mode === 'results' && now > resultsAt) { resultsAt = now + 250; results.show(r); }
    },
  };
}
