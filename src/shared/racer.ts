import { Quaternion, Vector3 } from 'three';
import { noAbilities } from './abilities';
import type { Outfit, Racer } from './types';

export const newRacer = (id: number, outfit: Outfit, human: boolean): Racer => ({
  id, name: outfit.name, outfit, human, position: new Vector3(), velocity: new Vector3(), orientation: new Quaternion(),
  turn: 0, pitch: 0, boosting: false, braking: false, slipstream: false, charge: 1, spin: 0, spinSide: 1, stunned: 0, warded: 0,
  power: null, lap: 1, along: 0, travelled: 0, nextRing: 0, rank: 1, done: false, totalTime: 0, fastestLap: 0,
  out: false, rev: 0, jolt: new Vector3(), glance: 0, cast: Infinity, casting: null, abilities: noAbilities(), surged: 0, shocked: 0, frozen: 0,
});
