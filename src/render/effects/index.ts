import { Color, Vector3 } from 'three';
import type { Effects, Game, PowerKind, Quality, Racer, RiderModel, World } from '../../shared/types';
import { rim } from '../air';
import type { Mood } from '../looks';
import { currentMood, prepare } from '../renderer';
import { focus, guest, lenses } from '../stage';
import { Abilities } from './abilities';
import { Bolts } from './bolts';
import { Particles, SHAPE, type Grain } from './particles';
import { Shells } from './shells';
import { Trails } from './trails';
import { Weather } from './weather';

const WHITE = new Color(1, 1, 1);
const POWER_COLOUR: Record<PowerKind, Color> = { gust: new Color('#c9f2ff'), ward: new Color('#ffd27a'), flare: new Color('#ff7a35') };
const DENSITY: Record<Quality, number> = { low: 0.35, medium: 0.65, high: 1, ultra: 1.5 };
/** Beyond this distance small effects cannot be seen and are not made. */
const SIGHT = 420;

const grain = (shape: keyof typeof SHAPE, colour: Color | string, strength: number, life: number, size: number, grow = 0, drag = 0, fall = 0): Grain =>
  ({ shape: SHAPE[shape], colour: new Color(colour), strength, life, size, grow, drag, fall });

const SPARK = grain('streak', '#ffb35c', 8, 0.8, 0.012, 0, 1.6, 12);
const TINTED = grain('streak', '#ffffff', 4, 0.5, 0.009, 0, 2.4, 0);
const DROP = grain('streak', '#dfeaf0', 1.1, 0.9, 0.018, 0, 0.5, 13);
const SPLASH = grain('streak', '#e6eef2', 0.9, 0.22, 0.008, 0, 0.5, 13);
const CHIP = grain('chip', '#6f685c', 1, 1.5, 0.09, 0, 0.7, 11);
const SHARD = grain('chip', '#4fb7b4', 1, 1.6, 0.07, 0, 0.5, 11);
const CRUMB = grain('chip', '#6f685c', 1, 1.1, 0.045, 0, 1.1, 10);
const DUST = grain('puff', '#b09a72', 0.34, 1.9, 1.1, 3.4, 1.5, -0.5);
const SAND = grain('puff', '#c2a67c', 0.4, 1.6, 0.9, 3.0, 1.7, 0.4);
const GRIT = grain('puff', '#8d867a', 0.5, 1.1, 0.5, 2.4, 2.2, -0.4);
const MISTY = grain('puff', '#eef4f6', 0.62, 1.25, 0.8, 3.4, 1.6, 1.6);
const SMOKE = grain('puff', '#4a4038', 0.5, 1.5, 0.9, 3, 1.8, -1.2);
const LEAF = grain('leaf', '#5c5a1e', 1, 2.6, 0.085, 0, 0.9, 1.1);
const FLASH = grain('spot', '#ffffff', 2, 0.2, 1.4, 5);
const GLINT = grain('spot', '#ffffff', 5, 0.8, 0.04, 0, 2.6, -1);
const CINDER = grain('spot', '#ff7a2a', 4, 1.5, 0.03, 0, 1.2, -0.8);
/** Leaves on the ground of the forest, and what the other regions let fly. */
const LITTER = ['#4a5220', '#7d5a1c', '#96741f', '#7a1c14', '#3c481c'].map((c) => new Color(c));
const PETAL = new Color('#8e1220'), ASH = new Color('#3b3632');

class AetherEffects implements Effects {
  private readonly particles = new Particles();
  private readonly trails = new Trails();
  private readonly weather = new Weather();
  private readonly shells = new Shells();
  private readonly mood: Mood;
  private readonly bolts: Bolts;
  private readonly abilities: Abilities;
  private racers: Racer[] = [];
  private models: RiderModel[] = [];
  private readonly glow = Array.from({ length: 12 }, () => new Color());
  /** Metres flown since the last puff, and the ward seconds of the last frame, per racer. */
  private readonly owed = new Float32Array(12);
  private readonly wards = new Float32Array(12);
  private readonly at = new Vector3();
  private readonly way = new Vector3();
  private readonly side = new Vector3();
  private readonly eye = new Vector3();
  private readonly pace = new Vector3();
  private rush = 0;

  constructor(private readonly game: Game, private readonly world: World) {
    this.mood = currentMood();
    this.bolts = new Bolts(game, world);
    this.abilities = new Abilities(game, world, this.particles, this.shells);
    this.eye.copy(game.camera.position);
    const on = game.signals;
    on.on('crash', ({ racer, at, force }) => {
      const r = this.racers[racer];
      if (!r || !this.seen(at)) return;
      const hard = Math.min(1, force / 30);
      this.burst(SPARK, at, 12 + hard * 60, 5 + force * 0.35, r.velocity, 0.45);
      this.burst(CHIP, at, 5 + hard * 22, 4 + hard * 8, r.velocity, 0.2);
      this.burst(GRIT, at, 4 + hard * 7, 3.5, r.velocity, 0.14);
      this.flash(at, SPARK.colour, 0.8 + hard);
      if (hard > 0.5) this.shells.wave('shock', at, SPARK.colour, 5, 0.3);
    });
    on.on('bump', ({ a, b, force }) => {
      const p = this.racers[a], q = this.racers[b];
      if (!p || !q || !this.seen(p.position)) return;
      this.at.addVectors(p.position, q.position).multiplyScalar(0.5); this.at.y += 0.3;
      this.burst(SPARK, this.at, Math.min(40, 10 + force * 3), 7, p.velocity, 0.85);
      this.flash(this.at, SPARK.colour, 0.8);
    });
    on.on('boost', ({ racer, on: lit }) => {
      const r = this.racers[racer];
      if (!r || !lit || !this.seen(r.position)) return;
      this.engine(racer, this.at);
      this.way.copy(r.velocity).normalize();
      this.side.copy(r.velocity).addScaledVector(this.way, -16);
      this.tint(TINTED, this.glow[racer]); this.burst(TINTED, this.at, 16, 5, this.side, 1);
      this.trails.flare(racer, 0.9);
      this.shells.wave('shock', this.at, this.glow[racer], 5.5, 0.32, r.position);
    });
    on.on('pickup', ({ racer, kind }) => {
      const r = this.racers[racer];
      if (!r || !this.seen(r.position)) return;
      this.tint(GLINT, POWER_COLOUR[kind]); this.burst(GLINT, r.position, 40, 7, r.velocity, 0.96);
      this.shells.wave('ripple', r.position, POWER_COLOUR[kind], 3.6, 0.45, r.position);
    });
    on.on('ring', ({ racer, index, perfect }) => {
      const r = this.racers[racer], ring = game.course.rings[index];
      if (!r?.human || !perfect || !ring) return;
      // The ring lets go of its light: sparks leave its whole edge and travel on with the rider.
      this.tint(GLINT, POWER_COLOUR.ward);
      const n = 90 * Math.min(1, DENSITY[game.quality] + 0.15);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.2832 + Math.random() * 0.06, c = Math.cos(a), s = Math.sin(a), out = 3 + Math.random() * 9, on = 0.55 + Math.random() * 0.4;
        this.side.copy(ring.right).multiplyScalar(c).addScaledVector(ring.up, s);
        this.at.copy(ring.position).addScaledVector(this.side, ring.radius * 0.95);
        this.particles.add(GLINT, this.at, this.side.x * -out + r.velocity.x * on, this.side.y * -out + r.velocity.y * on, this.side.z * -out + r.velocity.z * on);
      }
      this.shells.wave('shock', ring.position, WHITE, 46, 0.7);
    });
    on.on('go', () => {
      this.racers.forEach((r, i) => {
        if (!this.seen(r.position)) return;
        this.engine(i, this.at);
        this.trails.flare(i, 0.8 + r.rev);
        this.way.set(0, 0, 1).applyQuaternion(r.orientation);
        this.side.copy(this.way).multiplyScalar(22);
        this.tint(TINTED, this.glow[i]); this.burst(TINTED, this.at, 14 + r.rev * 14, 8, this.side, 1);
        this.shells.wave('shock', this.at, this.glow[i], r.human ? 13 : 8, 0.5);
        const land = Math.max(0, this.world.solids.ground(r.position.x, r.position.z)), high = r.position.y - land;
        if (high > 26) return;
        // The blast presses a ring of dust and leaves out of the meadow.
        this.at.set(r.position.x, land + 0.4, r.position.z);
        for (let k = 0; k < 22; k++) {
          const a = Math.random() * 6.2832, v = (9 + Math.random() * 9) * (1 - high / 40);
          this.particles.add(DUST, this.at, Math.cos(a) * v + this.way.x * 9, 1.2, Math.sin(a) * v + this.way.z * 9);
          if (k % 2) this.litter(this.at, Math.cos(a) * v * 1.2, 4 + Math.random() * 4, Math.sin(a) * v * 1.2);
        }
      });
    });
    on.on('knock', ({ racer, at, force, mass }) => {
      const r = this.racers[racer];
      if (!r || !this.seen(at)) return;
      const hard = Math.min(1, (force / 40) * Math.min(1.4, 0.35 + Math.log10(1 + mass) * 0.32));
      this.burst(CRUMB, at, 3 + hard * 22, 3 + hard * 9, r.velocity, 0.3);
      this.burst(GRIT, at, 1 + hard * 6, 2 + hard * 3, r.velocity, 0.2);
      if (hard > 0.3) { this.burst(SPARK, at, hard * 26, 5 + hard * 8, r.velocity, 0.6); this.burst(CHIP, at, hard * 9, 7, r.velocity, 0.25); }
      if (hard > 0.7) this.shells.wave('shock', at, WHITE, 5, 0.3);
    });
    on.on('shatter', ({ kind, at, velocity }) => {
      if (!this.seen(at)) return;
      if (kind === 'lantern') {
        this.burst(SHARD, at, 34, 9, velocity, 0.7);
        this.burst(CINDER, at, 34, 7, velocity, 0.6);
        this.burst(SPARK, at, 16, 11, velocity, 0.6);
        this.flash(at, CINDER.colour, 2);
      } else {
        this.burst(CHIP, at, 30, 9, velocity, 0.6); this.burst(CRUMB, at, 34, 12, velocity, 0.6); this.burst(GRIT, at, 11, 5, velocity, 0.4);
      }
      this.shells.wave('shock', at, WHITE, 7, 0.35);
    });
    on.on('knockout', ({ racer }) => {
      const r = this.racers[racer];
      if (!r || !this.seen(r.position)) return;
      // The glider burns out: its light leaves upwards, ash stays behind.
      this.side.copy(r.velocity).multiplyScalar(0.5); this.side.y += 10;
      this.tint(GLINT, this.glow[racer]); this.burst(GLINT, r.position, 80, 8, this.side, 1);
      this.burst(SMOKE, r.position, 14, 4, r.velocity, 0.35);
      this.litterOf(ASH, r.position, 24, 7, r.velocity);
      this.shells.wave('ripple', r.position, this.glow[racer], 11, 0.9);
      this.shells.wave('shock', r.position, WHITE, 16, 0.7);
      this.flash(r.position, this.glow[racer], 2.4);
    });
    on.on('power', ({ racer, kind }) => {
      const r = this.racers[racer];
      if (!r || !this.seen(r.position)) return;
      this.way.copy(r.velocity).normalize();
      if (kind === 'gust') {
        this.shells.wave('gust', r.position, POWER_COLOUR.gust, 55, 0.95);
        this.shells.wave('gust', r.position, POWER_COLOUR.gust, 30, 0.7);
        this.burst(MISTY, r.position, 20, 34, r.velocity, 0.75);
        this.tint(TINTED, POWER_COLOUR.gust); this.burst(TINTED, r.position, 40, 42, r.velocity, 0.75);
      } else if (kind === 'flare') {
        this.at.copy(r.position).addScaledVector(this.way, 2.4);
        this.side.copy(r.velocity).addScaledVector(this.way, 45);
        this.burst(SPARK, this.at, 46, 9, this.side, 0.9);
        this.flash(this.at, POWER_COLOUR.flare, 1.4); this.shells.wave('shock', this.at, POWER_COLOUR.flare, 6, 0.3);
      } else {
        this.shells.wave('ripple', r.position, POWER_COLOUR.ward, 4.4, 0.5, r.position);
        this.tint(GLINT, POWER_COLOUR.ward); this.burst(GLINT, r.position, 30, 5, r.velocity, 1);
      }
    });
    on.on('hit', ({ racer }) => {
      const r = this.racers[racer];
      if (!r || !this.seen(r.position)) return;
      this.shells.wave('blast', r.position, POWER_COLOUR.flare, 5.5, 0.6, r.position);
      this.burst(SPARK, r.position, 70, 17, r.velocity, 0.85);
      this.burst(SMOKE, r.position, 12, 6, r.velocity, 0.75);
      this.burst(CINDER, r.position, 40, 9, r.velocity, 0.8);
      this.flash(r.position, POWER_COLOUR.flare, 2);
    });
    on.on('finish', ({ racer }) => {
      const r = this.racers[racer];
      if (!r?.human) return;
      this.tint(GLINT, WHITE); this.burst(GLINT, r.position, 60, 16, r.velocity, 0.98);
    });
  }

  follow(racers: Racer[], models: RiderModel[]): void {
    this.reset();
    this.racers = racers.slice(0, 12); this.models = models.slice(0, 12);
    this.racers.forEach((r, i) => this.glow[i].set(r.outfit.glow));
    for (const m of this.models) rim(m.root);
    this.trails.follow(this.racers, this.models); this.abilities.follow(this.racers, this.models);
  }

  reset(): void {
    this.racers = []; this.models = [];
    this.shownGuest = null;
    this.owed.fill(0); this.wards.fill(0); this.rush = 0;
    focus.on = false; lenses.clear();
    this.trails.follow(this.racers, this.models); this.particles.clear(); this.shells.clear(); this.abilities.reset();
  }

  update(game: Game): void {
    const { camera, dt } = game, density = DENSITY[game.quality];
    if (dt > 0) {
      this.pace.subVectors(camera.position, this.eye).divideScalar(dt);
      if (this.pace.lengthSq() < 260 * 260) this.particles.pace.value.lerp(this.pace, Math.min(1, dt * 14)); // a cut is not motion
    }
    this.eye.copy(camera.position);
    this.weather.density = Math.min(1, density);
    this.shells.begin(); lenses.clear(); this.bolts.update();
    let rush = 0;
    this.racers.forEach((r, i) => {
      this.shield(r, i, dt);
      if (r.human) rush = Math.min(1, Math.max(0, (r.velocity.length() - 62) / 60)) * (r.boosting ? 1 : 0.55);
      if (dt > 0 && !r.out && this.seen(r.position)) { this.wake(r, i, dt, density); this.hurt(r, dt); }
    });
    this.rush += (rush - this.rush) * Math.min(1, dt * 4);
    if (!this.racers.length && this.shownGuest !== guest.model) { this.shownGuest = guest.model; this.trails.follow(this.guests(), this.guestModels()); }
    const [me] = this.racers;
    if (me) this.aim(game, me);
    if (me) this.trails.update(game, this.racers, this.models);
    else if (guest.racer) this.trails.update(game, this.guests(), this.guestModels());
    this.abilities.update(dt);
    this.shells.finish(dt);
    if (dt > 0) this.splashes(dt, density);
    this.particles.update(game.clock);
    this.weather.update(game, this.mood, this.rush);
  }

  /** The lens stays on the player. In photo mode it takes the rider nearest to the middle of the picture, or the view itself when nobody is there. */
  private aim(game: Game, me: Racer): void {
    if (game.mode !== 'photo') { focus.on = true; focus.at.copy(me.position); return; }
    let best = 0.75;
    focus.on = false;
    game.camera.updateMatrixWorld();
    for (const r of this.racers) {
      this.at.copy(r.position).setY(r.position.y + 0.8);
      const far = this.at.distanceTo(game.camera.position), p = this.side.copy(this.at).project(game.camera), off = Math.hypot(p.x, p.y * 0.8) + far * 0.004;
      if (p.z < 1 && far < 90 && off < best) { best = off; focus.on = true; focus.at.copy(this.at); }
    }
  }

  private shield(r: Racer, i: number, dt: number): void {
    if (r.warded > 0) this.shells.ward(r.position, POWER_COLOUR.ward, Math.min(1, r.warded / 1.4), i * 0.31);
    else if (this.wards[i] > dt * 2 + 0.02 && this.seen(r.position)) {
      // It broke before its time ran out: it took a blow.
      this.shells.wave('ripple', r.position, POWER_COLOUR.ward, 5, 0.5, r.position);
      this.tint(GLINT, POWER_COLOUR.ward); this.burst(GLINT, r.position, 70, 15, r.velocity, 0.9);
    }
    this.wards[i] = r.warded;
  }

  /** Dust over land and spray over water, thrown up by a low pass. */
  private wake(r: Racer, i: number, dt: number, density: number): void {
    const land = this.world.solids.ground(r.position.x, r.position.z), water = land <= 0.05, high = r.position.y - Math.max(land, 0), reach = water ? 13 : 10;
    const speed = r.velocity.length();
    if (high > reach || speed < 18) { this.owed[i] = 0; return; }
    const near = 1 - high / reach, gap = 1.7 / (density * (0.25 + near));
    this.owed[i] += speed * dt;
    this.way.copy(r.velocity).divideScalar(speed); this.side.set(-this.way.z, 0, this.way.x).normalize();
    for (let n = 0; this.owed[i] > gap && n < 8; n++) {
      this.owed[i] -= gap;
      const hand = Math.random() < 0.5 ? -1 : 1, back = Math.random() * speed * dt + 1.5;
      this.at.copy(r.position).addScaledVector(this.way, -back).addScaledVector(this.side, hand * (0.6 + Math.random() * 1.2));
      this.at.y = Math.max(land, 0) + 0.25;
      const out = hand * (3 + Math.random() * 5) * near, up = (2.5 + Math.random() * 6) * near;
      if (water) {
        this.particles.add(MISTY, this.at, this.side.x * out + this.way.x * speed * 0.5, up, this.side.z * out + this.way.z * speed * 0.5);
        for (let k = 0; k < 5; k++) this.particles.add(DROP, this.at, this.side.x * out * (1 + Math.random()) + this.way.x * speed * 0.62, up * (1.1 + Math.random() * 1.3) + 1, this.side.z * out * (1 + Math.random()) + this.way.z * speed * 0.62);
        continue;
      }
      const wet = this.mood.level('wet');
      if (Math.random() < wet * 0.8) {
        this.particles.add(MISTY, this.at, this.side.x * out + this.way.x * speed * 0.5, up * 0.35, this.side.z * out + this.way.z * speed * 0.5);
        for (let k = 0; k < 3; k++) this.particles.add(DROP, this.at, this.side.x * out + this.way.x * speed * 0.6, up * (0.6 + Math.random()), this.side.z * out + this.way.z * speed * 0.6);
      } else this.particles.add(this.mood.weights[3] + this.mood.weights[4] > 0.5 ? SAND : DUST, this.at, this.side.x * out + this.way.x * speed * 0.5, up * 0.5, this.side.z * out + this.way.z * speed * 0.5);
      if (Math.random() < 0.25 + near * 0.5) this.litter(this.at, this.side.x * out * 1.4 + this.way.x * speed * 0.85, up * 0.9 + 2.5, this.side.z * out * 1.4 + this.way.z * speed * 0.85);
    }
  }

  /** One leaf, petal or flake of ash, whatever lies on the ground here. */
  private litter(at: Vector3, x: number, y: number, z: number): void {
    const w = this.mood.weights, roll = Math.random();
    if (roll < w[0]) this.tint(LEAF, LITTER[Math.floor(Math.random() * LITTER.length)]);
    else if (roll < w[0] + w[1] + w[2]) this.tint(LEAF, PETAL);
    else this.tint(LEAF, ASH);
    this.particles.add(LEAF, at, x, y, z);
  }
  private litterOf(colour: Color, at: Vector3, count: number, speed: number, carrier: Vector3): void { this.tint(LEAF, colour); this.burst(LEAF, at, count, speed, carrier, 0.5); }

  /** Drops of heavy rain that burst on the ground and the sea around the camera. */
  private splashes(dt: number, density: number): void {
    const rain = this.mood.level('rain'), { camera } = this.game;
    if (rain < 0.4) return;
    this.owedDrops += dt * 420 * rain * density;
    camera.getWorldDirection(this.way).setY(0).normalize();
    const lead = Math.min(28, this.particles.pace.value.length() * 0.3);
    for (; this.owedDrops >= 1; this.owedDrops--) {
      const far = 4 + Math.random() * 34, wide = (Math.random() - 0.5) * far * 1.5;
      this.at.set(camera.position.x + this.way.x * (far + lead) - this.way.z * wide, 0, camera.position.z + this.way.z * (far + lead) + this.way.x * wide);
      this.at.y = Math.max(0, this.world.solids.ground(this.at.x, this.at.z)) + 0.04;
      if (camera.position.y - this.at.y > 24) { this.owedDrops = 0; return; }
      for (let k = 0; k < 3; k++) this.particles.add(SPLASH, this.at, (Math.random() - 0.5) * 2.4, 1.3 + Math.random() * 1.3, (Math.random() - 0.5) * 2.4);
    }
  }
  private owedDrops = 0;

  private shownGuest: RiderModel | null = null;
  private readonly guestList: [Racer[], RiderModel[]] = [[], []];
  private guests(): Racer[] { const [list] = this.guestList; list.length = 0; if (guest.racer) list.push(guest.racer); return list; }
  private guestModels(): RiderModel[] { const [, list] = this.guestList; list.length = 0; if (guest.model) list.push(guest.model); return list; }

  private hurt(r: Racer, dt: number): void {
    if (r.stunned <= 0) return;
    if (Math.random() < dt * 40) this.burst(SPARK, r.position, 3, 5, r.velocity, 0.8);
    if (Math.random() < dt * 16) this.burst(SMOKE, r.position, 1, 1.5, r.velocity, 0.4);
  }

  /** Grains in all directions, on top of a share of the carrier's own velocity. */
  private burst(g: Grain, at: Vector3, count: number, speed: number, carrier: Vector3, share: number): void {
    const n = count * Math.min(1.2, DENSITY[this.game.quality] + 0.15);
    for (let i = 0; i < n; i++) {
      const y = Math.random() * 2 - 1, a = Math.random() * 6.2832, flat = Math.sqrt(1 - y * y), v = speed * (0.35 + 0.65 * Math.random());
      this.particles.add(g, at, Math.cos(a) * flat * v + carrier.x * share, y * v + carrier.y * share, Math.sin(a) * flat * v + carrier.z * share);
    }
  }

  private flash(at: Vector3, colour: Color, size: number): void {
    this.tint(FLASH, colour); FLASH.size = size; this.particles.add(FLASH, at, 0, 0, 0, 0);
  }
  private tint(g: Grain, colour: Color): void { g.colour.copy(colour); }
  private seen(p: Vector3): boolean { return p.distanceToSquared(this.game.camera.position) < SIGHT * SIGHT; }
  private engine(i: number, out: Vector3): void {
    const outlet = this.models[i]?.engines[0];
    if (outlet) outlet.getWorldPosition(out); else out.copy(this.racers[i].position);
  }
}

export async function createEffects(game: Game, world: World): Promise<Effects> {
  const effects = new AetherEffects(game, world);
  world.update(game);
  await prepare();
  return effects;
}
