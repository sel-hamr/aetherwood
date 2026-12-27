import RAPIER, { type Collider, type RigidBody, type ShapeContact, type World } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { Course } from '../shared/course';
import type { Solids } from '../shared/types';
import { newContact } from './collide';
import type { Flyer } from './flyer';
import type { Hazards } from './hazards';
import { clamp, Dice } from './maths';
import { TUNE as T } from './tuning';

/** Points of the convex hulls, in metres around the middle of each model. */
export interface Shapes {
  /** stone_1..4, then boulder_1 and boulder_2. */
  stones: Float32Array[];
  /** The pieces of lantern_1 and of lantern_2, and where each belongs in the whole lantern. */
  lanterns: { hull: Float32Array; at: Vector3 }[][];
}
/** stone: at home in a field. rubble: part of a burst boulder. chip: part of a lantern. */
export type Sort = 'stone' | 'rubble' | 'chip';

export interface Body {
  readonly sort: Sort;
  /** Index into Shapes.stones, or piece number of a lantern. */
  readonly shape: number;
  /** Which lantern a chip belongs to. */
  readonly source: number;
  readonly scale: number;
  /** Radius of the ball around it, and mass in kilograms. */
  readonly reach: number;
  readonly mass: number;
  readonly field: number;
  /** Where a stone floats, or the place of a chip in its lantern. */
  readonly home: Vector3; readonly homeTurn: Quaternion;
  readonly at: Vector3; readonly turn: Quaternion; readonly velocity: Vector3;
  readonly lastAt: Vector3; readonly lastTurn: Quaternion;
  readonly body: RigidBody; readonly collider: Collider;
  readonly pads: Pad[];
  /** Carried by the magic of the land until a real blow ends that. */
  floating: boolean;
  /** Takes part in the simulation and is drawn. */
  live: boolean;
  awake: boolean;
  wet: boolean;
  /** Seconds since it was last disturbed or, for fragments, since it was made. */
  age: number;
}
interface Pad { body: RigidBody; collider: Collider; at: Vector3; normal: Vector3 }
export interface Splash { at: Vector3; size: number; age: number }
/** What the last contact of a rider was like. */
export interface Blow { at: Vector3; /** Impact speed. */ force: number; /** Change of the rider's own speed. */ kick: number; mass: number }

/** One field per line: region, part of it, middle direction seen from the route in degrees (0 right, 90 up), length. */
const FIELDS: [number, number, number, number][] = [
  [0, 0.3, 25, 80], [0, 0.68, 150, 90], [1, 0.27, 35, 70], [1, 0.56, 140, 80], [2, 0.44, 60, 90], [2, 0.84, 165, 80],
  [3, 0.36, 20, 80], [3, 0.74, 145, 80], [4, 0.2, 30, 80], [4, 0.5, 155, 110], [4, 0.76, 20, 110],
];
/** What a field is made of: how many, size range as a factor of the model, and the distance band from the route. */
const MIX: { count: number; size: [number, number]; band: [number, number]; big: boolean }[] = [
  { count: 11, size: [0.16, 0.36], band: [10, 28], big: false },
  { count: 9, size: [0.45, 0.85], band: [15, 31], big: false },
  { count: 4, size: [1.1, 1.7], band: [25, 36], big: false },
  { count: 1, size: [0.45, 0.65], band: [30, 37], big: true },
];
const RATE = 2, DT = T.step * RATE, PADS = 180, PAD = 1.5, LIFE = 9, SINK = 9;
const NO_TURN = { x: 0, y: 0, z: 0, w: 1 }, UP = new Vector3(0, 1, 0);
const to = new Vector3(), lever = new Vector3(), normal = new Vector3(), relative = new Vector3(), side = new Vector3(), push = new Vector3(), centre = new Vector3(), wing = new Vector3(), tall = new Vector3(), before = new Vector3(), point = new Vector3(), spin = new Vector3(), arm = new Vector3();
const turn = new Quaternion(), contact = newContact();

let ready: Promise<void> | null = null;
/** Must be awaited once before the first Loose is made. */
export const startPhysics = (): Promise<void> => (ready ??= RAPIER.init());

/**
 * Rigid bodies that nobody steers: floating stones, burst boulders and broken lanterns. Rapier moves them on every second
 * step of the race clock. The land comes in as small plates that are laid under whatever part of it a moving body is close to,
 * so that one collision world serves riders and stones alike.
 */
export class Loose {
  readonly bodies: Body[] = [];
  readonly splashes: Splash[] = Array.from({ length: 10 }, () => ({ at: new Vector3(), size: 0, age: 9 }));
  readonly blow: Blow = { at: new Vector3(), force: 0, kick: 0, mass: 0 };
  private readonly world: World;
  private readonly fields: { from: number; to: number; bodies: Body[] }[] = [];
  private readonly spare: Body[] = [];
  private readonly free: Pad[] = [];
  private readonly rocks: { body: RigidBody; there: boolean }[] = [];
  private readonly dice = new Dice(41);
  private readonly body = new RAPIER.Ball(T.torso);
  private readonly tucked = new RAPIER.Ball(T.radius);
  private readonly tip = new RAPIER.Ball(T.wingThickness);
  private readonly list: Body[] = [];
  /** Stones far from home: they may be met anywhere. */
  private readonly strays: Body[] = [];
  /** Two results that take turns, so that contact tests make no garbage. */
  private hit: ShapeContact | undefined;
  private near: ShapeContact | undefined;
  /** 1 after the step in which the bodies moved two steps ahead, 0 after the one that catches up. */
  private odd = 0;
  private splash = 0;

  constructor(private readonly course: Course, private readonly solids: Solids, private readonly hazards: Hazards, shapes: Shapes) {
    this.world = new RAPIER.World({ x: 0, y: -T.gravity, z: 0 });
    this.world.timestep = DT;
    for (let i = 0; i < PADS; i++) {
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setEnabled(false));
      this.free.push({ body, collider: this.world.createCollider(RAPIER.ColliderDesc.cuboid(1, PAD, 1).setFriction(0.75).setRestitution(0.3), body), at: new Vector3(), normal: new Vector3() });
    }
    for (const b of hazards.bodies) if (b.kind === 'boulder') {
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setEnabled(false));
      this.world.createCollider(RAPIER.ColliderDesc.ball(b.radius).setFriction(0.6).setRestitution(0.2), body);
      this.rocks.push({ body, there: false });
    }
    FIELDS.forEach((f, i) => this.plant(f, i, shapes));
    for (let i = 0; i < 42; i++) this.make(shapes.stones[i % 4], 'rubble', i % 4, 0, 0.7 + (i % 5) * 0.32, -1, 650);
    for (let set = 0; set < 3; set++) shapes.lanterns.forEach((pieces, source) => pieces.forEach((p, i) => this.make(p.hull, 'chip', i, source, T.lanternScale, -1, 160).home.copy(p.at).multiplyScalar(T.lanternScale)));
  }

  dispose(): void { this.world.free(); }

  private make(points: Float32Array, sort: Sort, shape: number, source: number, scale: number, field: number, density: number): Body {
    const hull = points.map((v) => v * scale);
    let reach = 0;
    for (let i = 0; i < hull.length; i += 3) reach = Math.max(reach, Math.hypot(hull[i], hull[i + 1], hull[i + 2]));
    const desc = RAPIER.RigidBodyDesc.dynamic().setEnabled(false).setCcdEnabled(true).setAngularDamping(0.25);
    const body = this.world.createRigidBody(desc);
    const collider = this.world.createCollider((RAPIER.ColliderDesc.convexHull(hull) ?? RAPIER.ColliderDesc.ball(reach * 0.7)).setDensity(density).setFriction(0.7).setRestitution(sort === 'chip' ? 0.35 : 0.28), body);
    const b: Body = {
      sort, shape, source, scale, reach, mass: body.mass(), field, body, collider, pads: [], home: new Vector3(), homeTurn: new Quaternion(), at: new Vector3(), turn: new Quaternion(),
      velocity: new Vector3(), lastAt: new Vector3(), lastTurn: new Quaternion(), floating: false, live: false, awake: false, wet: false, age: 0,
    };
    this.bodies.push(b); if (field < 0) this.spare.push(b);
    return b;
  }

  /** Fills one field with stones that touch neither the land, nor each other, nor a ring or a hazard. */
  private plant([region, part, angle, long]: [number, number, number, number], index: number, shapes: Shapes): void {
    const r = this.course.regions[region], middle = r.start + (r.end - r.start) * part, dice = new Dice(977 + index * 31), bodies: Body[] = [];
    const gap = this.course.length / this.course.rings.length, frame = this.course.frame(middle);
    for (const { count, size, band, big } of MIX) for (let n = 0; n < count; n++) {
      const shape = big ? 4 + (index % 2) : dice.next() * 4 | 0, b = this.make(shapes.stones[shape], 'stone', shape, 0, dice.range(size[0], size[1]), index, 650);
      for (let attempt = 0; attempt < 60; attempt++) {
        const along = middle + (dice.next() + dice.next() - 1) * long * 0.5, a = ((angle + (dice.next() + dice.next() - 1) * 75) * Math.PI) / 180, off = dice.range(band[0], band[1]) + b.reach;
        const ring = Math.abs(along / gap - Math.round(along / gap)) * gap;
        if (ring < 16 || this.hazards.crowded(along, off)) continue;
        this.course.frame(along, frame);
        b.home.copy(frame.position).addScaledVector(frame.right, Math.cos(a) * off).addScaledVector(frame.up, Math.sin(a) * off);
        if (b.home.y < this.solids.ground(b.home.x, b.home.z) + b.reach + 2 || this.solids.touch(b.home, b.reach + 1.2, contact)) continue;
        if (bodies.some((o) => o.home.distanceTo(b.home) < o.reach + b.reach + 0.5)) continue;
        b.homeTurn.set(dice.range(-1, 1), dice.range(-1, 1), dice.range(-1, 1), dice.range(-1, 1)).normalize();
        bodies.push(b); this.settle(b);
        break;
      }
    }
    this.fields.push({ from: middle - long / 2 - 12, to: middle + long / 2 + 12, bodies });
  }

  /** Back to its place in the air, at rest. */
  private settle(b: Body): void {
    this.drop(b);
    b.at.copy(b.home); b.turn.copy(b.homeTurn); b.velocity.set(0, 0, 0); b.lastAt.copy(b.at); b.lastTurn.copy(b.turn);
    b.floating = b.live = true; b.awake = b.wet = false; b.age = 0;
    b.body.setEnabled(true); b.body.setTranslation(b.at, false); b.body.setRotation(b.turn, false);
    b.body.setLinvel(b.velocity, false); b.body.setAngvel(b.velocity, false);
    b.body.setGravityScale(0, false); b.body.setLinearDamping(0.35); b.body.sleep();
  }

  /** Gives the plates of a body back. */
  private drop(b: Body): void { for (const p of b.pads) { p.body.setEnabled(false); this.free.push(p); } b.pads.length = 0; }
  private retire(b: Body): void { this.drop(b); b.live = b.awake = false; b.age = 0; b.body.setEnabled(false); }

  /** Called on every step of the race; moves the bodies on every second one. */
  step(flyers: Flyer[]): void {
    this.odd = (this.odd + 1) % RATE;
    if (!this.odd) return;
    for (const s of this.splashes) s.age += DT;
    this.follow(); this.strays.length = 0;
    for (const b of this.bodies) {
      if (!b.live) { if (b.sort === 'stone' && b.home.y > 0) this.comeBack(b, flyers); continue; }
      b.lastAt.copy(b.at); b.lastTurn.copy(b.turn); b.age += DT;
      b.awake = !b.body.isSleeping();
      if (b.sort !== 'stone' || b.at.distanceToSquared(b.home) > 100) this.strays.push(b);
      if (b.sort !== 'stone' && b.age > LIFE) { this.retire(b); continue; }
      if (b.awake) this.prepare(b); else if (!b.floating || b.at.distanceToSquared(b.home) > 1) this.comeBack(b, flyers);
    }
    this.world.step();
    for (const b of this.bodies) if (b.live && b.awake) { b.body.translation(b.at); b.body.rotation(b.turn); b.body.linvel(b.velocity); }
  }

  /** Lift, water and the ground under a moving body. */
  private prepare(b: Body): void {
    const v = b.velocity.length();
    if (b.floating) {
      b.age = 0;
      if (v > T.liftLoss) { b.floating = false; b.body.setGravityScale(1, true); b.body.setLinearDamping(0.04); }
    }
    const ground = this.solids.ground(b.at.x, b.at.z), sea = ground === 0;
    if (sea && b.at.y < b.reach * 0.3) {
      if (!b.wet) {
        b.wet = true; b.floating = false; b.body.setGravityScale(0.35, true); b.body.setLinearDamping(2.4); b.body.setAngularDamping(1.5);
        const s = this.splashes[this.splash = (this.splash + 1) % this.splashes.length];
        s.at.set(b.at.x, 0, b.at.z); s.size = clamp(b.reach * (0.8 + v / 25), 0.5, 5); s.age = 0;
      }
      this.drop(b);
      if (b.at.y < -SINK) this.retire(b);
      return;
    }
    if (b.wet) { b.wet = false; b.body.setGravityScale(1, true); b.body.setLinearDamping(0.04); b.body.setAngularDamping(0.25); }
    // Far enough ahead that a fast stone meets the plate instead of passing it.
    const reach = b.reach + v * DT * 2 + 0.3;
    let used = 0;
    if (this.solids.touch(b.at, reach, contact) && !(sea && contact.normal.y > 0.99 && contact.point.y < 0.05)) {
      const onGround = contact.normal.y > 0.3 && Math.abs(contact.point.y - this.solids.ground(contact.point.x, contact.point.z)) < 0.25;
      // A flat plate under curved land lets a fast pebble dip into the next rise: it is lifted out and keeps only its slide.
      const sunk = b.reach * 0.4 - (reach - contact.depth);
      if (sunk > 0) {
        b.at.addScaledVector(contact.normal, sunk); b.body.setTranslation(b.at, true);
        const into = b.velocity.dot(contact.normal);
        if (into < 0) { b.velocity.addScaledVector(contact.normal, -into); b.body.setLinvel(b.velocity, true); }
      }
      if (!this.lay(b, used++)) return;
      // In the corner between a wall and the ground both have to hold.
      if (!onGround && !sea && b.at.y - ground < reach) {
        this.slope(b.at.x, b.at.z);
        if (!this.lay(b, used++)) return;
      }
    }
    while (b.pads.length > used) { const p = b.pads.pop()!; p.body.setEnabled(false); this.free.push(p); }
  }

  /** Puts the surface of the ground at a place into `contact`. */
  private slope(x: number, z: number): void {
    const { solids } = this, e = 1.5;
    contact.normal.set(solids.ground(x - e, z) - solids.ground(x + e, z), 2 * e, solids.ground(x, z - e) - solids.ground(x, z + e)).normalize();
    contact.point.set(x, solids.ground(x, z), z);
  }

  /** Lays plate number i of a body against the surface in `contact`. A body without a plate would fall through the land: it leaves the race instead. */
  private lay(b: Body, i: number): boolean {
    let p = b.pads[i];
    if (!p) {
      p = this.free.pop()!;
      if (!p) { this.retire(b); return false; }
      b.pads.push(p); const wide = b.reach * 1.1 + 0.4; p.collider.setHalfExtents(point.set(wide, PAD, wide)); p.normal.set(0, 0, 0); p.body.setEnabled(true);
    } else if (p.normal.dot(contact.normal) > 0.999999 && Math.abs(to.subVectors(contact.point, p.at).dot(contact.normal)) < 0.002 && to.lengthSq() < 0.04) return true;
    p.at.copy(contact.point); p.normal.copy(contact.normal);
    p.body.setTranslation(point.copy(p.at).addScaledVector(p.normal, -PAD), false);
    p.body.setRotation(turn.setFromUnitVectors(UP, p.normal), false);
    return true;
  }

  /** A disturbed stone returns to its place once nobody can see it happen. */
  private comeBack(b: Body, flyers: Flyer[]): void {
    if (b.age < 8) { if (!b.live) b.age += DT; return; }
    const f = this.fields[b.field];
    if (!f) return;
    const middle = (f.from + f.to) / 2;
    for (const o of flyers) {
      const d = this.course.wrap(middle - o.racer.along + this.course.length / 2) - this.course.length / 2;
      if (Math.abs(d) < (o.racer.human ? 420 : 110)) return;
    }
    this.settle(b);
  }

  /** The falling boulders push stones aside and are not slowed by them. */
  private follow(): void {
    let i = 0;
    for (const h of this.hazards.bodies) {
      if (h.kind !== 'boulder') continue;
      const rock = this.rocks[i++], there = h.broken <= 0 && h.velocity.y < -1;
      if (there !== rock.there) { rock.there = there; rock.body.setEnabled(there); if (there) rock.body.setTranslation(h.at, false); }
      if (there) rock.body.setNextKinematicTranslation(point.copy(h.at).addScaledVector(h.velocity, T.step));
    }
  }

  /** Everything that a rider at this place on the route could meet. The list is reused. */
  private gather(along: number, ahead: number): Body[] {
    const { list } = this;
    list.length = 0;
    for (const f of this.fields) if (this.course.wrap(along + ahead - f.from) < f.to - f.from + ahead) for (const b of f.bodies) if (b.live) list.push(b);
    for (const b of this.strays) if (b.live && !list.includes(b)) list.push(b);
    return list;
  }

  /** The contact found last: how deep, how long ago within the step, and where on the glider, seen from its middle. */
  private readonly rider = { f: null as Flyer | null, best: null as Body | null, depth: 0, back: 0, arm: new Vector3() };
  /**
   * Contact of a rider with the loose bodies after a step of flight: true if something was hit, described in `blow`.
   * The rider is a rigid body too: a blow on the wing tip turns the glider more and slows it less.
   */
  strike(f: Flyer, dt: number): boolean {
    const s = this.rider;
    s.f = f; s.best = null; s.depth = 0.001;
    wing.set(1, 0, 0).applyQuaternion(f.attitude); tall.set(0, 1, 0).applyQuaternion(f.attitude);
    for (const b of this.gather(f.racer.along, 25)) this.probe(b);
    const b = s.best as Body | null;
    this.wash(f, dt);
    if (!b || !this.hit) return false;
    normal.copy(this.hit.normal1 as Vector3); point.copy(this.hit.point1 as Vector3);
    b.body.worldCom(lever); lever.subVectors(point, lever); arm.copy(s.arm);
    const closing = -this.meeting(f, b).dot(normal), share = b.mass / (b.mass + T.riderMass);
    // Both go back to where they met; the lighter one gives way more. Otherwise a fast rider would be seen inside the stone.
    if (closing > 0 && s.back > 0) {
      side.copy(f.velocity).sub(b.velocity).multiplyScalar(s.back);
      f.at.addScaledVector(side, -share); b.at.addScaledVector(side, 1 - share); point.addScaledVector(side, 1 - share); b.body.setTranslation(b.at, true);
    }
    // What still overlaps is parted by mass, too: a pebble makes way, a boulder does not.
    const apart = Math.min(0.5, s.depth);
    f.at.addScaledVector(normal, apart * share); b.at.addScaledVector(normal, apart * (share - 1)); b.body.setTranslation(b.at, true);
    if (closing <= 0) { this.world.propagateModifiedBodyPositionsToColliders(); return false; }
    b.body.effectiveWorldInvInertia(this.inertia);
    side.copy(f.velocity); before.copy(b.velocity);
    // First the blow, then friction on what still slides: each with the true resistance at the point of contact, so neither adds energy.
    const impulse = (closing * (1 + T.stoneBounce)) / this.give(b, normal);
    this.exchange(f, b, push.copy(normal).multiplyScalar(impulse));
    this.meeting(f, b).addScaledVector(normal, -relative.dot(normal));
    const slide = relative.length();
    if (slide > 0.01) { push.copy(relative).multiplyScalar(-1 / slide); this.exchange(f, b, push.multiplyScalar(Math.min(T.stoneFriction * impulse, slide / this.give(b, push)))); }
    f.jolt(side.subVectors(f.velocity, side)); b.awake = true;
    if (this.odd) { // The stone is already drawn up to the next step: that way, too, it goes with its new speed.
      b.body.linvel(b.velocity); b.at.addScaledVector(before.subVectors(b.velocity, before), T.step); b.body.setTranslation(b.at, true);
    }
    // The next rider, and the next step, must meet the stone where it is now.
    this.world.propagateModifiedBodyPositionsToColliders();
    this.blow.at.copy(point); this.blow.force = closing; this.blow.kick = side.length(); this.blow.mass = b.mass;
    return true;
  }

  private readonly inertia = new RAPIER.SdpMatrix3(new Float32Array(6));
  /** Speed of the rider against the stone at the point of contact. */
  private meeting(f: Flyer, b: Body): Vector3 {
    b.body.linvel(b.velocity); b.body.angvel(spin);
    relative.subVectors(f.velocity, b.velocity).sub(to.crossVectors(spin, lever));
    return relative.add(to.crossVectors(f.turning(spin), arm));
  }
  /** Change of that speed for each unit of impulse along n. */
  private give(b: Body, n: Vector3): number {
    const i = this.inertia; to.crossVectors(lever, n);
    const x = i.m11 * to.x + i.m12 * to.y + i.m13 * to.z, y = i.m12 * to.x + i.m22 * to.y + i.m23 * to.z, z = i.m13 * to.x + i.m23 * to.y + i.m33 * to.z;
    return 1 / T.riderMass + 1 / b.mass + to.x * x + to.y * y + to.z * z + to.crossVectors(arm, n).lengthSq() / T.riderInertia;
  }
  private exchange(f: Flyer, b: Body, impulse: Vector3): void {
    f.velocity.addScaledVector(impulse, 1 / T.riderMass); f.twist(to.crossVectors(arm, impulse).multiplyScalar(1 / T.riderInertia));
    b.body.applyImpulseAtPoint(to.copy(impulse).negate(), point, true);
  }

  /** Bodies of a stone against the rider's body ball and against the nearest place on the wings. */
  private probe(b: Body): void {
    const s = this.rider, f = s.f!;
    to.subVectors(b.at, f.at);
    const lag = this.odd * T.step, far = b.reach + T.wingSpan + (f.speed + 40) * T.step;
    if (to.lengthSq() > far * far) return;
    // Walk back along the way since the last step, so that a pebble cannot slip through a fast rider. Someone who already moves away needs no such care.
    relative.subVectors(f.velocity, b.velocity);
    const pieces = relative.dot(to) + relative.lengthSq() * T.step > 0 ? Math.max(1, Math.ceil((relative.length() * T.step) / 0.5)) : 1;
    for (let i = pieces - 1; i >= 0; i--) {
      const back = (i / pieces) * T.step;
      centre.copy(f.at).addScaledVector(relative, -back).addScaledVector(b.velocity, lag);
      if (f.racer.spin > 0) { // Wings and rider are drawn in close.
        point.copy(centre); point.y += T.bodyHeight;
        if (this.touches(b, this.tucked, point)) this.take(b, back, relative, 0);
      } else {
        // The nearest place on the wings, then the nearest place on the rider, who leans with the glider.
        to.subVectors(b.at, centre);
        const across = clamp(to.dot(wing), -T.wingSpan, T.wingSpan), up = clamp(to.dot(tall), T.legs, T.shoulders);
        if (this.touches(b, this.tip, point.copy(centre).addScaledVector(wing, across))) this.take(b, back, wing, across);
        if (this.touches(b, this.body, point.copy(centre).addScaledVector(tall, up))) this.take(b, back, tall, up - T.bodyHeight);
      }
      if (s.best === b) return;
    }
  }
  private touches(b: Body, shape: RAPIER.Ball, at: Vector3): boolean {
    const found = b.collider.contactShape(shape, at, NO_TURN, 0, this.near);
    if (found) this.near = found;
    return !!found && -found.distance > this.rider.depth;
  }
  private take(b: Body, back: number, direction: Vector3, far: number): void {
    const s = this.rider, was = this.hit;
    this.hit = this.near; this.near = was; s.best = b; s.depth = -this.hit!.distance; s.back = back; s.arm.copy(direction).multiplyScalar(far);
  }

  /** The air behind a fast glider pulls light stones along. */
  private wash(f: Flyer, dt: number): void {
    if (this.odd || f.speed < 30) return;
    for (const b of this.list) {
      if (b.mass > 400) continue;
      to.subVectors(b.at, f.at);
      const d2 = to.lengthSq();
      if (d2 > 64 || d2 < 1) continue;
      const strength = T.wash * f.speed * b.reach * b.reach * (1 - d2 / 64) * dt * RATE;
      if (strength / b.mass > 0.01) b.body.applyImpulse(push.copy(f.velocity).multiplyScalar(0.6 / f.speed).addScaledVector(to, 0.8 / Math.sqrt(d2)).multiplyScalar(strength), true);
    }
  }

  /** A pressure wave: the push grows with the face of a body, so light ones fly and heavy ones roll. */
  blast(at: Vector3, reach: number, pressure: number, lane?: Vector3): void {
    for (const b of this.bodies) {
      if (!b.live) continue;
      to.subVectors(b.at, at);
      const d = to.length();
      if (d > reach + b.reach) continue;
      if (lane) {
        // Out of the way of someone who flies on along `lane`: what lies ahead goes aside, not forward.
        const ahead = to.dot(lane);
        if (ahead > 0) { to.addScaledVector(lane, -ahead); if (to.lengthSq() < 0.01) to.set(0, 1, 0); to.setLength(Math.max(d, 0.1)); }
      }
      to.multiplyScalar(1 / Math.max(d, 0.1));
      const impulse = Math.min(pressure * b.reach * b.reach * (1 - (0.8 * d) / (reach + b.reach)), b.mass * 45);
      // Never quite through the middle: a wave also sets things spinning.
      lever.set(this.dice.range(-1, 1), this.dice.range(-1, 1), this.dice.range(-1, 1)).multiplyScalar(b.reach * 0.35).add(b.at);
      b.body.applyImpulseAtPoint(push.copy(to).multiplyScalar(impulse), lever, true);
      b.body.linvel(b.velocity); b.awake = true;
    }
  }

  /** True if a stone lies on the way from a point along `way`. */
  crosses(from: Vector3, way: Vector3, along: number): boolean {
    const l2 = Math.max(way.lengthSq(), 1e-6);
    for (const b of this.gather(along, 40)) {
      to.subVectors(b.at, from);
      const t = clamp(to.dot(way) / l2, 0, 1);
      if (to.addScaledVector(way, -t).lengthSq() < (b.reach + 0.5) ** 2) return true;
    }
    return false;
  }

  /** Free distance along a direction for a pilot; pebbles do not count. */
  ahead(from: Vector3, direction: Vector3, far: number, speed: number, along: number): number {
    let best = far;
    for (const b of this.gather(along, far)) {
      if (b.mass < T.stoneFear) continue;
      to.subVectors(b.at, from);
      const wide = b.reach + 2.6;
      to.addScaledVector(b.velocity, Math.min(to.length() / speed, 1.5));
      const t = to.dot(direction);
      if (t > 0 && t < best && to.lengthSq() - t * t < wide * wide) best = t;
    }
    return best;
  }

  /** Breaks a lantern (pieces of the lantern itself) or a boulder into the fragments that are free, oldest first. */
  burst(sort: 'rubble' | 'chip', source: number, at: Vector3, velocity: Vector3, spread: number, radius: number): void {
    let wanted = sort === 'chip' ? Infinity : 7, shape = 0;
    for (const b of this.spare) {
      if (b.live || b.sort !== sort || b.source !== source || wanted <= 0) continue;
      if (sort === 'chip' && b.shape !== shape) continue;
      shape++; wanted--;
      b.live = b.awake = true; b.floating = b.wet = false; b.age = 0;
      // Pieces fly apart evenly all round; a boulder that hits the ground can only throw them upwards.
      const round = shape * 2.4 + this.dice.next();
      to.set(Math.cos(round), sort === 'chip' ? this.dice.range(-0.5, 1) : this.dice.range(0.15, 1.1), Math.sin(round)).normalize();
      b.at.copy(at); if (sort === 'rubble') b.at.addScaledVector(to, radius); else b.at.add(b.home);
      b.turn.set(0, 0, 0, 1); b.lastAt.copy(b.at); b.lastTurn.copy(b.turn);
      b.velocity.copy(velocity).addScaledVector(to, spread * this.dice.range(0.6, 1.2));
      spin.set(this.dice.range(-1, 1), this.dice.range(-1, 1), this.dice.range(-1, 1)).multiplyScalar(sort === 'chip' ? 14 : 5);
      b.body.setEnabled(true); b.body.setGravityScale(1, false); b.body.setLinearDamping(sort === 'chip' ? 0.25 : 0.04); b.body.setAngularDamping(0.25);
      b.body.setTranslation(b.at, false); b.body.setRotation(b.turn, false); b.body.setAngvel(spin, true); b.body.setLinvel(b.velocity, true);
    }
  }

  /** Where a body is drawn; between is the unused part of the race step. */
  shown(b: Body, between: number, at: Vector3, quaternion: Quaternion): void {
    const k = (1 - this.odd + between) / RATE;
    at.lerpVectors(b.lastAt, b.at, k); quaternion.slerpQuaternions(b.lastTurn, b.turn, k);
  }
  /** 1, and down to 0 while a fragment crumbles at the end of its time. */
  size(b: Body): number { return b.sort === 'stone' ? 1 : clamp((LIFE - b.age) / 1.2, 0, 1); }
}
