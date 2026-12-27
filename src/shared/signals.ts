import type { Vector3 } from 'three';
import type { AbilityKind, PowerKind } from './types';

export interface SignalMap {
  count: { left: number };
  go: Record<string, never>;
  ring: { racer: number; index: number; perfect: boolean };
  lap: { racer: number; lap: number; time: number };
  crash: { racer: number; at: Vector3; force: number };
  bump: { a: number; b: number; force: number };
  boost: { racer: number; on: boolean };
  pickup: { racer: number; kind: PowerKind };
  power: { racer: number; kind: PowerKind; target: number | null };
  hit: { racer: number; by: number };
  nearMiss: { racer: number };
  rank: { racer: number; from: number; to: number };
  finish: { racer: number; rank: number; time: number };
  notice: { text: string };
  /** A rider struck a loose body. mass in kilograms, force in metres per second. */
  knock: { racer: number; at: Vector3; force: number; mass: number };
  /** Something broke apart. The vectors are reused: copy what you keep. */
  shatter: { kind: 'lantern' | 'stone'; at: Vector3; velocity: Vector3 };
  /** Knockout: this rider is out, and so many are left. */
  knockout: { racer: number; left: number };
  /** Time trial: seconds behind (+) or ahead (-) of the ghost, sent at each ring. */
  split: { gap: number };
  /** Sent by render on the frame a flash starts. strength 0..1; at is reused. Thunder follows by distance. */
  lightning: { at: Vector3; strength: number };

  // Abilities. All vectors are reused: copy what you keep.
  /** An orb was taken. full: the store was full, so it filled the boost reserve instead. */
  collect: { racer: number; kind: AbilityKind; full: boolean };
  /** The key was pressed and the ability begins. */
  ability: { racer: number; kind: AbilityKind };
  /** The bolt lands, a moment after `ability`. It falls where the caster is at that instant and reaches radius metres. */
  thunder: { racer: number; at: Vector3; radius: number };
  /** Two linked portals open: one in front of the rider and one far ahead. The ways are unit vectors of flight. */
  gate: { racer: number; at: Vector3; way: Vector3; exit: Vector3; exitWay: Vector3; radius: number };
  /** The rider went through: position and heading changed at once. Cut trails and cameras here. */
  jump: { racer: number; from: Vector3; to: Vector3 };
  /** The blizzard starts at the caster and rolls over the field; it lasts so many seconds. */
  blizzard: { racer: number; at: Vector3; seconds: number };
  /** This rider was caught by the ability of another. Not sent when a ward took it. */
  afflict: { racer: number; by: number; kind: 'thunder' | 'frost'; seconds: number };
  /** The ice around this rider breaks. */
  thaw: { racer: number };
}

type Handler<K extends keyof SignalMap> = (data: SignalMap[K]) => void;

export class Signals {
  private readonly handlers = new Map<keyof SignalMap, Set<(data: never) => void>>();

  on<K extends keyof SignalMap>(name: K, handler: Handler<K>): () => void {
    let set = this.handlers.get(name);
    if (!set) this.handlers.set(name, (set = new Set()));
    set.add(handler as (data: never) => void);
    return () => { set.delete(handler as (data: never) => void); };
  }

  send<K extends keyof SignalMap>(name: K, data: SignalMap[K]): void {
    this.handlers.get(name)?.forEach((h) => (h as Handler<K>)(data));
  }
}
