import type { Stage, Tour } from '../career';
import { OUTFITS } from '../shared/outfits';
import type { RaceSetup } from '../shared/types';
import { clockText, make, ordinal } from './dom';
import { Page } from './menu';
import { describe, GoalLine, KINDS, readSetup, SKIES, star, stars } from './parts';

/** The tour: chapters as lines of events on the left, the chosen event on the right. */
export class TourPage {
  readonly page: Page;
  private chosen: Stage;
  private readonly cells = new Map<Stage, { el: HTMLButtonElement; marks: HTMLElement; terms: HTMLElement }>();
  private readonly total = make('p', 'tour-total');
  private readonly name = make('h3', '');
  private readonly note = make('p', 'tour-note');
  private readonly terms = make('p', 'row-note');
  private readonly goals = make('div', 'brief-goals');
  private readonly best = make('p', 'record');
  private readonly start: HTMLButtonElement;
  private readonly rider: HTMLButtonElement;

  constructor(private readonly career: Tour, begin: (setup: RaceSetup) => void, rider: () => void, back: () => void) {
    const page = (this.page = new Page('tour', 'The tour', back));
    this.chosen = career.next() ?? career.events[0];
    const chart = make('div', 'tour-chart'), side = make('div', 'tour-side', this.name, this.note, this.terms, this.goals, this.best);
    page.body.append(chart, side);
    page.el.querySelector('h2')!.append(this.total);
    const fly = () => { if (career.open(this.chosen)) begin({ ...this.chosen.setup, event: this.chosen.id, outfit: readSetup().outfit }); };
    career.chapters.forEach((chapter, c) => {
      const line = make('div', 'events'), stages = career.events.filter((s) => s.chapter === c);
      chart.append(make('div', 'chapter', make('div', 'chapter-head', make('span', 'chapter-name', chapter.name), make('span', 'chapter-note', chapter.note)), line));
      page.cells(stages.map((stage) => {
        const marks = make('span', 'event-marks'), terms = make('span', 'event-terms');
        const el = make('button', 'event', make('span', 'event-name', stage.name), marks, terms);
        this.cells.set(stage, { el, marks, terms });
        line.append(el);
        return { el, select: () => this.choose(stage), press: fly, selected: () => this.chosen === stage };
      }));
    });
    page.into = side;
    [this.start, this.rider] = page.foot(['Fly this event', fly, 'main'], ['', rider], ['Back', back]);
    page.onShow = (open) => { if (open) this.show(); };
  }

  /** Puts the player on this event when the page opens next. */
  point(stage: Stage | null): Page { if (stage) this.chosen = stage; this.page.aim(this.cells.get(this.chosen)!.el); return this.page; }

  private show(): void {
    const { career } = this, next = career.next();
    this.total.replaceChildren(star('on'), `${career.stars} of ${career.events.length * 3}`);
    this.rider.firstElementChild!.textContent = `Rider: ${OUTFITS[readSetup().outfit].name}`;
    for (const [stage, cell] of this.cells) {
      const open = career.open(stage);
      cell.el.classList.toggle('locked', !open);
      cell.el.classList.toggle('next', stage === next);
      cell.marks.replaceChildren(stars(career.earned(stage.id)));
      cell.terms.replaceChildren(...(open ? [`${KINDS.find((k) => k.id === stage.setup.kind)!.name}, ${SKIES.find((k) => k.id === stage.setup.sky)!.name.toLowerCase()}`] : [star('on'), `Opens at ${stage.needs}`]));
    }
    this.choose(this.chosen);
  }

  private choose(stage: Stage): void {
    const { career } = this, open = career.open(stage), had = career.earned(stage.id), best = career.best(stage.setup), missing = stage.needs - career.stars;
    this.chosen = stage;
    for (const [s, cell] of this.cells) { cell.el.classList.toggle('chosen', s === stage); cell.el.setAttribute('aria-current', String(s === stage)); }
    this.name.textContent = stage.name; this.note.textContent = stage.note; this.terms.textContent = describe(stage.setup);
    this.goals.replaceChildren(...stage.aims.map((g, i) => { const line = new GoalLine(g, had[i]); line.el.dataset.state = had[i] ? 'met' : 'open'; return line.el; }));
    this.best.replaceChildren(...(!open ? [star('on'), `${missing} more ${missing === 1 ? 'star opens' : 'stars open'} this event.`] : !best ? []
      : ['Your best: ', make('b', '', stage.setup.kind === 'knockout' ? `${best.rank}${ordinal(best.rank)} of ${best.riders}` : clockText(best.time))]));
    this.start.hidden = !open;
  }
}
