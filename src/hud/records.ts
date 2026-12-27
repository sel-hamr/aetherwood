import type { Tour } from '../career';
import type { RaceKind } from '../shared/types';
import { clockText, make, ordinal } from './dom';
import { Page } from './menu';
import { SKIES } from './parts';

const long = (seconds: number): string => { const m = Math.floor(seconds / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

export function recordsPage(career: Tour, back: () => void): Page {
  const page = new Page('records', 'Records', back);
  /** Laps down, skies across. */
  const table = (kind: RaceKind) => {
    const grid = make('div', 'marks');
    return { name: { race: 'Races', trial: 'Time trials', knockout: 'Knockouts' }[kind], build: () => page.into.append(grid), show: () => {
      grid.replaceChildren(make('span', 'head', ''), ...SKIES.map((s) => make('span', 'head', s.name)));
      for (let laps = 1; laps <= 5; laps++) {
        grid.append(make('span', '', laps === 1 ? '1 lap' : `${laps} laps`));
        for (const sky of SKIES) {
          const b = career.best({ kind, laps, sky: sky.id });
          grid.append(!b ? make('span', 'mark-none', 'Not flown') : kind === 'knockout'
            ? make('span', 'mark-time', `${b.rank}${ordinal(b.rank)}`, make('small', '', `of ${b.riders}`))
            : make('span', 'mark-time', clockText(b.time), ...(laps > 1 && b.lap ? [make('small', '', `lap ${clockText(b.lap)}`)] : [])));
        }
      }
    } };
  };
  const life = make('div', 'life');
  const lifetime = { name: 'Lifetime', build: () => page.into.append(life), show: () => {
    const l = career.life, all = (n: number) => Math.round(n).toLocaleString('en-GB');
    const facts: [string, string][] = [
      [all(l.races), 'races finished'], [all(l.wins), l.wins === 1 ? 'win' : 'wins'], [all(l.podiums), 'times in the top three'],
      [`${(l.metres / 1000).toFixed(1)} km`, 'flown'], [long(l.seconds), 'in the air'], [`${all(l.top * 3.6)} km/h`, 'top speed'],
      [all(l.rings), 'rings'], [all(l.perfect), 'ring centres'], [all(l.streak), 'centres in a row, at best'],
      [all(l.orbs), l.orbs === 1 ? 'orb' : 'orbs'], [all(l.abilities), l.abilities === 1 ? 'ability used' : 'abilities used'], [all(l.haul), 'rivals caught at once, at best'],
      [all(l.strikes), 'rivals struck'], [all(l.calls), 'close calls'], [all(l.crashes), l.crashes === 1 ? 'crash' : 'crashes'],
    ];
    life.replaceChildren(...facts.map(([n, what]) => make('div', 'fact', make('b', '', n), make('span', '', what))));
  } };
  const refresh = page.tabs('Show', [table('race'), table('trial'), table('knockout'), lifetime]);
  page.foot(['Back', back, 'main']);
  page.onShow = (open) => { if (open) refresh(); };
  return page;
}
