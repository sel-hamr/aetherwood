import type { Tour } from '../career';
import type { RaceSetup } from '../shared/types';
import { draw, make } from './dom';
import { Page } from './menu';
import { QUILL } from './ornament';
import { describe, GoalLine, readSetup, star } from './parts';

interface Go { begin(setup: RaceSetup): void; tour(): void; race(): void; trial(): void; records(): void; settings(): void; photo(): void }

export function titlePage(career: Tour, go: Go): Page {
  const page = new Page('title', ''), note = make('span', 'go-note');
  page.body.append(make('h1', '', 'Aetherwood'), draw('0 0 620 48', QUILL, 'quill'), make('p', 'lead', 'A sky race through a broken forest'));
  // The first launch goes straight into the first event. Later the tour opens where the player left it.
  const main = page.button('', () => {
    const first = career.events[0];
    if (career.life.races) go.tour(); else go.begin({ ...first.setup, event: first.id, outfit: readSetup().outfit });
  }, 'main', note);
  page.button('Free race', go.race);
  page.button('Time trial', go.trial);
  page.button('Records', go.records);
  page.button('Settings', go.settings);
  page.button('Photo mode', go.photo);
  page.onShow = (open) => {
    if (!open) return;
    const next = career.next(), all = career.events.length * 3, fresh = !career.life.races;
    main.firstElementChild!.textContent = fresh ? 'Take your first flight' : next ? 'Continue the tour' : 'The tour';
    note.replaceChildren(...(fresh ? [describe(career.events[0].setup)] : [star('on'), `${career.stars} of ${all}`, ...(next ? [make('span', 'go-next', `Next: ${next.name}`)] : [])]));
  };
  return page;
}

export function pausePage(career: Tour, go: { resume(): void; restart(): void; settings(): void; photo(): void; leave(): void }): Page {
  const page = new Page('pause', 'Paused', go.resume), what = make('div', 'brief');
  page.body.append(what);
  page.button('Resume', go.resume, 'main');
  page.button('Start again', go.restart);
  page.button('Settings', go.settings);
  page.button('Photo mode', go.photo);
  page.button('Leave the race', go.leave);
  page.onShow = (open) => { if (open) what.replaceChildren(...brief(career)); };
  return page;
}

/** Name, terms and goals of the race that is on. */
export function brief(career: Tour): HTMLElement[] {
  const s = career.tally.setup;
  if (!s) return [];
  const stage = career.stage(s.event), terms = make('p', 'row-note', describe(s));
  if (!stage) return [terms];
  const had = career.earned(stage.id);
  return [make('p', 'brief-name', stage.name), terms, make('div', 'brief-goals', ...stage.aims.map((g, i) => {
    const line = new GoalLine(g, had[i]);
    line.update(career.tally);
    return line.el;
  }))];
}
