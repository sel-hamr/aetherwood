import type { Object3D, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer } from 'three';
import type { Course } from './course';
import type { Options } from './options';
import type { Signals } from './signals';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type Skill = 'relaxed' | 'keen' | 'fierce';
export type Mode = 'loading' | 'title' | 'flyby' | 'countdown' | 'race' | 'paused' | 'results' | 'photo';
export type PowerKind = 'gust' | 'ward' | 'flare';
/** surge: extreme speed. thunder: a bolt on everyone near. gate: a portal far ahead. frost: everyone else freezes. See abilities.ts. */
export type AbilityKind = 'surge' | 'thunder' | 'gate' | 'frost';

/** race: first over the line. trial: alone against the clock and the ghost of the best run. knockout: the last rider drops out at intervals. */
export type RaceKind = 'race' | 'trial' | 'knockout';
/** Light and weather of the whole land: the same course, another mood. */
export type SkyKind = 'day' | 'dusk' | 'storm';

export interface RaceSetup {
  kind: RaceKind;
  sky: SkyKind;
  /** Id of the tour event this race belongs to, or null for a free race. */
  event: string | null;
  /** Everyone on the grid including the player, 1..12. */
  riders: number;
  laps: number;
  skill: Skill;
  /** Index into OUTFITS. */
  outfit: number;
}

export interface Outfit { name: string; cloth: string; leather: string; metal: string; glow: string }

/** One racer. Written by race, read by everyone else. */
export interface Racer {
  id: number;
  name: string;
  outfit: Outfit;
  human: boolean;
  position: Vector3;
  velocity: Vector3;
  /** Local axes: -Z forward, +Y up, +X right. */
  orientation: Quaternion;
  /** Smoothed controls, -1..1: turn right, pitch up. */
  turn: number;
  pitch: number;
  boosting: boolean;
  braking: boolean;
  slipstream: boolean;
  /** Boost reserve, 0..1. */
  charge: number;
  /** Barrel roll progress, 0 when idle, up to 1. */
  spin: number;
  spinSide: 1 | -1;
  /** Seconds left. */
  stunned: number;
  warded: number;
  power: PowerKind | null;
  lap: number;
  /** Metres from the start line on this lap, and metres over the whole race. */
  along: number;
  travelled: number;
  nextRing: number;
  rank: number;
  done: boolean;
  totalTime: number;
  fastestLap: number;
  /** Knocked out of a knockout race. Keeps its last rank; race hides or retires the glider. */
  out: boolean;
  /** 0..1 while boost is held on the grid before the start signal. */
  rev: number;
  /** Recent blow in local axes, metres per second, decaying to zero within about half a second. For body reactions. */
  jolt: Vector3;
  /** Where the rider looks, radians to the right of straight ahead: a close rival, the next ring, or behind. */
  glance: number;
  /** Seconds since a power or an ability was used; Infinity when never. */
  cast: number;
  /** What was used last. */
  casting: PowerKind | AbilityKind | null;
  /** Charges in store, 0..ABILITY_STORE each. */
  abilities: Record<AbilityKind, number>;
  /** Seconds left: own surge; the shock of a thunder bolt (stunned runs too); caught in ice, unable to fly. */
  surged: number;
  shocked: number;
  frozen: number;
}

/** Built once in main.ts and passed to every module. */
export interface Game {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  course: Course;
  signals: Signals;
  quality: Quality;
  options: Options;
  /** Current light and weather. Set by main from the setup; render, world and sound blend towards it. */
  sky: SkyKind;
  mode: Mode;
  /** Simulation clock in seconds; stands still while paused. dt is 0 then. */
  clock: number;
  dt: number;
  /** Uniforms shared by all materials. Change .value only. */
  uniforms: { time: { value: number }; wind: { value: Vector3 }; sunDirection: { value: Vector3 } };
}

export interface Contact { point: Vector3; normal: Vector3; depth: number }

/** Must not allocate: race calls these thousands of times per second. */
export interface Solids {
  /** Ground height, or 0 (sea level) over water. */
  ground(x: number, z: number): number;
  /** Deepest overlap of a sphere with anything solid. Returns false when clear. */
  touch(centre: Vector3, radius: number, out: Contact): boolean;
  /** Distance to the first obstacle, or max. */
  cast(from: Vector3, direction: Vector3, max: number): number;
}

export interface World { solids: Solids; update(game: Game): void; setQuality(q: Quality): void }

export interface Renderer {
  draw(game: Game): void;
  resize(width: number, height: number): void;
  setQuality(q: Quality): void;
  /** Tiled high resolution still of the current frame, for example 7680 x 4320. */
  still(game: Game, width: number, height: number): Promise<Blob>;
}

/** models[i] belongs to racers[i]; glow and trails start at models[i].engines. */
export interface Effects { follow(racers: Racer[], models: RiderModel[]): void; update(game: Game): void; reset(): void }

export interface RiderModel {
  root: Object3D;
  /** Engine outlets, children of root. */
  engines: Object3D[];
  update(racer: Racer, game: Game): void;
  dispose(): void;
}
/** A ghost is a translucent, shadowless figure for time trials. */
export interface RiderWorkshop { build(outfit: Outfit, ghost?: boolean): RiderModel }

/** A pick-up that holds one ability. Fixed places; race moves nothing but `away`. */
export interface Orb { kind: AbilityKind; at: Vector3; along: number; /** Seconds until it is back, 0 when present. */ away: number }

export interface Race {
  racers: Racer[];
  player: Racer | null;
  /** The best run in a time trial, flown again; null otherwise. Not part of racers. */
  ghost: Racer | null;
  /** Knockout: seconds until the next rider drops out; Infinity in other kinds or when no cut is due. */
  cut: number;
  /** The closest flare chasing the player, null when none. The object and vector are reused. */
  threat: { at: Vector3; distance: number } | null;
  /** Ability pick-ups of this race; empty outside of a race and in trials. */
  orbs: readonly Orb[];
  setup: RaceSetup | null;
  elapsed: number;
  begin(setup: RaceSetup): void;
  end(): void;
  pause(on: boolean): void;
  /** Fixed-step physics, AI, rules, pick-ups and the camera. frame is real seconds. */
  update(game: Game, frame: number): void;
}

/** One event of the tour. Goals are earned one by one and stay earned. */
export interface TourEvent {
  id: string; name: string; note: string;
  /** Stars needed to open it. */
  needs: number;
  setup: Omit<RaceSetup, 'outfit' | 'event'>;
  goals: [string, string, string];
}
export interface Best { time: number; lap: number }
/** What the last finished race brought, for the results page. */
export interface Outcome { event: string | null; earned: [boolean, boolean, boolean]; fresh: [boolean, boolean, boolean]; record: boolean; previous: Best | null; opened: string[] }

/** Progress, records and goals. Listens to signals and is stored on this device. */
export interface Career {
  readonly events: readonly TourEvent[];
  readonly stars: number;
  readonly outcome: Outcome | null;
  earned(id: string): [boolean, boolean, boolean];
  open(event: TourEvent): boolean;
  best(setup: RaceSetup): Best | null;
  update(race: Race): void;
}

export interface HudActions {
  begin(setup: RaceSetup): void;
  resume(): void;
  leave(): void;
  setQuality(q: Quality): void;
  /** Applies and stores the given preferences. */
  setOptions(change: Partial<Options>): void;
  setVolume(master: number, music: number, effects: number): void;
  /** Shows a rider in this outfit beside the setup menu; null removes it. */
  preview(outfit: number | null): void;
  photo(on: boolean): void;
  saveStill(width: number, height: number): Promise<void>;
}
export interface Hud { progress(fraction: number, text: string): void; update(game: Game, race: Race): void }
export interface Sound { wake(): Promise<void>; setVolume(master: number, music: number, effects: number): void; update(game: Game, race: Race, world: World): void }
