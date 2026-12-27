import { BufferAttribute, BufferGeometry, HalfFloatType, LinearFilter, Matrix4, Mesh, NoBlending, RGBAFormat, Scene, Vector3, Vector4, WebGLRenderTarget, type ShaderMaterial } from 'three';
import type { Game } from '../../../../shared/types';
import { effectScene } from '../../../stage';
import { effectMaterial } from '../../shared';

/** Reach of the storm cell in metres, and the heights of its base and top above the place where the bolt enters. */
const REACH = 1180, BASE = -80, TOP = 250, STEPS = 19;
/** Size of the small picture in which it is marched. Clouds are soft: it shows only in the time it saves. */
const WIDE = 512, HIGH = 288;
export const CELLS = 5;

const triangle = (): BufferGeometry => new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

/** The storm that gathers for one bolt: a turning mass of heavy cloud, lit from inside where the bolt enters and by sheets of light that wander. */
export class Cloud {
  readonly entry = new Vector3();
  /** Offset from the middle and brightness of each light inside. The first one is where the bolt enters. */
  readonly cells = Array.from({ length: CELLS }, () => new Vector4());
  /** 0..1: how far it has closed. */
  readonly closed = { value: 0 };
  readonly seed = { value: 0 };
  readonly age = { value: 0 };
  private readonly picture = new WebGLRenderTarget(WIDE, HIGH, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  /** From the world to the small picture. A tile of a still finds its part of it that way. */
  private readonly seen = new Matrix4();
  private readonly room = new Scene();
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;

  /** Draws once at the start, so that nothing has to be compiled in a race. */
  constructor(game: Game) {
    const common = { entry: { value: this.entry } };
    const march = effectMaterial(RAY, MARCH, { ...common, cells: { value: this.cells }, closed: this.closed, seed: this.seed, age: this.age }); march.blending = NoBlending;
    const body = new Mesh(triangle(), march); body.frustumCulled = false; this.room.add(body); this.room.matrixWorldAutoUpdate = false;
    this.mesh = new Mesh(triangle(), effectMaterial(RAY, SHOW, { ...common, picture: { value: this.picture.texture }, seen: { value: this.seen } }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = -6;
    effectScene.add(this.mesh);
    this.draw(game);
  }

  show(on: boolean): void { this.mesh.visible = on; }

  /** Marches the cloud for the view of this frame. */
  draw({ renderer, camera }: Game): void {
    camera.updateMatrixWorld(); this.seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    renderer.setRenderTarget(this.picture); renderer.render(this.room, camera); renderer.setRenderTarget(null);
  }
}

/** One triangle over the whole picture, with the direction of view in vRay and the place in the picture in vScreen. */
export const RAY = /* glsl */`
varying vec3 vRay;
varying vec2 vScreen;
void main() {
  vScreen = position.xy * 0.5 + 0.5;
  vec2 lens = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
  vRay = (vec4((position.xy + vec2(projectionMatrix[2][0], projectionMatrix[2][1])) / lens, -1.0, 0.0) * viewMatrix).xyz;
  vWorld = cameraPosition; vAway = 1.0; gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Where the line of sight crosses the slab, and the round of the cell in it. ray is one metre deep, as the depth is. */
const SPAN = /* glsl */`
uniform vec3 entry;
bool span(vec3 ray, out float from, out float to) {
  vec3 o = cameraPosition - entry; float dy = abs(ray.y) < 1e-4 ? 1e-4 : ray.y;
  float t1 = (${BASE.toFixed(1)} - o.y) / dy, t2 = (${TOP.toFixed(1)} - o.y) / dy; from = max(min(t1, t2), 0.0); to = max(t1, t2);
  float qa = dot(ray.xz, ray.xz), qb = dot(o.xz, ray.xz), root = qb * qb - qa * (dot(o.xz, o.xz) - ${(REACH * REACH).toFixed(1)});
  if (root <= 0.0) return false;
  root = sqrt(root); from = max(from, (-qb - root) / qa); to = min(to, (-qb + root) / qa);
  return to > from;
}`;

const MARCH = /* glsl */`
${SPAN}
varying vec3 vRay;
uniform vec4 cells[${CELLS}];
uniform float closed, seed, age;
void main() {
  float from, to; gl_FragColor = vec4(0.0);
  if (!span(vRay, from, to)) return;
  vec3 o = cameraPosition - entry; float stride = min((to - from) / ${STEPS.toFixed(1)}, 95.0), metres = stride * length(vRay), open = 1.0;
  // Sixteen offsets in a square of four by four: averaged over that square, the steps vanish without grain.
  ivec2 cell = ivec2(gl_FragCoord.xy) & 3; int order = ((cell.x ^ cell.y) & 1) * 8 + (cell.y & 1) * 4 + (((cell.x ^ cell.y) >> 1) & 1) * 2 + ((cell.y >> 1) & 1);
  float t = from + stride * (float(order) + 0.5) / 16.0;
  vec3 light = vec3(0.0), dim = mix(aeAir[1].rgb, vec3(0.2, 0.27, 0.4) * dot(aeAir[1].rgb, vec3(0.35)), 0.6); float reached = 0.0, mass = 0.0;
  for (int i = 0; i < ${STEPS}; i++, t += stride) {
    if (t > to || open < 0.02) break;
    vec3 p = o + vRay * t; float round_ = length(p.xz) / ${REACH.toFixed(1)}, h = (p.y - ${BASE.toFixed(1)}) / ${(TOP - BASE).toFixed(1)};
    // The whole turns about its middle, the inside fastest, and is drawn inwards as it closes.
    float turn = (0.3 + age * 0.2) / (0.3 + round_ * 1.7), cs = cos(turn), sn = sin(turn); vec2 w = mat2(cs, sn, -sn, cs) * p.xz * (1.0 + 0.3 * (1.0 - closed));
    vec3 q = vec3(w.x + seed * 900.0, p.y + age * 16.0, w.y);
    float great = texture(noise, q / vec3(1500.0, 900.0, 1500.0)).r, mass_ = texture(noise, q / vec3(620.0, 460.0, 620.0) + 0.37).r, bulge = texture(noise, q / vec3(235.0, 190.0, 235.0) + 0.11).r;
    float cover = closed * (1.0 - smoothstep(0.42, 1.0, round_ + (great - 0.5) * 0.7 + (1.0 - closed) * (1.0 - round_) * 0.9));
    // Great sacks hang down from it, and towers rise out of it.
    float low = h + (mass_ - 0.5) * 0.5 + (great - 0.5) * 0.4, shape = smoothstep(0.02, 0.3, low) * (1.0 - smoothstep(0.6, 1.05, low));
    float d = smoothstep(0.0, 0.2, (great * 0.4 + mass_ * 0.38 + bulge * 0.22) * (0.55 + 0.45 * shape) - mix(0.9, 0.2, cover) + 0.12 * (shape - 1.0));
    if (d > 0.003) {
      float block = 1.0 - exp(-d * metres * 0.024), inside = 0.0;
      for (int c = 0; c < ${CELLS}; c++) { vec3 far = (p - cells[c].xyz) * vec3(1.0, 1.5, 1.0); float r2 = dot(far, far); inside += cells[c].w * (c == 0 ? 0.75 * exp(-r2 / 42000.0) + 0.3 * exp(-r2 / 260000.0) : exp(-r2 / 38000.0)); }
      // Each billow is brighter on the side that looks at the light, and dark in its own shadow.
      vec3 aim = normalize(cells[0].xyz - p); vec3 on = q + vec3(mat2(cs, sn, -sn, cs) * aim.xz, aim.y - 0.35).xzy * 60.0;
      float ahead = texture(noise, on / vec3(620.0, 460.0, 620.0) + 0.37).r * 0.6 + texture(noise, on / vec3(235.0, 190.0, 235.0) + 0.11).r * 0.4;
      float face = smoothstep(-0.16, 0.2, mass_ * 0.6 + bulge * 0.4 - ahead);
      inside /= 1.0 + inside * 0.55;
      vec3 glow = mix(vec3(0.2, 0.36, 0.78), vec3(0.74, 0.87, 1.0), min(inside * 0.9, 1.0)) * inside * (0.16 + 1.2 * face) * 1.55;
      light += open * block * (dim * (0.13 + 0.45 * smoothstep(0.1, 0.9, low) + 0.4 * face) + glow);
      reached += open * block * t; mass += open * block; open *= 1.0 - block;
    }
  }
  if (mass < 0.002) return;
  vec3 ray = vRay * reached / mass; float air = exp(-aeDepth(cameraPosition, ray) * 0.55), a = 1.0 - open;
  gl_FragColor = vec4(light * air + aeHaze(normalize(ray)) * a * (1.0 - air), a);
}`;

const SHOW = /* glsl */`
${SPAN}
varying vec3 vRay;
uniform sampler2D picture;
uniform mat4 seen;
void main() {
  float from, to; if (!span(vRay, from, to)) discard;
  float raw = texture2D(sceneDepth, gl_FragCoord.xy / target).r, far = raw >= 1.0 ? 1e6 : clip.x * clip.y / (clip.y - raw * (clip.y - clip.x));
  float shown = smoothstep(0.0, 260.0, far - from); if (shown <= 0.0) discard;
  // The mean of a square of exactly four by four pixels, wherever it lies: every offset counts alike.
  const vec2 size = vec2(${WIDE.toFixed(1)}, ${HIGH.toFixed(1)});
  vec4 place = seen * vec4(cameraPosition + vRay, 1.0); vec2 x = (place.xy / place.w * 0.5 + 0.5) * size - 1.0, i = floor(x), f = x - i; vec4 c = vec4(0.0);
  for (int k = 0; k < 9; k++) {
    int u = k % 3, v = k / 3;
    vec2 w = vec2(u == 0 ? 2.0 - f.x : u == 1 ? 2.0 : f.x, v == 0 ? 2.0 - f.y : v == 1 ? 2.0 : f.y);
    vec2 at = i + 0.5 + vec2(u == 0 ? 1.0 / (2.0 - f.x) - 1.0 : u == 1 ? 1.5 : 3.0, v == 0 ? 1.0 / (2.0 - f.y) - 1.0 : v == 1 ? 1.5 : 3.0);
    c += texture2D(picture, at / size) * w.x * w.y;
  }
  c /= 16.0;
  if (c.a < 0.003) discard;
  gl_FragColor = c * shown;
}`;
