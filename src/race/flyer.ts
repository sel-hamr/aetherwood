import { Quaternion, Vector3 } from 'three';
import type { AbilityKind, Outfit, Racer } from '../shared/types';
import { newRacer } from '../shared/racer';
import { clamp, ease, heading, wrapAngle } from './maths';
import { TUNE as T } from './tuning';

/** What a pilot asks for. Players and rivals fly with exactly the same controls. */
export interface Controls {
  /** -1..1, right positive. 0 lets the glider trim itself to the next ring. */
  turn: number;
  /** -1..1, climb positive. 0 lets the glider trim itself to the route. */
  pitch: number;
  /** 0..1. The player always flies at 1; weaker rivals ask for less. */
  throttle: number;
  boost: boolean;
  brake: boolean;
  roll: -1 | 0 | 1;
  power: boolean;
  /** The ability asked for in this step. */
  ability: AbilityKind | null;
  /** A fresh press of a turn key: breaks the ice around a frozen rider. */
  tap: boolean;
}
export const idle = (): Controls => ({ turn: 0, pitch: 0, throttle: 1, boost: false, brake: false, roll: 0, power: false, ability: null, tap: false });

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const nose = new Vector3(), way = new Vector3(), r2 = new Vector3(), lift = new Vector3(), force = new Vector3(), twist = new Quaternion();

/** Simulation state of one rider. `racer` is the public view, written once per frame by publish(). */
export class Flyer {
  readonly racer: Racer;
  readonly controls = idle();
  readonly at = new Vector3();
  readonly velocity = new Vector3();
  readonly attitude = new Quaternion();
  private readonly lastAt = new Vector3();
  private readonly lastAttitude = new Quaternion();
  yaw = 0; climb = 0; bank = 0;
  private bankRate = 0;
  /** Yaw speed from a blow. The pilot fights it down within a moment. */
  private yawRate = 0;
  /** What is left to see of a nose that was thrown round by a wall: the body needs time to follow. */
  private yawLag = 0; private climbLag = 0;
  /** Way out of a ring or a hazard that is still to go. */
  readonly shove = new Vector3();
  /** Seconds of full engine left after a hard crash. */
  rally = 0;
  /** 0..1.4, how strongly keys and stick turn this glider: a preference of the player. */
  steering = 1;
  /** Rough air 0..1, and the push of a storm gust; set by the rules. */
  rough = 0;
  readonly wind = new Vector3();
  gust = 0; wakeEdge = 0;
  lookBack = false;
  private air = 0;
  speed = 0;
  /** Set by the rules each step. */
  routeSlope = 0;
  /** Yaw towards the next ring. */
  routeYaw = 0;
  slipstream = 0;
  height = 100;
  /** Seconds since the launch, for the catapult off the grid. */
  launch = 0; launchThrust: number = T.launchThrust;
  /** Seconds during which contacts are ignored after a recovery. */
  ghost = 0;
  /** Seconds after a clash with a ring or hazard during which another one cannot follow: one mistake, one blow. */
  spared = 0;
  rollRest = 0;
  crashRest = 0;
  /** Seconds of safety from further powers after a hit. */
  mercy = 0;
  bumpRest = 0;
  /** Seconds in which loose stones do not touch this rider: after their own bolt. */
  clear = 0;
  /** Seconds of safety from thunder and frost. They begin to run when shock or ice are over. */
  immune = 0;
  /** An ability that was asked for and the seconds it still waits. */
  asked: AbilityKind | null = null; askTime = 0;
  /** Seconds of ice that taps have broken so far. */
  broken = 0;
  /** 0..1, how much of a surge the wing feels. It fades with the speed, so that a surge ends without a jerk. */
  rush = 0;

  constructor(id: number, outfit: Outfit, human: boolean) {
    this.air = id * 7.3; this.racer = newRacer(id, outfit, human); this.racer.charge = T.startCharge;
  }

  /** Puts the rider somewhere without a visible sweep between the two places. */
  place(at: Vector3, forward: Vector3, speed: number): void {
    this.at.copy(at); this.yaw = Math.atan2(-forward.x, -forward.z); this.climb = Math.asin(clamp(forward.y, -1, 1));
    this.velocity.copy(forward).multiplyScalar(speed); this.speed = speed; this.bank = this.bankRate = this.yawRate = this.yawLag = this.climbLag = this.rally = 0; this.shove.set(0, 0, 0);
    this.racer.spin = 0; this.pose(); this.keep(); this.publish(1);
  }

  /** Through a gate: another place and heading, the same flight. */
  leap(at: Vector3, forward: Vector3, speed: number): void {
    const { bank, bankRate } = this, { spin } = this.racer;
    this.place(at, forward, speed);
    this.bank = bank; this.bankRate = bankRate; this.racer.spin = spin; this.pose(); this.keep(); this.publish(1);
  }

  /** Remembers the state at the start of a step, for drawing between steps. */
  keep(): void { this.lastAt.copy(this.at); this.lastAttitude.copy(this.attitude); }

  publish(between: number): void {
    const r = this.racer;
    r.position.lerpVectors(this.lastAt, this.at, between);
    r.orientation.slerpQuaternions(this.lastAttitude, this.attitude, between);
    r.velocity.copy(this.velocity);
  }

  /** Points the nose along a direction after a contact. The flight changes at once, what is seen follows within a moment. */
  aim(direction: Vector3): void {
    const yaw = Math.atan2(-direction.x, -direction.z), climb = clamp(Math.asin(clamp(direction.y, -1, 1)), -T.maxClimb, T.maxClimb);
    this.yawLag = wrapAngle(this.yawLag + this.yaw - yaw); this.climbLag += this.climb - climb;
    this.yaw = yaw; this.climb = climb; this.yawRate = 0;
  }

  /** Adds a turning speed in world axes, from a blow that did not go through the middle. */
  twist(rate: Vector3): void {
    this.yawRate = clamp(this.yawRate + rate.y, -3.2, 3.2);
    heading(this.yaw, this.climb, way);
    this.bankRate = clamp(this.bankRate + rate.dot(way), -9, 9);
  }

  /** The turning speed left from blows, in world axes. */
  turning(out: Vector3): Vector3 { heading(this.yaw, this.climb, out).multiplyScalar(this.bankRate); out.y += this.yawRate; return out; }

  /** Reports a sudden change of speed to the body of the rider. */
  jolt(change: Vector3): void {
    r2.copy(change).applyQuaternion(twist.copy(this.attitude).invert());
    this.racer.jolt.add(r2).clampLength(0, 40);
  }

  /** Forces for one step. Position is advanced by the collision code, which knows what is in the way. */
  fly(dt: number): void {
    if (this.racer.frozen > 0) { this.hang(dt); return; }
    const r = this.racer, c = this.controls, stunned = r.stunned > 0, authority = stunned ? 0.3 : 1;
    r.turn += (clamp(c.turn, -1, 1) * authority * Math.min(1, this.steering) - r.turn) * ease(dt, 0.085 / Math.max(1, this.steering));
    r.pitch += (clamp(c.pitch, -1, 1) * authority - r.pitch) * ease(dt, 0.085);
    r.braking = c.brake && !stunned;
    this.updateBoost(dt, stunned); this.updateRoll(dt, stunned);
    const over = clamp((this.speed - 95) / 45, 0, 1);
    this.rush += ((r.surged > 0 ? 1 : Math.min(this.rush, over)) - this.rush) * ease(dt, r.surged > 0 ? 0.08 : 0.25);
    const rush = this.rush, might = 1 + (T.surgeLift - 1) * rush;

    // Nose: fly-by-wire, never asking for more than the wing can pull at this speed.
    const v = this.velocity.length(), brake = r.braking ? 1 : 0, maxLift = T.maxLift * might * (brake ? T.brakeLift : 1);
    this.yaw = wrapAngle(this.yaw - r.turn * Math.min((brake ? T.brakeYawRate : T.maxYawRate) * (1.7 - 0.7 * Math.min(1, v / 50)), maxLift / Math.max(v, 1)) * dt);
    const off = wrapAngle(this.routeYaw - this.yaw);
    // Hands off: the glider settles onto the next ring if it already points roughly there.
    if (Math.abs(r.turn) < 0.05 && Math.abs(off) < 0.3 && !stunned) this.yaw += off * T.headingTrim * dt;
    // At the speed of a surge the glider finds the route ahead; a held key still leads.
    if (rush > 0.01 && !stunned) this.yaw += clamp(off, -0.8, 0.8) * T.surgeTrim * rush * (1 - 0.75 * Math.min(1, Math.abs(r.turn) * 1.5)) * dt;
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt); this.yawRate *= Math.exp(-dt / T.twistFade);
    this.yawLag *= Math.exp(-dt / 0.11); this.climbLag *= Math.exp(-dt / 0.11);
    const stick = Math.abs(r.pitch) > 0.03, wanted = stick ? r.pitch * T.maxClimb : this.routeSlope;
    const pitchRate = Math.min(T.maxPitchRate, (maxLift * 0.95) / Math.max(v, 1));
    this.climb += clamp((wanted - this.climb) * (stick ? 3.4 : 1.6 + 4 * rush), -pitchRate, pitchRate) * dt;

    heading(this.yaw, this.climb, nose);
    if (v > 0.5) way.copy(this.velocity).multiplyScalar(1 / v); else way.copy(nose);

    // Thrust along the nose.
    let thrust = r.boosting ? T.boostThrust : T.thrust * c.throttle;
    if (brake) thrust *= 0.25;
    if (stunned) thrust *= 0.45;
    else if (r.surged > 0) thrust = clamp(((brake ? T.surgeBrakeSpeed : T.surgeSpeed) - v) * 6 + T.drag * v * v, 0, T.surgeThrust);
    if (this.launch < T.launchTime) { thrust += this.launchThrust * (1 - this.launch / T.launchTime); this.launch += dt; }
    if (this.rally > 0) { this.rally = v < T.pushOff ? this.rally - dt : 0; thrust += T.pushThrust; }
    force.copy(nose).multiplyScalar(thrust).add(this.wind);

    // Lift across the airflow, from the angle between nose and motion.
    lift.copy(nose).addScaledVector(way, -nose.dot(way));
    const slip = lift.length();
    const grip = Math.max(T.gripFloor, T.grip * v) * (1 + 0.6 * rush) * (brake ? 1.25 : 1) * (stunned ? 0.4 : 1);
    const pull = slip > 1e-5 ? Math.min(grip * Math.max(v, 6) * slip, maxLift * 1.1) : 0;
    if (pull) force.addScaledVector(lift, pull / slip);

    // Trim carries the weight across the airflow; the part along it gives speed in a dive and costs speed in a climb.
    const trim = stunned ? 0.75 : 1;
    force.y -= T.gravity * (1 - trim);
    force.addScaledVector(way, -T.gravity * trim * way.y);

    // Air cushion close to the ground.
    const near = clamp(1 - this.height / T.groundEffectHeight, 0, 1);
    if (near > 0) force.y += near * near * T.groundEffectPush - Math.min(0, this.velocity.y) * near * 2.2;

    let drag = T.drag * (1 - T.slipstreamDrag * this.slipstream) * (1 - T.groundEffectDrag * near) + brake * T.brakeDrag;
    if (nose.dot(way) < 0) drag += 0.012;
    force.addScaledVector(way, -drag * v * v - (T.inducedDrag / (might * might)) * pull * pull);

    if (r.spin > 0 && r.spin < 0.45) {
      // Sideways kick of the barrel roll. The wing then swallows the slip again.
      const kick = (T.rollImpulse / (0.45 * T.rollTime)) * r.spinSide;
      force.x += Math.cos(this.yaw) * kick; force.z -= Math.sin(this.yaw) * kick;
    }
    if (this.rough > 0.01) {
      // Rough air shakes the wings more than the path: three waves that never repeat together.
      const t = (this.air += dt * (0.7 + v / 70)), a = this.rough * T.roughness;
      const roll = Math.sin(t * 9.1) + Math.sin(t * 15.7 + 1.3) * 0.7, heave = Math.sin(t * 7.3 + 2.1) + Math.sin(t * 12.9) * 0.6;
      force.y += heave * a; force.x += Math.cos(this.yaw) * roll * a * 0.7; force.z -= Math.sin(this.yaw) * roll * a * 0.7;
      this.bankRate += roll * a * 1.5 * dt;
    }
    this.velocity.addScaledVector(force, dt);
    this.speed = this.velocity.length();

    // Bank leads the turn like a rider shifting weight: a slightly springy second-order response.
    const lean = clamp(r.turn * T.maxBank * clamp(v / 45, 0.35, 1), -T.maxBank, T.maxBank);
    this.bankRate += ((lean - this.bank) * 85 - this.bankRate * 14.5) * dt;
    this.bank += this.bankRate * dt;
    this.pose();

    this.settle(dt);
  }

  /** Everything that runs out with time. */
  private settle(dt: number): void {
    const r = this.racer;
    r.surged = Math.max(0, r.surged - dt); r.shocked = Math.max(0, r.shocked - dt);
    if (r.shocked <= 0 && r.frozen <= 0) this.immune = Math.max(0, this.immune - dt);
    r.stunned = Math.max(0, r.stunned - dt); r.warded = Math.max(0, r.warded - dt);
    r.jolt.multiplyScalar(Math.exp(-dt / 0.14)); r.cast += dt;
    this.ghost = Math.max(0, this.ghost - dt); this.spared = Math.max(0, this.spared - dt); this.mercy = Math.max(0, this.mercy - dt);
    this.clear = Math.max(0, this.clear - dt); this.crashRest = Math.max(0, this.crashRest - dt); this.bumpRest = Math.max(0, this.bumpRest - dt);
  }

  /** In the ice: no wing, no engine and no weight. What speed there was is gone within a second, and the rider hangs almost still. */
  private hang(dt: number): void {
    const r = this.racer, v = this.velocity.length();
    if (this.controls.tap && this.broken < T.frostTaps) { const part = Math.min(T.frostTap, T.frostTaps - this.broken); this.broken += part; r.frozen -= part; }
    r.turn *= Math.exp(-dt / 0.2); r.pitch *= Math.exp(-dt / 0.2); r.boosting = r.braking = false; this.rush = 0; this.rally = 0;
    if (v > T.frostDrift) this.velocity.multiplyScalar((T.frostDrift + (v - T.frostDrift) * Math.exp(-dt / T.frostSlow)) / v);
    this.velocity.y *= Math.exp(-dt / 0.5);
    this.speed = this.velocity.length();
    this.yawRate *= Math.exp(-dt / T.twistFade); this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    this.yawLag *= Math.exp(-dt / 0.11); this.climbLag *= Math.exp(-dt / 0.11);
    this.bankRate += (-this.bank * 6 - this.bankRate * 4) * dt; this.bank += this.bankRate * dt;
    this.pose();
    r.frozen -= dt;
    if (r.frozen <= 0) {
      r.frozen = 0; this.launch = 0; this.launchThrust = T.thawThrust;
      heading(this.yaw, this.climb, nose); this.velocity.copy(nose).multiplyScalar(Math.max(this.speed, 14)); this.speed = this.velocity.length();
    }
    this.settle(dt);
  }

  /** Heading, climb and bank. The barrel roll itself is drawn by the rider model from racer.spin. */
  pose(): void {
    this.attitude.setFromAxisAngle(Y, this.yaw + this.yawLag)
      .multiply(twist.setFromAxisAngle(X, this.climb + this.climbLag))
      .multiply(twist.setFromAxisAngle(Z, -this.bank));
  }

  private updateBoost(dt: number, stunned: boolean): void {
    const r = this.racer;
    // A surge burns with all engines and costs nothing of the reserve.
    const free = r.surged > 0;
    r.boosting = (free || this.controls.boost) && !stunned && !r.braking && (free || (r.boosting ? r.charge > 0 : r.charge > T.boostIgnite));
    r.charge = clamp(r.charge + (r.boosting && !free ? -T.boostDrain : T.regen + T.slipstreamCharge * this.slipstream) * dt, 0, 1);
  }

  private updateRoll(dt: number, stunned: boolean): void {
    const r = this.racer;
    if (r.spin > 0) {
      r.spin += dt / T.rollTime;
      if (r.spin >= 1) { r.spin = 0; this.rollRest = T.rollCooldown; }
    } else if (this.rollRest > 0) this.rollRest -= dt;
    else if (this.controls.roll && !stunned) { r.spinSide = this.controls.roll; r.spin = 1e-4; }
  }
}
