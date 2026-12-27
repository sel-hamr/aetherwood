import type { Goal, GoalState, Tally } from '../career';
import { OUTFITS } from '../shared/outfits';
import type { RaceKind, RaceSetup, Skill, SkyKind } from '../shared/types';
import { clamp, draw, make } from './dom';
import type { Page } from './menu';
import { feather, STAR } from './ornament';

/** Words for the parts of a race, used on every page. */
export const KINDS: { id: RaceKind; name: string; note: string }[] = [
  { id: 'race', name: 'Race', note: 'First over the line wins.' },
  { id: 'trial', name: 'Time trial', note: 'Alone against the clock, with the ghost of your best run ahead of you.' },
  { id: 'knockout', name: 'Knockout', note: 'The last rider drops out at intervals until one is left.' },
];
export const SKIES: { id: SkyKind; name: string; note: string }[] = [
  { id: 'day', name: 'Day', note: 'A torn silver sky with a low warm sun.' },
  { id: 'dusk', name: 'Dusk', note: 'Long shadows and glowing lanterns.' },
  { id: 'storm', name: 'Storm', note: 'Rain, lightning and gusts that push you.' },
];
export const SKILLS: { id: Skill; name: string; note: string }[] = [
  { id: 'relaxed', name: 'Relaxed', note: 'Rivals hold back and make mistakes.' },
  { id: 'keen', name: 'Keen', note: 'Rivals fly fast, clean lines.' },
  { id: 'fierce', name: 'Fierce', note: 'Rivals fly flat out and seldom slip.' },
];
export const COUNT_WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const word = (value: string): HTMLElement => make('span', 'word', value);
const nameOf = <T extends string>(list: { id: T; name: string }[], id: T): string => list.find((x) => x.id === id)!.name;
export const plural = (n: number, one: string, many = `${one}s`): string => `${COUNT_WORD[n] ?? n} ${n === 1 ? one : many}`;
export const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** "Race at dusk. Eight riders, two laps, keen rivals." */
export function describe(s: Omit<RaceSetup, 'outfit' | 'event'>): string {
  const sky = s.sky === 'day' ? 'by day' : s.sky === 'dusk' ? 'at dusk' : 'in the storm';
  // A knockout ends when one rider is left; its laps only set the pace of the cuts.
  const laps = s.kind === 'knockout' ? '' : ` ${plural(s.laps, 'lap')},`;
  return `${nameOf(KINDS, s.kind)} ${sky}. ${s.kind === 'trial' ? `${capital(plural(s.laps, 'lap'))}, alone.` : `${capital(plural(s.riders, 'rider'))},${laps} ${nameOf(SKILLS, s.skill).toLowerCase()} rivals.`}`;
}

export const star = (className = ''): SVGSVGElement => draw('-12 -12 24 24', `<path d="${STAR}"/>`, `star ${className}`);
export const stars = (earned: readonly boolean[]): HTMLElement => make('span', 'stars', ...earned.map((e) => star(e ? 'on' : '')));

/** One goal with its star. The text of a live goal is written only when something changes. */
export class GoalLine {
  readonly el: HTMLElement;
  private readonly number = document.createTextNode('');
  private state: GoalState | null = null;
  private have = -1;
  constructor(private readonly goal: Goal, private readonly earned = false) {
    this.el = make('div', `goal${earned ? ' earned' : ''}`, make('span', 'goal-text', goal.text), make('span', 'goal-count', this.number), star());
  }

  update(tally: Tally): void {
    const state = this.goal.state(tally), have = Math.min(this.goal.want ?? 0, this.goal.have?.(tally) ?? 0);
    if (have !== this.have && this.goal.want) { this.have = have; this.number.nodeValue = `${have} of ${this.goal.want}`; }
    if (state === this.state) return;
    // A star from an earlier race stays: it cannot be lost again.
    this.state = state; this.el.dataset.state = this.earned ? 'met' : state;
  }
}

const SETUP: RaceSetup = { kind: 'race', sky: 'day', event: null, riders: 8, laps: 2, skill: 'keen', outfit: 0 };
const KEY = 'aetherwood.setup';
/** The race the player set up last. Shared by all pages, so the outfit is the same everywhere. */
export function readSetup(): RaceSetup {
  let raw: Partial<Record<keyof RaceSetup, unknown>> = {};
  try { raw = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as typeof raw; } catch { /* Not readable: use the defaults. */ }
  const pick = <T extends string>(list: { id: T }[], v: unknown, or: T): T => list.find((x) => x.id === v)?.id ?? or;
  const whole = (v: unknown, low: number, high: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), low, high) : or);
  return {
    kind: pick(KINDS, raw.kind, SETUP.kind), sky: pick(SKIES, raw.sky, SETUP.sky), event: null, riders: whole(raw.riders, 1, 12, SETUP.riders),
    laps: whole(raw.laps, 1, 5, SETUP.laps), skill: pick(SKILLS, raw.skill, SETUP.skill), outfit: whole(raw.outfit, 0, OUTFITS.length - 1, SETUP.outfit),
  };
}
export const keepSetup = (s: RaceSetup): void => keep(KEY, s);
export function keep(key: string, value: unknown): void { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is blocked: the choice lasts until the page closes. */ } }

/** The twelve outfits as feathers. */
export function outfitRow(page: Page, label: string, value: number, change: (outfit: number) => void): { set(outfit: number): void } {
  const token = make('span', 'aside token');
  const show = (v: number) => token.replaceChildren(draw('0 0 40 128', feather(OUTFITS[v])), OUTFITS[v].name);
  const row = page.choice({
    label, className: 'outfits', options: OUTFITS.map((o) => draw('0 0 40 128', feather(o))), value, aside: token,
    show: (v) => OUTFITS[v].name, change: (v) => { show(v); change(v); },
  });
  show(value);
  return { set: (v) => { row.set(v); show(v); } };
}
