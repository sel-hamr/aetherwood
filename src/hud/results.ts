import type { Stage, Tour } from '../career';
import type { Outcome, Race, Racer, RaceSetup } from '../shared/types';
import { clockText, draw, make, ordinal } from './dom';
import { Page } from './menu';
import { feather, wing, RIDER } from './ornament';
import { capital, GoalLine, plural, star } from './parts';

const emblem = () => draw('-170 -62 340 124', `<path d="${wing(8, 0, 1, 150, 11)}${wing(-8, 0, -1, 150, 11)}"/><g transform="translate(-32 -34)">${RIDER}</g>`, 'emblem');
const lift = (list: readonly string[]): string => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

interface Go { again(): void; next(stage: Stage): void; tour(): void; setup(trial: boolean): void; photo(): void; title(): void }

/** Place, goals, record and the final order. Riders still in the air are filled in as they arrive. */
export class Results {
  readonly page: Page;
  private readonly place = make('div', 'place');
  private readonly line = make('p', 'lead');
  private readonly record = make('p', 'record');
  private readonly goals = make('div', 'brief-goals');
  private readonly gain = make('p', 'gain');
  private readonly table = make('div', 'board');
  private readonly buttons: { next: HTMLButtonElement; again: HTMLButtonElement; tour: HTMLButtonElement; setup: HTMLButtonElement };
  private stamp = '';
  private told: Outcome | null = null;
  private following: Stage | null = null;
  private setup: RaceSetup | null = null;

  constructor(private readonly career: Tour, go: Go) {
    this.page = new Page('results', '', go.title);
    this.page.body.append(make('div', 'verdict', make('div', 'verdict-place', emblem(), this.place), this.goals), this.line, this.record, this.gain, this.table);
    const [next, again, tour, setup] = this.page.foot(
      ['', () => { if (this.following) go.next(this.following); }], ['Fly again', go.again], ['Tour', go.tour], ['Change setup', () => go.setup(this.setup?.kind === 'trial')], ['Photo', go.photo], ['Title', go.title]);
    this.buttons = { next, again, tour, setup };
  }

  show(race: Race): void {
    const p = race.player, o = this.career.outcome;
    if (!p || !o || !race.setup) return;
    if (o !== this.told) { this.told = o; this.stamp = ''; this.tell(race, p); }
    const stamp = race.racers.reduce((s, r) => `${s}${r.rank}${r.done ? 'x' : r.out ? 'o' : '.'}`, '');
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    if (race.setup.kind === 'trial') this.laps(); else this.order(race, p);
  }

  /** Everything that is settled the moment the player's race ends. */
  private tell(race: Race, p: Racer): void {
    const { career } = this, o = career.outcome!, setup = (this.setup = race.setup!), t = career.tally, stage = career.stage(o.event);
    const winner = race.racers.find((r) => r.rank === 1), trial = setup.kind === 'trial', knockout = setup.kind === 'knockout';
    this.place.classList.toggle('clock', trial);
    this.place.replaceChildren(trial ? clockText(t.time) : make('span', '', String(p.rank), make('sup', '', ordinal(p.rank))));
    const gap = o.previous ? t.time - o.previous.time : 0;
    this.line.textContent = trial ? (!o.previous ? 'Your first time under this sky.' : o.record ? `${(-gap).toFixed(2)} seconds faster than before.` : `${gap.toFixed(2)} seconds off your best.`)
      : knockout ? (p.rank === 1 ? 'You are the last one flying.' : `Out after ${clockText(t.time, 1)}, with ${plural(p.rank - 1, 'rider')} still flying.`)
        : race.racers.length < 2 ? `Best lap ${clockText(p.fastestLap)}.`
          : p.rank === 1 ? 'You lead them all home.' : winner?.done ? `${(p.totalTime - winner.totalTime).toFixed(2)} seconds behind ${winner.name}.` : '';
    this.record.replaceChildren(...(o.record && (o.previous || (!trial && !knockout)) ? [make('b', '', o.previous ? 'New record' : 'First record'), trial || knockout ? '' : ` for this race: ${clockText(t.time)}`]
      : o.previous && !trial && !knockout ? [`Your record: ${clockText(o.previous.time)}`] : []));

    this.goals.hidden = !stage;
    if (stage) {
      const had = career.earned(stage.id);
      this.goals.replaceChildren(make('p', 'brief-name', stage.name), ...stage.aims.map((g, i) => {
        const line = new GoalLine(g, had[i]);
        line.update(t);
        if (o.fresh[i]) { line.el.classList.add('fresh'); line.el.style.setProperty('--turn', String(o.fresh.slice(0, i).filter(Boolean).length)); }
        return line.el;
      }));
    }
    const fresh = o.fresh.filter(Boolean).length, opened = o.opened.map((id) => career.stage(id)!.name);
    this.gain.replaceChildren(...(fresh ? [star('on'), make('span', '', capital(`${plural(fresh, 'new star')}.`))] : []), ...(opened.length ? [`${lift(opened)} ${opened.length > 1 ? 'are' : 'is'} now open.`] : []));

    // The event that follows, if it is open and has a star left; else the one that needs the player most.
    const after = stage ? career.events[career.events.indexOf(stage) + 1] : undefined, wanted = career.next();
    const useful = after && career.open(after) && career.earned(after.id).includes(false);
    this.following = !stage ? null : useful ? after : wanted !== stage ? wanted : null;
    const { next, again, tour, setup: change } = this.buttons;
    next.hidden = !this.following; next.firstElementChild!.textContent = `Next: ${this.following?.name ?? ''}`;
    // A free race leads back to itself; the tour is an offer beside it, with the event that waits there.
    tour.firstElementChild!.textContent = !stage && wanted ? `Tour: ${wanted.name}` : 'Tour';
    change.hidden = !!stage;
    const main = stage && this.following && o.earned.some(Boolean) ? next : again;
    for (const b of [next, again]) b.classList.toggle('main', b === main);
    this.page.aim(main);
  }

  private head(...names: [string, string?][]): void { this.table.replaceChildren(...names.map(([n, c]) => make('span', `head ${c ?? ''}`, n))); }

  private order(race: Race, p: Racer): void {
    const knockout = race.setup!.kind === 'knockout', order = [...race.racers].sort((a, b) => a.rank - b.rank), t = this.career.tally;
    const best = Math.min(...order.filter((r) => r.fastestLap > 0).map((r) => r.fastestLap));
    this.table.className = 'board';
    this.head([''], [''], ['Rider'], [knockout ? 'Flew for' : 'Time', 'time'], ['Best lap', 'time']);
    for (const r of order) {
      const me = r === p ? ' me' : '', at = t.outAt.get(r.id);
      const time = knockout ? (at !== undefined ? clockText(at, 1) : r.rank === 1 && (r.done || t.left < 2) ? 'to the end' : 'still flying') : r.done ? clockText(r.totalTime) : 'still flying';
      this.table.append(make('span', `n${me}`, String(r.rank)), draw('0 0 40 128', feather(r.outfit), `token${me}`), make('span', `name${me}`, r.name), make('span', `time${me}`, time),
        make('span', `time${me}${r.fastestLap === best ? ' best' : ''}`, r.fastestLap > 0 ? clockText(r.fastestLap) : ''));
    }
  }

  /** A trial has no order to show, so it shows where the time went. */
  private laps(): void {
    const { laps, rings, missed, perfect, top } = this.career.tally, best = Math.min(...laps);
    this.table.className = 'board trial';
    this.table.replaceChildren();
    if (laps.length > 1) this.head(['Lap'], ['Time', 'time'], ['Behind the best', 'time']);
    if (laps.length > 1) laps.forEach((s, i) => this.table.append(make('span', '', String(i + 1)), make('span', `time${s === best ? ' best' : ''}`, clockText(s)), make('span', 'time', s === best ? '' : `+${(s - best).toFixed(2)}`)));
    this.table.append(make('p', 'board-note', `${rings} of ${rings + missed} rings, ${perfect} through the centre. Top speed ${Math.round(top * 3.6)} km/h.`));
  }
}
