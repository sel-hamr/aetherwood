import { BufferAttribute, Color, FrontSide, InstancedBufferGeometry, LinearFilter, MathUtils, Mesh, TextureLoader, Vector3, Vector4, type ShaderMaterial } from 'three';
import { frontAt } from '../../../race/abilities';
import type { Racer } from '../../../shared/types';
import { blizzard, effectScene, ferns, impact } from '../../stage';
import { SHAPE, type Grain } from '../particles';
import { effectMaterial } from '../shared';
import type { AbilityEffect, Kit } from './kit';

/** Seconds in which the snow in the air settles, and the snow on the land melts, when the blizzard is over. */
const SETTLE = 1.8, MELT = 7;
/** Seconds in which ice covers the lens, and in which it breaks off. */
const FREEZE = 0.75, BREAK = 0.75;
const PLACES = 12;
/** Ice around each frozen rider beside the block it sits in: pieces of that block, seen once it bursts, crystals that drift, and spires that rise from the ground. */
const PIECES = 16, DRIFTERS = 22, SPIRES = 9, EACH = PIECES + DRIFTERS + SPIRES;
/** Ground deeper than this below a rider sends up no spires. */
const DEEP = 34;
const SIGHT = 420;

const grain = (shape: number, colour: string, strength: number, life: number, size: number, grow: number, drag: number, fall: number): Grain => ({ shape, colour: new Color(colour), strength, life, size, grow, drag, fall });
const SPLINTER = grain(SHAPE.chip, '#cfeaff', 1.5, 1.7, 0.1, 0, 0.7, 11), CRUMB = grain(SHAPE.chip, '#e6f5ff', 1.7, 1.2, 0.045, 0, 1.2, 9);
const GLINT = grain(SHAPE.spot, '#aee4ff', 4, 1.1, 0.045, 0, 2, 3);
const FOG = grain(SHAPE.puff, '#7fa8de', 0.26, 1.5, 1.6, 2.4, 1.5, 0.3), BREATH = grain(SHAPE.puff, '#cfe6ff', 0.4, 1.2, 0.14, 0.75, 2.2, -0.5);
/** Snow thrown up by the caster, and by spires that break the ground. */
const POWDER = grain(SHAPE.puff, '#86b0e6', 0.24, 1.2, 2.5, 13, 1.3, 0.3), SPRAY = grain(SHAPE.puff, '#86b0e6', 0.3, 1.1, 1.2, 4, 1.3, 0.3);
const COLD = new Color('#bfe8ff');

/** One frozen rider as the splinters see it. */
interface Victim { since: number; broke: number; seen: boolean; breath: number; floor: number; spot: Vector3 }

export class Frost implements AbilityEffect {
  private started = -Infinity;
  private seconds = 0;
  /** Strength of the wall of snow: the player who called it sees the route through it at all times. */
  private thick = 1;
  private melted = Infinity;
  private ice = 0;
  private cracked = Infinity;
  private readonly victims: Victim[] = Array.from({ length: PLACES }, () => ({ since: -Infinity, broke: Infinity, seen: false, breath: 0, floor: 0, spot: new Vector3() }));
  /** Middle and birth of each cluster; way it drifts and moment it breaks; place of the spires and their greatest height. */
  private readonly hearts = Array.from({ length: PLACES }, () => new Vector4());
  private readonly fates = Array.from({ length: PLACES }, () => new Vector4());
  private readonly roots = Array.from({ length: PLACES }, () => new Vector4());
  private readonly now = { value: 0 };
  private readonly shards: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly at = new Vector3();
  private readonly way = new Vector3();

  constructor(private readonly kit: Kit) {
    new TextureLoader().load('/render/ferns.webp', (map) => { map.generateMipmaps = false; map.minFilter = LinearFilter; kit.game.renderer.initTexture(map); ferns.value = map; });
    const material = effectMaterial(SHARD_VERTEX, SHARD_FRAGMENT, { hearts: { value: this.hearts }, fates: { value: this.fates }, roots: { value: this.roots }, now: this.now });
    material.side = FrontSide;
    this.shards = new Mesh(crystal(), material);
    this.shards.frustumCulled = false; this.shards.renderOrder = 0; this.shards.visible = false;
    effectScene.add(this.shards);

    const { signals } = kit.game;
    signals.on('blizzard', ({ racer, at, seconds }) => {
      const r = kit.racers[racer], { clock, camera } = kit.game;
      this.started = clock; this.seconds = seconds; this.thick = r?.human ? 0.42 : 1; blizzard.at.copy(at);
      if (!r || at.distanceToSquared(camera.position) > SIGHT * SIGHT) return;
      for (let i = 0; i < 40; i++) {
        const a = Math.random() * 6.2832, out = 28 + Math.random() * 55;
        kit.particles.add(POWDER, at, Math.cos(a) * out + r.velocity.x * 0.7, (Math.random() - 0.35) * 16, Math.sin(a) * out + r.velocity.z * 0.7);
      }
    });
    signals.on('afflict', ({ racer, kind }) => { const r = kit.racers[racer]; if (r && kind === 'frost') this.freeze(r, racer); });
    signals.on('thaw', ({ racer }) => { const r = kit.racers[racer]; if (r) this.shatter(r, racer); });
  }

  update(dt: number): void {
    const { game, racers, particles } = this.kit, { clock, camera } = game, age = clock - this.started, [me] = racers;
    this.now.value = clock;
    blizzard.radius = age < 60 ? frontAt(Math.max(0, age)) : 0;
    blizzard.wall = age < this.seconds ? this.thick - this.thick * MathUtils.smoothstep(blizzard.radius, 800, 1400) : 0;
    const over = age - this.seconds;
    this.melted = MathUtils.smoothstep(over, 0.5, MELT);
    blizzard.snow = age < 60 ? 1 - this.melted : 0;
    // The front has to pass the eye before the air turns white.
    const inside = MathUtils.smoothstep(blizzard.radius - Math.hypot(camera.position.x - blizzard.at.x, camera.position.z - blizzard.at.z), -10, 130);
    impact.frost = age < 60 ? inside * (1 - MathUtils.smoothstep(over, -0.3, SETTLE)) : 0;

    const frozen = me?.human && me.frozen > 0 ? me.frozen : 0;
    if (frozen > 0) { this.ice = Math.min(1, this.ice + dt / FREEZE); this.cracked = Infinity; }
    else if (this.ice > 0 && this.cracked === Infinity) this.cracked = clock;
    impact.crack = MathUtils.clamp((clock - this.cracked) / BREAK, 0, 1);
    if (impact.crack === 1) { this.ice = 0; this.cracked = Infinity; impact.crack = 0; }
    impact.ice = this.ice; impact.strain = frozen > 0 ? 1 - MathUtils.smoothstep(frozen, 0.05, 1.5) : this.ice;

    let n = 0;
    for (let i = 0; i < racers.length; i++) {
      const v = this.victims[i], r = racers[i];
      if (clock - v.broke > 1.6 || clock - v.since > 12) continue;
      const free = v.broke < clock;
      if (!free) v.spot.copy(r.position);
      if (v.spot.distanceToSquared(camera.position) > SIGHT * SIGHT) continue;
      this.hearts[n].set(v.spot.x, v.spot.y + 0.6, v.spot.z, v.since); this.fates[n].set(r.velocity.x, r.velocity.y, r.velocity.z, v.broke);
      this.roots[n].setW(0); if (v.floor > 0) this.roots[n].copy(this.spire[i]);
      n++;
      if (free || dt <= 0 || !v.seen) continue;
      v.breath -= dt;
      if (v.breath < 0) {
        // Breath and the cold that pours off the ice.
        v.breath += 0.06;
        const puffing = (clock * 0.75 + i * 0.3) % 1 < 0.3;
        this.way.set(0, 0, -1).applyQuaternion(r.orientation);
        if (puffing) { this.at.copy(r.position).addScaledVector(this.way, 0.42); this.at.y += 1.62; particles.add(BREATH, this.at, r.velocity.x + this.way.x * 1.8, r.velocity.y + 0.25, r.velocity.z + this.way.z * 1.8); }
        if (Math.random() < 0.15) { this.at.copy(r.position); this.at.x += (Math.random() - 0.5) * 4; this.at.z += (Math.random() - 0.5) * 4; particles.add(FOG, this.at, r.velocity.x * 0.6 + 2, -1.5, r.velocity.z * 0.6 + 1); }
        this.at.copy(r.position); this.at.x += (Math.random() - 0.5) * 6; this.at.y += Math.random() * 3.6 - 0.8; this.at.z += (Math.random() - 0.5) * 6;
        particles.add(GLINT, this.at, r.velocity.x, r.velocity.y - 0.4, r.velocity.z);
      }
    }
    this.shards.visible = n > 0; this.shards.geometry.instanceCount = n * EACH;
  }

  reset(): void {
    this.started = -Infinity; this.ice = 0; this.cracked = Infinity;
    blizzard.radius = blizzard.snow = blizzard.wall = 0; impact.crack = impact.strain = 0;
    for (const v of this.victims) { v.since = -Infinity; v.broke = Infinity; }
    this.shards.visible = false;
  }

  private readonly spire = Array.from({ length: PLACES }, () => new Vector4());

  private freeze(r: Racer, i: number): void {
    const { game, world, particles } = this.kit, v = this.victims[i];
    v.since = game.clock; v.broke = Infinity; v.breath = 0; v.spot.copy(r.position);
    v.seen = r.position.distanceToSquared(game.camera.position) < SIGHT * SIGHT;
    // The rider slides on for a moment: the spires rise where it will hang.
    this.at.copy(r.position).addScaledVector(r.velocity, 0.36);
    const floor = Math.max(0, world.solids.ground(this.at.x, this.at.z)), high = r.position.y - floor;
    v.floor = high > 3 && high < DEEP ? 1 : 0;
    this.spire[i].set(this.at.x, floor - 0.6, this.at.z, Math.min(17, high * 0.78 + 1));
    if (!v.seen) return;
    this.kit.shells.wave('shock', r.position, COLD, 9, 0.35, r.position);
    this.burst(CRUMB, r.position, 40, 9, r.velocity, 0.8); this.burst(FOG, r.position, 7, 13, r.velocity, 0.7); this.burst(GLINT, r.position, 26, 7, r.velocity, 0.8);
    if (v.floor) for (let k = 0; k < 10; k++) { const a = Math.random() * 6.2832, out = 4 + Math.random() * 9; this.way.set(this.at.x + Math.cos(a) * 3, floor + 0.5, this.at.z + Math.sin(a) * 3); particles.add(SPRAY, this.way, Math.cos(a) * out, 2 + Math.random() * 9, Math.sin(a) * out); }
  }

  private shatter(r: Racer, i: number): void {
    const { game, shells } = this.kit, v = this.victims[i];
    v.broke = game.clock; v.spot.copy(r.position);
    if (r.position.distanceToSquared(game.camera.position) > SIGHT * SIGHT) return;
    shells.wave('shock', r.position, COLD, 13, 0.4, r.position);
    this.burst(SPLINTER, r.position, 70, 14, r.velocity, 0.75); this.burst(CRUMB, r.position, 90, 17, r.velocity, 0.7);
    this.burst(GLINT, r.position, 50, 12, r.velocity, 0.8); this.burst(FOG, r.position, 7, 14, r.velocity, 0.6);
  }

  private burst(g: Grain, at: Vector3, count: number, speed: number, carrier: Vector3, share: number): void {
    for (let i = 0; i < count; i++) {
      const y = Math.random() * 2 - 1, a = Math.random() * 6.2832, flat = Math.sqrt(1 - y * y), v = speed * (0.3 + 0.7 * Math.random());
      this.at2.set(at.x + Math.cos(a) * flat, at.y + 0.8 + y, at.z + Math.sin(a) * flat);
      this.kit.particles.add(g, this.at2, Math.cos(a) * flat * v + carrier.x * share, y * v + carrier.y * share + 1, Math.sin(a) * flat * v + carrier.z * share);
    }
  }
  private readonly at2 = new Vector3();
}

/** A six-sided crystal along y, one metre long, with a leaning point; every face has its own normal. */
function crystal(): InstancedBufferGeometry {
  const at: number[] = [], normal: number[] = [], a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3();
  const ring = (y: number, r: number, i: number, out: Vector3) => { const t = (i % 6) / 6 * 6.2832 + 0.2 * Math.sin(i % 6 * 2.4), k = r * (0.82 + 0.3 * Math.sin((i % 6) * 1.9 + 1)); return out.set(Math.cos(t) * k, y + (y > 0.5 ? 0.09 * Math.cos(t * 1 + 1) : 0), Math.sin(t) * k); };
  const face = () => { n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize(); for (const p of [a, b, c]) { at.push(p.x, p.y, p.z); normal.push(n.x, n.y, n.z); } };
  for (let i = 0; i < 6; i++) {
    ring(0, 0.1, i, a); ring(0.74, 0.125, i, b); ring(0.74, 0.125, i + 1, c); face();
    ring(0, 0.1, i, a); ring(0.74, 0.125, i + 1, b); ring(0, 0.1, i + 1, c); face();
    ring(0.74, 0.125, i, a); b.set(0.035, 1, -0.02); ring(0.74, 0.125, i + 1, c); face();
    ring(0, 0.1, i, a); ring(0, 0.1, i + 1, b); c.set(0, -0.14, 0); face();
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  g.instanceCount = 0;
  return g;
}

const SHARD_VERTEX = /* glsl */`
uniform vec4 hearts[${PLACES}], fates[${PLACES}], roots[${PLACES}];
uniform float now;
varying vec3 vN, vBody;
varying vec4 vSeed;
float die(float n) { return fract(sin(n) * 43758.5453); }
mat3 spin(vec3 axis, float a) { float c = cos(a), s = sin(a), k = 1.0 - c; return mat3(axis.x * axis.x * k + c, axis.x * axis.y * k + axis.z * s, axis.x * axis.z * k - axis.y * s, axis.x * axis.y * k - axis.z * s, axis.y * axis.y * k + c, axis.y * axis.z * k + axis.x * s, axis.x * axis.z * k + axis.y * s, axis.y * axis.z * k - axis.x * s, axis.z * axis.z * k + c); }
/** Turns y towards a direction. */
mat3 along(vec3 d) { vec3 s = normalize(cross(d, vec3(0.31, 0.2, 0.93))); return mat3(s, d, cross(s, d)); }
void main() {
  int i = gl_InstanceID / ${EACH}, k = gl_InstanceID % ${EACH};
  vec4 heart = hearts[i], fate = fates[i], root = roots[i];
  float n = float(k) * 3.17 + fract(heart.w) * 91.0, a = die(n), b = die(n + 1.3), c = die(n + 2.7), d = die(n + 5.1), age = now - heart.w, broke = max(0.0, now - fate.w);
  vec3 p; mat3 turn; vec3 size; float shown = 1.0;
  if (k < ${PIECES}) {
    float phi = (float(k) + a * 0.7) / ${PIECES}.0 * 6.2832;
    vec3 way = normalize(vec3(cos(phi), b * 1.4 - 0.5, sin(phi)));
    if (broke <= 0.0) shown = 0.0;
    size = vec3(1.4 + c, 1.0, 1.4 + c) * (0.45 + 0.9 * b * c + 0.3 * a);
    p = heart.xyz + way * (0.9 + 0.8 * a); turn = along(way);
  } else if (k < ${PIECES + DRIFTERS}) {
    // Small crystals hang in the cold air and turn slowly.
    float phi = a * 6.2832 + age * (0.25 + 0.4 * b), far = (2.6 + 4.6 * c) * (1.0 - exp(-age * 5.0));
    p = heart.xyz + vec3(cos(phi) * far, (d - 0.35) * 4.6 + sin(age * 1.3 + n) * 0.25, sin(phi) * far);
    size = vec3(1.3, 1.0, 1.3) * (0.16 + 0.5 * b * b * b + 0.12 * a) * smoothstep(0.0, 0.25, age);
    turn = spin(normalize(vec3(a - 0.5, 0.6, b - 0.5)), age * (0.8 + 2.0 * d) + n) * along(normalize(vec3(b - 0.5, c, a - 0.5)));
  } else {
    // Spires break out of the ground around the place, the tallest in the middle of the crown.
    if (root.w <= 0.0) shown = 0.0;
    float phi = (float(k) + a * 0.8) / ${SPIRES}.0 * 6.2832, far = root.w * (0.18 + 0.4 * b), grown = clamp((age - 0.08 - b * 0.25) / 0.24, 0.0, 1.0); grown = 1.0 - pow(1.0 - grown, 3.0);
    vec3 way = normalize(vec3(cos(phi) * (0.25 + 0.5 * b), 1.0, sin(phi) * (0.25 + 0.5 * b)));
    float tall = root.w * (1.1 - 0.75 * b) * (0.75 + 0.35 * c);
    p = root.xyz + vec3(cos(phi), 0.0, sin(phi)) * far; size = vec3(1.0 + 0.5 * d, 1.0, 1.0 + 0.5 * d) * tall * grown; turn = along(way);
    broke = max(0.0, broke - 0.15 - 0.3 * c);
  }
  vec3 body = turn * (position * size);
  if (broke > 0.0) {
    // Freed: the pieces fly, tumble and fall.
    vec3 off = normalize(p + body * 0.4 - (k < ${PIECES + DRIFTERS} ? heart.xyz : root.xyz + vec3(0.0, root.w * 0.5, 0.0)) + vec3(0.0, 0.05, 0.0));
    vec3 carried = k < ${PIECES + DRIFTERS} ? fate.xyz * 0.5 : vec3(0.0);
    p += (off * (7.0 + 9.0 * a) + carried + vec3(0.0, 3.0, 0.0)) * (1.0 - exp(-broke * 1.2)) / 1.2 + vec3(0.0, -6.5, 0.0) * broke * broke;
    body = spin(normalize(vec3(a - 0.5, b - 0.5, c - 0.4)), broke * (3.0 + 6.0 * d)) * (body - turn * vec3(0.0, size.y * 0.4, 0.0)) * (1.0 - smoothstep(0.35, 1.3, broke)) + turn * vec3(0.0, size.y * 0.4, 0.0) * (1.0 - smoothstep(0.35, 1.3, broke));
    turn = spin(normalize(vec3(a - 0.5, b - 0.5, c - 0.4)), broke * (3.0 + 6.0 * d)) * turn;
  }
  vN = turn * normal; vBody = position; vSeed = vec4(a, b, c, size.y);
  if (shown < 0.5 || size.y < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  finish(p + body);
}`;

/** Clear ice: the land shows through it, bent and tinted, with white flaws inside and bright edges. */
const SHARD_FRAGMENT = /* glsl */`
uniform sampler2D sceneColour;
varying vec3 vN, vBody;
varying vec4 vSeed;
void main() {
  vec3 eye = normalize(cameraPosition - vWorld), n = normalize(vN);
  vec3 grain = texture(noise, vBody * vec3(0.8, 0.45, 0.8) + vSeed.xyz * 3.0).rgb;
  n = normalize(n + (grain - 0.5) * 0.45);
  float facing = max(dot(n, eye), 0.0), rim = pow(1.0 - facing, 3.0);
  vec2 tilt = (viewMatrix * vec4(n, 0.0)).xy, at = gl_FragCoord.xy / target;
  float far = clamp(2.2 / vAway, 0.004, 0.11);
  vec3 through = texture2D(sceneColour, clamp(at - tilt * far, 0.001, 0.999)).rgb;
  vec3 sky = aeHaze(reflect(-eye, n)) * 1.35, half_ = normalize(eye + aeAir[0].xyz);
  float flaw = smoothstep(0.5, 0.85, texture(noise, vBody * vec3(2.4, 0.9, 2.4) + vSeed.zxy).a) * 0.55 + smoothstep(0.55, 0.8, grain.r) * 0.5;
  float foot = 1.0 - smoothstep(0.0, 0.5, vBody.y);
  float day = dot(aeHaze(-aeAir[0].xyz), vec3(0.33)) + 0.04;
  // The longer the way through the ice, the deeper its blue.
  vec3 blue = vec3(0.03, 0.42, 0.82), light = through * mix(vec3(0.42, 0.82, 1.0), vec3(0.08, 0.5, 0.85), facing * 0.75);
  light = mix(light, vec3(0.75, 1.02, 1.2) * day * 1.7, clamp(flaw * 0.5 + foot * 0.25, 0.0, 0.8));
  light += blue * day * (0.35 + 0.5 * vBody.y);
  light = mix(light, sky * vec3(0.8, 1.0, 1.15), 0.04 + 0.75 * rim);
  float gleam = pow(max(dot(n, half_), 0.0), 90.0);
  light += (aeAir[7].rgb * gleam * 0.5 + vec3(0.7, 0.9, 1.0) * pow(max(dot(n, normalize(eye + vec3(0.3, 0.8, 0.2))), 0.0), 60.0) * day) * (0.25 + 0.75 * flaw);
  float a = 0.9 * soften(0.12) * smoothstep(0.6, 2.2, vAway);
  gl_FragColor = fade(vec4(light * a, a));
}`;
