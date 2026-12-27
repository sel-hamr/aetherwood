import { Vector3 } from 'three';
import type { Course } from '../shared/course';
import type { Signals } from '../shared/signals';
import type { PowerKind, Solids } from '../shared/types';
import type { Flyer } from './flyer';
import type { Loose } from './loose';
import type { Dice } from './maths';
import { TUNE as T } from './tuning';

export interface Relic { at: Vector3; along: number; across: number; /** Seconds until it is back, 0 when present. */ away: number }
export interface Flare { at: Vector3; velocity: Vector3; owner: number; target: number; /** Seconds left, 0 when unused. */ life: number }

const to = new Vector3(), ahead = new Vector3();

/** Relic pick-ups and the three powers. */
export class Powers {
  readonly relics: Relic[] = [];
  readonly flares: Flare[] = Array.from({ length: 12 }, () => ({ at: new Vector3(), velocity: new Vector3(), owner: 0, target: 0, life: 0 }));

  constructor(course: Course, private readonly solids: Solids, private readonly signals: Signals, private readonly dice: Dice, private readonly loose: Loose | null) {
    const gap = course.length / course.rings.length;
    for (let ring = 2; ring < course.rings.length; ring += 3) {
      const along = (ring + 0.5) * gap, f = course.frame(along);
      for (const across of [-13, 0, 13]) {
        this.relics.push({ at: f.position.clone().addScaledVector(f.right, across).addScaledVector(f.up, across ? 3 : -5), along, across, away: 0 });
      }
    }
  }

  step(dt: number, flyers: Flyer[]): void {
    for (const relic of this.relics) {
      if (relic.away > 0) { relic.away = Math.max(0, relic.away - dt); continue; }
      for (const f of flyers) {
        if (f.racer.out || f.at.distanceToSquared(relic.at) > T.relicReach * T.relicReach) continue;
        relic.away = T.relicReturn;
        // With full hands the relic still fills the boost reserve.
        if (f.racer.power) f.racer.charge = Math.min(1, f.racer.charge + 0.25);
        else f.racer.power = this.draw(f, flyers.length);
        this.signals.send('pickup', { racer: f.racer.id, kind: f.racer.power });
        break;
      }
    }
    for (const flare of this.flares) if (flare.life > 0) this.guide(flare, dt, flyers);
  }

  /** The leader meets wards more often, the back of the field flares. Everything else is luck. */
  private draw(f: Flyer, field: number): PowerKind {
    if (field === 1) return 'gust'; // Alone, a push forward is the only power of use, and a trial leaves nothing to luck.
    const back = field > 1 ? (f.racer.rank - 1) / (field - 1) : 0, roll = this.dice.next();
    const ward = 0.5 - 0.25 * back, flare = f.racer.rank === 1 ? 0.05 : 0.25 + 0.2 * back;
    return roll < ward ? 'ward' : roll < ward + flare ? 'flare' : 'gust';
  }

  /** The rider a flare would chase: the closest one ahead inside a cone. */
  target(f: Flyer, flyers: Flyer[]): Flyer | null {
    let best: Flyer | null = null, bestScore = Infinity;
    ahead.copy(f.velocity).normalize();
    for (const o of flyers) {
      if (o === f || o.racer.done || o.ghost > 0) continue;
      to.subVectors(o.at, f.at);
      const d = to.length(), facing = to.dot(ahead) / Math.max(d, 1e-3);
      if (d > T.flareReach || facing < 0.75) continue;
      const score = d * (2 - facing);
      if (score < bestScore) { bestScore = score; best = o; }
    }
    return best;
  }

  use(f: Flyer, flyers: Flyer[]): void {
    const kind = f.racer.power;
    if (!kind || f.racer.frozen > 0) return;
    let target: Flyer | null = null;
    if (kind === 'ward') f.racer.warded = T.wardTime;
    else if (kind === 'gust') this.gust(f, flyers);
    else {
      target = this.target(f, flyers);
      const flare = this.flares.find((x) => x.life <= 0);
      if (!flare) return;
      ahead.copy(f.velocity).normalize();
      flare.at.copy(f.at).addScaledVector(ahead, 3); flare.velocity.copy(ahead).multiplyScalar(Math.max(T.flareSpeed, f.speed + 60));
      flare.owner = f.racer.id; flare.target = target ? target.racer.id : -1; flare.life = T.flareLife;
    }
    f.racer.power = null; f.racer.cast = 0; f.racer.casting = kind;
    this.signals.send('power', { racer: f.racer.id, kind, target: target ? target.racer.id : null });
  }

  private gust(f: Flyer, flyers: Flyer[]): void {
    ahead.copy(f.velocity).normalize();
    for (const o of flyers) {
      if (o === f || o.ghost > 0) continue;
      to.subVectors(o.at, f.at);
      const d = to.length();
      if (d > T.gustReach) continue;
      to.multiplyScalar(1 / Math.max(d, 0.5)).addScaledVector(ahead, -0.4 * to.dot(ahead)).normalize();
      if (!this.strike(o, f, 0.55)) continue;
      to.multiplyScalar(T.gustPush * (1.2 - (0.7 * d) / T.gustReach));
      o.velocity.multiplyScalar(0.88).add(to); o.jolt(to);
    }
    f.velocity.addScaledVector(ahead, 7);
    this.loose?.blast(f.at, T.gustReach * 0.7, T.gustPressure);
  }

  /** Returns false when a ward took the blow, or right after another hit. */
  private strike(victim: Flyer, by: Flyer, stun: number): boolean {
    if (victim.mercy > 0) return false;
    victim.mercy = T.mercy;
    if (victim.racer.warded > 0) { victim.racer.warded = 0; return false; }
    victim.racer.stunned = Math.max(victim.racer.stunned, stun);
    this.signals.send('hit', { racer: victim.racer.id, by: by.racer.id });
    return true;
  }

  private guide(flare: Flare, dt: number, flyers: Flyer[]): void {
    flare.life -= dt;
    const speed = flare.velocity.length(), target = flare.target >= 0 ? flyers[flare.target] : null;
    if (target) {
      to.subVectors(target.at, flare.at);
      const d = to.length();
      if (d < 3.8 && target.racer.spin === 0 && target.ghost <= 0) {
        if (this.strike(target, flyers[flare.owner], 0.95)) {
          target.velocity.multiplyScalar(0.72).addScaledVector(flare.velocity, 0.03); target.velocity.y += 5;
          target.jolt(to.copy(flare.velocity).multiplyScalar(0.09).setY(8));
          target.racer.charge *= 0.6;
        }
        this.explode(flare);
        return;
      }
      // A barrel roll at the right moment shakes the flare off for good.
      if (target.racer.spin > 0 && d < 40) flare.target = -1;
      else {
        to.addScaledVector(target.velocity, d / Math.max(speed, 1)).normalize();
        ahead.copy(flare.velocity).multiplyScalar(1 / speed);
        const angle = ahead.angleTo(to);
        if (angle > 1e-4) ahead.lerp(to, Math.min(1, (T.flareTurn * dt) / angle)).normalize();
        flare.velocity.copy(ahead).multiplyScalar(speed);
      }
    }
    if (this.solids.cast(flare.at, ahead.copy(flare.velocity).normalize(), speed * dt) < speed * dt) { this.explode(flare); return; }
    if (this.loose?.crosses(flare.at, to.copy(flare.velocity).multiplyScalar(dt), flyers[flare.owner].racer.along + flare.at.distanceTo(flyers[flare.owner].at))) { this.explode(flare); return; }
    flare.at.addScaledVector(flare.velocity, dt);
  }

  private explode(flare: Flare): void { flare.life = 0; this.loose?.blast(flare.at, T.flareBlast, T.flarePressure); }

  /** The closest flare chasing this rider. */
  chasing(f: Flyer): Flare | null {
    let best: Flare | null = null, nearest = Infinity;
    for (const flare of this.flares) {
      if (flare.life <= 0 || flare.target !== f.racer.id) continue;
      const d = flare.at.distanceToSquared(f.at);
      if (d < nearest) { nearest = d; best = flare; }
    }
    return best;
  }

  /** How far away it is, or Infinity. */
  threat(f: Flyer): number { const flare = this.chasing(f); return flare ? flare.at.distanceTo(f.at) : Infinity; }
}
