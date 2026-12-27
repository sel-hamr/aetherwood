import type { Game, Racer, RiderModel, World } from '../../../shared/types';
import type { Particles } from '../particles';
import type { Shells } from '../shells';
import type { Arcs } from './arcs';
import type { Lamps } from './lamps';

/** What every ability effect works with. arcs and lamps are empty at the start of each frame and take what this frame shows. racers and models are replaced at the start of each race. */
export interface Kit { game: Game; world: World; particles: Particles; shells: Shells; arcs: Arcs; lamps: Lamps; racers: Racer[]; models: RiderModel[] }
/** Listens to its signals from the constructor on. update runs once per frame, also while paused (dt 0). */
export interface AbilityEffect { update(dt: number): void; reset(): void }
