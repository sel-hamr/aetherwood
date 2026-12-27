import { Vector3 } from 'three';
import type { Course } from '../shared/course';
import type { Contact, Solids } from '../shared/types';
import type { Flyer } from './flyer';
import type { Drifter, Hazards } from './hazards';
import { clamp, ease, heading } from './maths';
import { TUNE as T } from './tuning';

export const newContact = (): Contact => ({ point: new Vector3(), normal: new Vector3(), depth: 0 });

/** Everything solid in the race: the world, the bronze of the rings and the moving hazards. */
export class Obstacles {
  private readonly other = newContact();
  /** Least impact speed of the last contact: hazards and ring bronze hit hard whatever the angle. */
  least = 0;
  /** The lantern of the last contact, if it was one: it gives way instead of stopping the rider. */
  lantern: Drifter | null = null;
  /** A lantern that has just been broken; the rules pick it up and make fragments of it. */
  broke: Drifter | null = null;
  /** Speed of what was touched; zero for the land and the rings. */
  readonly motion = new Vector3();
  private readonly offset = new Vector3();
  constructor(private readonly course: Course, readonly world: Solids, private readonly hazards: Hazards) {}

  touch(centre: Vector3, radius: number, along: number, out: Contact): boolean {
    let hit = this.world.touch(centre, radius, out);
    if (this.moving(centre, radius, along, this.other) && (!hit || this.other.depth > out.depth)) { this.copy(out); hit = true; } else { this.least = 0; this.lantern = null; this.motion.set(0, 0, 0); }
    return hit;
  }

  /** The land alone, for a rider whom rings and hazards spare. */
  land(centre: Vector3, radius: number, out: Contact): boolean { this.least = 0; this.lantern = null; this.motion.set(0, 0, 0); return this.world.touch(centre, radius, out); }

  /** Rings and hazards only. */
  moving(centre: Vector3, radius: number, along: number, out: Contact): boolean {
    let hit = this.hazards.touch(centre, radius, out);
    this.least = hit ? T.crashSpeed + 4 : 0; this.lantern = hit && this.hazards.struck?.kind === 'lantern' ? this.hazards.struck : null;
    if (hit) this.motion.copy(this.hazards.struck!.velocity); else this.motion.set(0, 0, 0);
    const rings = this.course.rings, ring = rings[Math.round(along / (this.course.length / rings.length)) % rings.length];
    const d = this.offset.subVectors(centre, ring.position), axial = d.dot(ring.forward);
    if (Math.abs(axial) > radius + T.ringTube) return hit;
    d.addScaledVector(ring.forward, -axial);
    const radial = d.length(), off = radial - (ring.radius + T.ringTube), reach = radius + T.ringTube;
    const across = Math.sqrt(Math.max(0, reach * reach - axial * axial)), depth = across - Math.abs(off);
    if (depth <= 0 || radial < 1e-3 || (hit && depth <= out.depth)) return hit;
    // The bronze deflects sideways, in or out: clipping a ring costs speed but never stops a rider dead.
    out.normal.copy(d).multiplyScalar((off < 0 ? -1 : 1) / radial);
    out.point.copy(centre).addScaledVector(out.normal, -radius); out.depth = depth;
    this.least = T.crashSpeed + 1; this.lantern = null; this.motion.set(0, 0, 0);
    return true;
  }

  private copy(out: Contact): void { out.point.copy(this.other.point); out.normal.copy(this.other.normal); out.depth = this.other.depth; }
}

const contact = newContact(), before = new Vector3(), body = new Vector3(), start = new Vector3(), relative = new Vector3(), offset = new Vector3(), aim = new Vector3();

/**
 * Moves a rider for one step in pieces shorter than the body, so nothing can be passed through at any speed.
 * Returns the hardest impact speed, 0 when free; `at` receives the contact point.
 */
export function advance(f: Flyer, obstacles: Obstacles, dt: number, at: Vector3): number {
  start.copy(f.velocity);
  const pieces = Math.max(1, Math.ceil((f.velocity.length() * dt) / (T.radius * 0.7)));
  let worst = 0;
  if (f.shove.lengthSq() > 1e-6) { offset.copy(f.shove).multiplyScalar(ease(dt, 0.045)); f.at.add(offset); f.shove.sub(offset); }
  for (let i = 0; i < pieces; i++) {
    before.copy(f.at);
    f.at.addScaledVector(f.velocity, dt / pieces);
    for (let pass = 0; pass < 4; pass++) {
      body.copy(f.at).y += T.bodyHeight;
      const alone = f.ghost > 0 || f.spared > 0, solid = alone ? obstacles.land(body, T.radius, contact) : obstacles.touch(body, T.radius, f.racer.along, contact);
      if (!solid) break;
      // The land holds at once. Rings and hazards are touched only once and push the rider out over a few steps, without a snap.
      const once = !alone && obstacles.least > 0;
      (once ? f.shove : f.at).addScaledVector(contact.normal, contact.depth + 0.002);
      const free = -relative.subVectors(f.velocity, obstacles.motion).dot(contact.normal), into = alone ? free : Math.max(free, obstacles.least);
      if (once) f.spared = T.spared;
      if (!alone && obstacles.lantern) {
        // Thin bronze and glass: it breaks, throws the rider aside and costs a fifth of the speed.
        const speed = f.velocity.length();
        obstacles.lantern.broken = T.lanternReturn; obstacles.broke = obstacles.lantern;
        worst = Math.max(worst, T.lanternBlow); at.copy(contact.point);
        f.velocity.multiplyScalar(0.8).addScaledVector(contact.normal, T.lanternBlow * 0.6).clampLength(0, Math.max(speed, T.lanternBlow * 0.6));
        break;
      }
      if (into > worst) { worst = into; at.copy(contact.point); }
      if (into > 0) respond(f, contact, into, obstacles);
      // A corner that cannot be solved: stay where it was still free.
      if (pass === 3) f.at.copy(before);
    }
  }
  if (worst > 0) { f.jolt(relative.subVectors(f.velocity, start)); f.speed = f.velocity.length(); }
  return worst;
}

/**
 * One contact, solved in the frame of what was hit: the normal speed comes back in part, friction takes its share of the slide.
 * Neither can add energy. Then the nose is led along the surface so that the rider can fly on.
 */
function respond(f: Flyer, { normal, point }: Contact, into: number, obstacles: Obstacles): void {
  const sea = normal.y > 0.99 && point.y < 0.05 && obstacles.world.ground(point.x, point.z) === 0;
  const bounce = into > T.crashSpeed ? T.bounce : into > T.scrapeSpeed ? T.scrapeBounce : 0;
  relative.subVectors(f.velocity, obstacles.motion);
  const most = relative.length(), push = into * (1 + (sea && into > 1.5 ? T.skip : bounce));
  relative.addScaledVector(normal, push);
  // What is left along the surface.
  offset.copy(relative).addScaledVector(normal, -relative.dot(normal));
  const slide = offset.length();
  if (slide > 1e-3) relative.addScaledVector(offset, -Math.min(1, ((sea ? T.waterFriction : T.friction) * push) / slide));
  // Bronze and hazards push harder than the approach alone would: never beyond the speed that was there.
  relative.clampLength(0, most);
  f.velocity.addVectors(relative, obstacles.motion);
  // The side that touched is thrown up: a scrape rolls the glider away from the wall.
  f.twist(offset.set(-Math.sin(f.yaw), 0, -Math.cos(f.yaw)).multiplyScalar(clamp((normal.x * Math.cos(f.yaw) - normal.z * Math.sin(f.yaw)) * into * 0.22, -4, 4)));
  heading(f.yaw, f.climb, aim);
  if (aim.dot(normal) > 0.02) return;
  if (into < T.scrapeSpeed) aim.addScaledVector(normal, 0.02 - aim.dot(normal)).normalize();
  else {
    // The nose turns along the surface, to the side where the route goes on: a crash costs speed, not the race.
    heading(f.routeYaw, f.routeSlope, aim);
    aim.addScaledVector(normal, -aim.dot(normal));
    if (aim.lengthSq() < 0.02) aim.set(-normal.z, 0.3, normal.x);
    aim.normalize().addScaledVector(normal, 0.2).normalize();
  }
  f.aim(aim);
  if (into > T.crashSpeed && f.velocity.length() < T.pushOff) f.rally = T.pushTime;
}

/**
 * Two riders touching: balls of equal mass with friction, so that a glancing touch spins both. A rider in a barrel roll or
 * behind a ward or in a surge counts as heavier and gives more than they take. Returns the impact speed, 0 when free.
 */
export function bump(a: Flyer, b: Flyer): number {
  const reach = T.riderRadius * 2;
  offset.subVectors(b.at, a.at);
  const d2 = offset.lengthSq();
  if (d2 >= reach * reach || d2 < 1e-6) return 0;
  const d = Math.sqrt(d2); offset.multiplyScalar(1 / d);
  const giveA = 1 / weight(a), giveB = 1 / weight(b), share = giveA / (giveA + giveB), push = reach - d;
  a.at.addScaledVector(offset, -push * share); b.at.addScaledVector(offset, push * (1 - share));
  relative.subVectors(a.velocity, b.velocity);
  const closing = relative.dot(offset);
  if (closing <= 0) return 0.01;
  const impulse = (closing * (1 + T.riderBounce)) / (giveA + giveB);
  // The rims slide past each other with the speed of flight and of the turning that is already there.
  relative.addScaledVector(offset, -closing).add(start.crossVectors(a.turning(body).add(b.turning(before)), offset).multiplyScalar(T.riderRadius));
  const slide = relative.length(), arm = (T.riderRadius * T.riderRadius * T.riderMass) / T.riderInertia;
  // Friction acts at the rim: it takes speed along the touch and gives it back as spin.
  const rub = slide > 1e-3 ? Math.min(T.riderFriction * impulse, slide / ((giveA + giveB) * (1 + arm))) / slide : 0;
  body.copy(offset).multiplyScalar(impulse).addScaledVector(relative, rub);
  a.velocity.addScaledVector(body, -giveA); b.velocity.addScaledVector(body, giveB);
  start.crossVectors(offset, body).multiplyScalar((-T.riderRadius * T.riderMass) / T.riderInertia);
  a.twist(before.copy(start).multiplyScalar(giveA)); b.twist(before.copy(start).multiplyScalar(giveB));
  a.jolt(before.copy(body).multiplyScalar(-giveA)); b.jolt(before.copy(body).multiplyScalar(giveB));
  return closing;
}
const weight = (f: Flyer) => 1 + (f.racer.surged > 0 ? 2.5 : 0) + (f.racer.spin > 0 ? 1.2 : 0) + (f.racer.warded > 0 ? 1 : 0);
