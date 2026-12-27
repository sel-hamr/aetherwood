import { Vector2, Vector3, Vector4 } from 'three';
import type { Game, SkyKind } from '../shared/types';
import { smooth } from './noise';

interface Weather { dusk: number; storm: number; lit: number; wind: number }
const KINDS: Record<SkyKind, Weather> = {
  day: { dusk: 0, storm: 0, lit: 0.1, wind: 1 },
  dusk: { dusk: 1, storm: 0, lit: 1, wind: 0.7 },
  storm: { dusk: 0, storm: 1, lit: 0.55, wind: 2.6 },
};
/** Seconds in which one weather becomes another. */
const TURN = 7;

/** What the sky does to the land: wind, sea state, and lamps that are lit when it grows dark. Every change is gradual. */
export class Climate {
  /** Dusk, storm, gust strength (1 on a calm day), light of lamps and windows. */
  readonly mood = { value: new Vector4(0, 0, 1, 0.1) };
  /** Metres the wind has carried the air. Added up, so the wind may change without anything jumping. */
  readonly blown = { value: new Vector2() };
  private readonly calm: Vector3;
  private readonly from: Weather;
  private readonly now: Weather;
  private goal: SkyKind;
  private turned = 1;

  constructor(game: Game) {
    this.goal = game.sky; this.now = { ...KINDS[game.sky] }; this.from = { ...this.now }; this.calm = game.uniforms.wind.value.clone();
    this.publish(game);
  }

  /** On the title page and in photo mode the clock may stand still; frame time then comes from nowhere, so a change waits for the race. */
  update(game: Game): void {
    if (game.sky !== this.goal) { this.goal = game.sky; this.turned = 0; Object.assign(this.from, this.now); }
    if (this.turned < 1) {
      this.turned = Math.min(1, this.turned + game.dt / TURN);
      const t = smooth(0, 1, this.turned), to = KINDS[this.goal];
      for (const key of ['dusk', 'storm', 'lit', 'wind'] as const) this.now[key] = this.from[key] + (to[key] - this.from[key]) * t;
    }
    this.publish(game);
    const wind = game.uniforms.wind.value; this.blown.value.x += wind.x * game.dt; this.blown.value.y += wind.z * game.dt;
  }

  private publish(game: Game): void {
    game.uniforms.wind.value.copy(this.calm).multiplyScalar(this.now.wind);
    this.mood.value.set(this.now.dusk, this.now.storm, 0.55 + 0.45 * this.now.wind, this.now.lit);
  }
}
