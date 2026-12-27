import { AnimationMixer, type Bone, DetachedBindMode, Group, MathUtils, Matrix4, Object3D, Quaternion, SkinnedMesh, Sphere, Vector3 } from 'three';
import type { Game, Outfit, Quality, Racer, RiderModel } from '../shared/types';
import { Body } from './body';
import { type Ball, modelPosition, modelTurn, RiderSkeleton, Spring } from './bones';
import { type Air, Chain } from './cloth';
import { IceShell } from './ice';
import type { RiderKit } from './index';
import { Leg } from './legs';
import { ghostMaterials, type OutfitMaterial, outfitMaterial, type OutfitState } from './material';
import { Motion } from './motion';

/** Metres from the camera at which the second and third level of detail start. */
const REACH: Record<Quality, [number, number]> = { low: [7, 24], medium: [9, 32], high: [13, 45], ultra: [22, 80] };
/** Seconds in which one level of detail dissolves into the next. */
const DISSOLVE = 0.25;
const BOUNDS = new Sphere(new Vector3(0, 0.55, 0), 2.7);
const UP = new Vector3(0, 1, 0), BACK = new Vector3(0, 0, 1), RIGHT = new Vector3(1, 0, 0), IDENTITY = new Matrix4();
const localTurn = new Quaternion(), inverse = new Quaternion(), deltaTurn = new Quaternion(), local = new Vector3(), sight = new Vector3();
const NO_BALLS: Ball[] = [];

/** A glider bone turned around an axis given in model space. */
class Hinge {
  private readonly rest: Quaternion;
  private readonly axis: Vector3;
  private readonly up: Vector3;
  constructor(private readonly bone: Bone, axis: Vector3) {
    this.rest = bone.quaternion.clone();
    this.axis = axis.clone().applyQuaternion(modelTurn(bone.parent!, localTurn).invert());
    this.up = UP.clone().applyQuaternion(localTurn);
  }
  set(angle: number): void { this.bone.quaternion.setFromAxisAngle(this.axis, angle).multiply(this.rest); }
  /** Also turned around the upright axis, for wings laid back. */
  sweep(angle: number, back: number): void { this.set(angle); this.bone.quaternion.premultiply(localTurn.setFromAxisAngle(this.up, back)); }
}

/** Share of a full turn at this progress of a barrel roll: a dip to the other side first, and still moving at the end. */
function rolled(s: number): number {
  const dip = Math.sin(Math.PI * Math.min(1, s / 0.26));
  return s * s * (3 - 2 * s) - 0.075 * dip * dip * (1 - s) + 0.30 * (s * s * s - s * s);
}
/** Speed of rolled() at the end, in turns per roll. */
const LEFT_OVER = 0.30;
const ROLL_TIME = 0.62;

/** The same small generator for every rider, started differently. */
function dice(seed: number): () => number {
  let n = Math.floor(seed * 4294967296) >>> 0;
  return () => { n = (Math.imul(n ^ (n >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return ((n ^ (n >>> 13)) >>> 0) / 4294967296; };
}

export class RiderFigure implements RiderModel {
  readonly root = new Group();
  readonly engines: Object3D[];
  private readonly body = new Group();
  private readonly levels: SkinnedMesh[][];
  private readonly skeleton: RiderSkeleton;
  private readonly materials: OutfitMaterial[][] = [];
  private readonly free: { dispose(): void }[] = [];
  private readonly glow = [{ value: 1 }, { value: 1 }];
  private readonly power = [1, 1];
  private readonly state: OutfitState = { rime: { value: 0 }, shock: { value: 0 }, surge: { value: 0 }, clock: { value: 0 } };
  private readonly shell: IceShell | null = null;
  /** 0 free, 1 stiff with ice. */
  private stiff = 0;
  private sprint = 0;
  private shock = 0;
  private readonly mixer: AnimationMixer;
  private readonly motion: Motion;
  private readonly mind: Body;
  private readonly legs: Leg[];
  private readonly elbows: { fore: Bone; cap: Bone; straight: Quaternion }[];
  private readonly pelvis: Bone;
  private readonly chest: Bone;
  private readonly chains: { chain: Chain; onChest: boolean }[] = [];
  private readonly balls: { ball: Ball; bone: Bone; offset: Vector3 }[];
  private readonly spheres: Ball[];
  private readonly air: Air = { flow: new Vector3(), gravity: new Vector3(), gust: 0, time: 0, turned: new Quaternion() };
  private readonly hinge: Record<'wingL1' | 'wingR1' | 'wingL2' | 'wingR2' | 'flapL' | 'flapR' | 'finL' | 'finR' | 'fan', Hinge>;
  private readonly lastTurn = new Quaternion();
  private readonly back = new Quaternion();
  private readonly lastVelocity = new Vector3();
  private readonly push = new Vector3();
  private readonly pelvisAt = new Vector3();
  private readonly pelvisTurn = new Quaternion();
  private readonly chestAt = new Vector3();
  private readonly chestTurn = new Quaternion();
  private readonly mood = { turn: 0, pitch: 0, boost: 0, brake: 0, stun: 0 };
  private readonly flex = new Spring(11.4, 0.4);
  private readonly settle = new Spring(13, 0.42);
  private readonly dip = new Spring(12, 0.4);
  private readonly offset = Math.random() * 20;
  private spinning = 0;
  private spun = 0;
  private lastJolt = 0;
  private owed = 0;
  private wait = 0;
  private every = 0;
  private level = -1;
  private before = -1;
  private blend = 1;
  private fresh = true;

  constructor(kit: RiderKit, outfit: Outfit, game: Game, private readonly ghost: boolean) {
    const bones = kit.skeleton.clone(true), named = new Map<string, Bone>();
    bones.traverse((o) => named.set(o.name, o as Bone));
    const bone = (name: string): Bone => named.get(name)!;
    this.skeleton = new RiderSkeleton(kit.joints.map(bone), kit.inverses, bones);
    this.root.add(this.body);
    const veils = ghost ? ghostMaterials(outfit, game.uniforms.time) : null;
    if (veils) this.free.push(...veils);
    // The skeleton stays in model space: the meshes move, the bones need not be placed in the world for every frame.
    const add = (geometry: SkinnedMesh['geometry'], material: SkinnedMesh['material'], order = 0) => {
      const mesh = new SkinnedMesh(geometry, material);
      mesh.bindMode = DetachedBindMode; mesh.boundingSphere = BOUNDS; mesh.visible = false; mesh.renderOrder = order;
      mesh.castShadow = mesh.receiveShadow = !ghost;
      mesh.bind(this.skeleton, IDENTITY); this.body.add(mesh);
      return mesh;
    };
    this.levels = kit.levels.map((level, i) => {
      if (veils) return i === 0 ? [] : [level.rider, level.glider].flatMap((g) => veils.map((m, k) => add(g, m, 5 + k)));
      const pair = [outfitMaterial(kit.rider, outfit, 'rider', i === 0, this.glow[0], this.state), outfitMaterial(kit.glider, outfit, 'glider', i === 0, this.glow[1], this.state)];
      this.materials.push(pair); this.free.push(...pair.map((p) => p.material));
      return [level.rider, level.glider].map((g, k) => add(g, pair[k].material));
    });
    this.engines = kit.outlets.map((o) => { const e = new Object3D(); e.position.copy(o.position); this.root.add(e); return e; });

    if (!ghost) { this.shell = new IceShell(kit.ice[Math.random() < 0.5 ? 0 : 1], this.root, Math.random() < 0.5 ? 0 : Math.PI); this.free.push(this.shell); }

    this.pelvis = bone('pelvis'); this.chest = bone('spine_03');
    this.legs = ['l', 'r'].map((s) => new Leg(bone(`thigh_${s}`), bone(`calf_${s}`), bone(`foot_${s}`), bone(`knee_${s}`)));
    this.elbows = ['l', 'r'].map((s) => ({ fore: bone(`lowerarm_${s}`), cap: bone(`elbow_${s}`), straight: bone(`lowerarm_${s}`).quaternion.clone() }));
    for (const name of named.keys()) {
      const start = /^(tail|side|scarf)\w*_1$/.exec(name);
      if (!start) continue;
      const row: Bone[] = [];
      for (let b: Object3D | undefined = named.get(name); b; b = b.children[0]) row.push(b as Bone);
      const scarf = start[1] === 'scarf';
      this.chains.push({ chain: scarf ? new Chain(row, 14, 1.1, this.chains.length * 2.4) : new Chain(row, 48, 0.55, 0), onChest: scarf });
    }
    const ball = (name: string, x: number, y: number, z: number, radius: number) => ({ bone: bone(name), offset: new Vector3(x, y, z), ball: { at: new Vector3(), radius } });
    this.balls = [
      ...(['l', 'r'] as const).flatMap((s) => [ball(`thigh_${s}`, 0, 0.12, 0, 0.115), ball(`thigh_${s}`, 0, 0.225, 0, 0.108), ball(`thigh_${s}`, 0, 0.33, 0, 0.10), ball(`calf_${s}`, 0, 0.03, 0, 0.10), ball(`calf_${s}`, 0, 0.14, 0, 0.10)]),
      ball('pelvis', 0, 0.02, 0, 0.15), ball('spine_02', 0, 0.04, 0, 0.15), ball('spine_03', 0, 0.12, 0, 0.16), ball('head', 0, 0.10, 0, 0.14),
    ];
    this.spheres = this.balls.map((b) => b.ball);
    this.hinge = {
      wingL1: new Hinge(bone('wing_l_1'), BACK), wingR1: new Hinge(bone('wing_r_1'), BACK), wingL2: new Hinge(bone('wing_l_2'), BACK), wingR2: new Hinge(bone('wing_r_2'), BACK),
      flapL: new Hinge(bone('flap_l'), RIGHT), flapR: new Hinge(bone('flap_r'), RIGHT), finL: new Hinge(bone('fin_l'), UP), finR: new Hinge(bone('fin_r'), UP),
      fan: new Hinge(bone('fan'), BACK),
    };

    this.mixer = new AnimationMixer(bones);
    this.motion = new Motion(this.mixer, kit.clips, dice(Math.random()));
    this.mixer.update(0);
    this.place();
    this.legs.forEach((leg) => leg.remember(this.pelvisAt, this.pelvisTurn));
    this.mind = new Body(this.pelvis, bone, kit.clips, this.offset);
    this.mind.keep();
  }

  update(racer: Racer, game: Game): void {
    const { root } = this, dt = Math.min(game.dt, 0.05);
    root.position.copy(racer.position);
    // Ice stops the figure where it is, in the middle of whatever it was doing.
    this.stiff = MathUtils.clamp(this.stiff + (racer.frozen > 0 ? dt / 0.16 : -dt / 0.3), 0, 1);
    const loose = (1 - this.stiff) * (1 - this.stiff);
    this.steer(racer, dt);
    // Where the glider is comes every frame. How the rider stands on it may be worked out less often when nobody can tell.
    const away = game.camera.position.distanceTo(root.position) * (game.camera.fov / 65);
    this.owed += dt * loose;
    const every = this.interval(away, game);
    // Riders that share a slower beat start it at different moments, so their work is spread over the frames.
    if (every !== this.every) { this.every = every; this.wait = Math.random() * every; }
    this.wait -= dt;
    if (this.fresh || (this.owed > 0 && this.wait <= 0)) {
      this.wait = Math.max(0, this.wait + every);
      const step = Math.max(this.owed, 1e-4);
      this.owed = 0;
      this.animate(racer, game, step);
      this.fresh = false;
    }
    this.body.position.y = (0.012 * Math.sin((game.clock + this.offset) * 2.1) + 0.006 * Math.sin((game.clock + this.offset) * 5.3)) * loose;
    this.choose(away, game);
    this.shine(racer, game, dt);
  }

  /** Ice, frost and light on the figure: every frame, because all of it changes faster than a pose. */
  private shine(racer: Racer, game: Game, dt: number): void {
    const { state, glow, power, stiff } = this, t = game.clock + this.offset;
    this.shell?.update(racer.frozen, this.level, dt);
    // The last second in the ice: the rider throws all weight against it.
    const fight = racer.frozen > 0 && dt > 0 ? Math.max(0, 1 - racer.frozen) ** 2 * 0.012 : 0;
    this.body.position.x = Math.sin(t * 61) * fight; this.body.position.z = Math.sin(t * 47 + 1) * fight;
    state.rime.value = racer.frozen > 0 ? Math.max(state.rime.value, stiff) : MathUtils.damp(state.rime.value, 0, 1.6, dt) - dt * 0.02;
    if (state.rime.value < 0) state.rime.value = 0;
    this.shock = MathUtils.damp(this.shock, racer.shocked > 0 ? 0.45 + Math.min(0.55, racer.shocked) : 0, racer.shocked > 0 ? 40 : 7, dt);
    // Whoever calls the lightning carries it: it climbs before the bolt, peaks with it and fades from the cloth.
    const call = racer.casting === 'thunder' && racer.cast < 1.6 ? 0.75 * MathUtils.smoothstep(racer.cast, 0.02, 0.36) * (1 - MathUtils.smoothstep(racer.cast, 0.7, 1.6)) : 0;
    const beat = Math.sin(t * 57) * Math.sin(t * 31 + 2) * Math.sin(t * 13);
    state.shock.value = Math.max(this.shock, call) < 0.01 ? 0 : Math.max(this.shock, call) * (0.55 + 1.1 * Math.max(0, beat) + 0.25 * Math.sin(t * 90));
    this.sprint = MathUtils.damp(this.sprint, racer.surged > 0 ? 1 : 0, racer.surged > 0 ? 9 : 5, dt);
    state.surge.value = this.sprint < 0.005 ? 0 : this.sprint * (0.88 + 0.12 * Math.sin(t * 37));
    state.clock.value = game.clock % 97;
    const alive = 1 - 0.93 * stiff;
    glow[0].value = (power[0] + 5.5 * state.surge.value) * alive; glow[1].value = (power[1] + 2.5 * state.surge.value) * alive;
  }

  /** The glider itself: the barrel roll, how it settles afterwards, and how it rocks under a blow. */
  private steer(racer: Racer, dt: number): void {
    const { jolt } = racer, force = jolt.length();
    if (dt > 0) {
      if (force > this.lastJolt + 1.2) {
        const k = 0.10 * Math.min(1, 14 / force);
        this.settle.speed -= jolt.x * k; this.dip.speed -= jolt.z * k * 0.6 - jolt.y * k * 0.4;
      }
      this.lastJolt = force;
      if (racer.spin === 0 && this.spun > 0.6) this.settle.speed += (racer.spinSide * LEFT_OVER * Math.PI * 2 * 0.6) / ROLL_TIME;
      this.spun = racer.spin;
      this.settle.step(0, dt); this.dip.step(0, dt);
    }
    const roll = this.settle.value + (racer.spin > 0 ? racer.spinSide * rolled(racer.spin) * Math.PI * 2 : 0);
    this.root.quaternion.copy(racer.orientation).multiply(localTurn.setFromAxisAngle(BACK, -roll)).multiply(localTurn.setFromAxisAngle(RIGHT, this.dip.value));
  }

  /** Seconds between two poses. The step a hand makes stays below about two pixels. */
  private interval(away: number, game: Game): number {
    const { camera } = game;
    if (away < REACH[game.quality][1]) {
      // Behind the camera only the shadow is left.
      sight.subVectors(this.root.position, camera.position).applyQuaternion(inverse.copy(camera.quaternion).invert());
      return sight.z > 4 ? 1 / 30 : 0;
    }
    return away < 110 ? 1 / 30 : 1 / 20;
  }

  private animate(racer: Racer, game: Game, dt: number): void {
    const { root, mood } = this, ease = (from: number, to: number, speed: number) => (this.fresh ? to : MathUtils.damp(from, to, speed, dt));
    mood.turn = ease(mood.turn, racer.turn, 6); mood.pitch = ease(mood.pitch, racer.pitch, 5);
    mood.boost = ease(mood.boost, Math.max(racer.boosting ? 1 : 0, racer.rev * 0.55), 7); mood.brake = ease(mood.brake, racer.braking ? 1 : 0, 8);
    mood.stun = ease(mood.stun, racer.stunned > 0 ? 1 : 0, racer.stunned > 0 ? 16 : 5);
    const back = this.back.copy(root.quaternion).invert(), near = this.level < 2, time = game.clock + this.offset;

    this.mind.undo();
    this.motion.update(racer, racer.velocity.length(), dt);
    this.mind.keep();
    this.mind.move(racer, back, this.motion.will, this.sprint, this.shock, time, dt, near);
    this.place();
    // Never let a leg run out of length: the feet stay where they are.
    const reach = Math.max(this.legs[0].excess(this.pelvisAt, this.pelvisTurn), this.legs[1].excess(this.pelvisAt, this.pelvisTurn));
    if (reach > 0) { this.pelvis.position.y -= reach * 1.25; this.place(); }
    for (const leg of this.legs) leg.solve(this.pelvisAt, this.pelvisTurn);
    for (const b of this.balls) b.ball.at.copy(b.offset).applyQuaternion(modelTurn(b.bone, localTurn)).add(modelPosition(b.bone, local));
    if (near) this.mind.clear(this.spheres);
    for (const e of this.elbows) e.cap.quaternion.copy(e.straight).slerp(e.fore.quaternion, 0.5);
    this.blow(racer, game, back, dt);
    this.fly(racer, time, dt);
    this.skeleton.settle();
  }

  private place(): void {
    modelPosition(this.pelvis, this.pelvisAt); modelTurn(this.pelvis, this.pelvisTurn);
    modelPosition(this.chest, this.chestAt); modelTurn(this.chest, this.chestTurn);
  }

  /** Cloth: air rushing past, gravity, and the glider turning, speeding up and being struck underneath. */
  private blow(racer: Racer, game: Game, back: Quaternion, dt: number): void {
    const { air, root } = this;
    local.copy(racer.velocity).sub(this.lastVelocity).divideScalar(dt).applyQuaternion(back).clampLength(0, 60);
    if (this.fresh || this.lastVelocity.distanceToSquared(racer.velocity) > 3600) local.set(0, 0, 0);
    this.lastVelocity.copy(racer.velocity);
    this.push.lerp(local, 1 - Math.exp(-dt * 20));
    air.gravity.set(0, -9.81, 0).applyQuaternion(back).addScaledVector(this.push, -0.6);
    local.copy(game.uniforms.wind.value).multiplyScalar(-0.35).add(racer.velocity).applyQuaternion(back);
    const speed = local.length();
    air.flow.copy(local).multiplyScalar(-Math.min(34, speed * 0.62 + 2) / Math.max(speed, 0.01));
    air.gust = 1.2 + Math.min(9, speed * 0.16) * (1 + 0.5 * this.mood.boost); air.time = game.clock + this.offset;
    deltaTurn.copy(back).multiply(this.lastTurn);
    if (this.fresh) deltaTurn.identity();
    air.turned.identity().slerp(deltaTurn, 0.65);
    this.lastTurn.copy(root.quaternion);
    // Long steps are split, so cloth keeps its stiffness when far riders are worked out less often.
    const parts = Math.min(3, Math.ceil(dt / 0.022));
    for (let i = 0; i < parts; i++) {
      for (const { chain, onChest } of this.chains) {
        if (onChest) chain.update(dt / parts, this.chestAt, this.chestTurn, air, NO_BALLS);
        else chain.update(dt / parts, this.pelvisAt, this.pelvisTurn, air, this.spheres);
      }
      air.turned.identity();
    }
  }

  /** Wings flex under load, flaps and fins steer, engines answer the throttle. */
  private fly(racer: Racer, t: number, dt: number): void {
    const { mood, hinge } = this;
    const load = 0.05 + 0.10 * mood.pitch + 0.05 * Math.abs(mood.turn) - 0.10 * mood.boost + 0.16 * mood.brake + MathUtils.clamp(this.push.y * 0.004, -0.10, 0.12);
    const flex = this.flex.step(load, dt);
    const flutter = (Math.sin(t * 7.3) + 0.6 * Math.sin(t * 12.1 + 1)) * 0.009 + mood.stun * Math.sin(t * 31) * 0.05 + this.shock * Math.sin(t * 67) * 0.03 + racer.rev * Math.sin(t * 43) * 0.008;
    const roll = mood.turn * 0.09;
    // Running with the lightning, the wings lie back like those of a diving bird.
    const lay = this.sprint;
    hinge.wingR1.sweep(flex - roll + flutter - lay * 0.05, -lay * 0.20); hinge.wingL1.sweep(-flex - roll - flutter + lay * 0.05, lay * 0.20);
    hinge.wingR2.sweep(flex * 1.5 - roll + flutter * 2 - lay * 0.08, -lay * 0.34); hinge.wingL2.sweep(-flex * 1.5 - roll - flutter * 2 + lay * 0.08, lay * 0.34);
    hinge.flapR.set(-0.42 * mood.turn - 0.32 * mood.pitch + 0.85 * mood.brake + flutter); hinge.flapL.set(0.42 * mood.turn - 0.32 * mood.pitch + 0.85 * mood.brake - flutter);
    hinge.finR.set(-0.30 * mood.turn + 0.35 * mood.brake); hinge.finL.set(-0.30 * mood.turn - 0.35 * mood.brake);
    this.spinning = (this.spinning + dt * (22 + 26 * mood.boost)) % (Math.PI * 2); hinge.fan.set(this.spinning);
    const power = (1.5 + 2.6 * mood.boost - 0.6 * mood.brake + 0.2 * Math.sin(t * 17)) * (racer.stunned > 0 ? 0.35 + 0.65 * Math.abs(Math.sin(t * 23) * Math.sin(t * 9)) : 1);
    this.power[0] = 1.3 + 0.5 * mood.boost; this.power[1] = power;
  }

  private choose(away: number, game: Game): void {
    const [near, far] = REACH[game.mode === 'photo' ? 'ultra' : game.quality], { level } = this;
    // A level is kept a little longer than it is needed, so a rider at the border does not flicker between two.
    let next = away < near * (level === 0 ? 1.08 : 1) ? 0 : away < far * (level === 1 ? 1.08 : 1) ? 1 : 2;
    if (this.ghost) next = Math.max(1, next);
    if (next !== level && this.blend >= 1) {
      this.before = level; this.level = next; this.blend = level < 0 || this.ghost ? 1 : 0;
      this.levels.forEach((meshes, i) => { for (const m of meshes) { m.visible = i === next || (i === level && this.blend < 1); m.castShadow = i === next && !this.ghost; } });
      this.dissolve();
    } else if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + (game.dt || 1 / 60) / DISSOLVE);
      if (this.blend >= 1) for (const m of this.levels[this.before]) m.visible = false;
      this.dissolve();
    }
  }

  /** The new level fills in exactly the pixels the old one gives up. */
  private dissolve(): void {
    if (this.ghost) return;
    for (const m of this.materials[this.level]) m.fade.value = this.blend;
    if (this.blend < 1) for (const m of this.materials[this.before]) m.fade.value = 1 + this.blend;
  }

  dispose(): void {
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.mixer.getRoot());
    this.root.removeFromParent(); this.skeleton.dispose();
    for (const thing of this.free) thing.dispose();
  }
}
