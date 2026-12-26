import type { AnimationClip, Camera, Group, LoadingManager, Object3D, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer } from 'three';
import type { EventBus } from './events';
import type { Track } from './track';

export type ItemKind = 'pulse' | 'shield' | 'surge';
export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type Phase = 'loading' | 'menu' | 'intro' | 'countdown' | 'racing' | 'paused' | 'finished' | 'photo';

export interface RaceConfig {
  /** Total racers including the player, 1..12. */
  racers: number;
  laps: number;
  difficulty: Difficulty;
  /** Player livery index into LIVERIES. */
  livery: number;
}

export interface Livery { id: string; pilot: string; glow: string; primary: string; secondary: string; metal: 'black' | 'bronze' | 'silver' }

export interface RacerState {
  id: number;
  name: string;
  livery: Livery;
  isPlayer: boolean;
  pos: Vector3;
  vel: Vector3;
  /** Glider attitude. Local axes: -Z forward, +Y up, +X right. */
  quat: Quaternion;
  speed: number;
  /** Smoothed control inputs, -1..1. steer>0 = right, climb>0 = up. Drive the pose blending. */
  steer: number;
  climb: number;
  bank: number;
  /** Boost energy 0..1. */
  energy: number;
  boosting: boolean;
  braking: boolean;
  drafting: boolean;
  /** Barrel roll progress 0..1, or 0 when idle. rollDir gives the side. */
  roll: number;
  rollDir: 1 | -1;
  /** Seconds left. */
  stun: number;
  shield: number;
  item: ItemKind | null;
  /** Arc length on the current lap, and total progress in metres over the race. */
  s: number;
  progress: number;
  lap: number;
  nextGate: number;
  place: number;
  finished: boolean;
  finishTime: number;
  bestLap: number;
}

export interface ControlInput { steer: number; climb: number; boost: boolean; brake: boolean; roll: 0 | 1 | -1; useItem: boolean; lookBack: boolean }

/** Shared, long-lived services. Modules keep a reference; never copy it. */
export interface GameContext {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  loading: LoadingManager;
  assets: AssetStore;
  track: Track;
  bus: EventBus;
  quality: QualityLevel;
  phase: Phase;
  /** Seconds, simulation time (stops when paused) and frame dt after slow-mo. */
  time: number;
  dt: number;
  /** Uniform objects shared by every material; do not replace the objects, only .value. */
  shared: { uTime: { value: number }; uWind: { value: Vector3 }; uSunDir: { value: Vector3 } };
}

export interface LoadedModel { scene: Group; clips: AnimationClip[] }
export interface AssetStore {
  /** Cached GLB load (meshopt + KTX2 enabled). url relative to /assets/. Clone before mutating. */
  model(url: string): Promise<LoadedModel>;
}

export interface SphereHit { point: Vector3; normal: Vector3; depth: number }

/** Implemented by src/world, consumed by src/game. Allocation-free on the hot path. */
export interface CollisionWorld {
  /** Terrain height, or sea level 0 over water. */
  heightAt(x: number, z: number): number;
  /** Deepest static penetration of a sphere (terrain, water surface, rocks, trees, ruins). Fills out, returns false when free. */
  sphere(center: Vector3, radius: number, out: SphereHit): boolean;
  /** Distance to first static obstacle along dir, or maxDist. Coarse is fine: AI and camera use it. */
  ray(origin: Vector3, dir: Vector3, maxDist: number): number;
}

export interface WorldSystem { collision: CollisionWorld; update(ctx: GameContext): void; setQuality(q: QualityLevel): void }

export interface RenderSystem {
  render(ctx: GameContext, camera: Camera): void;
  resize(w: number, h: number): void;
  setQuality(q: QualityLevel): void;
  /** Tiled supersampled capture of the current frame, e.g. 7680x4320. */
  captureStill(ctx: GameContext, w: number, h: number): Promise<Blob>;
}

/** Glows, trails, sparks, dust, speed lines. Reads racers each frame and listens to the bus. */
export interface VfxSystem { attach(racers: RacerState[]): void; update(ctx: GameContext): void; clear(): void }

export interface RiderVisual {
  root: Object3D;
  /** World-space nozzle anchors (children of root) for engine glow and trails: [left, right, centre]. */
  nozzles: Object3D[];
  update(state: RacerState, ctx: GameContext, distanceToCamera: number): void;
  dispose(): void;
}
export interface RiderFactory { preload(): Promise<void>; create(livery: Livery): RiderVisual }

export interface GameSystem {
  racers: RacerState[];
  player: RacerState | null;
  config: RaceConfig | null;
  raceTime: number;
  /** Positions/kinds of live pickups and projectiles are rendered by game itself. */
  start(config: RaceConfig): void;
  stop(): void;
  setPaused(p: boolean): void;
  /** Advances physics at fixed 120 Hz steps, AI, race rules, items, hazards and the gameplay camera. */
  update(ctx: GameContext, frameDt: number): void;
}

export interface UiSystem { setLoading(progress: number, label: string): void; update(ctx: GameContext, game: GameSystem): void }
export interface UiCallbacks { onStart(c: RaceConfig): void; onResume(): void; onRestart(): void; onQuit(): void; onQuality(q: QualityLevel): void; onVolume(master: number, music: number, sfx: number): void; onPhoto(): void; onCapture(w: number, h: number): Promise<void> }
export interface AudioSystem { unlock(): Promise<void>; setVolume(master: number, music: number, sfx: number): void; update(ctx: GameContext, game: GameSystem): void }
