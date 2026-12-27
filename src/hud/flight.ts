import { Vector3 } from 'three';
import type { Tour } from '../career';
import { ABILITIES } from '../shared/abilities';
import type { AbilityKind, Game, PowerKind, Race, Racer } from '../shared/types';
import type { Frame } from '../shared/course';
import { impact } from '../render/stage';
import { AbilityBar } from './abilities';
import { Chart } from './chart';
import { cap, caps, device } from './controls';
import { clamp, clockText, draw, Flag, make, ordinal, restart, Slot } from './dom';
import { Hints } from './hints';
import { ABILITY_ICON, blade, POWER_ICON, QUILL, shardRing } from './ornament';
import { GoalLine, plural } from './parts';

const FEATHERS = 20, ROWS = 8, TOP = 3, CUE_CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
const FLARE_AT = Array.from({ length: 41 }, (_, i) => `Flare ${i * 10} m`);
const ABILITY_NAME = Object.fromEntries(ABILITIES.map((a) => [a.kind, a.name])) as Record<AbilityKind, string>;
const KINDS: PowerKind[] = ['gust', 'ward', 'flare'];
/** Metres from a rival who calls the bolt within which the player is told. A little more than the bolt reaches. */
const BOLT_NEAR = 110;
const POWER_NAME: Record<PowerKind, string> = { gust: 'Gust', ward: 'Ward', flare: 'Flare' };

/** Everything on screen while racing. Text changes at 8 Hz at most; positions move by transform only. */
export class Flight {
  readonly el = make('div', 'flight');
  readonly hints: Hints;
  readonly abilities = new AbilityBar();

  private readonly chart: Chart;
  private readonly rank = new Slot('rank-number');
  private readonly suffix = new Slot('rank-suffix', 'div');
  private readonly field = new Slot('rank-field', 'div');
  private readonly lap = new Slot('lap', 'div');
  private readonly time = new Slot('time', 'div');
  private readonly best = new Slot('best', 'div');
  private readonly speed = new Slot('speed-number', 'div');
  private readonly state = new Slot('state', 'div');
  private readonly powerName = new Slot('power-name', 'div');
  private readonly distance = new Slot('cue-distance', 'div');
  private readonly ghost = new Slot('ghost', 'div');
  private readonly split = new Slot('split', 'div');
  private readonly cutTime = new Slot('cut-time', 'div');
  private readonly cutText = new Slot('cut-text', 'div');
  private readonly shift = new Slot('shift-number');
  private readonly threatText = new Slot('threat-text', 'div');
  private readonly heraldText = new Slot('herald-text', 'div');
  private readonly count = new Slot('count-number', 'div');
  private readonly rankBox = make('div', 'rank');
  private readonly gauge = make('div', 'gauge');
  private readonly power = make('div', 'power');
  private readonly powerKey = make('span', 'power-key');
  private readonly heraldBox = make('div', 'herald');
  private readonly shiftBox = make('div', 'shift', draw('-10 -10 20 20', `<path d="${blade(-8, 5, 1, -7, 0, 2.4)}${blade(8, 5, -1, -7, 0, 2.4)}"/>`), this.shift.el);
  private readonly cutBox = make('div', 'cut');
  private readonly goalBox = make('div', 'goals');
  private readonly threat = make('div', 'threat');
  private readonly threatHand: SVGSVGElement;
  private readonly threatKeys = make('span', 'threat-keys');
  private readonly countBox = make('div', 'count');
  private readonly wrong = make('div', 'wrong', 'Wrong way');
  /** Dark air behind each group of the HUD while the picture is white with snow. */
  private readonly shade = make('div', 'dim');
  private readonly bruise = make('div', 'bruise');
  private readonly alarm = make('div', 'alarm');
  private readonly cue = make('div', 'cue');
  private readonly corners: HTMLElement[] = [];
  private readonly arrow: SVGSVGElement;
  private readonly barbs: SVGPathElement[];
  private readonly arc: SVGCircleElement;
  private readonly rows = Array.from({ length: ROWS }, () => {
    const el = make('div', 'rider-row'), rank = new Slot('n'), name = new Slot('name'), gap = new Slot('gap'), mark = make('i', 'mark');
    el.append(rank.el, mark, name.el, gap.el);
    return { el, rank, name, gap, mark, me: new Flag(el, 'me'), iced: new Flag(el, 'iced'), jolted: new Flag(el, 'jolted'), off: new Flag(el, 'off'), gapAbove: new Flag(el, 'break'), out: new Flag(el, 'out'), risk: new Flag(el, 'risk'), id: -1, tenths: NaN };
  });
  private readonly notes = Array.from({ length: 3 }, () => {
    const el = make('div', 'note'), text = new Slot('note-text'), icon = draw('-22 -22 44 44', '<path/>', 'note-icon');
    el.append(icon, text.el);
    return { el, text, path: icon.firstElementChild!, kind: null as AbilityKind | null };
  });
  private readonly ice = make('div', 'ice');
  private readonly iceKeys = make('span', 'ice-keys');
  private readonly iceLeft = make('i', 'fill');
  private readonly icons: Record<PowerKind, SVGSVGElement>;
  private readonly flags: Record<'boost' | 'draft' | 'empty' | 'power' | 'wrong' | 'cue' | 'away' | 'solo' | 'cut' | 'risk' | 'close' | 'last' | 'threat' | 'roll' | 'surge' | 'frozen' | 'orbs' | 'snow', Flag>;

  private player: Racer | null = null;
  private goals: GoalLine[] = [];
  private width = innerWidth;
  private height = innerHeight;
  private lit = -1;
  private arcAt = -1;
  private slowAt = 0;
  private turn = 0;
  private backwards = 0;
  private lastRegion = '';
  private lastPower: PowerKind | null = null;
  private lastLap = 0;
  private bestLap = 0;
  private ended = false;
  private shifted = 0;
  private shiftUntil = 0;
  private metres = -1;
  private padLabels: boolean | null = null;
  private glow = '';
  private noteAt = 0;
  private readonly at = new Vector3();
  private readonly there = new Vector3();
  private readonly frame: Frame;
  private order: Racer[] = [];
  /** The longest time in this ice, to show how much is left of it. */
  private iceWhole = 0;
  private iceAt = -1;
  /** Rivals caught by the player's last bolt and blizzard. One line each, written when the list has grown. */
  private readonly haul = { thunder: { names: [] as string[], told: 0 }, frost: { names: [] as string[], told: 0 } };

  constructor(private readonly game: Game, private readonly career: Tour) {
    this.chart = new Chart(game);
    this.hints = new Hints(game);
    this.frame = game.course.frame(0);

    this.rankBox.append(this.rank.el, make('div', 'rank-side', this.suffix.el, this.field.el), this.shiftBox);
    const standings = make('div', 'standings', ...this.rows.map((r) => r.el));
    const left = make('div', 'corner north west', this.rankBox, this.lap.el, standings);
    const right = make('div', 'corner north east', this.time.el, this.best.el, this.ghost.el, this.goalBox);

    let fan = '';
    for (let i = 0; i < FEATHERS; i++) {
      const t = i / (FEATHERS - 1), a = (-196 + 164 * t) * (Math.PI / 180), length = 20 + 62 * Math.sin(Math.PI * (0.12 + 0.55 * t)) ** 1.5;
      const tip = a + 0.17, r0 = 88, r1 = r0 + length;
      fan += `<path d="${blade(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(tip) * r1, Math.sin(tip) * r1, -length * 0.07, 6.2)}"/>`;
    }
    const wing = draw('-176 -176 330 262', `<g class="shade">${fan}</g><g class="barbs">${fan}</g>`
      + '<circle class="rail" r="79" pathLength="360" transform="rotate(164)"/><circle class="arc" r="79" pathLength="360" transform="rotate(164)"/>', 'wing');
    this.barbs = [...wing.querySelectorAll<SVGPathElement>('.barbs path')];
    this.arc = wing.querySelector<SVGCircleElement>('.arc')!;
    this.icons = { gust: draw('-22 -22 44 44', POWER_ICON.gust), ward: draw('-22 -22 44 44', POWER_ICON.ward), flare: draw('-22 -22 44 44', POWER_ICON.flare) };
    this.power.append(draw('-50 -50 100 100', `<circle class="well" r="31"/><path d="${shardRing(38, 24, 13, 1.3)}"/>`, 'halo'), ...Object.values(this.icons), make('div', 'power-label', this.powerName.el, this.powerKey));
    this.gauge.append(wing, make('div', 'speed', this.speed.el, make('div', 'unit', 'km/h')), this.state.el, this.power);

    for (const [x, y] of CUE_CORNERS) {
      const c = draw('-14 -14 28 28', `<g transform="scale(${-x} ${-y})"><path d="${blade(-10, -10, 13, -7, -1.5, 3)}${blade(-10, -10, -7, 13, 1.5, 3)}"/></g>`);
      const holder = make('div', 'cue-corner', c);
      this.corners.push(holder);
      this.cue.append(holder);
    }
    this.arrow = draw('-20 -20 40 40', `<path d="${blade(-14, 0, 17, 0, 0, 3)}${blade(-9, -13, 17, 0, -4, 3)}${blade(-9, 13, 17, 0, 4, 3)}"/>`, 'cue-arrow');
    this.cue.append(this.arrow, this.distance.el);

    this.heraldBox.append(this.heraldText.el, draw('0 0 620 48', QUILL, 'quill'));
    this.cutBox.append(this.cutText.el, this.cutTime.el);
    // The hand points from the rider to the flare, seen from above: down means behind.
    this.threatHand = draw('-100 -100 200 200', `<g transform="translate(82 0)"><path class="threat-arc" d="${blade(-4, -44, -4, 44, -13, 3.4)}"/><g transform="scale(.95)">${POWER_ICON.flare}</g></g>`, 'threat-hand');
    this.threat.append(this.threatHand);
    this.ice.append(this.iceKeys, make('div', 'ice-body', 'Turn left and right to break the ice', make('div', 'bar', this.iceLeft)));
    this.countBox.append(draw('-100 -100 200 200', `<path d="${shardRing(74, 36, 26, 1.7)}"/>`, 'count-ring'), this.count.el);
    this.el.append(this.shade, this.bruise, this.alarm, this.cue, this.threat, make('div', 'threat-label', this.threatText.el, this.threatKeys), left, right, make('div', 'corner south west', this.chart.el), make('div', 'corner south east', this.gauge),
      this.cutBox, this.heraldBox, this.split.el, make('div', 'notes', ...this.notes.map((n) => n.el)), this.abilities.el, this.hints.el, this.ice, this.wrong, this.countBox);
    this.flags = {
      boost: new Flag(this.gauge, 'boosting'), draft: new Flag(this.gauge, 'draft'), power: new Flag(this.power, 'held'), wrong: new Flag(this.wrong, 'on'),
      cue: new Flag(this.cue, 'on'), away: new Flag(this.cue, 'away'), solo: new Flag(this.el, 'solo'),
      empty: new Flag(this.gauge, 'empty'), cut: new Flag(this.cutBox, 'on'), risk: new Flag(this.cutBox, 'risk'), close: new Flag(this.cutBox, 'close'), last: new Flag(this.lap.el, 'last'),
      threat: new Flag(this.el, 'hunted'), roll: new Flag(this.el, 'roll'),
      surge: new Flag(this.gauge, 'surging'), frozen: new Flag(this.el, 'frozen'), orbs: new Flag(this.el, 'no-orbs'), snow: new Flag(this.el, 'snow'),
    };
    this.listen();
  }

  private listen(): void {
    const s = this.game.signals, name = (id: number) => this.order.find((r) => r.id === id)?.name ?? 'a rival';
    const mine = (id: number) => this.order.some((r) => r.id === id && r.human);
    // Flying the wrong way has its own large sign.
    s.on('notice', ({ text }) => { if (text !== 'Wrong way') this.note(text); });
    s.on('count', ({ left }) => { if (left > 0) this.tally(String(left)); });
    s.on('go', () => this.tally('Fly', true));
    // The career counts first, so its row already holds this ring.
    s.on('ring', ({ racer, perfect }) => {
      if (!perfect || !mine(racer)) return;
      const row = this.career.tally.streak;
      this.note(row > 1 ? `Perfect × ${row}` : 'Perfect ring', row > 2 ? 'streak' : 'gold', 'ring');
    });
    s.on('lap', ({ racer, lap, time }) => {
      const setup = this.career.tally.setup;
      if (!mine(racer) || !setup || (setup.kind !== 'knockout' && lap >= setup.laps)) return;
      const gap = this.bestLap ? time - this.bestLap : 0;
      this.note(`Lap ${clockText(time)}${gap ? `, ${Math.abs(gap).toFixed(2)} ${gap < 0 ? 'faster' : 'slower'}` : ''}`, gap < 0 ? 'gold' : '');
      this.bestLap = this.bestLap ? Math.min(this.bestLap, time) : time;
    });
    s.on('split', ({ gap }) => {
      const text = `${Math.abs(gap).toFixed(2)} ${gap > 0 ? 'behind' : 'ahead'}`, side = gap > 0 ? 'behind' : 'ahead';
      this.split.set(text); this.split.el.dataset.side = side; restart(this.split.el, 'on');
      this.ghost.set(`Ghost: ${text}`); this.ghost.el.dataset.side = side;
    });
    s.on('knockout', ({ racer, left }) => { if (!mine(racer)) this.note(`${name(racer)} is out, ${plural(left, 'rider')} left`, '', 'out'); });
    s.on('nearMiss', ({ racer }) => { if (mine(racer)) this.note('Close call'); });
    s.on('hit', ({ racer, by }) => {
      if (mine(racer)) { this.note(`Struck by ${name(by)}`, 'red'); restart(this.bruise, 'on'); } else if (mine(by)) this.note(`You struck ${name(racer)}`, 'gold');
    });
    s.on('collect', ({ racer, kind, full }) => {
      if (!mine(racer)) return;
      if (full) this.abilities.overflow(kind);
      this.note(full ? `${ABILITY_NAME[kind]} is full, so your feathers fill` : `${ABILITY_NAME[kind]} is ready`, '', 'orb', kind);
    });
    s.on('ability', ({ racer, kind }) => {
      if (mine(racer)) { this.abilities.used(kind); if (kind === 'thunder' || kind === 'frost') { this.haul[kind].names.length = 0; this.haul[kind].told = 0; } return; }
      const p = this.player, by = this.order.find((r) => r.id === racer);
      if (kind === 'thunder' && p && by && !p.done && !p.out && p.position.distanceTo(by.position) < BOLT_NEAR) this.note(`${by.name} calls Skyfall`, 'warn', 'omen', kind);
    });
    s.on('blizzard', ({ racer }) => {
      const p = this.player;
      if (!p || mine(racer) || p.done || p.out) return;
      this.note(p.power === 'ward' && p.warded <= 0 ? `Whiteout is coming: ward yourself with ${cap('F', 'X')}` : `${name(racer)} calls Whiteout`, 'warn', 'omen', 'frost');
    });
    s.on('afflict', ({ racer, by, kind }) => {
      if (mine(racer)) {
        this.note(kind === 'frost' ? `Frozen by ${name(by)}` : `${name(by)} struck you with Skyfall`, 'warn', 'omen', kind);
        if (kind === 'thunder') { this.el.style.setProperty('--shake', String(this.game.options.shake)); restart(this.el, 'shocked'); }
      } else if (mine(by)) this.haul[kind].names.push(name(racer));
    });
    s.on('crash', ({ racer, force }) => { if (force > 5 && mine(racer)) restart(this.bruise, 'on'); });
    s.on('rank', ({ racer, from, to }) => {
      if (!mine(racer)) return;
      const now = performance.now();
      this.shifted = (now < this.shiftUntil ? this.shifted : 0) + from - to; this.shiftUntil = now + 2400;
      this.shift.set(Math.abs(this.shifted));
      this.shiftBox.classList.toggle('lost', this.shifted < 0); this.shiftBox.classList.toggle('on', this.shifted !== 0);
      this.rankBox.classList.toggle('lost', to > from); restart(this.rankBox, 'moved');
    });
  }

  /** A short line under the top of the screen. Notes with the same key replace each other. */
  private note(text: string, tone = '', key = text, kind: AbilityKind | null = null): void {
    let slot = this.notes.find((n) => n.el.dataset.key === key);
    if (!slot) { this.noteAt = (this.noteAt + 1) % this.notes.length; slot = this.notes[this.noteAt]; }
    slot.el.dataset.key = key;
    slot.text.set(text);
    if (kind !== slot.kind) { slot.kind = kind; slot.el.dataset.kind = kind ?? ''; if (kind) slot.path.setAttribute('d', ABILITY_ICON[kind]); }
    slot.el.dataset.tone = tone;
    const grows = slot.el.classList.contains('on') && slot.el === slot.el.parentElement?.lastElementChild;
    if (!grows) slot.el.parentElement?.append(slot.el);
    // A line that only changes its words stays in place instead of jumping in again.
    restart(slot.el, 'on', grows && kind ? 180 : 0);
  }

  /** The large line for what changes the race: a new region, the last lap, the finish. */
  private herald(text: string, tone = ''): void { this.heraldText.set(text); this.heraldBox.dataset.tone = tone; restart(this.heraldBox, 'on'); }

  private tally(text: string, last = false): void {
    this.count.set(text);
    this.countBox.classList.toggle('last', last);
    restart(this.countBox, 'on');
  }

  /**
   * The browser compiles its own shaders the first time it paints a new kind of shape, which stops the picture for 100 to 250 ms.
   * So every state a race can bring is painted once, too faint to see, while the loading page is up.
   */
  async rehearse(): Promise<void> {
    const dials = [...this.el.querySelectorAll('.dial')], words = [...this.el.querySelectorAll('.dial-word')], notes = this.notes.map((n) => n.el);
    const scenes: [Element[], string[]][][] = [
      [[dials, ['ready', 'got']], [notes, ['on']]],
      [[[this.gauge], ['surging']], [dials, ['live', 'spent']]],
      [[[this.el], ['snow']], [dials, ['refused']], [words, ['on']]],
      [[[this.el], ['snow', 'frozen']], [dials, ['ready']]],
      [[[this.el], ['frozen', 'shocked']]],
      [[[this.gauge], ['boosting']], [[this.shiftBox, this.heraldBox, this.hints.el, this.cue], ['on']], [[this.rankBox], ['moved']], [[this.power], ['held']]],
      [[[this.gauge], ['draft', 'empty']], [[this.shiftBox], ['on', 'lost']], [[this.rankBox], ['moved', 'lost']], [[this.el], ['hunted']], [[this.split.el, this.countBox, this.cutBox, this.wrong], ['on']]],
    ];
    notes.forEach((n, i) => { n.dataset.kind = ABILITIES[i].kind; this.notes[i].text.set(ABILITIES[i].name); this.notes[i].path.setAttribute('d', ABILITY_ICON[ABILITIES[i].kind]); });
    this.shift.set(1); this.heraldText.set('Fly'); this.count.set('3');
    this.el.classList.add('rehearsal'); this.el.hidden = false;
    for (const scene of scenes) {
      for (const [els, names] of scene) for (const el of els) el.classList.add(...names);
      await new Promise((done) => setTimeout(done, 180));
      for (const [els, names] of scene) for (const el of els) el.classList.remove(...names);
    }
    notes.forEach((n, i) => { n.dataset.kind = ''; this.notes[i].kind = null; this.notes[i].text.set(''); });
    this.shift.set(''); this.heraldText.set(''); this.count.set('');
    this.el.hidden = true; this.el.classList.remove('rehearsal');
  }

  /** Clears what a previous race left behind. */
  reset(race: Race): void {
    this.order = [...race.racers]; this.player = race.player;
    this.abilities.reset(race.player); this.flags.orbs.set(race.setup?.kind === 'trial');
    for (const h of [this.haul.thunder, this.haul.frost]) { h.names.length = 0; h.told = 0; }
    this.lastRegion = ''; this.lastPower = null; this.lastLap = 1; this.bestLap = this.backwards = this.shifted = this.shiftUntil = 0; this.ended = false; this.slowAt = this.turn = 0; this.lit = this.arcAt = -1;
    for (const el of [this.countBox, this.heraldBox, this.bruise, this.rankBox, this.shiftBox, this.split.el, ...this.notes.map((n) => n.el)]) el.classList.remove('on', 'moved');
    restart(this.bruise, 'warm'); restart(this.alarm, 'warm'); restart(this.shade, 'warm');
    this.flags.solo.set(race.racers.length < 2);
    this.ghost.set(''); this.hints.reset();
    const stage = this.career.stage(race.setup?.event ?? null), had = stage ? this.career.earned(stage.id) : [];
    this.goals = stage ? stage.aims.map((g, i) => new GoalLine(g, had[i])) : [];
    this.goalBox.replaceChildren(...this.goals.map((g) => g.el));
    const best = race.setup && race.setup.kind !== 'knockout' ? this.career.best(race.setup) : null;
    this.best.set(best ? `Record ${clockText(best.time)}` : '');
    if (race.player && race.player.outfit.glow !== this.glow) { this.glow = race.player.outfit.glow; this.el.style.setProperty('--glow', this.glow); }
  }

  resize(): void { this.width = innerWidth; this.height = innerHeight; this.chart.resize(); }

  update(race: Race, now: number, racing: boolean): void {
    const p = race.player;
    if (!p) return;
    this.point(p, racing);
    this.warn(race, p, racing);

    const lit = Math.round(p.charge * FEATHERS * 2) / 2;
    if (lit !== this.lit) {
      this.lit = lit;
      for (let i = 0; i < FEATHERS; i++) this.barbs[i].setAttribute('class', i + 1 <= lit ? 'full' : i < lit ? 'half' : '');
    }
    this.abilities.update(p, now);
    this.flags.frozen.set(racing && p.frozen > 0 && !p.done && !p.out);
    this.flags.surge.set(p.surged > 0);
    this.flags.snow.set(Math.max(impact.frost, impact.ice) > 0.12);
    this.flags.boost.set(p.boosting && p.surged <= 0);
    this.flags.draft.set(p.slipstream && !p.boosting);
    if (p.power !== this.lastPower || this.padLabels !== device.pad) {
      this.lastPower = p.power; this.padLabels = device.pad;
      this.flags.power.set(p.power !== null);
      for (const kind of KINDS) this.icons[kind].classList.toggle('on', kind === p.power);
      if (p.power) this.powerName.set(POWER_NAME[p.power]);
      this.powerKey.replaceChildren(caps(cap('F', 'X')));
      this.iceKeys.replaceChildren(caps(...(device.pad ? ['Left stick'] : ['A', 'D'])));
      this.threatKeys.replaceChildren(caps(...(device.pad ? ['LB', 'RB'] : ['Q', 'E'])));
    }
    if (this.shiftUntil && now > this.shiftUntil) { this.shiftUntil = 0; this.shiftBox.classList.remove('on'); }
    if (now < this.slowAt) return;
    this.slowAt = now + 110;
    this.slow(race, p, racing);
  }

  /** Marks the next ring in the world, or points to it when it is out of view. */
  private point(p: Racer, racing: boolean): void {
    const { course, camera } = this.game, ring = course.rings[p.nextRing % course.rings.length];
    const distance = ring.position.distanceTo(p.position), show = racing && !p.done && distance > 42;
    this.flags.cue.set(show);
    if (!show) return;
    camera.updateMatrixWorld();
    const w = this.width, h = this.height, v = this.at.copy(ring.position).applyMatrix4(camera.matrixWorldInverse), ahead = -v.z;
    const scale = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
    let x = (v.x / Math.max(1, ahead)) * scale, y = (-v.y / Math.max(1, ahead)) * scale;
    const away = ahead < 1 || Math.abs(x) > w * 0.47 || Math.abs(y) > h * 0.45;
    this.flags.away.set(away);
    if (away) {
      const a = Math.atan2(-v.y, v.x);
      x = Math.cos(a) * Math.min(w * 0.32, h * 0.6); y = Math.sin(a) * h * 0.2;
      this.distance.el.style.transform = 'translate(-50%,2.2em)';
      this.arrow.style.transform = `rotate(${a.toFixed(2)}rad)`;
    } else {
      const half = clamp((ring.radius / ahead) * scale * 0.92, 17, h * 0.42);
      for (let i = 0; i < 4; i++) this.corners[i].style.transform = `translate(${(CUE_CORNERS[i][0] * half).toFixed(1)}px,${(CUE_CORNERS[i][1] * half).toFixed(1)}px)`;
      this.distance.el.style.transform = `translate(-50%,${(-half * 1.2).toFixed(0)}px) translateY(-100%)`;
    }
    this.cue.style.transform = `translate(${(w / 2 + x).toFixed(1)}px,${(h / 2 + y).toFixed(1)}px)`;
    const metres = Math.round(distance / 10) * 10;
    if (metres !== this.metres) { this.metres = metres; this.distance.set(`${metres} m`); }
  }

  /** A flare is on its way: where from, how far, and when to roll. */
  private warn(race: Race, p: Racer, racing: boolean): void {
    const t = racing && !p.done && !p.out ? race.threat : null;
    this.flags.threat.set(t !== null);
    if (!t) return;
    const v = this.at.copy(t.at).applyMatrix4(this.game.camera.matrixWorldInverse), q = this.there.copy(p.position).applyMatrix4(this.game.camera.matrixWorldInverse);
    this.threatHand.style.transform = `rotate(${Math.atan2(v.z - q.z, v.x - q.x).toFixed(2)}rad)`;
    // A roll shakes a flare off within 40 m; at its closing speed the player needs the word a little earlier.
    const close = t.distance < 55, metres = Math.round(t.distance / 10) * 10;
    this.flags.roll.set(close);
    this.threatText.set(close ? 'Roll now' : FLARE_AT[clamp(metres / 10, 0, FLARE_AT.length - 1)]);
  }

  private slow(race: Race, p: Racer, racing: boolean): void {
    const { course } = this.game, laps = race.setup?.laps ?? 1, mps = p.velocity.length();
    // A knockout goes on until one is left, so its laps have no end to show.
    const knockout = race.setup?.kind === 'knockout', left = this.career.tally.left, lap = knockout ? p.lap : clamp(p.lap, 1, laps), final = !knockout && laps > 1 && lap === laps;
    this.rank.set(p.rank); this.suffix.set(ordinal(p.rank)); this.field.set(`of ${knockout && !p.out ? left : race.racers.length}`);
    this.lap.set(final ? 'Final lap' : knockout ? `Lap ${lap}` : `Lap ${lap} of ${laps}`);
    this.flags.last.set(final);
    this.time.set(clockText(p.done ? p.totalTime : race.elapsed, 1));
    this.speed.set(Math.round(mps * 3.6));
    // On the grid the arc shows how long boost has been held.
    const waiting = this.game.mode === 'countdown';
    this.state.set(waiting ? (p.rev > 0 ? 'Holding boost' : '') : p.frozen > 0 ? 'Frozen' : p.surged > 0 ? 'Surge' : p.warded > 0 ? `Ward ${Math.ceil(p.warded)}` : p.boosting ? 'Boost' : p.slipstream ? 'Slipstream' : p.charge < 0.12 ? 'Feathers empty' : '');
    this.flags.empty.set(!waiting && p.charge < 0.12 && !p.boosting);
    const arc = Math.round((waiting ? p.rev : clamp(mps / 125, 0, 1)) * 82) * 2;
    if (arc !== this.arcAt) { this.arcAt = arc; this.arc.style.strokeDasharray = `${arc} 360`; }
    if (lap !== this.lastLap) {
      this.lastLap = lap;
      if (final) { this.herald('Final lap', 'gold'); this.lastRegion = course.regionAt(Math.max(0, p.travelled)).name; }
    }
    if ((p.done || p.out) && !this.ended) {
      this.ended = true;
      const trial = race.setup?.kind === 'trial', record = this.career.outcome?.record;
      this.herald(p.out ? 'You are out' : trial ? (record ? 'New best time' : 'Finished') : knockout ? 'Last one flying' : `Finished ${p.rank}${ordinal(p.rank)}`, p.out ? 'red' : 'gold');
    }
    if (knockout) this.countdown(race, p, left);
    this.thaw(p); this.boast('thunder', 'You struck'); this.boast('frost', 'You froze');
    this.hints.update(p, race, 0.11);

    const region = course.regionAt(Math.max(0, p.travelled)).name;
    if (racing && !this.ended && region !== this.lastRegion) { this.lastRegion = region; this.herald(region); }

    course.frame(p.along, this.frame);
    this.backwards = p.velocity.dot(this.frame.forward) < -0.25 * mps && mps > 8 && !p.done ? this.backwards + 1 : 0;
    this.flags.wrong.set(this.backwards > 7);
    // The table changes slowly: every third turn is enough.
    if (++this.turn % 3 === 1 || this.order[p.rank - 1] !== p) { this.list(race, p, Math.max(35, mps), knockout ? left : 0); for (const g of this.goals) g.update(this.career.tally); }
    this.chart.paint(race);
  }

  /** How much of the ice is left. */
  private thaw(p: Racer): void {
    this.iceWhole = p.frozen > 0 ? Math.max(this.iceWhole, p.frozen) : 0;
    const at = this.iceWhole ? Math.round((p.frozen / this.iceWhole) * 50) / 50 : 0;
    if (at !== this.iceAt) { this.iceAt = at; this.iceLeft.style.transform = `scaleX(${at})`; }
  }

  /** Everyone the player caught, in one line that grows. */
  private boast(kind: 'thunder' | 'frost', did: string): void {
    const h = this.haul[kind], n = h.names.length;
    if (n === h.told) return;
    const first = h.names.slice(0, n > 3 ? 2 : 3).map((x) => x.split(' ')[0]), rest = n - first.length;
    this.note(`${did} ${n === 1 ? h.names[0] : rest ? `${first.join(', ')} and ${plural(rest, 'other')}` : `${first.slice(0, -1).join(', ')} and ${first[n - 1]}`}`, 'gold', kind, kind);
    h.told = n;
  }

  /** Knockout: seconds to the next cut and who would be out. */
  private countdown(race: Race, p: Racer, left: number): void {
    const due = race.cut !== Infinity && !this.ended && left > 1;
    this.flags.cut.set(due);
    if (!due) return;
    const risk = p.rank >= left, last = this.order.find((r) => r.rank === left);
    this.cutTime.set(Math.max(0, Math.ceil(race.cut)));
    this.cutText.set(risk ? 'You drop out in' : `${last?.name ?? 'The last'} drops out in`);
    this.flags.risk.set(risk); this.flags.close.set(race.cut <= 5);
  }

  /** `left` is the number still in a knockout, 0 in other races. */
  private list(race: Race, p: Racer, pace: number, left: number): void {
    const o = this.order;
    // Insertion sort in place: the order barely changes between two calls.
    for (let i = 1; i < o.length; i++) for (let k = i; k > 0 && o[k].rank < o[k - 1].rank; k--) { const t = o[k]; o[k] = o[k - 1]; o[k - 1] = t; }
    // Everyone if they fit; else the leading three and the riders around the player, with a gap where places are left out.
    const from = o.length <= ROWS ? TOP : clamp(o.indexOf(p) - 2, TOP, o.length - ROWS + TOP);
    for (let i = 0; i < ROWS; i++) {
      const row = this.rows[i], r = o[i < TOP ? i : from + i - TOP] as Racer | undefined;
      row.off.set(!r);
      if (!r) continue;
      if (row.id !== r.id) { row.id = r.id; row.name.set(r.name); row.mark.style.background = r.outfit.glow; row.tenths = NaN; }
      row.rank.set(r.rank);
      row.me.set(r === p); row.iced.set(r.frozen > 0); row.jolted.set(r.shocked > 0); row.gapAbove.set(i === TOP && from > TOP); row.out.set(r.out); row.risk.set(left > 1 && r.rank === left);
      if (r.out || r.done || r === p || race.elapsed < 1) { row.tenths = NaN; row.gap.set(r.out ? 'out' : r.done ? 'home' : ''); continue; }
      const tenths = Math.round(((p.travelled - r.travelled) / pace) * 10);
      if (tenths !== row.tenths) { row.tenths = tenths; row.gap.set(`${tenths < 0 ? '−' : '+'}${(Math.abs(tenths) / 10).toFixed(1)}`); }
    }
  }
}
