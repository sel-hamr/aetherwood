import { BufferAttribute, BufferGeometry, DataTexture, FloatType, Mesh, NearestFilter, RGBAFormat, type ShaderMaterial } from 'three';
import { effectScene } from '../../stage';
import { effectMaterial } from '../shared';

export const FLOWN = 64, RUNNERS = 12;
/** Rows of the texture per rider: place and age, right and power, up and metres flown. */
const ROWS = 3, SHEETS = 4;

/** Sheets of streaming light along the flown path: across the wings, along the body, and two that lean between them. */
export class Bands {
  readonly points = new Float32Array(FLOWN * RUNNERS * ROWS * 4);
  private readonly map = new DataTexture(this.points, FLOWN, RUNNERS * ROWS, RGBAFormat, FloatType);
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor() {
    this.map.minFilter = this.map.magFilter = NearestFilter;
    const spot = new Float32Array(RUNNERS * SHEETS * FLOWN * 2 * 3), index: number[] = [];
    for (let s = 0; s < RUNNERS * SHEETS; s++) for (let i = 0; i < FLOWN; i++) {
      const v = (s * FLOWN + i) * 2;
      spot.set([i, s, -1, i, s, 1], v * 3);
      if (i < FLOWN - 1) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(spot, 3)); g.setIndex(index);
    this.mesh = new Mesh(g, effectMaterial(VERTEX, FRAGMENT, { points: { value: this.map } }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 1;
    effectScene.add(this.mesh);
  }

  /** row 0..2 of one rider, index in floats. */
  row(rider: number, row: number): number { return (rider * ROWS + row) * FLOWN * 4; }
  show(on: boolean): void { this.mesh.visible = on; if (on) this.map.needsUpdate = true; }
}

const VERTEX = /* glsl */`
uniform highp sampler2D points;
varying vec4 vRun;
varying vec2 vTrait;
vec4 row(int i, int r) { return texelFetch(points, ivec2(i, r), 0); }
void main() {
  int i = int(position.x), sheet = int(position.y), rider = sheet / ${SHEETS}, part = sheet % ${SHEETS};
  vec4 p = row(i, rider * 3), r = row(i, rider * 3 + 1), u = row(i, rider * 3 + 2);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vRun = vec4(0.0); vTrait = vec2(0.0); vWorld = p.xyz; vAway = 1.0;
  if (r.w <= 0.0) return;
  float spread = 1.0 + p.w * 0.5;
  vec3 at = p.xyz;
  if (part == 0) at += r.xyz * position.z * 2.3 * spread - u.xyz * 0.05;
  else if (part == 1) at += u.xyz * (1.0 + position.z * 1.15 * spread);
  else at += (r.xyz * (part == 2 ? 0.8 : -0.8) + u.xyz * 0.62) * position.z * 1.7 * spread + u.xyz * 0.6;
  vRun = vec4(position.z, p.w, r.w, u.w); vTrait = vec2(float(part), float(rider));
  finish(at);
}`;

const FRAGMENT = /* glsl */`
varying vec4 vRun;
varying vec2 vTrait;
void main() {
  float x = vRun.x, age = clamp(vRun.y, 0.0, 1.0), seed = vTrait.x * 0.37 + vTrait.y * 0.13;
  // Streaks: nearly constant along the path, very fine across it. They run backwards as the rider pulls away.
  float broad = texture(noise, vec3(x * 0.16 + seed, vRun.w * 0.0035, aeAir[0].w * 0.13)).r, fine = texture(noise, vec3(x * 0.9 + seed * 3.0, vRun.w * 0.009, 0.3 + aeAir[0].w * 0.21)).b, hair = texture(noise, vec3(x * 2.6 + seed, vRun.w * 0.014, 0.7)).g;
  float streak = smoothstep(0.4 + age * 0.25, 0.8, broad * 0.5 + fine * 0.5), line = smoothstep(0.62, 0.86, hair * 0.6 + fine * 0.4);
  // The end tears into separate streaks of different length.
  float torn = 1.0 - smoothstep(0.25, 1.0, age * (1.5 - fine * 0.9)), rim = 1.0 - x * x;
  float heat = (streak * 0.9 + broad * 0.22 + line * 0.8) * torn * rim, power = vRun.z * smoothstep(0.0, 0.03, age);
  vec3 c = mix(vec3(0.75, 0.03, 0.01), vec3(1.0, 0.27, 0.02), smoothstep(0.1, 0.5, heat + broad * 0.3 - age * 0.35));
  c = mix(c, vec3(1.0, 0.66, 0.16), smoothstep(0.55, 1.15, heat + (1.0 - age) * 0.25));
  vec3 eye = normalize(cameraPosition - vWorld), n = normalize(cross(dFdx(vWorld), dFdy(vWorld)) + 1e-9);
  // Between the camera and its own rider only the sheet under the wings is left, so that the figure stays readable.
  // Seen along its edge a sheet would turn into a hard line.
  float flatness = smoothstep(0.02, 0.3, abs(dot(n, eye))), clear = vTrait.x < 0.5 ? smoothstep(2.5, 14.0, vAway) * 0.8 : smoothstep(7.0, 22.0, vAway);
  float k = heat * power * flatness * clear * soften(0.5);
  gl_FragColor = fade(vec4(c * k * 2.6, min(k * 0.55, 0.6)));
}`;
