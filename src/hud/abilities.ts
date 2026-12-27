import { ABILITIES, ABILITY_STORE } from '../shared/abilities';
import type { AbilityKind, Racer } from '../shared/types';
import { caps, device } from './controls';
import { clamp, draw, Flag, make, restart, Slot } from './dom';
import { ABILITY_ICON, blade, rime } from './ornament';

const BARBS = 28, WHOLE = BARBS + 1;
/** A press and the charge it takes can reach the interface in either order. */
const SAME_PRESS = 150;
/** Seconds for which race lets a press wait for its moment. */
const PATIENCE = 0.4;

/** One ability: a dial with a crown of barbs, its key and its charges. */
class Dial {
  readonly el: HTMLElement;
  readonly key = make('span', 'dial-key');
  private readonly barbs: SVGPathElement[];
  private readonly pips = Array.from({ length: ABILITY_STORE }, () => make('i', 'pip'));
  private readonly full = this.pips.map((p) => new Flag(p, 'full'));
  private readonly word = new Slot('dial-word', 'div');
  private readonly ready: Flag;
  private readonly live: Flag;
  private have = 0;
  private usedAt = -Infinity;
  /** When a full slot was pressed and nothing has come of it yet; 0 when no press waits. */
  private asked = 0;
  /** The longest time seen since the ability began: race may tune it. */
  private whole = 0;
  private lit = WHOLE;

  constructor(readonly kind: AbilityKind, colour: string) {
    let crown = '';
    for (let i = 0; i < BARBS; i++) {
      const a = (i / BARBS) * Math.PI * 2 - Math.PI / 2, lean = a + 0.2, r = i % 7 === 0 ? 50 : 43;
      crown += `<path d="${blade(Math.cos(a) * 34, Math.sin(a) * 34, Math.cos(lean) * r, Math.sin(lean) * r, -1, 1.7)}"/>`;
    }
    const face = draw('-50 -50 100 100', `<circle class="well" r="32"/><g class="crown">${crown}</g>`, 'face');
    this.barbs = [...face.querySelectorAll<SVGPathElement>('.crown path')];
    this.el = make('div', 'dial', make('i', 'dial-glow'), draw('-50 -50 100 100', rime(ABILITIES.findIndex((a) => a.kind === kind)), 'rime'), face, draw('-22 -22 44 44', `<path d="${ABILITY_ICON[kind]}"/>`, 'dial-icon'), make('i', 'dial-burst'),
      make('div', 'dial-foot', this.key, make('span', 'pips', ...this.pips)), this.word.el);
    this.el.style.setProperty('--tone', colour);
    this.ready = new Flag(this.el, 'ready'); this.live = new Flag(this.el, 'live');
  }

  private play(name: 'got' | 'spent' | 'refused'): void { this.el.classList.remove('got', 'spent', 'refused'); restart(this.el, name); }
  private say(word: string): void { this.word.set(word); restart(this.word.el, 'on'); }

  reset(have: number): void { this.el.classList.remove('got', 'spent', 'refused'); this.word.el.classList.remove('on'); this.have = have; this.asked = 0; this.show(); }
  private show(): void { this.ready.set(this.have > 0); for (let i = 0; i < ABILITY_STORE; i++) this.full[i].set(i < this.have); }

  used(now: number): void { this.usedAt = now; this.asked = 0; }
  overflow(): void { this.play('got'); this.say('Full'); }
  press(now: number, stuck: boolean): void {
    if (now - this.usedAt < SAME_PRESS) return;
    if (this.have > 0 && !stuck) this.asked = now; else this.refuse(stuck ? 'Not now' : 'Empty');
  }
  private refuse(word: string): void { this.play('refused'); this.say(word); }

  /** left: seconds the ability still runs, 0 for those that act at once. */
  update(have: number, left: number, now: number): void {
    if (have !== this.have) {
      if (have < this.have) this.used(now);
      this.play(have > this.have ? 'got' : 'spent');
      this.have = have; this.show();
    }
    // Race kept the charge: the ability still runs, or a gate would end behind the finish.
    if (this.asked && now - this.asked > PATIENCE * 1000 + 50) { this.asked = 0; this.refuse('Not now'); }
    this.whole = left > 0 ? Math.max(this.whole, left) : 0;
    this.live.set(left > 0);
    // One barb after the other goes out, seven in a second.
    const lit = left > 0 ? Math.ceil((left / this.whole) * BARBS) : WHOLE;
    if (lit === this.lit) return;
    this.lit = lit;
    for (let i = 0; i < BARBS; i++) this.barbs[i].setAttribute('class', i < lit ? '' : 'off');
  }
}

/** The four great abilities at the foot of the picture, in the order of their keys. */
export class AbilityBar {
  readonly el: HTMLElement;
  private readonly dials = ABILITIES.map((a) => new Dial(a.kind, a.colour));
  private player: Racer | null = null;
  private padLabels: boolean | null = null;

  constructor() { this.el = make('div', 'abilities', ...this.dials.map((d) => d.el)); }

  reset(p: Racer | null): void { this.player = p; for (const d of this.dials) d.reset(clamp(p?.abilities[d.kind] ?? 0, 0, ABILITY_STORE)); }
  /** The player pressed the key of this ability. Race answers the press; the bar only says when there is nothing to answer. */
  press(index: number): void { const p = this.player; if (p && !p.done && !p.out) this.dials[index].press(performance.now(), p.frozen > PATIENCE || p.shocked > PATIENCE); }
  used(kind: AbilityKind): void { this.dial(kind).used(performance.now()); }
  overflow(kind: AbilityKind): void { this.dial(kind).overflow(); }
  private dial(kind: AbilityKind): Dial { return this.dials.find((d) => d.kind === kind)!; }

  update(p: Racer, now: number): void {
    if (this.padLabels !== device.pad) { this.padLabels = device.pad; this.dials.forEach((d, i) => d.key.replaceChildren(caps(device.pad ? ABILITIES[i].pad : ABILITIES[i].key))); }
    for (const d of this.dials) d.update(p.abilities[d.kind], d.kind === 'surge' ? p.surged : 0, now);
  }
}
