import { BufferAttribute, BufferGeometry, Mesh, Vector4, type ShaderMaterial } from 'three';
import { effectScene } from '../../../stage';
import { effectMaterial } from '../../shared';

const AROUND = 88, UP = 10;
export const CROWNS = 3;

/** The splash of a stroke that reaches the ground: a bowl of torn white fire, blinding at its root, whose rim flies up and outwards in jagged tongues. */
export class Crown {
  /** Per splash: where it stands, and its size. */
  readonly places = Array.from({ length: CROWNS }, () => new Vector4());
  /** Per splash: age as a share of its life, strength, a number of its own. */
  readonly states = Array.from({ length: CROWNS }, () => new Vector4(1, 0, 0, 0));
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor() {
    const spot: number[] = [], index: number[] = [];
    // Two skins per splash, the inner one steeper: seen together they have depth.
    for (let k = 0; k < CROWNS * 2; k++) for (let j = 0; j <= UP; j++) for (let i = 0; i <= AROUND; i++) {
      const v = k * (UP + 1) * (AROUND + 1) + j * (AROUND + 1) + i;
      spot.push(i / AROUND, j / UP, k);
      if (i < AROUND && j < UP) index.push(v, v + 1, v + AROUND + 1, v + 1, v + AROUND + 2, v + AROUND + 1);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(spot), 3)); g.setIndex(index);
    this.mesh = new Mesh(g, effectMaterial(VERTEX, FRAGMENT, { places: { value: this.places }, states: { value: this.states } }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 4;
    effectScene.add(this.mesh);
  }

  show(on: boolean): void { this.mesh.visible = on; }
}

const VERTEX = /* glsl */`
uniform vec4 places[${CROWNS}], states[${CROWNS}];
varying vec4 vOn;
varying vec2 vState;
void main() {
  int k = int(position.z), n = k / 2; vec4 place = places[n], state = states[n]; float inner = float(k % 2);
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vOn = vec4(0.0); vState = vec2(0.0); vWorld = place.xyz; vAway = 1.0;
  if (state.y < 0.005 || state.x >= 1.0) return;
  float a = position.x * 6.28318530718, v = position.y, grown = 1.0 - pow(1.0 - state.x, 3.0), size = place.w * (0.35 + 0.65 * grown);
  // Tongues of different height, thrown out farther the higher they get, and falling at the end.
  float tall = 0.6 + 0.4 * sin(a * 3.0 + state.z) * sin(a * 5.0 + state.z * 2.0) + 0.22 * sin(a * 11.0 + state.z * 3.0);
  float out_ = 0.1 + mix(1.0, 0.55, inner) * v * (0.35 + 0.65 * v), up = v * (1.35 - 0.45 * v) * tall * mix(0.72, 1.05, inner) - state.x * state.x * v * 0.3;
  vOn = vec4(cos(a), sin(a), v, state.z + inner * 0.37); vState = vec2(state.x, state.y);
  finish(place.xyz + vec3(cos(a) * out_, up, sin(a) * out_) * size);
}`;

const FRAGMENT = /* glsl */`
varying vec4 vOn;
varying vec2 vState;
void main() {
  float v = vOn.z, t = vState.x;
  vec2 way = normalize(vOn.xy);
  // Ridges that run upwards, torn sideways: jagged edges at every size.
  vec3 bend = texture(noise, vec3(way * 0.9, v * 0.7 - t * 0.9 + vOn.w)).gba - 0.5;
  float broad = texture(noise, vec3(way * 0.8 + bend.xy * 0.12, v * 0.16 - t * 0.5 + vOn.w)).a, fine = texture(noise, vec3(way * 2.6 + bend.yz * 0.2, v * 0.4 - t * 1.6 + vOn.w)).a;
  float edge = broad * 0.55 + fine * 0.45, limit = 0.36 + v * 0.36 + t * 0.3, body = smoothstep(limit, limit + 0.1, edge), line = pow(clamp(fine * 1.14, 0.0, 1.0), 13.0);
  float root = exp(-v * 5.5), left = pow(1.0 - t, 1.4) * vState.y;
  vec3 light = vec3(0.8, 0.92, 1.0) * (root * 6.0 + line * 9.0 * (1.0 - v * 0.6)) + vec3(0.1, 0.38, 1.0) * (body * 3.4 * (1.0 - 0.5 * v) + root * 3.0);
  light *= 0.35 + 0.65 * body + root;
  float k = left * soften(1.2) * smoothstep(3.0, 26.0, vAway) * smoothstep(1.0, 0.8, v);
  gl_FragColor = vec4(light * k * exp(-aeDepth(cameraPosition, vWorld - cameraPosition) * 0.5), min(0.75, body * k * 0.6));
}`;
