import type { Game, Racer, RiderModel, World } from '../../../shared/types';
import { impact } from '../../stage';
import type { Particles } from '../particles';
import type { Shells } from '../shells';
import { Arcs } from './arcs';
import { Frost } from './frost';
import { Gate } from './gate';
import type { AbilityEffect, Kit } from './kit';
import { Lamps } from './lamps';
import { Surge } from './surge';
import { Thunder } from './thunder';

/** The pictures of the four abilities. */
export class Abilities {
  private readonly kit: Kit;
  private readonly effects: AbilityEffect[];

  constructor(game: Game, world: World, particles: Particles, shells: Shells) {
    this.kit = { game, world, particles, shells, arcs: new Arcs(), lamps: new Lamps(), racers: [], models: [] };
    this.effects = [new Surge(this.kit), new Thunder(this.kit), new Gate(this.kit), new Frost(this.kit)];
  }

  follow(racers: Racer[], models: RiderModel[]): void { this.kit.racers = racers; this.kit.models = models; }
  update(dt: number): void {
    const { arcs, lamps } = this.kit;
    arcs.begin(); lamps.begin();
    for (const e of this.effects) e.update(dt);
    arcs.finish(); lamps.finish();
  }
  reset(): void {
    this.kit.racers = []; this.kit.models = [];
    impact.surge = impact.flash = impact.frost = impact.ice = 0;
    for (const e of this.effects) e.reset();
  }
}
