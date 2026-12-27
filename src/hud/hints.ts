import type { AbilityKind, Game, Race, Racer } from '../shared/types';
import { ABILITIES } from '../shared/abilities';
import { caps, device } from './controls';
import { make } from './dom';
import { keep } from './parts';

interface Hint {
  id: string;
  keys: string[]; pad: string[];
  text: string;
  /** True while the hint helps right now. */
  when(p: Racer, race: Race, game: Game): boolean;
  /** Seconds of doing it that count as learned; 0 means once is enough. */
  hold: number;
  doing(p: Racer): boolean;
}

const ABILITY_HINT: Record<AbilityKind, string> = {
  surge: 'Surge: extreme speed. Best on a straight', thunder: 'Skyfall: strike every rider close to you', gate: 'Gate: fly through and come out far ahead', frost: 'Whiteout: freeze every rider but you',
};

/** In the order in which a new player needs them. */
const HINTS: Hint[] = [
  { id: 'launch', keys: ['Space'], pad: ['A'], text: 'Press boost just before the start signal', hold: 0, when: (_p, _r, g) => g.mode === 'countdown', doing: () => false },
  { id: 'power', keys: ['F'], pad: ['X'], text: 'Use the power you picked up', hold: 0, when: (p) => p.power !== null, doing: (p) => p.cast < 0.5 },
  ...ABILITIES.map(({ kind, key, pad }): Hint => ({ id: kind, keys: [key], pad: [pad], text: ABILITY_HINT[kind], hold: 0, when: (p) => p.abilities[kind] > 0, doing: (p) => p.casting === kind && p.cast < 0.5 })),
  { id: 'turn', keys: ['A', 'D'], pad: ['Left stick'], text: 'Turn towards the marked ring', hold: 1.2, when: (p) => p.travelled > 20, doing: (p) => Math.abs(p.turn) > 0.4 },
  { id: 'climb', keys: ['W', 'S'], pad: ['Left stick'], text: 'Climb and dive', hold: 0.8, when: (p) => p.travelled > 250, doing: (p) => Math.abs(p.pitch) > 0.4 },
  { id: 'boost', keys: ['Space'], pad: ['A'], text: 'Hold to boost while your feathers glow', hold: 1, when: (p) => p.travelled > 350 && p.charge > 0.45 && Math.abs(p.turn) < 0.3, doing: (p) => p.boosting && p.travelled > 100 },
  { id: 'wake', keys: [], pad: [], text: 'Stay behind a rival: the slipstream pulls you along', hold: 1.5, when: (p, r) => p.travelled > 900 && r.racers.length > 1 && p.rank > 1, doing: (p) => p.slipstream },
  { id: 'brake', keys: ['Shift'], pad: ['B'], text: 'Brake to turn tighter', hold: 0.4, when: (p) => p.travelled > 1200 && Math.abs(p.turn) > 0.85 && p.velocity.lengthSq() > 4900, doing: (p) => p.braking && p.travelled > 100 },
];
const KEY = 'aetherwood.hints', SHOW = 7, REST = 14, TRIES = 3, LAUNCH = HINTS.findIndex((h) => h.id === 'launch');

/** Teaches each control the first time it is useful. A hint that was followed, or shown three times, never comes back. */
export class Hints {
  readonly el = make('div', 'hint');
  private readonly known: Set<string>;
  private readonly done = new Float32Array(HINTS.length);
  private readonly tries = new Uint8Array(HINTS.length);
  private readonly rest = new Float32Array(HINTS.length);
  private shown = -1;
  private left = 0;
  private pause = 0;
  private padLabels = false;

  constructor(private readonly game: Game) {
    let raw: unknown = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { /* Not readable: teach again. */ }
    game.signals.on('go', () => this.launched());
    game.signals.on('notice', ({ text }) => { if (text === 'Perfect launch') this.learn(LAUNCH); });
    this.known = new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : []);
  }

  /** The start signal ends the launch hint at once. Only a launch that worked counts as learned. */
  private launched(): void { if (this.shown === LAUNCH) this.expire(); }

  again(): void { this.known.clear(); this.done.fill(0); this.tries.fill(0); this.rest.fill(0); keep(KEY, []); }
  reset(): void { this.hide(); this.pause = 0; this.rest.fill(0); }

  /** Called a few times per second. */
  update(p: Racer, race: Race, dt: number): void {
    if (this.known.size >= HINTS.length && this.shown < 0) return;
    for (let i = 0; i < HINTS.length; i++) {
      this.rest[i] = Math.max(0, this.rest[i] - dt);
      if (this.known.has(HINTS[i].id) || !HINTS[i].doing(p)) continue;
      this.done[i] += dt;
      if (this.done[i] >= HINTS[i].hold) this.learn(i);
    }
    this.pause = Math.max(0, this.pause - dt);
    if (this.shown >= 0) {
      const h = HINTS[this.shown];
      this.left -= dt;
      if (this.padLabels !== device.pad) this.write(h);
      if (p.done || p.out || this.left <= 0 || (this.left < SHOW - 2 && !h.when(p, race, this.game))) this.expire();
      return;
    }
    if (this.pause > 0 || p.done || p.out) return;
    for (let i = 0; i < HINTS.length; i++) {
      if (this.known.has(HINTS[i].id) || this.rest[i] > 0 || !HINTS[i].when(p, race, this.game)) continue;
      this.shown = i; this.left = SHOW; this.tries[i]++;
      this.write(HINTS[i]);
      this.el.classList.add('on');
      return;
    }
  }

  private write(h: Hint): void { this.padLabels = device.pad; const names = device.pad ? h.pad : h.keys; this.el.replaceChildren(...(names.length ? [caps(...names)] : []), h.text); }
  private hide(): void { this.shown = -1; this.el.classList.remove('on'); }
  private learn(i: number): void {
    this.known.add(HINTS[i].id); keep(KEY, [...this.known]);
    if (this.shown === i) { this.hide(); this.pause = 1.2; }
  }
  private expire(): void {
    const i = this.shown;
    this.hide(); this.pause = 2.5; this.rest[i] = REST;
    if (this.tries[i] >= TRIES) this.learn(i);
  }
}
