import { Color, MathUtils, Vector3, type Object3D } from 'three';
import type { Game } from '../../../shared/types';
import { air, strike } from '../../air';
import { impact } from '../../stage';
import { SHAPE, type Grain } from '../particles';
import { roll, seed } from './arcs';
import type { AbilityEffect, Kit } from './kit';
import { CELLS, Cloud } from './skyfall/cloud';
import { Crown } from './skyfall/crown';
import { Filigree, type Growth } from './skyfall/filigree';
import { Glare } from './skyfall/glare';
import { SHAPES, sway, Trunk } from './skyfall/trunk';

const LIGHT = new Color(0.42, 0.62, 1), PALE = new Color('#dceaff');
const SPARK: Grain = { shape: SHAPE.streak, colour: new Color('#9cc8ff'), strength: 13, life: 1.1, size: 0.03, grow: 0, drag: 1.3, fall: 14 };
const GLINT: Grain = { shape: SHAPE.spot, colour: new Color('#7fb4ff'), strength: 6, life: 1.9, size: 0.07, grow: 0, drag: 2.2, fall: -1.2 };
const DUST: Grain = { shape: SHAPE.puff, colour: new Color('#8d8474'), strength: 0.5, life: 2.6, size: 2, grow: 5, drag: 1.5, fall: -0.4 };
const SPRAY: Grain = { shape: SHAPE.puff, colour: new Color('#e8f0f6'), strength: 0.55, life: 2, size: 1.8, grow: 5, drag: 1.6, fall: 3 };
const EARTH: Grain = { shape: SHAPE.chip, colour: new Color('#4a3d2e'), strength: 1, life: 2.4, size: 0.26, grow: 0, drag: 0.35, fall: 21 };
const STEAM: Grain = { shape: SHAPE.puff, colour: new Color('#b9c4d2'), strength: 0.34, life: 3.2, size: 1.4, grow: 2.8, drag: 0.9, fall: -1.8 };

/** Seconds from the key to the bolt; a gathering that is not answered ends soon after. */
const GATHER = 0.35;
/** Return strokes: when they run down, how strong, and which shape they take. The picture as a whole brightens only with the first and third. */
const STROKES: [number, number, number][] = [[0, 1, 0], [0.13, 0.72, 1], [0.29, 0.95, 2], [0.46, 0.62, 0]];
/** The current stops, the channel has fallen to nothing, the last cloud is gone. */
const BURN = 0.64, SPENT = 2.1, OVER = 4.3;
/** Height of the cloud over the caster and its distance ahead: there the caster sees it, and the whole channel. */
const RISE = 390, AHEAD = 280;
/** The middle of the storm lies farther ahead than the place where the bolt leaves it. */
const INLAND = 330;
/** Several bolts may fall at once. Limbs per shape, and steps in which everything is built. */
const BOLTS = 3, LIMBS = 8, STAGES = 3 + SHAPES * (LIMBS + 2);
const LEADERS = 3, SPLASHES = [4, 5];

const LIMB: Growth = { width: 1, power: 1, rough: 0.2, followFrom: 0, followTo: 0, orderFrom: 0, orderTo: 1, open: 1, children: 1 };
const VEIN: Growth = { width: 0.01, power: 1, rough: 0.3, followFrom: 0, followTo: 0, orderFrom: 0, orderTo: 0, open: 0, children: 0.5 };
const CHAIN: Growth = { width: 0.1, power: 1, rough: 0.17, followFrom: 0, followTo: 0, orderFrom: 0, orderTo: 0, open: 0.2, children: 0.8 };

/** Where the current runs over rider and glider, along the wings first and then up the body. Neighbours in the list are neighbours on the rider. */
const HOLDS = [
  [-2.25, -0.1, 0.45], [-1.5, 0.18, 0.1], [-0.7, 0.1, 0.2], [0, 0.1, -1.1], [0.7, 0.1, 0.2], [1.5, 0.18, 0.1], [2.25, -0.1, 0.45], [0.5, 0.7, 0], [-0.4, 0.75, 0.05], [0, 1.1, 0.2], [-0.5, 1.35, 0.05], [0, 1.95, 0], [0.5, 1.4, 0.05],
].map((p) => new Vector3(...p));

class Bolt {
  on = false; struck = false;
  caster = 0; age = 0; base = 1; radius = 80; stage = 0; stroke = -1;
  /** 1, or less when the picture has only just flashed for another bolt. */
  blaze = 1;
  readonly way = new Vector3();
  readonly hits: number[] = [];
  readonly trunk = new Trunk();
  readonly tree = new Filigree(72000);
  readonly cloud: Cloud;
  readonly crown = new Crown();
  readonly glare = new Glare();
  /** Where the caster was when a group was built, and the lights in the cloud: when each began, how bright it is, how long it lasts. */
  readonly built = Array.from({ length: SHAPES }, () => new Vector3());
  readonly sheets = Array.from({ length: CELLS }, () => ({ from: 0, bright: 0, life: 1 }));

  constructor(game: Game) { this.cloud = new Cloud(game); }

  end(): void { this.on = false; this.show(false); }
  show(on: boolean): void {
    const burning = on && this.struck && this.age < SPENT;
    this.trunk.show(burning); this.tree.show(on && this.age < SPENT); this.crown.show(burning && this.age < 1.2); this.cloud.show(on); this.glare.show(on);
  }
}

const STILL = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), bow = new Vector3(), hand = new Vector3();

/** Skyfall: the light drains, a storm closes over the caster, and the sky comes down. */
export class Thunder implements AbilityEffect {
  private readonly bolts: Bolt[];
  /** What moves with riders: veins over their bodies and chains between them. Built anew each frame. */
  private readonly threads = new Filigree(18000);
  private readonly hands: (Object3D | null)[] = [];
  private flashed = -Infinity;

  constructor(private readonly kit: Kit) {
    const { signals } = kit.game;
    this.bolts = Array.from({ length: BOLTS }, () => new Bolt(kit.game));
    this.threads.clear[0] = 0; this.threads.cues[0].set(1, 9, 0, 1); this.threads.cues[1].set(1, 9, 0, 1);
    signals.on('ability', ({ racer, kind }) => { if (kind === 'thunder') this.gather(racer); });
    signals.on('thunder', ({ racer, at, radius }) => this.land(racer, at, radius));
    signals.on('afflict', ({ racer, by, kind }) => {
      if (kind !== 'thunder') return;
      const s = this.bolts.find((q) => q.on && q.caster === by), r = kit.racers[racer];
      if (s && !s.hits.includes(racer)) s.hits.push(racer);
      if (r) this.spray(SPARK, r.position, r.velocity, 40, 14, 0.8);
    });
  }

  reset(): void {
    for (const s of this.bolts) s.end();
    this.threads.show(false); this.hands.length = 0;
    strike.flash = impact.flash = impact.gloom = 0; this.flashed = -Infinity;
  }

  update(dt: number): void {
    const { racers, lamps, game, world } = this.kit, soft = Math.min(1, game.options.shake), mild = 0.35 + 0.65 * soft;
    let light = 0, gloom = 0, white = 0;
    this.threads.begin();
    for (const s of this.bolts) {
      if (!s.on) continue;
      s.age += dt;
      if (s.age > (s.struck ? OVER : 0.4)) { s.end(); continue; }
      const { trunk, tree, glare, age } = s, r = racers[s.caster];
      for (let i = 0; i < 2 && s.stage < STAGES; i++) this.grow(s);
      const away = trunk.foot.distanceTo(game.camera.position), here = 1 - MathUtils.smoothstep(away, 700, 2400), near = 1 - MathUtils.smoothstep(away, 70, 160);
      trunk.wide.value = tree.wide.value = 1 + MathUtils.clamp((away - 90) / 280, 0, 2.3);
      if (r && age < BURN) {
        this.palm(s.caster, trunk.foot);
        // The current goes on to the ground ahead of the caster.
        const on = MathUtils.clamp((r.position.y - trunk.land.y) * 1.1, 18, 45);
        trunk.land.set(r.position.x + s.way.x * on, 0, r.position.z + s.way.z * on); trunk.land.y = Math.max(0, world.solids.ground(trunk.land.x, trunk.land.z));
      }
      for (let g = 0; g < SHAPES; g++) tree.shifts[g].subVectors(trunk.foot, s.built[g]);
      const close = MathUtils.clamp((age + GATHER) / GATHER, 0, 1), dark = (s.struck ? 1 - MathUtils.smoothstep(age, 0.9, 2.9) : MathUtils.smoothstep(close, 0, 0.85)) * here * (1 - 0.5 * air[38] - 0.08 * air[37]);
      let flash = 0, glow = 0;
      if (s.struck) {
        glow = this.glow(age, Math.max(near, 1 - soft));
        // One hard flash, one weaker one, then a smooth fall: never more than three in a second.
        flash = (Math.exp(-age * 15) + (age > 0.29 ? 0.42 * Math.exp(-(age - 0.29) * 7) : 0)) * s.blaze;
        this.strokes(s, glow);
        const broken = MathUtils.smoothstep(age, BURN - 0.06, 1.8);
        trunk.power.value = glow * 1.05; trunk.broken.value = broken; trunk.wide.value *= 1.12 + 1.75 * Math.exp(-age * 13);
        trunk.drift.copy(game.uniforms.wind.value).multiplyScalar(Math.max(0, age - BURN) * 0.8);
        if (age < BURN) this.chains(s, glow);
        lamps.add(trunk.foot, 3, LIGHT, flash * 4 + glow * 1.5, 46);
        this.embers(s, dt);
      } else {
        tree.cues[LEADERS].set(0.75 * close, close ** 1.7 * 1.05, 0, 1);
        if (r) lamps.add(r.position, 1.5, LIGHT, close * 2.5, 20);
      }
      this.storm(s, close, flash, glow, soft);
      if (r && age < 1.1) this.veins(s.caster, s.base, s.struck ? 1 : close, s.struck ? 1 - MathUtils.smoothstep(age, 0.5, 1.1) : 0.4 + 0.6 * close, r.human);
      glare.shade.value = 0.22 * dark;
      trunk.spot(Math.max(0, trunk.shape.value), 0.11, a);
      glare.source.set(a.x, a.y, a.z, (flash * 3.4 + glow * 1.15) * mild);
      const front = s.radius * (1 - (1 - Math.min(1, Math.max(0, age) / 0.55)) ** 2);
      if (s.struck && age < BURN) { glare.scar.z = trunk.land.x; glare.scar.w = trunk.land.z; }
      glare.state.set(age, front, s.struck ? s.radius : 0, trunk.land.y);
      const l = flash * (0.35 + 0.65 * here) * 0.75 + 0.07 * glow;
      if (l > light) { light = l; strike.at.copy(a); strike.at.y += 260 * MathUtils.smoothstep(away, 250, 900); }
      white = Math.max(white, flash * here * here); gloom = Math.max(gloom, dark);
      s.show(true); if (away < 5000) s.cloud.draw(game);
    }
    strike.flash = light > 0.004 ? light * mild : 0; impact.flash = white * mild; impact.gloom = gloom;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      if (r.shocked <= 0 || r.out || r.position.distanceTo(game.camera.position) > 300) continue;
      const power = Math.min(1, 0.3 + r.shocked);
      this.veins(i, i * 977 + 5, 1, power, r.human);
      lamps.add(r.position, 1, LIGHT, power * (1.4 + Math.random()), 12);
      if (Math.random() < dt * 30) this.spray(SPARK, r.position, r.velocity, 3, 7, 0.85);
    }
    this.threads.send(); this.threads.show(true);
  }

  /** The raised right hand of a rider, in the pose of the last picture but at the place of now. */
  private palm(i: number, out: Vector3): void {
    const { racers, models } = this.kit, { root } = models[i];
    this.hands[i] ??= root.getObjectByName('hand_r') ?? null;
    const bone = this.hands[i];
    if (!bone) { out.copy(racers[i].position); out.y += 1.9; return; }
    out.setFromMatrixPosition(bone.matrixWorld).sub(b.setFromMatrixPosition(root.matrixWorld));
    if (out.lengthSq() > 16) out.set(0, 1.9, 0);
    out.add(racers[i].position);
  }

  private free(): Bolt {
    let best = this.bolts[0];
    for (const s of this.bolts) { if (!s.on) return s; if (s.age > best.age) best = s; }
    return best;
  }

  private gather(caster: number): Bolt | null {
    const { racers, world, game } = this.kit, r = racers[caster];
    if (!r) return null;
    const s = this.free(), { trunk, cloud, tree } = s;
    s.end(); s.on = true; s.struck = false; s.caster = caster; s.age = -GATHER; s.base = (Math.random() * 1e6) | 0; s.hits.length = 0; s.stage = 0; s.stroke = -1;
    s.way.copy(r.velocity).setY(0).normalize(); if (s.way.lengthSq() < 0.5) s.way.set(0, 0, -1).applyQuaternion(r.orientation).setY(0).normalize();
    seed(s.base);
    trunk.foot.copy(r.position).addScaledVector(r.velocity, GATHER); trunk.foot.y += 2;
    trunk.land.set(trunk.foot.x, Math.max(0, world.solids.ground(trunk.foot.x, trunk.foot.z)), trunk.foot.z).addScaledVector(s.way, 20);
    const side = (roll() < 0.5 ? -1 : 1) * (15 + roll() * 40);
    trunk.entry.copy(trunk.foot).addScaledVector(s.way, AHEAD); trunk.entry.x -= s.way.z * side; trunk.entry.z += s.way.x * side; trunk.entry.y += RISE;
    cloud.entry.copy(trunk.entry).addScaledVector(s.way, INLAND); cloud.seed.value = roll() * 7;
    for (const l of s.sheets) { l.from = -1 - roll(); l.life = 0.2; l.bright = 0; }
    for (const g of s.crown.states) g.set(1, 0, 0, 0);
    tree.begin(); for (const q of tree.cues) q.set(0, 0, 0, 1);
    trunk.power.value = 0; trunk.broken.value = 0; trunk.drift.set(0, 0, 0);
    // Leaders are seen from the first moment.
    if (trunk.foot.distanceTo(game.camera.position) < 4000) this.grow(s);
    return s;
  }

  /** One step of the building work, so that no frame has to carry all of it. */
  private grow(s: Bolt): void {
    const { trunk, tree } = s, step = s.stage++, { solids } = this.kit.world;
    seed(s.base + step * 7919);
    if (step === 0) {
      tree.enter(LEADERS);
      for (let k = 0; k < 9; k++) {
        const angle = roll() * 6.2832, far = 30 + 190 * roll();
        a.set(trunk.entry.x + Math.cos(angle) * far, trunk.entry.y - 20 * roll(), trunk.entry.z + Math.sin(angle) * far); c.copy(trunk.foot); c.x += (roll() - 0.5) * 60; c.z += (roll() - 0.5) * 60;
        b.lerpVectors(a, c, k < 2 ? 0.93 : 0.3 + 0.55 * roll());
        this.limb(0.055, 0.55 + 0.45 * roll(), 0.17, 0, 0, 1, 0.8); tree.grow(a, b, 0, LIMB);
      }
    } else if (step < 3) {
      // Jagged tongues of a splash, thrown up and outwards.
      tree.enter(SPLASHES[step - 1]);
      for (let k = 0; k < 30; k++) {
        const angle = (k / 30) * 6.2832 + roll() * 0.3, rise = 0.35 + 1.05 * roll() * roll(), long = 11 + 29 * roll() * (0.45 + rise * 0.55), flat = Math.cos(rise) * long;
        a.set(Math.cos(angle) * 1.2, 0, Math.sin(angle) * 1.2); b.set(Math.cos(angle) * flat, Math.sin(rise) * long, Math.sin(angle) * flat); bow.set(0, long * 0.16, 0);
        this.limb(0.16 + 0.24 * roll(), 1.4, 0.24, 1, 1, 1, 1); tree.grow(a, b, k % 3 ? 2 : 1, LIMB, bow);
      }
    } else {
      const shape = Math.floor((step - 3) / (LIMBS + 2)), k = (step - 3) % (LIMBS + 2) - 1;
      tree.enter(shape);
      if (k < 0) { s.built[shape].copy(trunk.foot); trunk.build(shape); }
      else if (k < LIMBS) {
        // Four great limbs reach the ground beside the way, the others die in the air.
        const down = k < 4, t = down ? 0.06 + 0.2 * roll() : 0.14 + 0.72 * roll() ** 0.8, thick = trunk.spot(shape, t, a), side = k % 2 ? 1 : -1, angle = Math.atan2(s.way.z, s.way.x) + side * (down ? 0.5 + 0.75 * roll() + (k > 1 ? 0.9 : 0) : 0.3 + 2.4 * roll());
        if (down) { const far = s.radius * (0.4 + 0.55 * roll()); b.set(trunk.foot.x + Math.cos(angle) * far, 0, trunk.foot.z + Math.sin(angle) * far); b.y = Math.max(0, solids.ground(b.x, b.z)); }
        else { const far = 45 + 190 * roll() * (0.4 + t); b.set(a.x + Math.cos(angle) * far, a.y - far * (0.05 + 0.75 * roll()), a.z + Math.sin(angle) * far); }
        this.limb(Math.max(0.16, thick) * (0.11 + 0.11 * roll()), 1, 0.21, 1 - sway(t), down ? 0 : 1 - sway(t), down ? 0.45 : 1, 1.1); tree.grow(a, b, 0, LIMB);
      } else for (let i = 0; i < 22; i++) {
        // Hair that stands off the channel all along.
        const t = 0.004 + 0.9 * roll() ** 2, thick = trunk.spot(shape, t, a), angle = roll() * 6.2832, far = 5 + 100 * Math.sqrt(t) * (0.3 + 0.7 * roll());
        b.set(a.x + Math.cos(angle) * far, a.y + far * (roll() * 1.1 - 0.75), a.z + Math.sin(angle) * far);
        this.limb(0.03 + thick * 0.05, 0.8, 0.26, 1 - sway(t), 1 - sway(t), 1, 1.2); tree.grow(a, b, i % 3 ? 2 : 1, LIMB);
      }
    }
    tree.send();
  }
  private limb(width: number, power: number, rough: number, followFrom: number, followTo: number, open: number, children: number): void {
    LIMB.width = width; LIMB.power = power; LIMB.rough = rough; LIMB.followFrom = followFrom; LIMB.followTo = followTo; LIMB.open = open; LIMB.children = children;
  }

  private land(caster: number, at: Vector3, radius: number): void {
    const { racers, particles, shells, game } = this.kit, r = racers[caster];
    if (!r) return;
    const s = this.bolts.find((q) => q.on && !q.struck && q.caster === caster) ?? this.gather(caster)!, { trunk } = s;
    // The first shape has to stand now; the others follow in the next frames.
    while (s.stage < 3 + LIMBS + 2) this.grow(s);
    s.blaze = game.clock - this.flashed < 1 ? 0.25 : 1; if (s.blaze === 1) this.flashed = game.clock;
    s.struck = true; s.age = 0; s.radius = radius;
    s.glare.scar.set(trunk.land.x, trunk.land.z, trunk.land.x, trunk.land.z);
    shells.wave('shock', at, PALE, radius, 0.75);
    this.spray(SPARK, at, r.velocity, 90, 38, 0.5); this.spray(GLINT, at, r.velocity, 50, 22, 0.35);
    const dust = trunk.land.y <= 0.05 ? SPRAY : DUST;
    // A low wall of dust runs outwards with the shock.
    for (let k = 0; k < 80; k++) {
      const angle = Math.random() * 6.2832, near = Math.random(), v = 30 + 70 * near;
      a.set(trunk.land.x + Math.cos(angle) * 4, trunk.land.y + 0.8, trunk.land.z + Math.sin(angle) * 4);
      particles.add(dust, a, Math.cos(angle) * v, 1 + 6 * (1 - near) * Math.random(), Math.sin(angle) * v);
    }
  }

  /** A stroke that begins now: the tree changes its shape, and the ground erupts again. */
  private strokes(s: Bolt, glow: number): void {
    const { trunk, tree, crown, age } = s;
    while (s.stroke < STROKES.length - 1 && age >= STROKES[s.stroke + 1][0]) {
      const n = ++s.stroke, [, power, shape] = STROKES[n];
      while (s.stage < 3 + (shape + 1) * (LIMBS + 2)) this.grow(s);
      trunk.shape.value = shape;
      if (n % 2 === 0) { tree.shifts[SPLASHES[n >> 1]].copy(trunk.land); this.erupt(trunk.land, power); }
      if (n !== 1) { const k = Math.min(2, n >> 1) + (n === 3 ? 1 : 0); crown.places[k].set(trunk.land.x, trunk.land.y - 0.5, trunk.land.z, [40, 0, 36, 20][n]); crown.states[k].set(0, power, s.base + n, n === 0 ? 0.85 : 0.75); }
    }
    for (const g of crown.states) if (g.w > 0) g.x = Math.min(1, g.x + this.kit.game.dt / g.w);
    const broken = MathUtils.smoothstep(age, BURN - 0.1, 1.55);
    for (let g = 0; g < SHAPES; g++) {
      let power = 0, front = 0;
      for (let n = 0; n <= s.stroke; n++) if (STROKES[n][2] === g) { const past = age - STROKES[n][0]; power = Math.max(power, STROKES[n][1] * Math.exp(-past * (n === s.stroke ? 2.2 : 15))); front = Math.max(front, 0.35 + past / 0.05); }
      tree.cues[g].set(g === trunk.shape.value ? Math.max(power * 0.85, glow * 0.6) : power * 0.8, front, broken, 1);
    }
    tree.cues[LEADERS].set(0.8 * Math.exp(-age * 12), 2, 0, 1);
    for (let k = 0; k < 2; k++) { const past = age - STROKES[k * 2][0]; tree.cues[SPLASHES[k]].set(past < 0 ? 0 : 1.3 * Math.exp(-past * 3.6), past / 0.1, MathUtils.smoothstep(past, 0.25, 0.85), 1); }
  }

  /** Earth, or water, thrown up at the foot of a stroke. */
  private erupt(at: Vector3, power: number): void {
    const { particles } = this.kit, wet = at.y <= 0.05, dust = wet ? SPRAY : DUST;
    for (let k = 0; k < 46 * power; k++) {
      const angle = Math.random() * 6.2832, out = 2 + Math.random() * 15; a.set(at.x + Math.cos(angle) * 2.5, at.y + 0.6, at.z + Math.sin(angle) * 2.5);
      particles.add(dust, a, Math.cos(angle) * out, 12 + Math.random() * 40, Math.sin(angle) * out);
      if (!wet) particles.add(EARTH, a, Math.cos(angle) * out * 1.6, 8 + Math.random() * 27, Math.sin(angle) * out * 1.6, 0.7);
    }
    a.copy(at); a.y += 1; this.spray(SPARK, a, STILL, 60, 46, 0);
  }

  /** Brightness of the channel: every stroke jumps up and fades, over a glow that holds until the last one and then dies slowly. calm: for those who
   *  stand in its light, or want no flicker, the glow holds so high that only the first and third stroke still stand out. */
  private glow(age: number, calm: number): number {
    const hold = 0.24 + 0.33 * calm;
    let sum = age < BURN ? hold : hold * Math.exp(-(age - BURN) * 1.5) * (1 - MathUtils.smoothstep(age, 1.5, SPENT));
    for (const [from, power] of STROKES) if (age >= from) sum = Math.max(sum, (power - 0.17 * calm) * Math.exp(-(age - from) * 7.5));
    return sum;
  }

  /** Clouds: they close, burn from within where the bolt enters, and sheets of light go on wandering through them when it is over. */
  private storm(s: Bolt, close: number, flash: number, glow: number, soft: number): void {
    const { cloud, age, sheets } = s, open = MathUtils.smoothstep(age, 2.3, OVER), lively = s.struck ? 0.35 + 0.65 * Math.exp(-age * 0.9) : 0.5 * close;
    cloud.age.value = age + GATHER; cloud.closed.value = MathUtils.smoothstep(close, 0, 1) * (1 - open);
    cloud.cells[0].set(-s.way.x * INLAND, 15, -s.way.z * INLAND, s.struck ? flash * 2.6 + glow * 1.5 : close * close * (0.35 + 0.15 * Math.sin(age * 60) * soft));
    for (let i = 1; i < sheets.length; i++) {
      const l = sheets[i];
      if (age > l.from + l.life) {
        const angle = Math.random() * 6.2832, far = 90 + 640 * Math.sqrt(Math.random());
        l.from = age + Math.random() * 0.25; l.life = 0.22 + Math.random() * 0.4; l.bright = (0.5 + Math.random()) * (0.45 + 0.55 * soft);
        cloud.cells[i].set(Math.cos(angle) * far, Math.random() * 90 - 25, Math.sin(angle) * far, 0);
      }
      const t = Math.max(0, age - l.from) / l.life;
      cloud.cells[i].w = l.bright * lively * (1 - open) * Math.min(1, t * 7) * (1 - t) ** 2 * 1.6;
    }
  }

  /** From the hand of the caster to every rider it struck: one ragged channel with hair around it, never still. */
  private chains(s: Bolt, glow: number): void {
    const { racers, game } = this.kit, { threads } = this, few = s.hits.length < 4;
    threads.enter(1);
    for (const hit of s.hits) {
      const r = racers[hit];
      if (!r || r.position.distanceToSquared(s.trunk.foot) > 200 * 200) continue;
      b.copy(r.position); b.y += 1;
      for (let k = 0; k < (few ? 4 : 2); k++) {
        seed(s.base + hit * 991 + k * 17 + Math.floor(game.clock * (13 + k * 4)) * 57);
        CHAIN.width = k ? 0.025 : 0.1; CHAIN.power = (0.35 + glow * 0.75) * (k ? 0.75 : 1); CHAIN.children = k ? 0.5 : 0.8;
        threads.grow(s.trunk.foot, b, k || !few ? 1 : 0, CHAIN);
      }
    }
  }

  /** Fine veins that run over a rider. level: how high the charge has climbed, from the wings to the raised hand. */
  private veins(i: number, base: number, level: number, power: number, chased: boolean): void {
    const { models, game } = this.kit, frame = models[i].root.matrixWorld, { threads } = this, reach = Math.max(7, Math.ceil(HOLDS.length * level));
    if (power < 0.02) return;
    this.palm(i, hand); threads.enter(0);
    for (let k = 0; k < (chased ? 12 : 7); k++) {
      seed(base + k * 131); const beat = game.clock * (9 + roll() * 9) + roll() * 7, turn = Math.floor(beat);
      seed(base + k * 104729 + turn * 31);
      const n = Math.floor(roll() * reach), from = HOLDS[n], other = HOLDS[Math.min(reach - 1, Math.max(0, n + (roll() < 0.5 ? -1 : 1)))];
      a.copy(from).applyMatrix4(frame); VEIN.width = 0.006 + 0.007 * roll(); VEIN.power = power * (0.4 + 0.45 * roll()) * (1 - (beat - turn) * 0.7);
      if (k % 8 === 3) {
        // Now and then one leaps off and is swept back.
        b.copy(from).multiplyScalar(1.1 + 0.25 * roll()); b.z += 0.3 + 1.1 * roll(); b.y += roll() * 0.8 - 0.4; b.applyMatrix4(frame); VEIN.open = 1; threads.grow(a, b, 2, VEIN);
      } else {
        const up = level > 0.8 && k % 4 === 0; if (up) b.copy(hand); else b.copy(other).applyMatrix4(frame);
        bow.addVectors(from, other).multiplyScalar(0.5).setY(bow.y * 0.4).normalize().transformDirection(frame).multiplyScalar(0.03 + 0.09 * roll());
        VEIN.open = 0; threads.grow(a, b, 2, VEIN, bow);
      }
    }
  }

  /** What is left: steam from the scar, and light that drifts up from it. */
  private embers(s: Bolt, dt: number): void {
    if (dt === 0 || s.age < 0.12 || s.age > 2.2) return;
    const { particles } = this.kit, { scar } = s.glare, y = s.trunk.land.y;
    for (let k = Math.random() < dt * 60 ? 1 : 0; k > 0; k--) {
      const t = Math.random(); a.set(MathUtils.lerp(scar.x, scar.z, t) + (Math.random() - 0.5) * 9, y + 0.4, MathUtils.lerp(scar.y, scar.w, t) + (Math.random() - 0.5) * 9);
      particles.add(STEAM, a, (Math.random() - 0.5) * 2, 2 + Math.random() * 3, (Math.random() - 0.5) * 2);
      particles.add(GLINT, a, (Math.random() - 0.5) * 4, 3 + Math.random() * 6, (Math.random() - 0.5) * 4);
    }
    // Beads of the dying channel sink out of the air.
    if (s.age > BURN && s.age < 1.5 && Math.random() < dt * 70) { s.trunk.spot(s.trunk.shape.value, 0.3 * Math.random() ** 2, a); particles.add(GLINT, a, (Math.random() - 0.5) * 5, -1 - Math.random() * 3, (Math.random() - 0.5) * 5); }
  }

  private spray(g: Grain, from: Vector3, carrier: Vector3, count: number, speed: number, share: number): void {
    for (let k = 0; k < count; k++) {
      const y = Math.random() * 1.6 - 0.6, angle = Math.random() * 6.2832, flat = Math.sqrt(1 - Math.min(1, y * y)), v = speed * (0.25 + 0.75 * Math.random());
      this.kit.particles.add(g, from, Math.cos(angle) * flat * v + carrier.x * share, y * v + carrier.y * share, Math.sin(angle) * flat * v + carrier.z * share, 0.6);
    }
  }
}
