import { MathUtils, type PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Course, Frame } from '../shared/course';
import type { Options } from '../shared/options';
import type { Racer, Solids } from '../shared/types';
import { newContact } from './collide';
import type { Flyer } from './flyer';
import { clamp, ease, heading, mix, smooth, wrapAngle } from './maths';

/** One opening shot: the camera glides along the route between two places, with offsets to the side and up. */
interface Shot { region: number; part: number; run: number; side: [number, number]; up: [number, number]; ahead: number; lift: number; time: number; view: number }
const SHOTS: Shot[] = [
  { region: 3, part: 0.36, run: 150, side: [26, 8], up: [-14, 6], ahead: 240, lift: 40, time: 2.7, view: 58 },
  { region: 1, part: 0.3, run: 170, side: [-22, -6], up: [16, -4], ahead: 170, lift: -4, time: 2.4, view: 62 },
];
const GRID_TIME = 3.6;
export const FLYBY_TIME = SHOTS.reduce((t, s) => t + s.time, GRID_TIME);

const UP = new Vector3(0, 1, 0);
const nose = new Vector3(), to = new Vector3(), right = new Vector3(), up = new Vector3(), at = new Vector3(), goal = new Vector3(), endAt = new Vector3(), endGoal = new Vector3();
const frame: Frame = { position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3() };

/** How much room the lens needs, and how far it may be pushed aside for it. */
const ROOM = 0.75, contact = newContact(), turn = new Quaternion();
/** The view of a frozen rider. */
const FROZEN_DISTANCE = 6, FROZEN_VIEW = 47;

export class ChaseCamera {
  private readonly way = new Vector3(0, 0, -1);
  private readonly seen = new Vector3();
  private bank = 0; private distance = 8; private free = 1; private view = 60; private push = 0; private lastSpeed = 0;
  private trauma = 0; private time = 0; private orbit = 0; private aside = 0;
  private fresh = true;
  /** Where the route bends to, in radians, seen early. */
  private bend = 0;
  /** Short beats, 1 at their start: the launch, a hard blow, and 0..1 the run to the last ring. */
  private start = 0; private punch = 0; private home = 0;
  /** The camera has weight of its own: when a blow stops the rider, it runs on for a moment and comes back. */
  private readonly run = new Vector3(); private readonly runSpeed = new Vector3(); private readonly speedWas = new Vector3();
  /** 1 right after a blow, then falling. */
  private daze = 0;
  private surge = 0;
  /** 0..1 each: a surge, a gate that waits ahead, and the ice around the rider. */
  private rush = 0; private gate = 0; private still = 0;
  private gating = false;
  /** Where the rider faced in the last frame. */
  private readonly faced = new Vector3(0, 0, -1);
  /** Extra distance at speed. */
  private reach = 0;
  /** Push away from walls, eased so that the view never jumps. */
  private readonly dodge = new Vector3();

  constructor(private readonly camera: PerspectiveCamera, private readonly course: Course, private readonly solids: Solids, private readonly options: Options) {}

  cut(): void { this.fresh = true; this.trauma = 0; this.orbit = this.aside = this.bend = this.start = this.punch = this.home = this.rush = this.gate = this.still = 0; this.gating = false; this.dodge.set(0, 0, 0); }
  launch(): void { this.start = 1; }
  /** The lens recoils from a blow of so many metres per second. */
  blow(force: number): void { this.punch = Math.max(this.punch, clamp((force - 8) / 34, 0, 1)); }
  /** The lens opens towards a gate until the rider is through or it is gone. */
  approach(on: boolean): void { this.gating = on; }
  /** Through the gate with the rider: seen from behind, everything about the view stays as it was, only the place is another. */
  jump(f: Flyer): void {
    heading(f.yaw, f.climb, nose); turn.setFromUnitVectors(this.faced, nose); this.faced.copy(nose);
    for (const v of [this.way, this.run, this.runSpeed]) v.applyQuaternion(turn);
    this.seen.copy(f.at); this.speedWas.copy(f.velocity); this.lastSpeed = f.speed; this.dodge.set(0, 0, 0); this.gating = false;
  }
  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }

  /** Behind the rider, in the direction of motion, so that slides and climbs read clearly. */
  chase(f: Flyer, dt: number, back: boolean, lastRing: number): void {
    this.home += (lastRing - this.home) * ease(dt, 0.5);
    this.follow(f, dt, back); this.settle(f.racer, at, goal, dt);
  }

  private follow(f: Flyer, dt: number, back: boolean): void {
    const r = f.racer, speed = f.speed;
    this.time += dt;
    heading(f.yaw, f.climb, nose);
    if (speed > 12) nose.multiplyScalar(0.5).addScaledVector(f.velocity, 0.5 / speed).normalize();
    this.faced.copy(nose);
    if (this.fresh || this.seen.distanceToSquared(r.position) > 900) {
      this.fresh = false; this.way.copy(nose); this.bank = f.bank; this.free = 1; this.lastSpeed = speed; this.push = this.surge = this.bend = 0;
      this.run.set(0, 0, 0); this.runSpeed.set(0, 0, 0); this.daze = 0; this.speedWas.copy(r.velocity);
    }
    this.seen.copy(r.position);
    // Flight changes speed by about one metre per second and frame; anything above is a blow.
    to.subVectors(this.speedWas, r.velocity); this.speedWas.copy(r.velocity);
    const blow = to.length() > 2.5 ? to.length() : 0;
    // It brakes just as hard as it must to stop within three metres, well behind the rider.
    const slow = clamp((3.2 - this.run.length()) / Math.max(1, this.runSpeed.length()), 0.012, 0.06), kept = Math.exp(-dt / slow);
    this.run.addScaledVector(this.runSpeed, slow * (1 - kept)).multiplyScalar(Math.exp(-dt / 0.3)); this.runSpeed.multiplyScalar(kept);
    // The rider has still come the whole way in the frame of the blow, so the running on begins with the next one.
    if (blow) this.runSpeed.addScaledVector(to, 1 - 2.5 / blow);
    // After a blow the view first stays where it was and then swings round to the new heading.
    this.daze = Math.max(this.daze * Math.exp(-dt / 0.3), clamp(blow / 40, 0, 1));
    this.way.lerp(nose, ease(dt, 0.13 + 0.55 * this.daze)).normalize();
    this.bank += (f.bank - this.bank) * ease(dt, 0.16);

    // Acceleration pulls the rider away from the camera, braking brings them close.
    if (dt > 0) {
      const surge = clamp((speed - this.lastSpeed) / dt, -40, 40);
      this.surge += (surge - this.surge) * ease(dt, 0.09); // the boost of a ring lasts one step: without this the view would twitch
      this.push += (this.surge * 0.075 - this.push) * ease(dt, 0.2); this.lastSpeed = speed;
    }
    const fast = clamp((speed - 35) / 85, 0, 1.15);
    this.reach += (fast * 1.1 - this.reach) * ease(dt, 0.18);
    this.distance = 6.3 + this.reach + clamp(this.push, -1.3, 2.4);
    // Launch: the rider leaps away and the view opens. A blow: the lens recoils. Last ring: it closes in on the goal.
    this.start = Math.max(0, this.start - dt / 1.6); this.punch *= Math.exp(-dt / 0.16);
    const leap = this.start > 0 ? Math.sin((1 - this.start) * Math.PI) : 0;
    this.distance += leap * 1.9 + this.punch * 0.9 - this.home * 0.7;
    // A surge first leaves the camera behind and tears the view open (the leap), then the view closes up so that the rider stays large at this speed; ice brings it close, and everything holds still.
    this.rush += ((r.surged > 0 ? 1 : 0) - this.rush) * ease(dt, r.surged > 0 ? 0.16 : 0.55);
    this.gate += ((this.gating ? 1 : 0) - this.gate) * ease(dt, this.gating ? 0.22 : 0.4);
    this.still += ((r.frozen > 0 ? 1 : 0) - this.still) * ease(dt, r.frozen > 0 ? 0.35 : 0.2);
    this.distance = mix(this.distance + this.rush * -0.7 - this.gate * 0.5, FROZEN_DISTANCE, this.still);
    const view = mix(mix(56, 74, fast) + (r.boosting ? 4 : 0) + leap * 6 - this.home * 7 + this.rush * 2 + this.gate * 9, FROZEN_VIEW, this.still);
    this.view += (view - this.view) * ease(dt, r.boosting || r.frozen > 0 || this.gating ? 0.18 : 0.4);

    // Looks into the next bend before the glider turns, as a rider would.
    this.course.frame(r.along + 45 + speed * 0.9, frame);
    to.subVectors(frame.position, r.position);
    const off = wrapAngle(Math.atan2(-to.x, -to.z) - Math.atan2(-this.way.x, -this.way.z));
    const want = back || r.done || Math.abs(off) > 1.2 ? 0 : clamp(off, -0.6, 0.6);
    this.bend += (want - this.bend) * ease(dt, 0.4);

    right.crossVectors(this.way, UP).normalize(); up.crossVectors(right, this.way);
    const lean = this.bank * 0.3, c = Math.cos(lean), s = Math.sin(lean);
    up.multiplyScalar(c).addScaledVector(right, s);
    const side = back ? -1 : 1;
    at.copy(r.position).addScaledVector(this.way, -this.distance * side).addScaledVector(up, 2.35).add(this.run);
    goal.copy(r.position).addScaledVector(this.way, 24 * side).addScaledVector(right, -this.bend * 7.5).addScaledVector(up, 1.7);
  }

  /** Keeps the view clear of walls and ground, then applies shake and lens. */
  private settle(r: Racer, from: Vector3, target: Vector3, dt: number): void {
    const cam = this.camera;
    to.subVectors(from, r.position);
    const d = to.length();
    to.multiplyScalar(1 / Math.max(d, 1e-3));
    const clear = clamp((this.solids.cast(r.position, to, d + 1.2) - 1.2) / d, 0.2, 1);
    this.free += (clear - this.free) * ease(dt, clear < this.free ? 0.045 : 0.5);
    cam.position.copy(r.position).addScaledVector(to, d * this.free);
    // Whatever the ray did not see, such as a wall beside the lens, pushes it aside: gently from afar, firmly when close.
    to.copy(cam.position).add(this.dodge);
    const near = this.solids.touch(to, ROOM + 0.9, contact);
    if (near) to.copy(this.dodge).addScaledVector(contact.normal, contact.depth).clampLength(0, 3); else to.set(0, 0, 0);
    this.dodge.lerp(to, ease(dt, near ? 0.07 : 0.4));
    cam.position.add(this.dodge);
    if (this.solids.touch(cam.position, ROOM, contact)) cam.position.addScaledVector(contact.normal, contact.depth);
    cam.position.y = Math.max(cam.position.y, this.solids.ground(cam.position.x, cam.position.z) + ROOM);

    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const hum = clamp((this.view - 66) / 14, 0, 1) * 0.0016 * (1 + this.rush * 1.6) * (1 - this.still) * this.options.shake, k = this.trauma * this.trauma * this.options.shake, t = this.time;
    cam.up.copy(up); cam.lookAt(target);
    // Turning away by this angle puts the rider at 70 % of the picture width.
    if (this.aside > 0) cam.rotateY(Math.atan(0.4 * smooth(this.aside) * Math.tan(MathUtils.degToRad(this.view / 2)) * cam.aspect));
    cam.rotateX(k * 0.035 * wave(t, 0) + hum * wave(t * 1.7, 5)); cam.rotateY(k * 0.03 * wave(t, 2) + hum * wave(t * 1.7, 7)); cam.rotateZ(k * 0.05 * wave(t, 4));
    this.lens(this.view + this.punch * 6 * Math.min(1, this.options.shake));
  }

  private lens(view: number): void {
    if (Math.abs(this.camera.fov - view) < 0.01) return;
    this.camera.fov = view; this.camera.updateProjectionMatrix();
  }

  /** The opening: glimpses of the route, then a sweep along the grid that ends in the chase view. */
  flyby(t: number, player: Flyer, dt: number): void {
    for (const s of SHOTS) {
      if (t < s.time) { this.glide(s, t / s.time); return; }
      t -= s.time;
    }
    const k = clamp(t / GRID_TIME, 0, 1), end = smooth((k - 0.45) / 0.55);
    this.follow(player, dt, false);
    endAt.copy(at); endGoal.copy(goal);
    this.course.frame(mix(28, 4, k), frame);
    at.copy(frame.position).addScaledVector(frame.right, mix(-15, -9, k)).addScaledVector(UP, mix(-4.5, 1, k));
    this.course.frame(-26, frame);
    goal.copy(frame.position).addScaledVector(UP, mix(-1, -2.5, k)).addScaledVector(frame.right, mix(-3, 2, k));
    // A crane move: through the start ring and over the heads of the riders.
    at.lerp(endAt, end).addScaledVector(UP, Math.sin(end * Math.PI) * 8);
    goal.lerp(endGoal, smooth((k - 0.5) / 0.5));
    up.lerp(UP, 1 - end).normalize();
    this.free = 1; this.camera.position.copy(at); this.camera.up.copy(up); this.camera.lookAt(goal);
    this.lens(mix(44, this.view, end));
  }

  private glide(s: Shot, k: number): void {
    const region = this.course.regions[s.region], along = region.start + (region.end - region.start) * s.part + s.run * k;
    this.course.frame(along, frame);
    at.copy(frame.position).addScaledVector(frame.right, mix(s.side[0], s.side[1], k)).addScaledVector(UP, mix(s.up[0], s.up[1], k));
    this.course.frame(along + s.ahead, frame);
    goal.copy(frame.position); goal.y += s.lift;
    this.camera.position.copy(at); this.camera.position.y = Math.max(at.y, this.solids.ground(at.x, at.z) + 3);
    this.camera.up.copy(UP); this.camera.lookAt(goal); this.lens(s.view);
  }

  /** After the finish: a slow circle around the rider, starting from the chase view. The results table needs the left of the picture. */
  finish(f: Flyer, dt: number, results: boolean): void {
    if (results) this.aside = Math.min(1, this.aside + dt);
    this.follow(f, dt, false);
    this.orbit = Math.min(this.orbit + dt, 60);
    const angle = Math.atan2(-this.way.x, -this.way.z) + Math.PI + smooth(this.orbit / 2.6) * 2.25 + Math.max(0, this.orbit - 2.6) * 0.07;
    const wide = mix(this.distance, 8.5, smooth(this.orbit / 2.6));
    at.copy(f.racer.position); at.x -= Math.sin(angle) * wide; at.z -= Math.cos(angle) * wide; at.y += mix(2.35, 1.1, smooth(this.orbit / 2.6));
    goal.lerp(to.copy(f.racer.position).setY(f.racer.position.y + 1.1), smooth(this.orbit / 1.6));
    up.lerp(UP, smooth(this.orbit)).normalize();
    this.view = MathUtils.lerp(this.view, 48, ease(dt, 1));
    this.settle(f.racer, at, goal, dt);
  }
}

const wave = (t: number, seed: number) => Math.sin(t * 47 + seed * 1.3) * 0.6 + Math.sin(t * 83 + seed * 2.9) * 0.4;
