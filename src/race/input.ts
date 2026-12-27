import { ABILITIES } from '../shared/abilities';
import { writeOptions } from '../shared/options';
import type { Game } from '../shared/types';
import { type Controls, idle } from './flyer';
import { ramp } from './maths';

const FLIGHT = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyE', 'KeyF', 'KeyC', 'KeyR', 'KeyI', 'Enter', ...ABILITIES.flatMap((a) => [a.code, a.code.replace('Digit', 'Numpad')])]);
const TURNS = ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'];

/** Keyboard and gamepad, merged into one set of Controls. The interface owns the pause keys; Start on a gamepad is read here. */
export class Input {
  readonly controls: Controls = idle();
  lookBack = false;
  private readonly held = new Set<string>();
  private readonly tapped = new Set<string>();
  private readonly pads = new Set<number>();
  private turn = 0; private pitch = 0;
  /** The stick was pushed aside in the last frame. */
  private swung = false;

  constructor(private readonly game: Game, private readonly pause: () => void) {
    addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!this.flying || !FLIGHT.has(e.code)) return;
      e.preventDefault();
      if (!e.repeat) { this.held.add(e.code); this.tapped.add(e.code); }
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => { this.release(); if (this.game.mode === 'race' || this.game.mode === 'countdown') this.pause(); });
  }

  private get flying(): boolean { const m = this.game.mode; return m === 'race' || m === 'countdown' || m === 'flyby'; }

  release(): void { this.held.clear(); this.tapped.clear(); this.turn = this.pitch = 0; Object.assign(this.controls, idle()); }

  /** True once per press. */
  take(...codes: string[]): boolean { let hit = false; for (const c of codes) hit = this.tapped.delete(c) || hit; return hit; }

  private down(a: string, b: string): number { return this.held.has(a) || this.held.has(b) ? 1 : 0; }

  /** Called once per frame. Keys ramp up over a few frames so that short taps give small corrections. */
  read(frame: number): void {
    const c = this.controls, pad = navigator.getGamepads().find((p) => p?.connected && p.mapping === 'standard') ?? null;
    if (this.take('KeyI')) {
      const options = this.game.options;
      options.invertPitch = !options.invertPitch; writeOptions(options);
      this.game.signals.send('notice', { text: options.invertPitch ? 'Pull back to climb' : 'Push up to climb' });
    }
    const x = this.down('KeyD', 'ArrowRight') - this.down('KeyA', 'ArrowLeft'), y = this.down('KeyW', 'ArrowUp') - this.down('KeyS', 'ArrowDown');
    // The steering preference also decides how fast a key reaches its full effect.
    const ease = this.game.options.steering;
    this.turn = ramp(this.turn, x, frame * ease); this.pitch = ramp(this.pitch, y, frame);
    let turn = this.turn, pitch = this.pitch, boost = this.held.has('Space'), brake = this.down('ShiftLeft', 'ShiftRight') > 0;
    let left = this.take('KeyQ'), right = this.take('KeyE'), power = this.take('KeyF'), back = this.held.has('KeyC');
    let tap = this.take(...TURNS);
    // One ability per step: a second key of the same frame has its turn in the next one.
    if (!c.ability) for (const a of ABILITIES) if (this.take(a.code, a.code.replace('Digit', 'Numpad'))) { c.ability = a.kind; break; }
    if (pad) {
      const on = (i: number) => pad.buttons[i]?.pressed ?? false, press = (i: number) => { const p = on(i), was = this.pads.has(i); if (p) this.pads.add(i); else this.pads.delete(i); return p && !was; };
      for (const a of ABILITIES) if (press(a.padButton)) c.ability ??= a.kind;
      const swung = Math.abs(pad.axes[0]) > 0.6; if (swung && !this.swung) tap = true; this.swung = swung;
      const sx = stick(pad.axes[0]), sy = stick(-pad.axes[1]);
      if (sx) turn = Math.max(-1, Math.min(1, sx * Math.max(1, ease)));
      if (sy) pitch = sy;
      boost ||= on(0) || on(7); brake ||= on(1) || on(6); left = press(4) || left; right = press(5) || right; power = press(2) || power; back ||= on(3);
      if (press(9)) this.pause();
      if (press(8)) this.tapped.add('KeyR');
      if (press(0)) this.tapped.add('Enter');
    }
    c.turn = turn; c.pitch = this.game.options.invertPitch ? -pitch : pitch; c.boost = boost; c.brake = brake; c.throttle = 1;
    // Presses wait here until a simulation step has used them.
    if (left || right) c.roll = left ? -1 : 1;
    if (power) c.power = true;
    if (tap) c.tap = true;
    this.lookBack = back;
  }

  /** Presses count for one simulation step only. */
  spent(): void { this.controls.roll = 0; this.controls.power = this.controls.tap = false; this.controls.ability = null; }
}

function stick(v: number): number { const a = (Math.abs(v) - 0.12) / 0.86; return a <= 0 ? 0 : Math.sign(v) * Math.min(1, a) ** 1.5; }
