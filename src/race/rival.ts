import { Vector3 } from 'three';
import type { AbilityKind } from '../shared/types';
import { ABILITIES, ABILITY_STORE } from '../shared/abilities';
import type { Abilities } from './abilities';
import type { Course, Frame } from '../shared/course';
import { OUTFITS } from '../shared/outfits';
import type { Skill } from '../shared/types';
import type { Obstacles } from './collide';
import type { Flyer } from './flyer';
import type { Hazards } from './hazards';
import type { Line } from './line';
import type { Loose } from './loose';
import { clamp, type Dice, heading, wrapAngle } from './maths';
import type { Powers } from './powers';
import { TUNE as T } from './tuning';

interface Talent {
  /** Engine demand, 0..1: the glider is the same, a careful pilot does not ask for all of it. */
  throttle: number;
  /** Spread of the lane around the racing line, metres. */
  spread: number;
  /** Share of the possible cornering speed that the pilot dares to use. */
  nerve: number;
  /** Boost is lit above this reserve and kept until the lower one. */
  boostFrom: number; boostTo: number;
  /** Mean seconds between mistakes. */
  mistakes: number;
  /** Seconds between seeing and acting. */
  reaction: number;
  /** Chance to roll away from a flare, and to hit the perfect launch. */
  reflex: number;
  /** How long they carry an ability before they see its moment, as a factor. */
  patience: number;
}

export const TALENT: Record<Skill, Talent> = {
  relaxed: { throttle: 0.54, spread: 11, nerve: 0.8, boostFrom: 0.97, boostTo: 0.7, mistakes: 13, reaction: 0.16, reflex: 0.15, patience: 1.7 },
  keen: { throttle: 0.86, spread: 8, nerve: 0.92, boostFrom: 0.8, boostTo: 0.3, mistakes: 24, reaction: 0.1, reflex: 0.45, patience: 1.35 },
  fierce: { throttle: 0.98, spread: 5.5, nerve: 1, boostFrom: 0.7, boostTo: 0.12, mistakes: 55, reaction: 0.05, reflex: 0.8, patience: 0.75 },
};

/**
 * Who a rider is, whatever the skill: it moves the choice between ways to race, never the glider. All 0..1.
 * bold passes through small gaps and leaves little room; guard covers the inside against a rider who closes in;
 * tow looks for the wake of others; rash makes mistakes more often, and bigger ones.
 */
interface Nature { bold: number; guard: number; tow: number; rash: number }
const NATURES: Record<string, Nature> = {
  'Maelle Thorne': { bold: 0.5, guard: 0.5, tow: 0.6, rash: 0.4 },
  'Idris Vael': { bold: 0.3, guard: 0.2, tow: 1, rash: 0.2 },
  'Sable Orrin': { bold: 1, guard: 0.6, tow: 0.4, rash: 0.8 },
  'Yara Finch': { bold: 0.2, guard: 0.1, tow: 0.3, rash: 0 },
  'Corvin Ash': { bold: 0.5, guard: 1, tow: 0.3, rash: 0.2 },
  'Nour Belair': { bold: 0.8, guard: 0.2, tow: 0.8, rash: 0.9 },
  'Tamsin Gray': { bold: 0.1, guard: 0.7, tow: 0.7, rash: 0.1 },
  'Oren Pike': { bold: 0.9, guard: 0.9, tow: 0.2, rash: 0.6 },
  'Lys Moreau': { bold: 0.6, guard: 0.3, tow: 0.9, rash: 0.5 },
  'Bram Hollow': { bold: 0.4, guard: 0.8, tow: 0.5, rash: 0.3 },
  'Edda Quill': { bold: 0.7, guard: 0.4, tow: 0.6, rash: 0.1 },
  'Rune Castel': { bold: 0.8, guard: 0.7, tow: 0.7, rash: 1 },
};
/** Ways to go wrong. twitch: a jerk of the stick. late: the brake comes too late and the bend gets wide. doubt: the hand leaves the throttle. */
const SLIPS = ['twitch', 'late', 'doubt'] as const;

const goal = new Vector3(), look = new Vector3(), side = new Vector3(), way = new Vector3(), spot = new Vector3();
const frame: Frame = { position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3() };
/** Escape directions tried in turn when the way ahead is blocked: yaw and climb offsets in radians. */
const ESCAPES = [[0.2, 0], [-0.2, 0], [0, 0.2], [0.35, 0.1], [-0.35, 0.1], [0, 0.4], [0.6, 0], [-0.6, 0], [0, -0.25]];

export interface Sky { course: Course; line: Line; obstacles: Obstacles; hazards: Hazards; powers: Powers; abilities: Abilities; flyers: Flyer[]; loose: Loose | null; time: number }

/** A computer pilot. It only writes Controls: no forces, no teleports. */
export class Rival {
  readonly talent: Talent;
  readonly nature: Nature;
  private readonly habit: { across: number; above: number; pace: number };
  private wait: number;
  private lane = 0; private rise = 0;
  private pass = 0; private passTime = 0;
  private towed: Flyer | null = null; private towBase = 0;
  private cover = 0; private coverTime = 0; private coverRest = 0;
  private slipKind: (typeof SLIPS)[number] = 'twitch';
  private dodgeYaw = 0; private dodgeClimb = 0; private dodgeTime = 0;
  private slip = 0; private slipTurn = 0; private slipPitch = 0; private untilSlip: number;
  private holdPower = 0; private rolled = false; private braced = false;
  /** Seconds until the next thought about an ability. */
  private muse: number;

  constructor(private readonly f: Flyer, skill: Skill, private readonly dice: Dice) {
    this.talent = TALENT[skill]; this.nature = NATURES[f.racer.outfit.name] ?? NATURES[OUTFITS[0].name];
    const s = this.talent.spread;
    this.habit = { across: dice.range(-s, s), above: dice.range(-0.5, 0.5) * s, pace: dice.range(-0.035, 0.025) };
    this.wait = dice.next() * this.talent.reaction;
    this.untilSlip = this.nextSlip(); this.muse = dice.range(6, 14);
  }

  private nextSlip(): number { return this.dice.range(0.5, 1.5) * this.talent.mistakes * (1.25 - 0.5 * this.nature.rash); }

  think(dt: number, sky: Sky, leader: Flyer | null): void {
    const c = this.f.controls, r = this.f.racer, t = this.talent;
    c.roll = 0; c.power = c.tap = false; c.ability = null; this.muse -= dt;
    this.passTime -= dt; this.dodgeTime -= dt; this.slip -= dt; this.untilSlip -= dt; this.wait -= dt; this.coverTime -= dt; this.coverRest -= dt;
    if (r.power) this.holdPower += dt; else this.holdPower = 0;
    if (this.wait > 0) return;
    this.wait += t.reaction;
    // In the ice there is one thing to do. Quick hands are out sooner.
    if (r.frozen > 0) { c.tap = this.dice.chance(0.15 + 0.5 * t.reflex); return; }

    const s = r.along, v = Math.max(this.f.speed, 20);
    this.traffic(sky, v); this.watch(sky, v);

    // Aim at the line ahead, shifted into the rider's own lane, a pass, or towards a relic.
    const reach = 22 + v * 0.62;
    sky.course.frame(s + reach, frame);
    sky.line.at(s + reach, goal);
    let across = this.habit.across + Math.sin(sky.time * 0.31 + r.id * 2.1) * t.spread * 0.35, above = this.habit.above;
    if (this.passTime > 0) across += this.pass; else if (this.coverTime > 0) across += this.cover;
    const relic = r.power ? undefined : sky.powers.relics.find((x) => x.away === 0 && sky.course.wrap(x.along - s) < 170);
    if (relic && relic.across * (r.id % 3 - 1) >= 0) { sky.course.frame(relic.along, frame); goal.copy(relic.at); across = above = 0; if (sky.course.wrap(relic.along - s) < 30) goal.addScaledVector(frame.forward, 30); }
    const orb = relic ? undefined : this.wanted(sky, s);
    if (orb) { sky.course.frame(orb.along, frame); goal.copy(orb.at); across = above = 0; if (sky.course.wrap(orb.along - s) < 30) goal.addScaledVector(frame.forward, 30); }
    this.lane += (across - this.lane) * Math.min(1, t.reaction * 2.2); this.rise += (above - this.rise) * Math.min(1, t.reaction * 2.2);
    goal.addScaledVector(frame.right, this.lane).addScaledVector(frame.up, this.rise);
    if (!relic && !orb && this.towed && this.passTime <= 0) {
      // Into the calm air behind the rider ahead: aim at a point on their track instead of the own lane.
      const o = this.towed;
      spot.copy(o.at).addScaledVector(o.velocity, Math.max(0, reach - this.towBase) / Math.max(o.speed, 20)).sub(goal).clampLength(0, 14);
      goal.addScaledVector(spot, 0.35 + 0.5 * this.nature.tow);
    }
    // Stay inside the ring tube, whatever the lane says.
    if (!relic && !orb) {
      side.subVectors(goal, frame.position);
      const out = side.length();
      if (out > 15.5) goal.copy(frame.position).addScaledVector(side, 15.5 / out);
    }
    const floor = Math.max(sky.obstacles.world.ground(goal.x, goal.z), 0) + 6;
    if (goal.y < floor) goal.y = floor;

    look.subVectors(goal, this.f.at);
    let yaw = Math.atan2(-look.x, -look.z), climb = Math.asin(clamp(look.y / Math.max(1, look.length()), -1, 1));
    if (this.dodgeTime > 0) { yaw += this.dodgeYaw; climb += this.dodgeClimb; }
    // Steer the motion, not the nose, onto the goal.
    const course = Math.atan2(-this.f.velocity.x, -this.f.velocity.z), error = wrapAngle(yaw - this.f.yaw) * 0.75 + wrapAngle(yaw - course) * 0.25;
    c.turn = clamp(-error * 3.1, -1, 1); c.pitch = clamp(climb / T.maxClimb, -1, 1);
    if (Math.abs(c.pitch) < 0.031) c.pitch = 0.031 * (climb < 0 ? -1 : 1);

    if (this.untilSlip < 0) {
      this.untilSlip = this.nextSlip(); this.slip = this.dice.range(0.35, 0.95) * (0.8 + 0.4 * this.nature.rash);
      this.slipKind = SLIPS[(this.dice.next() * SLIPS.length) | 0];
      this.slipTurn = this.dice.range(-0.75, 0.75); this.slipPitch = this.dice.range(-0.25, 0.4);
    }
    if (this.slip > 0 && this.slipKind === 'late') c.turn *= 0.45;
    else if (this.slip > 0 && this.slipKind === 'twitch') { c.turn = clamp(c.turn * 0.4 + this.slipTurn, -1, 1); c.pitch = clamp(c.pitch + this.slipPitch, -1, 1); }

    this.pace(sky, v, Math.abs(error), leader); this.powers(sky); this.abilities(sky, v, Math.abs(error));
  }

  /** Throttle, brake and boost, with a gentle pull towards the best human: at most 5 % of the engine. */
  private pace(sky: Sky, v: number, error: number, leader: Flyer | null): void {
    const c = this.f.controls, r = this.f.racer, t = this.talent;
    const gap = leader && !leader.racer.done ? clamp((leader.racer.travelled - r.travelled) / 450, -1, 1) : 0;
    c.throttle = clamp(t.throttle + this.habit.pace + gap * 0.05, 0.5, 1);
    const daring = Math.sqrt(T.maxLift * (1 + (T.surgeLift - 1) * this.f.rush) * 0.9 * sky.line.tightest(r.along + 10, r.along + 10 + v * 1.3)) * t.nerve;
    c.brake = v > daring * 1.06 || (error > 0.75 && v > 45);
    if (this.slip > 0) { if (this.slipKind === 'late') c.brake = false; else if (this.slipKind === 'doubt') c.throttle *= 0.45; }
    const from = clamp(t.boostFrom - gap * 0.12, 0.3, 1);
    const calm = error < 0.16 && v < daring * 0.93 && this.dodgeTime <= 0 && this.slip <= 0;
    c.boost = calm && (r.boosting ? r.charge > t.boostTo : r.charge >= from || (this.passTime > 0 && r.charge > from * 0.6));
  }

  /**
   * Racing with others: sits in a wake until the pull is worth a pass, then swings out on the freer side with boost;
   * covers the line once against a rider who closes in from behind; and gives room to a rider alongside, more or less of it.
   */
  private traffic(sky: Sky, v: number): void {
    const { bold, guard, tow } = this.nature;
    way.copy(this.f.velocity).multiplyScalar(1 / v);
    side.set(Math.cos(this.f.yaw), 0, -Math.sin(this.f.yaw));
    this.towed = null;
    let nearest = T.slipstreamReach * (0.35 + 0.65 * tow);
    for (const o of sky.flyers) {
      if (o === this.f || o.racer.out) continue;
      spot.subVectors(o.at, this.f.at);
      const d = spot.length();
      if (d > 50) continue;
      const along = spot.dot(way), across = spot.dot(side), closing = this.f.speed - o.speed;
      if (Math.abs(along) < 7 && d < 9) { this.pass = (across > 0 ? -1 : 1) * (7 - 3.5 * bold); this.passTime = 0.5; this.towed = null; return; }
      if (along > 0 && Math.abs(across) < 5 && Math.abs(spot.y) < 5 && this.passTime <= 0) {
        const contact = along / Math.max(closing, 0.1);
        if (contact < 1.6 || (along < 12 && closing > -2)) { this.pass = (across > 0 ? -1 : 1) * (8.5 - 2.5 * bold); this.passTime = 1.3; }
      }
      if (along > 9 && along < nearest && Math.abs(across) < 6 + 9 * tow && closing > -9 && !o.racer.done) { nearest = along; this.towed = o; this.towBase = along; }
      if (along < -5 && along > -30 && closing < -1 && Math.abs(across) < 13 && this.coverRest <= 0) {
        // One move only, as the rules of honour ask. Whether it is made is a matter of character.
        this.coverRest = 5;
        if (this.dice.chance(guard * 0.85)) { this.cover = clamp(across, -6.5, 6.5); this.coverTime = 1.6; }
      }
    }
    // The slingshot: the wake has given its pull and the reserve is there, so out and past.
    if (this.towed && nearest < 26 && this.passTime <= 0 && this.f.slipstream > 0.5 && this.f.racer.charge > 0.35 + 0.35 * tow) {
      this.pass = (spot.subVectors(this.towed.at, this.f.at).dot(side) > 0 ? -1 : 1) * (8 - 2 * bold); this.passTime = 1.8; this.towed = null;
    }
  }

  /** Looks down the flight path for walls and moving hazards and picks the clearest way round. */
  private watch(sky: Sky, v: number): void {
    way.copy(this.f.velocity).multiplyScalar(1 / v);
    const far = 14 + v * 1.05, blocked = this.free(sky, way, far, v);
    if (blocked >= far) return;
    let best = blocked, yaw = 0, climb = 0;
    const y = Math.atan2(-way.x, -way.z), e = Math.asin(clamp(way.y, -1, 1));
    for (const [dy, dc] of ESCAPES) {
      const free = this.free(sky, heading(y + dy, clamp(e + dc, -1.2, 1.2), look), far, v) * (1 - 0.12 * Math.hypot(dy, dc));
      if (free > best * 1.05) { best = free; yaw = dy; climb = dc; }
    }
    this.dodgeYaw = yaw * 1.5; this.dodgeClimb = climb * 1.5; this.dodgeTime = yaw || climb ? 0.28 : 0;
  }

  private free(sky: Sky, direction: Vector3, far: number, v: number): number {
    let d = sky.obstacles.world.cast(this.f.at, direction, far);
    if (sky.loose) d = sky.loose.ahead(this.f.at, direction, d, v, this.f.racer.along);
    const bodies = sky.hazards.bodies;
    for (let i = 0; i < bodies.length; i++) {
      if (!sky.hazards.near(i, this.f.racer.along)) continue;
      const b = bodies[i];
      spot.subVectors(sky.hazards.ahead(i, this.f.at.distanceTo(b.at) / v), this.f.at);
      const along = spot.dot(direction);
      if (along > 0 && along < d && spot.lengthSq() - along * along < (b.radius + 3) ** 2) d = along;
    }
    return d;
  }

  private powers(sky: Sky): void {
    const r = this.f.racer, c = this.f.controls, threat = sky.powers.threat(this.f);
    if (threat === Infinity) this.rolled = false;
    else if (threat < 45 && !this.rolled) {
      this.rolled = true;
      if (r.power === 'ward') { c.power = true; return; }
      if (this.dice.chance(this.talent.reflex)) c.roll = this.dice.chance(0.5) ? 1 : -1;
    }
    // The wall of snow is in sight: a ward in time takes it.
    const front = sky.abilities.coming(this.f);
    if (front > 160) this.braced = false;
    else if (!this.braced && r.power === 'ward') { this.braced = true; if (this.dice.chance(this.talent.reflex)) { c.power = true; return; } }
    if (!r.power || this.holdPower < 4.5 - 3.5 * this.nature.bold) return;
    if (r.power === 'ward') c.power = this.holdPower > 9;
    else if (r.power === 'flare') c.power = !!sky.powers.target(this.f, sky.flyers);
    else {
      for (const o of sky.flyers) {
        if (o === this.f || o.racer.out) continue;
        const gap = o.racer.travelled - r.travelled;
        if (gap > -8 && gap < 42 && o.at.distanceToSquared(this.f.at) < 42 * 42) c.power = true;
      }
    }
  }

  /** An orb ahead that this rider goes for. Everyone has kinds they like, so that not the whole field turns to each of them. */
  private wanted(sky: Sky, s: number) {
    const r = this.f.racer;
    // Who loves a wake does not leave it for an orb.
    if (r.done || r.surged > 0 || (this.towed && this.nature.tow > 0.75)) return undefined;
    for (const orb of sky.abilities.orbs) {
      const ahead = sky.course.wrap(orb.along - s);
      if (orb.away > 0 || ahead > 170 || ahead < 4 || r.abilities[orb.kind] >= ABILITY_STORE) continue;
      if ((ABILITIES.findIndex((a) => a.kind === orb.kind) + r.id) % 3 === 0) return orb;
    }
    return undefined;
  }

  /**
   * Thinks every few seconds about what is in the store, bold riders sooner. surge: to pass on a stretch that is open enough.
   * gate: where the bends are tight, or to catch up. thunder: in the thick of the field. frost: from behind.
   * Whoever sits well in a wake stays there and keeps surge and gate for later.
   */
  private abilities(sky: Sky, v: number, error: number): void {
    const { f } = this, r = f.racer, store = r.abilities;
    if (this.muse > 0 || r.done || r.shocked > 0) return;
    this.muse = this.dice.range(0.5, 1.2);
    if (store.surge + store.thunder + store.gate + store.frost === 0) return;
    let close = 0, front = 0, human = false, lead = Infinity, back = Infinity;
    for (const o of sky.flyers) {
      if (o === f || o.racer.out || o.racer.done) continue;
      const gap = o.racer.travelled - r.travelled, far = o.at.distanceTo(f.at);
      if (far < T.thunderRadius * 0.8) { close++; if (gap > -10) front++; }
      if (far < T.thunderRadius + 40 && o.racer.human) human = true;
      if (gap > 0) lead = Math.min(lead, gap); else back = Math.min(back, -gap);
    }
    const { nature, talent, dice } = this, content = !!this.towed && dice.chance(nature.tow), { abilities } = sky, peace = abilities.peace > T.peace, bend = sky.line.tightest(r.along, r.along + 420);
    const behind = lead < Infinity;
    let pick: AbilityKind | null = null;
    if (store.frost > 0 && behind && peace && abilities.calm > T.blizzardRest && dice.chance(0.12 + 0.1 * nature.rash)) pick = 'frost';
    else if (store.thunder > 0 && (peace || !human) && (front > 1 || (front > 0 && close > 0 && nature.bold > 0.45)) && dice.chance(0.3 + 0.4 * nature.bold)) pick = 'thunder';
    else if (store.gate > 0 && !content && abilities.room(f) && v > 45 && (bend < 210 || (behind && lead > 60)) && dice.chance(0.2 + 0.3 * talent.nerve)) pick = 'gate';
    else if (store.surge > 0 && !content && bend > 235 - 60 * nature.bold && error < 0.2 && this.dodgeTime <= 0 && (behind || back < 60) && dice.chance(0.3 + 0.3 * nature.bold)) pick = 'surge';
    if (!pick) return;
    this.f.controls.ability = pick;
    this.muse = this.dice.range(14, 26) * talent.patience * (1.3 - 0.5 * nature.bold);
  }
}
