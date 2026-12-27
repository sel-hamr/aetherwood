import { Vector3 } from 'three';
import type { Game } from '../shared/types';
import { bolt } from './air';
import type { Mood } from './looks';

/** Two to four return strokes: when each starts in seconds, and how bright it is. */
const STROKES = 4;

/** Lightning of the storm sky: where and when it strikes, and how its light flickers. */
export class Storm {
  /** Counts strikes, so that others notice a new one. */
  static strikes = 0;
  private readonly starts = new Float32Array(STROKES);
  private readonly powers = new Float32Array(STROKES);
  private readonly ahead = new Vector3();
  private age = Infinity;
  private wait = 2.5;

  update(game: Game, mood: Mood): void {
    const storm = mood.skies[2];
    if (storm < 0.6 && this.age > 2) { bolt.flash = 0; this.wait = 2.5; return; }
    this.age += game.dt;
    if (storm >= 0.6 && (this.wait -= game.dt) <= 0) this.strike(game);
    let light = 0;
    for (let i = 0; i < STROKES; i++) {
      const t = this.age - this.starts[i];
      if (t >= 0) light += this.powers[i] * Math.min(1, t / 0.02) * Math.exp(-t * 11);
    }
    bolt.flash = light > 0.004 ? light : 0;
  }

  /** Mostly in front of the camera, where it is seen, at a distance that never blinds. */
  private strike(game: Game): void {
    const { camera } = game, near = Math.random() < 0.3;
    camera.getWorldDirection(this.ahead);
    const turn = Math.atan2(this.ahead.x, this.ahead.z) + (Math.random() - 0.5) * (Math.random() < 0.75 ? 1.7 : 6), far = near ? 480 + Math.random() * 320 : 900 + Math.random() * 1300;
    bolt.at.set(camera.position.x + Math.sin(turn) * far, 640 + Math.random() * 160, camera.position.z + Math.cos(turn) * far);
    this.age = 0; this.wait = 3.5 + Math.random() * 8;
    const strength = near ? 1 : 0.45 + Math.random() * 0.35;
    let at = 0;
    for (let i = 0; i < STROKES; i++) { this.starts[i] = at; this.powers[i] = i < 2 || Math.random() < 0.6 ? strength * (i ? 0.35 + Math.random() * 0.5 : 0.9) : 0; at += 0.05 + Math.random() * 0.13; }
    Storm.strikes++;
    game.signals.send('lightning', { at: bolt.at, strength });
  }
}
