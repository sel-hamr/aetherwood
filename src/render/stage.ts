import { Scene, Vector2, Vector3, type Data3DTexture, type Texture } from 'three';
import type { Racer, RiderModel } from '../shared/types';

/** Effects live in their own scene, drawn after mist and occlusion with the scene depth at hand, so they fade softly into things. */
export const effectScene = new Scene();
effectScene.matrixWorldAutoUpdate = false;

/** Colour (before mist and effects) and depth of the scene, near and far plane, size of the target in pixels, and the shared 3D noise. */
export const effectUniforms = {
  sceneColour: { value: null as Texture | null }, sceneDepth: { value: null as Texture | null }, clip: { value: new Vector2() }, target: { value: new Vector2() }, noise: { value: null as Data3DTexture | null },
};

/** What abilities do to the picture itself, 0..1 each, written by the ability effects every frame and read by the passes.
 *  surge: the player runs with the lightning. flash: white light of a near bolt. frost: the player sees the blizzard. ice: the player is frozen.
 *  gloom: the sky darkens around a great bolt. strain: the ice is about to give way. crack: how far it has fallen off the lens. */
export const impact = { surge: 0, flash: 0, frost: 0, ice: 0, gloom: 0, strain: 0, crack: 0 };

/** The front of the blizzard: where it began, how far it has come, the snow it leaves on the land and the strength of its wall, 0..1. */
export const blizzard = { at: new Vector3(), radius: 0, snow: 0, wall: 0 };
/** Frost ferns for the lens. r: the ferns, g: how early each part grows, b: the thin ice between them. */
export const ferns = { value: null as Texture | null };

/** Work that is done after the picture of a frame, when the land may look elsewhere for a moment. */
export const afterDraw = { run: null as (() => void) | null };

/** Frames for which fire covers the picture after a passage: the shadow maps of the new place are drawn one after the other behind it. */
export const veil = { frames: 0 };

/** What the lens focuses on in menus, fly-by and finish; without a subject it focuses on the middle of the picture. */
export const focus = { at: new Vector3(), on: false };

/** The rider beside the menu. Its engines burn although it is in no race. */
export const guest: { racer: Racer | null; model: RiderModel | null } = { racer: null, model: null };

/** Places where hot or shocked air bends the picture. width 0: a plume along `way`. Otherwise the skin of a growing ball. */
export interface Lens { at: Vector3; way: Vector3; radius: number; width: number; strength: number }
export const MOST_LENSES = 8;
const pool: Lens[] = Array.from({ length: MOST_LENSES }, () => ({ at: new Vector3(), way: new Vector3(), radius: 0, width: 0, strength: 0 }));
export const lenses = {
  pool, count: 0,
  clear(): void { this.count = 0; },
  add(at: Vector3, way: Vector3 | null, radius: number, width: number, strength: number): void {
    if (this.count === MOST_LENSES) return;
    const l = pool[this.count++];
    l.at.copy(at); if (way) l.way.copy(way); else l.way.set(0, 0, 0);
    l.radius = radius; l.width = width; l.strength = strength;
  },
};
