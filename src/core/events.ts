import type { Vector3 } from 'three';
import type { ItemKind, RacerState } from './types';

/** Every cross-module notification. Gameplay emits; render VFX, UI and audio listen. */
export interface GameEvents {
  'race:countdown': { n: number };            // 3,2,1 then 0 = GO
  'race:lap': { racer: RacerState; lap: number; lapTime: number };
  'race:finish': { racer: RacerState; place: number; time: number };
  'race:end': { results: RacerState[] };
  'race:place': { racer: RacerState; from: number; to: number };
  'gate:pass': { racer: RacerState; gate: number; perfect: boolean };
  'gate:miss': { racer: RacerState; gate: number };
  'boost:start': { racer: RacerState };
  'boost:end': { racer: RacerState };
  'draft:start': { racer: RacerState; behind: RacerState };
  'trick:roll': { racer: RacerState; dir: 1 | -1 };
  'nearmiss': { racer: RacerState; pos: Vector3 };
  'item:pickup': { racer: RacerState; kind: ItemKind };
  'item:use': { racer: RacerState; kind: ItemKind };
  'projectile:hit': { racer: RacerState; by: RacerState; pos: Vector3 };
  'hit:wall': { racer: RacerState; pos: Vector3; normal: Vector3; impact: number };
  'hit:racer': { a: RacerState; b: RacerState; pos: Vector3; impact: number };
  'racer:respawn': { racer: RacerState };
  'hazard:warn': { kind: 'serpent' | 'rockfall' | 'lightning'; s: number };
  'biome:enter': { name: string };
  'ui:click': Record<string, never>;
  'ui:hover': Record<string, never>;
}

type Fn<K extends keyof GameEvents> = (e: GameEvents[K]) => void;

export class EventBus {
  private map = new Map<keyof GameEvents, Set<(e: never) => void>>();
  on<K extends keyof GameEvents>(k: K, fn: Fn<K>): () => void {
    let set = this.map.get(k);
    if (!set) this.map.set(k, (set = new Set()));
    set.add(fn as (e: never) => void);
    return () => { set.delete(fn as (e: never) => void); };
  }
  emit<K extends keyof GameEvents>(k: K, e: GameEvents[K]): void { this.map.get(k)?.forEach((fn) => (fn as Fn<K>)(e)); }
}
