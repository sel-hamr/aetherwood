import { InstancedBufferAttribute, Mesh, Vector3, type InstancedBufferGeometry, type ShaderMaterial } from 'three';
import type { Game } from '../../shared/types';
import type { Mood } from '../looks';
import { effectScene, impact } from '../stage';
import { effectMaterial, quads } from './shared';

interface Field {
  name: 'rain' | 'petals' | 'embers' | 'motes' | 'air' | 'leaves' | 'sheets' | 'flakes' | 'snowfall' | 'drift';
  count: number;
  /** Metres of the box around the camera that repeats in all directions. */
  box: number;
  velocity: Vector3;
  size: number;
  /** Seconds of motion a streak shows. */
  shutter: number;
}

const FIELDS: Field[] = [
  { name: 'rain', count: 9000, box: 56, velocity: new Vector3(3.4, -19, 1.8), size: 0.0065, shutter: 0.018 },
  { name: 'petals', count: 620, box: 90, velocity: new Vector3(2.6, -0.9, 1.2), size: 0.085, shutter: 0.004 },
  { name: 'embers', count: 1300, box: 84, velocity: new Vector3(1.6, 2.1, 0.8), size: 0.045, shutter: 0.005 },
  { name: 'motes', count: 620, box: 64, velocity: new Vector3(0.7, 0.12, 0.35), size: 0.02, shutter: 0.008 },
  { name: 'air', count: 240, box: 78, velocity: new Vector3(0, 0, 0), size: 0.012, shutter: 0.05 },
  { name: 'leaves', count: 340, box: 84, velocity: new Vector3(3.1, -0.7, 1.5), size: 0.075, shutter: 0.004 },
  // Curtains of rain further off, which give the storm its depth.
  { name: 'sheets', count: 1500, box: 190, velocity: new Vector3(5, -26, 2.6), size: 0.03, shutter: 0.05 },
  // A blizzard: flakes close by, the thick of the snow behind them, and whole sheets of it torn along by the wind.
  { name: 'flakes', count: 6500, box: 42, velocity: new Vector3(27, -8, 13), size: 0.021, shutter: 0.02 },
  { name: 'snowfall', count: 15000, box: 120, velocity: new Vector3(34, -10, 17), size: 0.055, shutter: 0.034 },
  { name: 'drift', count: 110, box: 170, velocity: new Vector3(34, -3, 17), size: 10, shutter: 0.32 },
];

/** Things that hang in the air around the camera: rain, petals, embers, dust motes, and the streaks that show speed. */
export class Weather {
  private readonly fields = FIELDS.map((f) => {
    const g = quads(), seeds = new Float32Array(f.count * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    g.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));
    const uniforms = { shift: { value: new Vector3() }, pull: { value: new Vector3() }, box: { value: f.box }, size: { value: f.size }, shown: { value: 0 } };
    const material = effectMaterial(VERTEX, FRAGMENT, uniforms);
    material.defines = { KIND: FIELDS.indexOf(f) };
    const mesh = new Mesh<InstancedBufferGeometry, ShaderMaterial>(g, material);
    mesh.frustumCulled = false; mesh.renderOrder = 1; mesh.visible = false;
    effectScene.add(mesh);
    return { ...f, mesh, uniforms, travelled: new Vector3() };
  });
  private readonly last = new Vector3(Infinity, 0, 0);
  private readonly motion = new Vector3();
  private readonly step = new Vector3();
  /** Share of the full count, by quality. */
  density = 1;

  update(game: Game, mood: Mood, rush: number): void {
    const eye = game.camera.position;
    if (game.dt > 0) {
      this.step.subVectors(eye, this.last).divideScalar(game.dt);
      // A cut of the camera is not motion.
      if (this.step.lengthSq() < 260 * 260) this.motion.lerp(this.step, Math.min(1, game.dt * 12));
    }
    this.last.copy(eye);
    const storm = mood.skies[2];
    for (const f of this.fields) {
      // A storm drives everything harder along the wind.
      f.travelled.addScaledVector(f.velocity, game.dt * (1 + storm * (f.velocity.y < -10 ? 0.35 : 2)));
      const snow = f.name === 'flakes' || f.name === 'snowfall' || f.name === 'drift', shown = f.name === 'flakes' || f.name === 'snowfall' || f.name === 'drift' ? impact.frost : f.name === 'air' ? rush : f.name === 'sheets' ? mood.level('rain') * storm : f.name === 'rain' ? mood.level('rain') * (0.5 + storm * 0.5) * (1 - impact.frost) : mood.level(f.name);
      f.mesh.visible = shown > 0.02;
      if (!f.mesh.visible) continue;
      f.mesh.geometry.instanceCount = Math.ceil(f.count * this.density * (f.name === 'air' ? 1 : Math.min(1, shown)));
      const u = f.uniforms;
      u.shown.value = f.name === 'air' || f.name === 'sheets' || snow ? shown : 1;
      u.shift.value.copy(f.travelled).sub(eye);
      u.shift.value.set(wrap(u.shift.value.x, f.box), wrap(u.shift.value.y, f.box), wrap(u.shift.value.z, f.box));
      u.pull.value.copy(f.velocity);
      // A sheet of snow lies along the wind; only what is small smears with the speed of the eye.
      if (f.name !== 'drift') u.pull.value.sub(this.motion);
      u.pull.value.multiplyScalar(f.shutter);
    }
  }
}

const wrap = (v: number, n: number) => ((v % n) + n) % n;

const VERTEX = /* glsl */`
uniform vec4 aeAir[12];
uniform vec3 shift, pull;
uniform float box, size, shown;
attribute vec4 seed;
varying vec2 vAt;
varying vec4 vSeed;
varying float vGain;
void main() {
  vec3 local = mod(seed.xyz * box + shift, box) - box * 0.5;
  float time = aeAir[0].w, phase = seed.w * 6.2832;
#if KIND != 0 && KIND != 4 && KIND < 8
  local += vec3(sin(time * 0.9 + phase), sin(time * 0.6 + phase * 3.0), cos(time * 0.8 + phase * 2.0)) * vec3(1.1, 0.5, 1.1);
#endif
  vec3 p = cameraPosition + local, at;
  float rim = 1.0 - smoothstep(0.36, 0.5, length(local) / box), wide = size * (0.6 + 0.8 * fract(seed.w * 17.0));
  vGain = rim; vAt = position.xy; vSeed = seed;
#if KIND == 1 || KIND == 5
  // Petals tumble about their own axis.
  float a = time * (1.6 + 3.0 * seed.x) + phase, b = time * (1.1 + 2.0 * seed.y) + phase * 2.0;
  vec3 u = vec3(cos(a), sin(a) * sin(b), sin(a) * cos(b)), v = vec3(0.0, cos(b), -sin(b));
  at = p + (u * position.x * 0.62 + v * position.y) * atLeast(wide, 1.3, p) + pull * position.y * 0.5;
  vGain *= 0.55 + 0.45 * abs(dot(normalize(cross(u, v)), aeAir[0].xyz));
#else
  #if KIND == 7
  wide *= 0.5 + 2.2 * seed.x * seed.x * seed.x;
  #endif
  float least = atLeast(wide, KIND == 0 ? 0.75 : 1.0, p);
  // Lines thinner than a pixel stay a pixel wide and grow fainter instead.
  vGain *= clamp(wide / least, 0.12, 1.0);
  float len = max(length(pull), least * 1.01);
  vec3 way = length(pull) > 1e-4 ? normalize(pull) : vec3(0.0, 1.0, 0.0);
  vec3 side = cross(way, local);
  side /= max(length(side), 1e-3);
  #if KIND == 4
  // Air streaks stay clear of the middle of the picture, where the rider looks.
  vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float off = length(local - ahead * dot(local, ahead));
  vGain *= smoothstep(5.0, 15.0, off);
  #endif
  #if KIND == 9
  // The sheets roll and stretch, and turn their broad side to the eye.
  len = length(pull) * (0.8 + 0.8 * seed.x) + wide;
  #endif
  at = p + way * position.y * len * (KIND == 9 ? 1.0 : 0.5) + side * position.x * least;
#endif
  finish(at);
}`;

const FRAGMENT = /* glsl */`
uniform float shown;
varying vec2 vAt;
varying vec4 vSeed;
varying float vGain;
void main() {
  float near = smoothstep(0.5, 3.0, vAway), line = (1.0 - vAt.x * vAt.x) * (1.0 - vAt.y * vAt.y);
  vec3 ray = normalize(vWorld - cameraPosition);
  float facing = max(dot(ray, aeAir[0].xyz), 0.0), flicker = 0.6 + 0.4 * sin(aeAir[0].w * (3.0 + vSeed.x * 9.0) + vSeed.y * 40.0);
  vec4 c;
#if KIND == 7 || KIND == 8
  // Snow scatters the light of the whole sky. Flakes right before the lens are large, soft and faint.
  float body = exp(-vAt.x * vAt.x * 3.0) * (1.0 - vAt.x * vAt.x) * (1.0 - pow(abs(vAt.y), 3.0));
  float a = body * vGain * shown * (KIND == 7 ? 0.95 : 0.8);
  c = vec4((dot(aeHaze(ray), vec3(0.3, 0.6, 0.1)) * vec3(2.7, 2.9, 3.0) + aeAir[7].rgb * (0.02 + 0.1 * pow(facing, 5.0)) + 0.08) * a, a);
#elif KIND == 9
  float r = dot(vAt, vAt);
  if (r > 1.0) discard;
  vec3 q = vec3(vAt.y * 0.16 - aeAir[0].w * 0.09, vAt.x * 0.3, vSeed.w * 7.0 + aeAir[0].w * 0.07);
  float n = texture(noise, q + vSeed.xyz).r * 0.65 + texture(noise, q * 3.1 + vSeed.yzx).g * 0.45;
  float a = smoothstep(0.48, 0.9, n) * (1.0 - r) * vGain * shown * 0.42 * smoothstep(6.0, 40.0, vAway) * soften(9.0);
  c = vec4((dot(aeHaze(ray), vec3(0.3, 0.6, 0.1)) * vec3(1.2, 1.5, 1.75) + aeAir[7].rgb * 0.02) * a, a);
#elif KIND == 6
  float a = line * vGain * shown * 0.1 * smoothstep(12.0, 40.0, vAway);
  c = vec4(aeHaze(ray) * 1.25 * a, a * 0.7);
#elif KIND == 0
  float a = line * vGain * 0.4;
  c = vec4((aeHaze(ray) * 1.35 + aeAir[7].rgb * 0.12 * pow(facing, 6.0)) * a, a * 0.55);
#elif KIND == 1 || KIND == 5
  float leaf = length(vAt * vec2(1.0 + 0.5 * vAt.y, 1.0));
  if (leaf > 1.0) discard;
  float a = smoothstep(1.0, 0.7, leaf) * vGain;
  #if KIND == 1
  vec3 red = mix(vec3(0.42, 0.012, 0.02), vec3(0.62, 0.05, 0.04), vSeed.x);
  #else
  vec3 red = mix(mix(vec3(0.16, 0.17, 0.03), vec3(0.42, 0.26, 0.05), vSeed.x), vec3(0.38, 0.05, 0.02), step(0.72, vSeed.z));
  #endif
  c = vec4(red * (aeAir[1].rgb * 0.8 + aeAir[7].rgb * (0.1 + 0.28 * facing)) * a, a);
#elif KIND == 2
  float r = exp(-dot(vAt, vAt) * 3.5);
  c = vec4(mix(vec3(3.4, 0.75, 0.1), vec3(4.6, 1.9, 0.4), vSeed.x) * r * flicker * vGain * 4.5, 0.0);
#elif KIND == 3
  float r = exp(-dot(vAt, vAt) * 3.5);
  vec3 cool = vec3(0.25, 1.0, 1.15) * clamp(aeAir[4].z * exp(-distance(vWorld, aeAir[5].xyz) * 0.0022), 0.0, 1.0);
  c = vec4((aeAir[7].rgb * (0.05 + 0.4 * pow(facing, 4.0)) + cool * 1.4) * r * flicker * vGain, 0.0);
#else
  float a = line * vGain * shown * 0.16;
  c = vec4(aeHaze(ray) * 1.6 * a, a * 0.4);
#endif
  gl_FragColor = fade(c * near * soften(0.4));
}`;
