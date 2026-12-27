import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { rim } from './render/air';
import { focus, guest } from './render/stage';
import { OUTFITS } from './shared/outfits';
import { newRacer } from './shared/racer';
import type { Game, RiderModel, RiderWorkshop } from './shared/types';

const DISTANCE = 5.9;
/** Horizontal place on screen, -1 left to 1 right: 0.44 is 72 % of the width. */
const SCREEN_X = 0.44;
/** The deck sits this far below the view axis, so the whole figure is slightly below the middle. */
const DROP = 1.05;
/** First seen from this side; a full turn takes this many seconds. */
const FACING = (152 * Math.PI) / 180, TURN = 38;
/** Seconds the rider needs to glide in. */
const ENTER = 0.7;

/** One rider hovering beside the race setup menu, fixed to the camera and lit like a portrait. */
export function createPreview(game: Game, workshop: RiderWorkshop) {
  const heading = new Euler(0, 0, 0, 'YXZ'), offset = new Vector3(), turn = new Quaternion();
  let age = 0;
  // One rider of each kind waits out of sight while the game loads, so that their shaders are ready before the first menu and race.
  let early: RiderModel[] = [false, true].map((studio) => { const m = workshop.build(OUTFITS[0]); rim(m.root, studio); return m; });
  early.push(workshop.build(OUTFITS[0], true));
  for (const m of early) { m.root.visible = false; game.scene.add(m.root); }
  let frames = 0;
  return {
    show(index: number | null) {
      const first = !guest.model;
      guest.model?.dispose(); guest.model = guest.racer = null; focus.on = false;
      if (index === null) return;
      const outfit = OUTFITS[index];
      guest.racer = newRacer(0, outfit, true);
      guest.model = workshop.build(outfit); rim(guest.model.root, true); game.scene.add(guest.model.root);
      if (first) age = 0;
    },
    update() {
      if (early.length && ++frames > 3) { for (const m of early) m.dispose(); early = []; }
      const { racer, model } = guest;
      if (!model || !racer) return;
      age += game.dt;
      const { camera } = game, halfWidth = DISTANCE * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect, late = 1 - MathUtils.smootherstep(age / ENTER, 0, 1);
      const sway = Math.sin(age * 0.9);
      offset.set(halfWidth * (SCREEN_X + late * 0.5), Math.sin(age * 1.3) * 0.05 - DROP - late * 0.6, -DISTANCE - late * 3).applyQuaternion(camera.quaternion);
      racer.position.copy(camera.position).add(offset);
      racer.turn = sway * 0.12 - late * 0.8;
      heading.setFromQuaternion(camera.quaternion); heading.x = 0; heading.z = 0;
      racer.orientation.setFromEuler(heading);
      heading.set(Math.sin(age * 0.7) * 0.025, FACING + (age / TURN) * Math.PI * 2, sway * 0.045 + late * 0.5);
      racer.orientation.multiply(turn.setFromEuler(heading));
      focus.on = true; focus.at.copy(racer.position); focus.at.y += 0.9;
      model.update(racer, game);
    },
  };
}
