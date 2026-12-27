import { AddEquation, BufferAttribute, BufferGeometry, CustomBlending, Mesh, OneFactor, SrcAlphaFactor, Vector4, ZeroFactor, type ShaderMaterial } from 'three';
import { effectScene } from '../../../stage';
import { effectMaterial } from '../../shared';
import { RAY } from './cloud';

const STEPS = 8;

/**
 * The light of the bolt on the world, with the shadows it throws, and the mark it burns into the land. One pass over the picture, read from depth:
 * what stands between a point and the channel is found by walking towards the light across the picture.
 */
export class Glare {
  /** Where the light comes from, and its strength. */
  readonly source = new Vector4();
  /** The burnt line, from where the bolt first touched the land to where it left it: x and z of both ends. */
  readonly scar = new Vector4();
  /** Seconds since the strike, how far the current has run over the land, its full reach, height of the land. */
  readonly state = new Vector4();
  /** How dark everything becomes that the bolt does not reach. */
  readonly shade = { value: 0 };
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const m = effectMaterial(RAY, FRAGMENT, { source: { value: this.source }, scar: { value: this.scar }, state: { value: this.state }, shade: this.shade });
    // Colour adds light, alpha keeps or darkens what is there.
    m.blending = CustomBlending; m.blendEquation = AddEquation; m.blendSrc = OneFactor; m.blendDst = SrcAlphaFactor; m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor;
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = -8;
    effectScene.add(this.mesh);
  }

  show(on: boolean): void { this.mesh.visible = on; }
}

const FRAGMENT = /* glsl */`
uniform sampler2D sceneColour;
uniform mat4 projectionMatrix;
uniform vec4 source, scar, state;
uniform float shade;
varying vec3 vRay;
varying vec2 vScreen;
vec2 dice(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
/** Distance to the nearest crack: the borders between cells of broken ground. */
float cracks(vec2 p) {
  vec2 i = floor(p), f = p - i, best = vec2(9.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y); float d = length(o + dice(i + o) - f); if (d < best.x) best = vec2(d, best.x); else best.y = min(best.y, d); }
  return best.y - best.x;
}
float metres(vec2 uv) { float z = textureLod(sceneDepth, uv, 0.0).r; return clip.x * clip.y / (clip.y - z * (clip.y - clip.x)); }
void main() {
  vec2 share = gl_FragCoord.xy / target; float raw = texture2D(sceneDepth, share).r;
  if (raw >= 1.0) discard;
  float away = clip.x * clip.y / (clip.y - raw * (clip.y - clip.x)); vec3 p = cameraPosition + vRay * away;
  vec3 n = normalize(cross(dFdx(p), dFdy(p)) + 1e-9); n *= sign(dot(n, cameraPosition - p) + 1e-6);
  vec3 to = source.xyz - p, light = vec3(0.0); float d = length(to), air = exp(-aeDepth(cameraPosition, p - cameraPosition));
  to /= d;
  float falls = 1.0 / (1.0 + d * d / 32000.0), seen = 1.0;
  if (source.w > 0.01 && falls * source.w > 0.02) {
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(aeAir[0].w * 3.0) * 47.0, vec2(0.06711056, 0.00583715)))), reach = min(d * 0.9, 26.0 + away * 0.6);
    mat4 toClip = projectionMatrix * viewMatrix; vec2 fit = share / vScreen;
    for (int i = 0; i < ${STEPS}; i++) {
      float k = (float(i) + 0.4 + grain * 0.6) / ${STEPS.toFixed(1)}, far = reach * k * k; vec4 q = toClip * vec4(p + n * (0.04 + away * 0.002) + to * far, 1.0);
      vec2 uv = q.xy / q.w * 0.5 + 0.5; if (q.w < 0.5 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float behind = q.w - metres(uv * fit);
      if (behind > 0.1 + away * 0.004 + far * 0.012 && behind < 1.6 + far * 0.45) { seen = 0.0; break; }
    }
    vec3 c = textureLod(sceneColour, share, 0.0).rgb; float l = dot(c, vec3(0.25, 0.6, 0.15));
    // The colour of the thing itself, without the light that is on it now.
    vec3 skin = c * 0.9 + c / (l + 0.06) * 0.075;
    float strong = source.w * falls * (0.1 + 0.9 * max(dot(n, to), 0.0)) * (0.05 + 0.95 * seen) * smoothstep(0.0, 22.0, d) * 4.0;
    light = skin * vec3(0.5, 0.72, 1.0) * strong / (1.0 + strong * 0.22) * air;
  }
  float keep = 1.0 - shade * (1.0 - 0.75 * seen * min(1.0, falls * source.w * 2.0)) * air;
  // The burnt land.
  float age = state.x;
  if (state.z > 0.0 && n.y > 0.2) {
    vec2 w = scar.zw - scar.xy, o = p.xz - scar.xy; float h = clamp(dot(o, w) / max(dot(w, w), 1e-3), 0.0, 1.0), gone = length(o - w * h) * (0.86 + 0.28 * texture(noise, vec3(normalize(o + 0.01) * 0.7, 0.4)).r);
    if (gone < state.z * 1.05 && abs(p.y - state.w) < 3.0 + gone * 0.2) {
      vec3 q = vec3(p.xz, p.y * 0.5); vec3 bend = texture(noise, q / 57.0).gba - 0.5;
      float fine = texture(noise, vec3(p.xz / 15.0, 0.62)).a, blur = away * 0.0012, wide_ = 0.05 * (0.4 + fine);
      // Great cracks far apart, smaller ones between them near the scar; each a thin line in a faint glow.
      float g1 = cracks((p.xz + bend.xy * 16.0) / 13.0) * 6.5, g2 = cracks((p.xz + bend.yz * 9.0) / 4.4 + 7.0) * 2.2;
      float crack = (exp(-g1 * g1 / (wide_ + blur * blur)) + 0.1 * exp(-g1 * 1.6)) / (1.0 + blur * 1.5) + (exp(-g2 * g2 / (wide_ * 0.35 + blur * blur)) + 0.08 * exp(-g2 * 3.0)) * exp(-gone / 24.0) / (1.0 + blur * 4.0);
      // The current runs outwards; behind its front it lingers near the scar and fades far from it.
      float front = state.y, wave = smoothstep(front, front - 5.0, gone) * exp(-max(front - gone, 0.0) / 30.0) * exp(-age * 2.6), near = exp(-gone / 11.0), jump = 0.55 + 0.9 * texture(noise, vec3(p.xz / 31.0, floor(age * 24.0) * 0.23)).r;
      float heat = near * exp(-age * 1.5) * 2.2 + wave * 1.5 * jump, white = clamp(heat * 0.9, 0.0, 1.0);
      vec3 hot = mix(vec3(0.04, 0.17, 0.8), mix(vec3(0.16, 0.5, 1.0), vec3(0.85, 0.95, 1.0), white), smoothstep(0.03, 0.55, heat));
      light += hot * crack * heat * 4.5 * smoothstep(0.45, 0.8, n.y) * air;
      light += hot * exp(-gone * gone / 16.0) * exp(-age * 2.4) * 3.5 * (0.4 + fine) * air;
      float ring = exp(-pow((gone - front) / (1.2 + front * 0.03), 2.0)) * (1.0 - smoothstep(0.75, 1.0, front / state.z)); light += vec3(0.35, 0.6, 1.0) * ring * fine * fine * 0.7 * air;
      keep *= 1.0 - 0.62 * smoothstep(8.0, 1.0, gone + (fine - 0.5) * 7.0) * (1.0 - smoothstep(2.4, 4.0, age)) * smoothstep(0.0, 0.1, age);
    }
  }
  gl_FragColor = vec4(light, keep);
}`;
