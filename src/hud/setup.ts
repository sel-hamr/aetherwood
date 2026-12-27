import type { Tour } from '../career';
import { OUTFITS } from '../shared/outfits';
import type { Game, HudActions, RaceSetup } from '../shared/types';
import { clockText, draw, make, ordinal } from './dom';
import { Page } from './menu';
import { RIDER } from './ornament';
import { COUNT_WORD, keepSetup, KINDS, outfitRow, readSetup, SKIES, SKILLS, word } from './parts';

/** The figure stands beside the page; a narrow window has no room for it. */
const beside = (actions: HudActions) => (outfit: number | null) => actions.preview(innerWidth > innerHeight * 1.25 ? outfit : null);

/** Free race and time trial: the same page, with the rows that the kind needs. */
export class SetupPage {
  readonly page: Page;
  private readonly s = readSetup();
  private trialOnly = false;
  private readonly title: HTMLElement;
  private readonly sync: () => void;

  constructor(game: Game, actions: HudActions, career: Tour, begin: (setup: RaceSetup) => void, back: () => void) {
    const preview = beside(actions), s = this.s, page = (this.page = new Page('setup', 'Free race', back));
    this.title = page.el.querySelector('h2')!;
    // A trial always has one rider. The number for the other kinds is kept for later.
    const current = (): RaceSetup => (this.trialOnly || s.kind === 'trial' ? { ...s, kind: 'trial', riders: 1 } : { ...s, riders: s.kind === 'knockout' ? Math.max(2, s.riders) : s.riders });
    const pair = () => { const el = make('div', 'pair'); page.body.append(el); return el; };
    const kindNote = make('p', 'row-note'), skyNote = make('p', 'row-note'), distance = make('p', 'row-note'), skillNote = make('p', 'row-note');
    const number = make('span', 'aside big'), against = make('p', 'row-note'), record = make('p', 'record'), marks = OUTFITS.map(() => draw('0 0 64 40', RIDER, 'glider'));

    const show = () => {
      const c = current(), trial = c.kind === 'trial', best = career.best(c);
      kind.el.hidden = this.trialOnly; riders.el.hidden = skill.el.hidden = trial;
      kindNote.textContent = KINDS.find((k) => k.id === c.kind)!.note;
      skyNote.textContent = SKIES.find((k) => k.id === c.sky)!.note;
      skillNote.textContent = SKILLS.find((k) => k.id === c.skill)!.note;
      distance.textContent = c.kind === 'knockout' ? 'More laps leave more time between two cuts.' : `${((game.course.length * c.laps) / 1000).toFixed(1)} km through five regions.`;
      number.textContent = String(c.riders);
      against.textContent = c.riders === 1 ? 'You alone. Add rivals for a real race.' : `You and ${COUNT_WORD[c.riders - 1]} ${c.riders === 2 ? 'rival' : 'rivals'}.`;
      // Each mark carries the light of the rider who will stand on that place of the grid.
      marks.forEach((r, i) => { r.style.color = OUTFITS[(c.outfit + i) % OUTFITS.length].glow; });
      record.replaceChildren(...(!best ? [trial ? 'No time under this sky yet.' : 'No record for this race yet.']
        : c.kind === 'knockout' ? ['Your best: ', make('b', '', `${best.rank}${ordinal(best.rank)} of ${best.riders}`)]
          : ['Your best: ', make('b', '', clockText(best.time)), ...(c.laps > 1 && best.lap ? [', best lap ', make('b', '', clockText(best.lap))] : [])]));
    };
    const change = () => { keepSetup(s); show(); };

    page.into = pair();
    const kind = page.choice({ label: 'Kind', options: KINDS.map((k) => word(k.name)), value: KINDS.findIndex((k) => k.id === s.kind), note: kindNote, change: (v) => { s.kind = KINDS[v].id; change(); } });
    const sky = page.choice({ label: 'Sky', options: SKIES.map((k) => word(k.name)), value: SKIES.findIndex((k) => k.id === s.sky), note: skyNote, change: (v) => { s.sky = SKIES[v].id; change(); } });
    page.into = page.body;
    const riders = page.choice({ label: 'Riders', className: 'riders', options: marks, value: s.riders - 1, aside: number, note: against, change: (v) => { s.riders = v + 1; if (s.kind === 'knockout' && s.riders < 2) { s.riders = 2; riders.set(1); } change(); }, show: (v) => String(v + 1) });
    page.into = pair();
    const laps = page.choice({ label: 'Laps', options: ['1', '2', '3', '4', '5'].map(word), value: s.laps - 1, note: distance, change: (v) => { s.laps = v + 1; change(); } });
    const skill = page.choice({ label: 'Rivals', options: SKILLS.map((k) => word(k.name)), value: SKILLS.findIndex((k) => k.id === s.skill), note: skillNote, change: (v) => { s.skill = SKILLS[v].id; change(); } });
    page.into = page.body;
    const outfit = outfitRow(page, 'You fly as', s.outfit, (v) => { s.outfit = v; change(); preview(v); });
    page.body.append(record);
    const [start] = page.foot(['Start', () => begin(current()), 'main'], ['Back', back]);

    this.sync = () => {
      // Another page may have changed the outfit or the last race.
      Object.assign(s, readSetup());
      kind.set(KINDS.findIndex((k) => k.id === s.kind)); sky.set(SKIES.findIndex((k) => k.id === s.sky)); riders.set(s.riders - 1);
      laps.set(s.laps - 1); skill.set(SKILLS.findIndex((k) => k.id === s.skill)); outfit.set(s.outfit);
      show();
      page.aim(start);
    };
    page.onShow = (open) => { if (open) this.sync(); preview(open ? s.outfit : null); };
  }

  /** What the page is for, before it opens. */
  prepare(trial: boolean): Page {
    this.trialOnly = trial;
    this.title.textContent = trial ? 'Time trial' : 'Free race';
    return this.page;
  }
}

/** The outfit on its own, reached from the tour. */
export function riderPage(actions: HudActions, back: () => void): Page {
  const page = new Page('setup rider', 'Your rider', back), s = readSetup(), preview = beside(actions);
  const row = outfitRow(page, 'You fly as', s.outfit, (v) => { keepSetup({ ...readSetup(), outfit: v }); s.outfit = v; preview(v); });
  page.body.append(make('p', 'row-note', 'All twelve are free to choose. They differ in looks only.'));
  page.foot(['Done', back, 'main']);
  page.onShow = (open) => { if (open) { s.outfit = readSetup().outfit; row.set(s.outfit); } preview(open ? s.outfit : null); };
  return page;
}
