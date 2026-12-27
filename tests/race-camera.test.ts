import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { ChaseCamera } from '../src/race/camera';
import type { Contact } from '../src/shared/types';
import { idle } from '../src/race/flyer';
import { Beginner, course, land, simulate } from './helpers';

const world = await land();

test('the camera stays outside of everything solid and never jumps, through a whole race with crashes', () => {
  const out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 };
  let crashes = 0, deepest = 0, jolt = 0, calm = 0, thrown = 0, frames = 0;
  for (const seed of [1, 2, 3]) {
    const { sim, log } = simulate({ riders: 8, laps: 1 }, seed, world, false), lens = new PerspectiveCamera(60, 16 / 9), camera = new ChaseCamera(lens, course, world, { shake: 0, motionBlur: true, invertPitch: false, steering: 1, textSize: 1, adaptive: true });
    // A clumsy pilot, so that walls and stones are met.
    const hands = new Beginner(0.45), f = sim.flyers[0], was = new Vector3(), speed = new Vector3(), last = new Vector3(), rider = new Vector3();
    const pace = new Vector3(); sim.start(); let skip = 3, quiet = 0;
    while (!f.racer.done && sim.time < 200) {
      sim.step(hands.play(sim)); sim.step(hands.play(sim)); f.publish(1);
      if (rider.distanceTo(f.at) > 6) skip = 3;
      rider.copy(f.at); camera.chase(f, 1 / 60, false, sim.lastRing); frames++;
      if (world.touch(lens.position, 0.45, out)) deepest = Math.max(deepest, out.depth);
      speed.subVectors(lens.position, was).sub(last); last.add(speed); was.copy(lens.position);
      const change = pace.sub(f.velocity).length() / 60; pace.copy(f.velocity);
      quiet = change > 0.05 ? 0 : quiet + 1;
      if (skip > 0) skip--;
      else { thrown = Math.max(thrown, change); jolt = Math.max(jolt, speed.length()); if (quiet > 30) calm = Math.max(calm, speed.length()); }
    }
    crashes += log.crash.filter((c) => c.racer === 0).length;
  }
  console.log({ crashes, deepest, jolt, thrown, calm, frames });
  assert.ok(crashes > 5); assert.ok(deepest < 0.15, `${deepest} m inside`); 
  assert.ok(calm < 0.25, `${calm} m of change between two frames of plain flight`);
  assert.ok(jolt < thrown * 0.85, `a blow reaches the camera with ${jolt} m per frame, the rider with ${thrown}`);
});

test('the view turns into a bend before the glider does', () => {
  const { sim } = simulate({ riders: 1 }, 1, world), lens = new PerspectiveCamera(60, 16 / 9), camera = new ChaseCamera(lens, course, world, { shake: 0, motionBlur: true, invertPitch: false, steering: 1, textSize: 1, adaptive: true });
  const f = sim.flyers[0], bend = Array.from({ length: 700 }, (_, i) => i * 11).sort((a, b) => course.frame(a + 90).forward.dot(course.frame(a).forward) - course.frame(b + 90).forward.dot(course.frame(b).forward))[0];
  const s = course.frame(bend - 20); f.place(s.position, s.forward, 80); f.racer.along = f.racer.travelled = bend - 20;
  for (let i = 0; i < 40; i++) camera.chase(f, 1 / 60, false, 0);
  const view = lens.getWorldDirection(new Vector3()), side = view.clone().cross(s.forward).y, turn = course.frame(bend + 90).forward.clone().cross(s.forward).y;
  assert.ok(Math.sign(side) === Math.sign(turn) && Math.abs(side) > 0.05, `${side} against ${turn}`);
});

test('surge, gate and ice: the lens stays out of solid things, passes a gate without a jerk, and is still in the ice', () => {
  const out: Contact = { point: new Vector3(), normal: new Vector3(), depth: 0 }, steady = { shake: 0, motionBlur: true, invertPitch: false, steering: 1, textSize: 1, adaptive: true };
  for (let k = 0; k < 24; k++) {
    const { sim, signals } = simulate({ riders: 1, laps: 3 }, k, world, false), lens = new PerspectiveCamera(60, 16 / 9), camera = new ChaseCamera(lens, course, world, steady), f = sim.flyers[0];
    sim.start(); sim.step(); const from = 100 + k * 290, s = course.frame(from); f.place(s.position, s.forward, 80); f.launch = 9; f.racer.along = f.racer.travelled = from;
    f.racer.abilities.surge = f.racer.abilities.gate = 1; let jumped = false, through = false; signals.on('jump', () => { camera.jump(f); jumped = through = true; });
    /** The lens as the rider sees it: behind, above and aside of them. */
    const seen = new Vector3(), last = new Vector3(), nose = new Vector3(), side = new Vector3(), up = new Vector3(), to = new Vector3(), was = new Vector3(); let worst = 0, still = 0;
    for (let i = 0; i < 420; i++) {
      const ability = i === 60 ? 'gate' : i === 130 ? 'surge' : null; if (i === 300) f.racer.frozen = 3; if (i === 60) camera.approach(true);
      sim.step({ ...idle(), ability }); sim.step(); f.publish(1); camera.chase(f, 1 / 60, false, 0);
      assert.ok(!world.touch(lens.position, 0.3, out), `inside something at ${f.racer.along}`);
      nose.set(-Math.sin(f.yaw) * Math.cos(f.climb), Math.sin(f.climb), -Math.cos(f.yaw) * Math.cos(f.climb)); side.set(Math.cos(f.yaw), 0, -Math.sin(f.yaw)); up.crossVectors(side, nose); to.subVectors(lens.position, f.at); seen.set(to.dot(side), to.dot(up), to.dot(nose));
      if (jumped) { worst = Math.max(worst, seen.distanceTo(last)); jumped = false; } last.copy(seen);
      if (i > 390) still = Math.max(still, was.distanceTo(lens.position)); was.copy(lens.position);
      if (i === 270) assert.ok(lens.fov > 78, `${lens.fov} degrees in a surge`); if (i === 415) assert.ok(lens.fov < 52, `${lens.fov} degrees in the ice`);
    }
    assert.ok(through); assert.ok(worst < 0.9, `the view shifts by ${worst} m at the gate from ${from}`); assert.ok(still < 0.15, `${still} m per frame in the ice`);
  }
});
