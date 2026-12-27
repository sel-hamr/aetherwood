import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { extend, type LandUniforms } from './ground';

const WAVES_GLSL = /* glsl */`
const vec4 WAVE[5] = vec4[5](vec4(0.81, 0.59, 61.0, 0.62), vec4(0.35, 0.94, 37.0, 0.36), vec4(0.99, -0.12, 23.0, 0.2), vec4(-0.4, 0.92, 14.0, 0.11), vec4(0.7, -0.71, 8.3, 0.06));
vec3 swell(vec2 p, float calm, out vec2 tilt) {
  calm *= 1.0 + 1.25 * uMood.y - 0.3 * uMood.x;
  vec3 o = vec3(0.0); tilt = vec2(0.0);
  for (int i = 0; i < 5; i++) { float k = 6.2832 / WAVE[i].z, s = sqrt(9.8 * k), a = dot(p, WAVE[i].xy) * k - uTime * s, h = WAVE[i].w * calm; o += vec3(WAVE[i].x * cos(a) * h * 0.8, sin(a) * h, WAVE[i].y * cos(a) * h * 0.8); tilt += WAVE[i].xy * cos(a) * h * k; }
  return o;
}`;

/** Open sea and tidal lake: swell, ripples, depth colour, breaking foam along every shore. */
export class Sea {
  readonly mesh: Mesh;
  /** Where the serpent breaks the surface: x, z, strength. */
  readonly splash = { value: [new Vector3(), new Vector3()] };
  constructor(land: LandUniforms) {
    const rings = 150, spokes = 176, at = new Float32Array((rings + 1) * spokes * 3), index: number[] = [];
    for (let r = 0; r <= rings; r++) for (let s = 0; s < spokes; s++) { const d = r === 0 ? 0 : 1.6 * Math.exp((r / rings) * 8.5) + r * 0.7, a = ((s + (r % 2) * 0.5) / spokes) * Math.PI * 2, o = (r * spokes + s) * 3; at[o] = Math.cos(a) * d; at[o + 2] = Math.sin(a) * d; }
    for (let r = 0; r < rings; r++) for (let s = 0; s < spokes; s++) { const a = r * spokes + s, b = r * spokes + ((s + 1) % spokes); index.push(a, b, a + spokes, b, b + spokes, a + spokes); }
    const geometry = new BufferGeometry(); geometry.setAttribute('position', new BufferAttribute(at, 3)); geometry.setIndex(index);
    const material = new MeshStandardMaterial({ color: '#0b2a2e', roughness: 0.1, metalness: 0, transparent: true });
    extend(material, 'world-sea', { ...land, uSplash: this.splash }, (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${WAVES_GLSL}`).replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <begin_vertex>', `vec2 flat2 = position.xz + uEye.xz; float bed = landHeight(flat2), calm = smoothstep(1.0, -9.0, bed) * exp(-length(position.xz) / 700.0);
          vec2 tilt; vec3 transformed = vec3(flat2.x, 0.0, flat2.y) + swell(flat2, calm, tilt);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${WAVES_GLSL}
          uniform vec3 uSplash[2];
          vec2 ripple(vec2 p, float scale, vec2 drift) { vec2 e = vec2(1.0 / 512.0, 0.0), u = p / scale + drift * uTime; float c = texture(uNoise, u).g; return vec2(texture(uNoise, u + e.xy).g - c, texture(uNoise, u + e.yx).g - c); }`)
        .replace('#include <map_fragment>', `
          float bed = landHeight(vLand.xz), depth = max(0.0, vLand.y - bed), span = distance(vLand, cameraPosition), near = exp(-span / 420.0);
          vec2 tilt; swell(vLand.xz, smoothstep(1.0, -9.0, bed) * exp(-span / 900.0), tilt);
          vec2 rip = ripple(vLand.xz, 150.0, vec2(0.004, 0.003)) * 1.5 + ripple(vLand.zx, 47.0, vec2(-0.011, 0.008)) * 1.2 * (0.3 + 0.7 * near) + ripple(vLand.xz + 17.0, 15.0, vec2(0.03, 0.021)) * near;
          float gust = texture(uNoise, vLand.xz / 900.0 + uTime * 0.002).r; rip *= 0.55 + gust;
          vec3 seaN = normalize(vec3(-tilt.x - rip.x * 1.7, 1.0, -tilt.y - rip.y * 1.7));
          float murk = 1.0 - exp(-depth * 0.22);
          diffuseColor.rgb = mix(vec3(0.075, 0.150, 0.130), vec3(0.010, 0.040, 0.050), 1.0 - exp(-depth * 0.1)) * (0.8 + 0.5 * gust);
          // foam: sets rolling in over the shallows, a thin wash that runs up the beach and drains away, a few caps outside
          float lace = texture(uNoise, vLand.xz / 9.0 + uTime * 0.012).g, lace2 = texture(uNoise, vLand.zx / 23.0 - uTime * 0.007).g, lace3 = texture(uNoise, vLand.xz / 3.7 - uTime * 0.02).g, net = lace * 0.5 + lace2 * 0.35 + lace3 * 0.15;
          float wander = texture(uNoise, vLand.xz / 170.0).r, phase = depth * 0.85 + uTime * 0.55 + wander * 14.0;
          float roll = pow(0.5 + 0.5 * sin(phase), 4.0) * smoothstep(6.0, 0.8, depth) * smoothstep(0.35, 0.6, texture(uNoise, vLand.zx / 260.0).r + 0.12) * smoothstep(0.0, 0.7, depth);
          float swash = 0.5 + 0.5 * sin(uTime * 0.5 + wander * 20.0), edge = exp(-depth * mix(2.6, 1.1, swash)) * (0.30 + 0.45 * swash) * smoothstep(0.25, 0.62, lace2 + (wander - 0.5) * 0.8);
          float caps = smoothstep(0.60 - 0.12 * uMood.y, 0.80 - 0.08 * uMood.y, texture(uNoise, vLand.xz / 76.0 + vec2(uTime * 0.006, 0.0)).g + tilt.x * 0.9) * smoothstep(3.0, 12.0, depth) * (0.5 + 0.4 * uMood.y);
          float splash = 0.0; for (int i = 0; i < 2; i++) { float d = distance(vLand.xz, uSplash[i].xy), at = uSplash[i].z; splash = max(splash, at * smoothstep(26.0, 4.0, d) + at * 0.8 * smoothstep(5.0, 0.0, abs(d - fract(uTime * 0.35 + float(i) * 0.5) * 42.0)) * smoothstep(44.0, 12.0, d)); }
          float veins = 1.0 - smoothstep(0.0, 0.16, abs(net - 0.5)), cover = clamp(max(roll * 0.55 + edge + caps, splash), 0.0, 1.0), soft = 0.2 + 0.32 * (1.0 - near);
          float foam = smoothstep(1.0 - cover - soft, 1.0 - cover + soft, net * 0.72 + veins * 0.28) * smoothstep(0.0, 0.2, cover) * mix(0.9, 0.62, exp(-depth * 1.4));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.50, 0.50) * (0.7 + 0.5 * lace), foam);
          diffuseColor.a = max(max(murk, foam), smoothstep(0.0, 0.5, depth) * 0.35) * smoothstep(0.0, 0.10 + 0.35 * lace, depth); // the last inch thins out over wet sand`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.07 + 0.16 * (1.0 - near), 0.8, foam);')
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize((viewMatrix * vec4(mix(seaN, vec3(0.0, 1.0, 0.0), foam * 0.5), 0.0)).xyz); vec3 nonPerturbedNormal = normal;')
        .replace('#include <normal_fragment_maps>', '');
    });
    this.mesh = new Mesh(geometry, material); this.mesh.name = 'sea'; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 2;
  }
  update(eye: Vector3): void { this.mesh.visible = eye.y < 2500; }
}
