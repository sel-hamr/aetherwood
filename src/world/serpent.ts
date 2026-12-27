import {
  BufferAttribute, CatmullRomCurve3, Color, DataTexture, FloatType, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NearestFilter, RGBAFormat, ShaderMaterial, Vector3,
} from 'three';
import type { LandUniforms } from './ground';
import { smooth } from './noise';
import type { Chain } from './solids';

const NODES = 64, SPEED = 21, LENGTH = 150;
let track: CatmullRomCurve3 | null = null, trackLength = 0, trackKey: readonly Vector3[] | null = null;
const spot = new Vector3(), ahead = new Vector3(), side = new Vector3(), up = new Vector3();

/** Point on the swimming path, s metres behind the head: the loop plus a travelling body wave. */
function swim(points: readonly Vector3[], time: number, s: number, out: Vector3): Vector3 {
  if (trackKey !== points) { track = new CatmullRomCurve3([...points], true, 'centripetal'); track.arcLengthDivisions = 800; trackLength = track.getLength(); trackKey = points; }
  const u = ((((time * SPEED - s) / trackLength) % 1) + 1) % 1, grow = 0.25 + (0.75 * s) / LENGTH, wave = (time * SPEED) * 0.075 - s * 0.085;
  track!.getPointAt(u, out);
  const a = u * 6.28318; // the wave swings around the vertical, so no frame of reference is needed
  out.x += Math.sin(wave) * 4.2 * grow * Math.cos(a); out.z += Math.sin(wave) * 4.2 * grow * Math.sin(a); out.y += Math.cos(wave * 0.83) * 3 * grow;
  return out;
}

/** Balls along the body, xyz r. */
export function serpentLinks(points: readonly Vector3[], time: number, length: number, out: Float32Array): void {
  const n = out.length / 4;
  for (let i = 0; i < n; i++) { const t = i / (n - 1); swim(points, time, t * length, spot); out[i * 4] = spot.x; out[i * 4 + 1] = spot.y; out[i * 4 + 2] = spot.z; out[i * 4 + 3] = 4 * Math.sin(Math.PI * Math.min(0.94, 0.18 + t * 0.78)) + 0.4; }
}

export const SERPENT_GLSL = /* glsl */`
uniform highp sampler2D uSpine;
void spine(inout vec3 p, inout vec3 n) {
  float s = clamp((p.z + ${(LENGTH / 2).toFixed(1)}) / ${LENGTH.toFixed(1)}, 0.0, 1.0) * ${(NODES - 1).toFixed(1)};
  int i = int(min(floor(s), ${(NODES - 2).toFixed(1)})); float f = s - float(i);
  vec3 c = mix(texelFetch(uSpine, ivec2(i, 0), 0).xyz, texelFetch(uSpine, ivec2(i + 1, 0), 0).xyz, f);
  vec3 x = normalize(mix(texelFetch(uSpine, ivec2(i, 1), 0).xyz, texelFetch(uSpine, ivec2(i + 1, 1), 0).xyz, f));
  vec3 y = normalize(mix(texelFetch(uSpine, ivec2(i, 2), 0).xyz, texelFetch(uSpine, ivec2(i + 1, 2), 0).xyz, f));
  vec3 z = cross(x, y);
  p = c + x * p.x + y * p.y; n = x * n.x + y * n.y + z * n.z;
}`;

const DROPS = 130;
/** Spray thrown up where the body goes through the surface; `at` holds x, z and strength of the two places. */
function createSpray(land: LandUniforms, at: { value: Vector3[] }): Mesh {
  const g = new InstancedBufferGeometry(), seeds = new Float32Array(DROPS * 2 * 4); for (let i = 0; i < seeds.length; i++) seeds[i] = i % 4 === 3 ? Math.floor(i / 4) % 2 : (Math.sin(i * 127.1) * 43758.5453 % 1 + 1) % 1;
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('seed', new InstancedBufferAttribute(seeds, 4)); g.instanceCount = DROPS * 2;
  const mesh = new Mesh(g, new ShaderMaterial({
    uniforms: { ...land, uSplash: at, fogColor: { value: new Color() }, fogNear: { value: 0 }, fogFar: { value: 1 }, fogDensity: { value: 0 } }, fog: true, transparent: true, depthWrite: false,
    vertexShader: `attribute vec4 seed; uniform vec3 uSplash[2]; uniform float uTime; varying vec2 vAt; varying float vA;
      #include <fog_pars_vertex>
      void main() {
        vec3 place = uSplash[int(seed.w)]; float life = 1.3 + seed.y * 1.4, t = fract(uTime / life + seed.x), a = seed.z * 6.283, out1 = (3.0 + 13.0 * seed.x * seed.x) * (0.5 + t);
        vec3 p = vec3(place.x + cos(a) * out1, (9.0 + 13.0 * seed.y) * t * 2.0 * (1.0 - t) * (0.5 + 0.5 * place.z) - 0.6, place.y + sin(a) * out1);
        float size = (1.6 + 3.8 * t) * (0.6 + 0.8 * seed.z); vAt = position.xy; vA = place.z * smoothstep(0.0, 0.12, t) * (1.0 - t) * 0.55;
        vec4 mvPosition = viewMatrix * vec4(p, 1.0); mvPosition.xy += position.xy * size; gl_Position = projectionMatrix * mvPosition; if (place.z < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec2 vAt; varying float vA; uniform sampler2D uNoise; uniform vec4 uMood;
      #include <common>
      #include <fog_pars_fragment>
      void main() { float r = length(vAt), torn = texture(uNoise, vAt * 0.12 + vA * 0.7).g; float alpha = vA * smoothstep(1.0, 0.1, r + (torn - 0.5) * 0.9); if (alpha < 0.004) discard;
        gl_FragColor = vec4(vec3(0.62, 0.66, 0.68) * (1.0 - 0.45 * max(uMood.x, uMood.y)), alpha);
        #include <fog_fragment>
      }`,
  }));
  mesh.name = 'spray'; mesh.frustumCulled = false; mesh.renderOrder = 5; return mesh;
}

/** The sea serpent: a straight model bent along its path in the vertex shader. It leaves the sea, passes the riders and dives again. */
export class Serpent {
  readonly root = new Group();
  readonly chain: Chain = { links: new Float32Array(4 * 40), count: 40 };
  readonly spine: DataTexture;
  private readonly data = new Float32Array(NODES * 3 * 4);

  /** Metres along the loop where it goes through the surface. */
  private readonly doors: number[] = [];

  constructor(private readonly points: readonly Vector3[], land: LandUniforms, private readonly splash: { value: Vector3[] }) {
    this.spine = new DataTexture(this.data, NODES, 3, RGBAFormat, FloatType);
    this.spine.minFilter = this.spine.magFilter = NearestFilter;
    this.root.name = 'serpent';
    swim(points, 0, 0, spot); // sets the track up
    for (let i = 0; i < 400 && this.doors.length < 2; i++) {
      const a = track!.getPointAt(i / 400).y, b = track!.getPointAt((i + 1) / 400).y; if (a > 0 === b > 0) continue;
      const u = (i + a / (a - b)) / 400, p = track!.getPointAt(u); splash.value[this.doors.length].set(p.x, p.z, 0); this.doors.push(u * trackLength);
    }
    this.root.add(createSpray(land, splash));
  }

  wear(meshes: Mesh[]): void { for (const m of meshes) { m.frustumCulled = false; m.castShadow = false; this.root.add(m); } }

  update(time: number): void {
    const step = LENGTH / (NODES - 1);
    for (let i = 0; i < NODES; i++) {
      swim(this.points, time, i * step, spot); swim(this.points, time, i * step - 1.5, ahead).sub(spot).normalize();
      side.set(-ahead.z, 0, ahead.x).normalize(); up.crossVectors(side, ahead);
      const o = i * 4, a = o + NODES * 4, b = a + NODES * 4;
      this.data[o] = spot.x; this.data[o + 1] = spot.y; this.data[o + 2] = spot.z;
      this.data[a] = side.x; this.data[a + 1] = side.y; this.data[a + 2] = side.z;
      this.data[b] = up.x; this.data[b + 1] = up.y; this.data[b + 2] = up.z;
    }
    this.spine.needsUpdate = true;
    serpentLinks(this.points, time, LENGTH, this.chain.links);
    this.doors.forEach((door, i) => { const past = (((time * SPEED - door) % trackLength) + trackLength) % trackLength; this.splash.value[i].z = smooth(trackLength - 6, trackLength, past) + smooth(LENGTH + 55, LENGTH - 12, past) * (past < LENGTH + 55 ? 1 : 0); });
  }
}
