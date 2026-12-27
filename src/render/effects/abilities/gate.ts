import { Color, InstancedBufferGeometry, Mesh, Vector3, Vector4, type ShaderMaterial } from 'three';
import type { Quality } from '../../../shared/types';
import { effectScene, lenses, veil } from '../../stage';
import { SHAPE, type Grain } from '../particles';
import { effectMaterial, quads } from '../shared';
import { Glimpse, GLIMPSE_HIGH, GLIMPSE_WIDE } from './glimpse';
import type { AbilityEffect, Kit } from './kit';

/** Gates that can stand at the same time, two for each use, and the sparks of each. */
const PLACES = 12, SPARKS = 7000;
const SHARE: Record<Quality, number> = { low: 0.3, medium: 0.6, high: 1, ultra: 1.4 };
/** Seconds in which the spark draws the ring, how long an unused gate waits, and the last swirl. */
const DRAW = 0.35, WAIT = 1.7, CLOSE = 0.62;
/** Seconds the gates stay open behind the rider. */
const LINGER = 0.5;
/** Seconds of the passage, and how long sparks trail from the rider after it. */
const PASSAGE = 0.6, TRAIL = 0.85;
/** Gates beyond this distance are not drawn, and only a gate within the second one deserves a look through it. */
const SIGHT = 650, NEAR = 170;
/** From the exit back to where the camera of the race will be. */
const BEHIND = 7.6, ABOVE = 2.3;

const EMBER: Grain = { shape: SHAPE.streak, colour: new Color('#ff8a24'), strength: 6, life: 0.95, size: 0.02, grow: 0, drag: 1.3, fall: 13 };
const HOT: Grain = { ...EMBER, colour: new Color('#ffb452'), strength: 10, life: 0.5, size: 0.03, drag: 2.2, fall: 5 };

interface Place { at: Vector3; way: Vector3; radius: number; born: number; closes: number; floor: number; racer: number; entry: boolean; view: boolean }

export class Gate implements AbilityEffect {
  private readonly places: Place[] = Array.from({ length: PLACES }, () => ({ at: new Vector3(), way: new Vector3(0, 0, -1), radius: 1, born: 0, closes: -Infinity, floor: 0, racer: -1, entry: false, view: false }));
  private next = 0;
  /** What the shaders know of each gate that is seen: place and radius; way and floor; birth, closing, brightness and whether it shows the other side. */
  private readonly spots = Array.from({ length: PLACES }, () => new Vector4());
  private readonly ways = Array.from({ length: PLACES }, () => new Vector4());
  private readonly lives = Array.from({ length: PLACES }, () => new Vector4());
  private readonly glimpse: Glimpse;
  private readonly exitWay = { value: new Vector3(0, 0, -1) };
  private readonly now = { value: 0 };
  private readonly share = { value: 1 };
  private readonly pace: { value: Vector3 };
  private readonly rush = { value: new Vector4(0, 0, 0, 0) };
  private readonly light: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly disc: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly sparks: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly passage: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** Clock of the last passage of each racer, and sparks owed to it. */
  private readonly jumped = new Float64Array(12).fill(-Infinity);
  private readonly owed = new Float32Array(12);
  private ready = false;
  private readonly spot = new Vector3();
  private readonly side = new Vector3();
  private readonly up = new Vector3();

  constructor(private readonly kit: Kit) {
    const { game, world } = kit;
    this.glimpse = new Glimpse(game, world);
    this.pace = kit.particles.pace;
    const shared = { spots: { value: this.spots }, ways: { value: this.ways }, lives: { value: this.lives }, now: this.now };
    const mesh = (vertex: string, fragment: string, order: number, more = {}): Mesh<InstancedBufferGeometry, ShaderMaterial> => {
      const m = new Mesh(quads(), effectMaterial(GATE_GLSL + vertex, fragment, { ...shared, ...more }));
      m.frustumCulled = false; m.renderOrder = order; m.visible = false;
      effectScene.add(m);
      return m;
    };
    this.light = mesh(LIGHT_VERTEX, GATE_GLSL + LIGHT_FRAGMENT, 0);
    this.disc = mesh(DISC_VERTEX, GATE_GLSL + DISC_FRAGMENT, 3, { view: { value: this.glimpse.picture }, exitWay: this.exitWay });
    this.sparks = mesh(SPARK_VERTEX, SPARK_FRAGMENT, 4, { pace: this.pace, share: this.share });
    this.passage = mesh(PASSAGE_VERTEX, PASSAGE_FRAGMENT, 9, { rush: this.rush });
    this.passage.geometry.instanceCount = 1;

    game.signals.on('gate', ({ racer, at, way, exit, exitWay, radius }) => {
      const human = !!kit.racers[racer]?.human, close = at.distanceToSquared(game.camera.position) < NEAR * NEAR, taken = this.places.some((p) => p.view && p.closes > game.clock && kit.racers[p.racer]?.human);
      const view = close && (human || !taken);
      if (view) {
        for (const p of this.places) p.view = false;
        this.frame(exitWay);
        this.glimpse.take(this.spot.copy(exit).addScaledVector(exitWay, -BEHIND).addScaledVector(this.up, ABOVE), exitWay);
        this.exitWay.value.copy(exitWay);
      }
      this.open(racer, at, way, radius, true, view); this.open(racer, exit, exitWay, radius, false, false);
    });
    game.signals.on('jump', ({ racer, to }) => {
      for (const p of this.places) if (p.racer === racer && p.closes > game.clock + LINGER) p.closes = game.clock + LINGER;
      const r = kit.racers[racer];
      if (!r) return;
      this.jumped[racer] = game.clock;
      if (r.human) veil.frames = 3;
      if (to.distanceToSquared(game.camera.position) > SIGHT * SIGHT && !r.human) return;
      this.burst(to, r.velocity, 150 * Math.min(1, this.share.value));
      kit.shells.wave('shock', to, EMBER.colour, 26, 0.55);
    });
  }

  update(dt: number): void {
    const { game, racers } = this.kit, clock = game.clock, eye = game.camera.position;
    this.now.value = clock; this.share.value = SHARE[game.quality];
    // The first picture of the other side is taken while the race is still behind its veil, so that everything it needs is ready.
    if (!this.ready && racers.length) { this.ready = true; this.glimpse.take(racers[0].position, this.exitWay.value); }
    let n = 0;
    for (const p of this.places) {
      if (clock > p.closes + CLOSE + 0.5 || p.at.distanceToSquared(eye) > SIGHT * SIGHT) continue;
      this.spots[n].set(p.at.x, p.at.y, p.at.z, p.radius); this.ways[n].set(p.way.x, p.way.y, p.way.z, p.floor); this.lives[n].set(p.born, p.closes, 1, p.view && this.glimpse.ready ? 2 : p.entry ? 1 : 0);
      n++;
      const left = 1 - Math.min(1, Math.max(0, (clock - p.closes) / CLOSE)), grown = Math.min(1, (clock - p.born) / DRAW);
      if (left > 0.05 && p.at.distanceToSquared(eye) < 200 * 200) lenses.add(p.at, null, p.radius * 1.04 * left, p.radius * 0.3, 0.02 * grown * left);
    }
    for (const m of [this.light, this.disc]) { m.visible = n > 0; m.geometry.instanceCount = n; }
    this.sparks.visible = n > 0; this.sparks.geometry.instanceCount = n * SPARKS;

    const [me] = racers, since = me?.human ? clock - this.jumped[0] : Infinity;
    this.passage.visible = since < PASSAGE;
    if (this.passage.visible) this.rush.value.set(since / PASSAGE, clock % 60, 0.45 + 0.55 * Math.min(1, game.options.shake), game.camera.aspect);

    if (dt > 0) for (let i = 0; i < racers.length; i++) {
      const age = clock - this.jumped[i], r = racers[i];
      if (age > TRAIL || (!r.human && r.position.distanceToSquared(eye) > 300 * 300)) continue;
      this.owed[i] += dt * 520 * (1 - age / TRAIL) * Math.min(1, this.share.value);
      for (; this.owed[i] >= 1; this.owed[i]--) {
        const back = Math.random() * dt;
        this.spot.copy(r.position).addScaledVector(r.velocity, -back);
        this.spot.x += (Math.random() - 0.5) * 2.6; this.spot.y += Math.random() * 1.7 - 0.2; this.spot.z += (Math.random() - 0.5) * 2.6;
        const keep = 0.55 + Math.random() * 0.35;
        this.kit.particles.add(Math.random() < 0.25 ? HOT : EMBER, this.spot, r.velocity.x * keep + (Math.random() - 0.5) * 9, r.velocity.y * keep + Math.random() * 6 - 2, r.velocity.z * keep + (Math.random() - 0.5) * 9);
      }
    }
  }

  reset(): void {
    for (const p of this.places) { p.closes = -Infinity; p.view = false; }
    this.jumped.fill(-Infinity); this.owed.fill(0);
    this.light.visible = this.disc.visible = this.sparks.visible = this.passage.visible = false;
  }

  private open(racer: number, at: Vector3, way: Vector3, radius: number, entry: boolean, view: boolean): void {
    const p = this.places[this.next], { clock } = this.kit.game;
    this.next = (this.next + 1) % PLACES;
    p.at.copy(at); p.way.copy(way); p.radius = radius; p.born = clock; p.closes = clock + WAIT; p.racer = racer; p.entry = entry; p.view = view;
    p.floor = Math.max(0, this.kit.world.solids.ground(at.x, at.z));
  }

  /** Side and up of a way, as the shaders have them. */
  private frame(way: Vector3): void { this.side.set(-way.z, 0, way.x).normalize(); this.up.crossVectors(this.side, way); }

  /** The rider tears a crown of sparks out of the gate. */
  private burst(at: Vector3, carrier: Vector3, count: number): void {
    this.spot.copy(carrier).normalize(); this.frame(this.spot);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * 6.2832, c = Math.cos(a), s = Math.sin(a), out = 6 + Math.random() * 17, keep = 0.25 + Math.random() * 0.75;
      this.spot.copy(at).addScaledVector(this.side, c * 1.5).addScaledVector(this.up, s * 1.5);
      this.kit.particles.add(i % 3 ? EMBER : HOT, this.spot, (this.side.x * c + this.up.x * s) * out + carrier.x * keep, (this.side.y * c + this.up.y * s) * out + carrier.y * keep, (this.side.z * c + this.up.z * s) * out + carrier.z * keep);
    }
  }
}

/** Seen by a rider who comes near, everything turns clockwise. Angles are measured the same way, from the top. */
const GATE_GLSL = /* glsl */`
#ifndef GATE
#define GATE
uniform vec4 spots[${PLACES}], ways[${PLACES}], lives[${PLACES}];
uniform float now;
const float DRAWN = ${DRAW.toFixed(3)}, CLOSING = ${CLOSE.toFixed(3)}, TURN = 6.2831853;
void axes(vec3 way, out vec3 side, out vec3 up) { side = normalize(vec3(-way.z, 0.0, way.x)); up = cross(side, way); }
/** How far round the spark has come at this age, in turns. */
float drawn(float age) { float t = clamp(age / DRAWN, 0.0, 1.0); return t * (0.55 + 0.45 * t); }
/** Size of the ring as it falls in on itself. */
float shut(float since) { float t = clamp(since / CLOSING, 0.0, 1.0); return 1.0 - t * t * (3.0 - 2.0 * t); }
#endif
`;

/** A picture for each gate that covers everything its light can reach. */
const LIGHT_VERTEX = /* glsl */`
varying vec4 vSpot, vWay;
varying vec2 vLit;
void main() {
  int i = gl_InstanceID;
  vec4 s = spots[i], l = lives[i];
  float age = now - l.x, since = now - l.y;
  vSpot = vec4(s.xyz, s.w * max(0.15, shut(since))); vWay = ways[i];
  vLit = vec2(drawn(age) * (since > 0.0 ? 1.0 - smoothstep(0.3, 1.0, since / CLOSING) : 1.0), s.w * 5.0);
  vec3 to = s.xyz - cameraPosition; float d = length(to);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  if (d < vLit.y * 1.5) finish(cameraPosition + ahead + right * position.x / projectionMatrix[0][0] + up * position.y / projectionMatrix[1][1]);
  else finish(s.xyz + (right * position.x + up * position.y) * vLit.y * 1.35);
}`;

/** The ring lights the land, the riders and the wet stones around it; still water shows it upside down. */
const LIGHT_FRAGMENT = /* glsl */`
uniform sampler2D sceneColour;
varying vec4 vSpot, vWay;
varying vec2 vLit;
void main() {
  float z = texture2D(sceneDepth, gl_FragCoord.xy / target).r;
  if (z >= 1.0) discard;
  float away = clip.x * clip.y / (clip.y - z * (clip.y - clip.x));
  vec3 ray = (vWorld - cameraPosition) / vAway, p = cameraPosition + ray * away, to = p - vSpot.xyz;
  if (dot(to, to) > vLit.y * vLit.y) discard;
  vec3 side, up; axes(vWay.xyz, side, up);
  vec2 flat_ = vec2(dot(to, side), dot(to, up));
  float r = length(flat_), off = dot(to, vWay.xyz), R = vSpot.w;
  vec3 nearest = vSpot.xyz + (side * flat_.x + up * flat_.y) / max(r, 1e-3) * R, way = nearest - p;
  float d2 = dot(way, way), reach = 1.0 - smoothstep(0.35, 1.0, length(to) / vLit.y);
  vec3 n = normalize(cross(dFdx(p), dFdy(p))), l = normalize(mix(way / sqrt(d2 + 1e-3), -to / length(to), 0.35));
  float flicker = 0.82 + 0.36 * texture(noise, vec3(now * 1.9, 0.3, vSpot.x * 0.01)).g;
  vec3 seen = texture2D(sceneColour, gl_FragCoord.xy / target).rgb, body = seen / (dot(seen, vec3(0.3, 0.6, 0.1)) + 0.12) * 0.34 + 0.03;
  vec3 light = vec3(1.0, 0.43, 0.1) * R * R * 0.85 / (d2 + R * 0.8) * (0.25 + 0.75 * max(dot(n, l), 0.0)) * body;
  float wet = max(aeAir[8].w * 0.35, p.y < 0.8 && vWay.w < 0.1 ? 1.0 : 0.0) * smoothstep(0.6, 0.95, abs(n.y));
  if (wet > 0.01) {
    vec3 grain = texture(noise, vec3(p.xz / 9.0, now * 0.09)).rgb + texture(noise, vec3(p.zx / 3.1, now * 0.17)).gbr * 0.5 - 0.78;
    vec3 back = reflect(normalize(ray), normalize(vec3(grain.x * 0.16, 1.0, grain.y * 0.16)));
    float t = dot(vSpot.xyz - p, vWay.xyz) / dot(back, vWay.xyz);
    if (t > 0.0) {
      vec3 hit = p + back * t - vSpot.xyz;
      float gap = abs(length(vec2(dot(hit, side), dot(hit, up))) - R) / R;
      light += vec3(1.0, 0.4, 0.08) * wet * (1.6 * exp(-gap * gap * 40.0) + 0.5 * exp(-gap * 2.6));
    }
  }
  gl_FragColor = fade(vec4(light * reach * flicker * vLit.x, 0.0));
}`;

const DISC_VERTEX = /* glsl */`
varying vec2 vAt;
varying vec4 vLife;
varying vec3 vWay;
varying vec4 vSpot;
void main() {
  int i = gl_InstanceID;
  vec4 s = spots[i], w = ways[i], l = lives[i];
  vec3 side, up; axes(w.xyz, side, up);
  vAt = position.xy * 1.75; vLife = vec4(now - l.x, now - l.y, l.z, l.w); vWay = w.xyz; vSpot = s;
  finish(s.xyz + (side * vAt.x + up * vAt.y) * s.w);
}`;

const DISC_FRAGMENT = /* glsl */`
uniform sampler2D view;
uniform vec3 exitWay;
varying vec2 vAt;
varying vec4 vLife;
varying vec3 vWay;
varying vec4 vSpot;
const vec3 GOLD = vec3(1.0, 0.31, 0.04), WHITE = vec3(1.0, 0.52, 0.16);
float stroke(float d, float wide) { float px = max(fwidth(d), 1e-4), w = max(wide, px); d /= w; return exp(-d * d) * min(1.0, wide / px); }
float stroke(float d, float wide, float px) { float w = max(wide, px); d /= w; return exp(-d * d) * min(1.0, wide / px); }
/** Circles, a wheel of small rings and a star of nine points, drawn in light. */
float figure(vec2 p, float px, float t) {
  float r = length(p), a = atan(p.x, p.y), sum = 0.0;
  sum += stroke(r - 0.88, 0.003, px) + 0.7 * stroke(r - 0.8, 0.002, px) + stroke(r - 0.46, 0.0025, px) + 0.6 * stroke(r - 0.2, 0.002, px);
  float b = a + t * 0.9, cell = TURN / 36.0;
  sum += 0.8 * stroke((fract(b / cell) - 0.5) * cell * r, 0.002, px) * step(0.8, r) * step(r, 0.88);
  b = a - t * 0.6; cell = TURN / 9.0;
  float k = (fract(b / cell) - 0.5) * cell; vec2 q = vec2(sin(k), cos(k)) * r;
  sum += stroke(length(q - vec2(0.0, 0.63)) - 0.155, 0.0022, px);
  for (int i = -1; i <= 1; i += 2) { float g = float(i) * 1.0472; sum += 0.55 * stroke(dot(q, vec2(sin(g), cos(g))) - 0.4, 0.002, px) * step(r, 0.8); }
  b = a + t * 1.7; cell = TURN / 5.0; k = (fract(b / cell) - 0.5) * cell; q = vec2(sin(k), cos(k)) * r;
  return sum + 0.8 * stroke(length(q - vec2(0.0, 0.31)) - 0.09, 0.002, px);
}
void main() {
  float age = vLife.x, since = vLife.y, size = shut(since), turned = fract(atan(vAt.x, vAt.y) / TURN);
  float swirl = since > 0.0 ? since / CLOSING * 5.0 : 0.0;
  vec2 p = vAt / max(size, 0.02);
  float r = length(p), px = fwidth(r), time = now;
  if (r > 1.75) discard;
  // The spark leaves its line behind; the part it has not reached is still closed.
  float head = drawn(age), gone = head - turned, line = age < DRAWN ? smoothstep(-0.004, 0.012, gone) : 1.0;
  float a = turned * TURN + swirl * (1.6 - r), run = turned - time * 1.35;
  vec2 round_ = vec2(sin(a), cos(a));
  // Threads of fire that weave around the circle.
  float fire = 0.0, dark = 0.0;
  for (int i = 0; i < 4; i++) {
    float f = float(i), spin = time * (2.6 + f * 0.7);
    vec3 q = vec3(sin(a - spin), cos(a - spin), f * 1.7 + time * 0.35) * 0.23;
    float wobble = (texture(noise, q).g - 0.5) * (0.05 + 0.045 * f), bright = texture(noise, q * 2.3 + 0.4).g;
    fire += stroke(r - 0.995 - wobble, 0.006 + 0.006 * bright, px) * (0.15 + 2.2 * bright * bright * bright);
  }
  float gap = r - 1.0, halo = exp(-abs(gap) * (gap > 0.0 ? 7.0 : 11.0)), hair = texture(noise, vec3(sin(a - time * 5.0 + r * 1.5) * 0.7, cos(a - time * 5.0 + r * 1.5) * 0.7, r * 2.6)).b;
  vec3 light = (mix(GOLD, WHITE, 0.4) * fire * 3.4 + GOLD * halo * (0.12 + 1.5 * hair * hair * hair) * 1.3) * line;
  if (age < DRAWN * 1.25) {
    // The head of the spark, too bright to look at, with a glowing tail.
    float to = (turned - head) * TURN; to = to > 3.14159 ? to - TURN : to < -3.14159 ? to + TURN : to;
    vec2 q = vec2(to * r, gap);
    light += (WHITE * exp(-dot(q, q) * 700.0) * 40.0 + GOLD * exp(-dot(q, q) * 45.0) * 2.0) * (1.0 - smoothstep(DRAWN, DRAWN * 1.25, age));
    light += WHITE * line * exp(-max(gone, 0.0) * 9.0) * exp(-gap * gap * 1500.0) * 7.0;
  }
  dark = exp(-gap * gap * 26.0) * 0.38 * line;
  float cover = dark;

  // Inside: the other place. The opening burns inwards from the line that is already drawn.
  bool front = dot(cameraPosition - vSpot.xyz, vWay) < 0.0;
  float inside = 1.0 - smoothstep(0.985 - px, 1.0 + px, r);
  if (inside > 0.0) {
    vec3 q = vec3(p * 0.42, time * 0.22);
    float torn = texture(noise, q).r * 0.6 + texture(noise, q * 2.7).g * 0.4;
    float to = line > 0.5 || age > DRAWN ? 1.0 - r : min(length(p - vec2(0.0, 1.0)), length(p - vec2(sin(head * TURN), cos(head * TURN))));
    float open = smoothstep(0.0, 0.13, pow(age / 0.4, 1.4) * 1.55 - to - torn * 0.42);
    float brim = open * (1.0 - open) * 4.0;
    float marks = figure(p, px, time) * (0.045 + 0.2 * exp(-max(age - DRAWN, 0.0) * 6.0) * open + (since > 0.0 ? 0.6 : 0.0));
    light += GOLD * marks * 2.0;
    if (vLife.w > 0.5 && front) {
      vec3 dir = normalize(vWorld - cameraPosition), side, up, exitSide, exitUp;
      axes(vWay, side, up); axes(exitWay, exitSide, exitUp);
      vec3 beyond; float edge = smoothstep(0.55, 1.0, r);
      if (vLife.w > 1.5) {
        // Heat bends the view near the rim, and the air of the gate turns it a little.
        vec2 heat = (texture(noise, vec3(p * 0.4, age * 0.5)).gb - 0.5) * (0.012 + 0.16 * edge * edge) + vec2(-p.y, p.x) * edge * edge * 0.07;
        float ahead = max(dot(dir, vWay), 0.05);
        vec2 uv = vec2(dot(dir, side), dot(dir, up)) / ahead + heat;
        beyond = texture2D(view, clamp(uv / vec2(${GLIMPSE_WIDE.toFixed(2)}, ${GLIMPSE_HIGH.toFixed(2)}) * 0.5 + 0.5, 0.002, 0.998)).rgb;
      } else beyond = aeHaze(exitSide * dot(dir, side) + exitUp * dot(dir, up) + exitWay * dot(dir, vWay)) * (0.45 + 0.8 * torn);
      beyond *= 1.0 - 0.45 * edge; beyond += GOLD * (edge * edge * edge * 0.35 + brim * 1.1);
      light = light + beyond * inside * open * (1.0 - cover); cover = mix(cover, 1.0, inside * open);
      light += GOLD * brim * 0.8 * inside;
    } else light += GOLD * brim * 0.6 * inside * torn;
  }
  float left = since > 0.0 ? 1.0 - smoothstep(0.75, 1.0, since / CLOSING) : 1.0;
  if (since > 0.0) light += WHITE * exp(-dot(vAt, vAt) * 60.0) * 26.0 * smoothstep(0.45, 0.85, since / CLOSING) * left + GOLD * exp(-dot(vAt, vAt) * 5.0) * 1.5 * smoothstep(0.2, 0.8, since / CLOSING) * left;
  gl_FragColor = fade(vec4(light, cover) * left * soften(0.35)) * smoothstep(0.25, 1.2, vAway);
}`;

/**
 * Every spark lives again and again, each time from another place on the ring. Where it is follows from the clock alone: it leaves
 * along the ring, falls, and bounces on the ground or the sea.
 */
const SPARK_VERTEX = /* glsl */`
uniform vec3 pace;
uniform float share;
varying vec2 vAt;
varying vec3 vHeat;
vec4 dice(uint n, uint k) {
  uvec4 v = uvec4(n, k, n ^ 0x9e3779b9u, k + 77u) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> 16u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4(v) / 4294967295.0;
}
void main() {
  int i = gl_InstanceID / ${SPARKS}; uint id = uint(gl_InstanceID);
  vec4 s = spots[i], w = ways[i], l = lives[i], h = dice(id, 1u);
  float R = s.w, age = now - l.x, ends = l.y - l.x, away0 = distance(s.xyz, cameraPosition);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (h.w > share * clamp(1.25 - away0 / 420.0, 0.12, 1.0)) return;
  float life = 0.32 + 1.05 * h.x * h.x + 0.2 * h.z, turn = floor(age / life + h.y), born = (turn - h.y) * life, t = age - born;
  if (born < 0.0 || born > ends + CLOSING * 0.8) return;
  vec4 a = dice(id, uint(turn) + 9u), b = dice(id, uint(turn) + 501u);
  float swift = born > ends ? 1.0 + (born - ends) * 3.0 : 1.0, ring = R * shut(born - ends);
  // While the ring is drawn all sparks leave the head of the line, later the whole circle, most of them from three hot places that run round.
  float hot = (floor(a.y * 3.0) + pow(a.x, 1.6) * 0.9) / 3.0 + born * 1.3, from = born < DRAWN ? drawn(born) - a.x * a.x * 0.09 : a.y < 0.0 ? 0.0 : mix(hot, a.x, step(0.45, b.w));
  float phi = from * TURN, c = cos(phi), sn = sin(phi);
  vec3 side, up; axes(w.xyz, side, up);
  vec3 out_ = side * sn + up * c, along = side * c - up * sn;
  float fast = R * (0.7 + 3.0 * a.z * a.z) * swift, open = a.w < 0.14 ? -0.55 * b.x : 0.05 + 0.6 * b.x * b.x;
  if (born < DRAWN) fast *= 1.25;
  vec3 v = along * fast + out_ * fast * open + w.xyz * R * (b.y - 0.5) * 0.75, p = s.xyz + out_ * ring * (1.0 + (b.z - 0.5) * 0.05);
  float g = R * 1.6, drag = 1.1, kept = exp(-drag * t), high = p.y - w.w - 0.05;
  float hit = high > 0.0 ? (v.y + sqrt(v.y * v.y + 2.0 * g * high)) / g : 1e5, y, vy;
  vec3 at0 = p + v * (1.0 - kept) / drag;
  if (t < hit) { y = p.y + v.y * t - 0.5 * g * t * t; vy = v.y - g * t; }
  else {
    float u = (g * hit - v.y) * (0.28 + 0.3 * b.z), t2 = t - hit, arc = 2.0 * u / g;
    if (t2 > arc) { t2 -= arc; u *= 0.35; arc = 2.0 * u / g; }
    y = w.w + 0.05 + max(u * t2 - 0.5 * g * t2 * t2, 0.0); vy = t2 < arc ? u - g * t2 : 0.0; kept *= 0.8;
  }
  p = vec3(at0.x, y, at0.z); v = vec3(v.x * kept, vy, v.z * kept);
  float k = t / life, big = 0.4 + 0.9 * b.y + step(0.965, h.z) * 1.7;
  vec3 trail = (v - pace * 0.25) * 0.034; float len = clamp(length(trail), 0.05, R * 0.2);
  trail = normalize(trail + vec3(0.0, 1e-4, 0.0));
  float real = R * 0.0034 * big * (1.0 - 0.6 * k), wide = atLeast(real, 0.75, p);
  vec3 across = normalize(cross(trail, p - cameraPosition));
  vAt = position.xy;
  float glow = (1.0 - k * k) * smoothstep(-0.02, 0.1, k) * (0.55 + 0.9 * a.z) * clamp(real / wide, 0.25, 1.0) * (0.75 + 0.25 * sin(t * 60.0 + h.x * 40.0)) * mix(1.0, 0.8 + big * 0.3, 0.7);
  // From nearly white to gold, orange and a last red.
  vHeat = mix(mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.33, 0.045), smoothstep(0.0, 0.3, k)), vec3(1.0, 0.12, 0.01), smoothstep(0.4, 1.0, k)) * glow * 8.0;
  finish(p + trail * (position.y - 0.6) * len * 0.5 + across * position.x * wide * 1.5);
}`;

const SPARK_FRAGMENT = /* glsl */`
varying vec2 vAt;
varying vec3 vHeat;
void main() {
  float front = smoothstep(-1.0, 0.75, vAt.y) * smoothstep(1.0, 0.8, vAt.y), body = exp(-vAt.x * vAt.x * 4.5) * front;
  gl_FragColor = fade(vec4(vHeat * body, body * 0.25) * soften(0.2) * smoothstep(0.4, 2.0, vAway));
}`;

const PASSAGE_VERTEX = /* glsl */`
varying vec2 vAt;
void main() { vAt = position.xy; vWorld = cameraPosition; vAway = 1.0; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** The passage: for a moment the player flies through a tunnel of fire. Its middle clears first, so the way ahead is seen at once. */
const PASSAGE_FRAGMENT = /* glsl */`
uniform vec4 rush;
varying vec2 vAt;
void main() {
  vec2 p = vAt * vec2(rush.w, 1.0);
  float t = rush.x, r = length(p) + 1e-4, a = atan(p.y, p.x) + 0.5 * r * (1.0 - t), deep = 0.45 / r;
  vec2 way = vec2(cos(a), sin(a));
  float left = (1.0 - t) * (1.0 - t) * (1.0 - t), hole = smoothstep(0.0, 0.55, r - t * 2.1 + 0.12 * (1.0 - t));
  float fine = texture(noise, vec3(way * 2.1, deep * 0.16 + rush.y * 1.1)).b, broad = texture(noise, vec3(way * 0.45, deep * 0.07 + rush.y * 0.8 + 0.4)).r;
  float lines = smoothstep(0.5, 0.86, fine), sheet = smoothstep(0.42, 0.8, broad);
  float ring = exp(-pow((r - t * 2.3 - 0.1) / (0.09 + 0.2 * t), 2.0));
  float flash = exp(-t * 16.0);
  vec3 light = vec3(1.0, 0.3, 0.035) * ((sheet * 0.5 + lines * 1.5) * hole * left + ring * left * (0.2 + 1.6 * fine * fine)) + vec3(1.0, 0.5, 0.14) * (lines * lines * lines * 4.0 * hole * left + flash * (0.25 + 0.6 * exp(-r * r * 2.0)));
  gl_FragColor = vec4(light * rush.z, clamp(((0.35 + 0.4 * sheet) * hole + flash * 0.3) * left, 0.0, 0.8) * rush.z);
}`;
