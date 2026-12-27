import { ABILITIES } from '../shared/abilities';
import type { AbilityKind, Game, HudActions, Quality } from '../shared/types';
import { caps, CONTROLS } from './controls';
import { draw, make } from './dom';
import { Page } from './menu';
import { ABILITY_ICON, POWER_ICON } from './ornament';
import { keep, word } from './parts';

const QUALITIES: { id: Quality; name: string; note: string }[] = [
  { id: 'low', name: 'Low', note: 'Shorter views and simple shadows, for integrated graphics.' },
  { id: 'medium', name: 'Medium', note: 'Fewer plants and stones, softer shadows.' },
  { id: 'high', name: 'High', note: 'The full world, made for a 6 GB graphics card at 1920 × 1080.' },
  { id: 'ultra', name: 'Ultra', note: 'The longest views and finest shadows, for a fast graphics card.' },
];
const GIFT: Record<AbilityKind, string> = {
  surge: 'A few seconds of extreme speed. Your feathers stay full and light knocks do not stop you.',
  thunder: 'A great bolt lands on you and leaves you unharmed. It stuns every rider within 80 metres.',
  gate: 'A ring of sparks opens ahead. Fly through it and come out far along the route.',
  frost: 'A blizzard freezes every rider but you. If one catches you, turn left and right to break the ice.',
};
const VOLUME = { master: 0.8, music: 0.7, effects: 0.85 }, KEY = 'aetherwood.volume';

export function readVolumes(): typeof VOLUME {
  const v = { ...VOLUME };
  try {
    const raw = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(v) as (keyof typeof v)[]) { const n = raw[k]; if (typeof n === 'number' && n >= 0 && n <= 1) v[k] = n; }
  } catch { /* Not readable: use the defaults. */ }
  return v;
}

export function settingsPage(game: Game, actions: HudActions, go: { back(): void; sized(): void; hints(): void }): Page {
  const page = new Page('settings', 'Settings', go.back), o = game.options, v = readVolumes();

  const picture = () => {
    const note = make('p', 'row-note'), at = Math.max(0, QUALITIES.findIndex((q) => q.id === game.quality));
    note.textContent = QUALITIES[at].note;
    page.choice({ label: 'Quality', options: QUALITIES.map((q) => word(q.name)), value: at, note, change: (i) => { note.textContent = QUALITIES[i].note; actions.setQuality(QUALITIES[i].id); } });
    page.toggle('Hold 60 frames per second', o.adaptive, 'Draws the world a little softer when the frame rate drops.', (adaptive) => actions.setOptions({ adaptive }));
    page.toggle('Motion blur', o.motionBlur, 'Streaks the edges of the view at high speed.', (motionBlur) => actions.setOptions({ motionBlur }));
    const full = page.toggle('Full screen', !!document.fullscreenElement, 'Esc leaves full screen.', () => {
      void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => full.set(!!document.fullscreenElement));
    });
    document.addEventListener('fullscreenchange', () => full.set(!!document.fullscreenElement));
  };

  const sound = () => {
    for (const [key, label] of [['master', 'Everything'], ['music', 'Music'], ['effects', 'Wind, engines and effects']] as const) {
      page.level({ label, value: v[key], change: (value) => { v[key] = value; keep(KEY, v); actions.setVolume(v.master, v.music, v.effects); } });
    }
  };

  let invert: { set(on: boolean): void };
  const controls = () => {
    const table = make('div', 'keys', make('span', 'head', ''), make('span', 'head', 'Keyboard'), make('span', 'head', 'Gamepad'));
    for (const c of CONTROLS) table.append(make('span', 'does', c.does), caps(...c.keys), make('span', 'pad', c.pad));
    page.into.append(table);
    const group = page.into, pair = (page.into = make('div', 'pair'));
    group.append(pair);
    invert = page.toggle('Pull back to climb', o.invertPitch, 'Swaps climb and dive, as in an aircraft.', (invertPitch) => actions.setOptions({ invertPitch }));
    page.level({ label: 'Steering strength', value: o.steering, low: 0.6, high: 1.4, change: (steering) => actions.setOptions({ steering }) });
    page.into = group;
    const hints = page.button('Show the flying hints again', () => { go.hints(); hints.firstElementChild!.textContent = 'The hints are back'; });
  };

  const powers = () => {
    const orbs = make('div', 'gifts');
    for (const a of ABILITIES) {
      const item = make('div', 'gift', draw('-22 -22 44 44', `<path d="${ABILITY_ICON[a.kind]}"/>`), make('div', '', make('p', 'gift-name', make('b', '', a.name), caps(a.key), caps(a.pad)), make('p', '', GIFT[a.kind])));
      item.style.setProperty('--tone', a.colour);
      orbs.append(item);
    }
    const relics = make('div', 'powers');
    for (const [kind, title, what] of [
      ['gust', 'Gust', 'Throws nearby rivals off their line.'], ['ward', 'Ward', 'Takes the next blow, for up to six seconds.'], ['flare', 'Flare', 'Chases the rider ahead. A barrel roll shakes it off.'],
    ] as const) relics.append(make('div', '', draw('-22 -22 44 44', POWER_ICON[kind]), make('p', '', make('b', '', title), ` ${what}`)));
    page.into.append(make('p', 'gift-head', 'Orbs hold one ability each. You can carry two of a kind.'), orbs, make('p', 'gift-head', 'Relics hold one of three powers. Use them with ', caps('F'), ' or ', caps('X')), relics);
  };

  const comfort = () => {
    page.level({ label: 'Text size', value: o.textSize, low: 0.8, high: 1.3, change: (textSize) => { actions.setOptions({ textSize }); go.sized(); } });
    page.level({ label: 'Camera shake', value: o.shake, change: (shake) => actions.setOptions({ shake }) });
    page.into.append(make('p', 'row-note', 'Less camera shake also softens the flashes of Skyfall. Motion blur is under Picture. If your system asks for less motion, the pages stop sliding.'));
  };

  page.tabs('Show', [
    { name: 'Picture', build: picture }, { name: 'Sound', build: sound },
    // The I key swaps climb and dive in flight, so the switch reads the option each time.
    { name: 'Controls', build: controls, show: () => invert.set(o.invertPitch) }, { name: 'Abilities', build: powers }, { name: 'Comfort', build: comfort },
  ]);
  page.foot(['Back', go.back, 'main']);
  page.onShow = (open) => { if (open) invert.set(o.invertPitch); };
  return page;
}
