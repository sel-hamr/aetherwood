import { LinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType, WebGL3DRenderTarget, type Data3DTexture, type WebGLRenderer } from 'three';
import { fill, screen } from './screen';

const SIZE = 96;

/** Tileable 3D noise: R billows (Perlin shaped by Worley), G B Worley at two scales, A ridged Perlin. Baked on the GPU. */
export function bakeNoise(renderer: WebGLRenderer): Data3DTexture {
  const target = new WebGL3DRenderTarget(SIZE, SIZE, SIZE, { format: RGBAFormat, type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  target.texture.wrapS = target.texture.wrapT = target.texture.wrapR = RepeatWrapping;
  const material = screen(/* glsl */`
    varying vec2 vUv;
    uniform float depth;
    vec3 hash(vec3 p) {
      uvec3 q = uvec3(ivec3(p)) * uvec3(1597334673u, 3812015801u, 2798796415u);
      uint n = (q.x ^ q.y ^ q.z);
      uvec3 r = n * uvec3(1597334673u, 3812015801u, 2798796415u);
      r ^= r >> 15u; r *= 2246822519u; r ^= r >> 13u;
      return vec3(r) / 4294967295.0;
    }
    float perlin(vec3 p, float period) {
      vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      float corner[8];
      for (int k = 0; k < 8; k++) {
        vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
        corner[k] = dot(hash(mod(i + o, period)) * 2.0 - 1.0, f - o);
      }
      vec4 x = mix(vec4(corner[0], corner[2], corner[4], corner[6]), vec4(corner[1], corner[3], corner[5], corner[7]), u.x);
      vec2 y = mix(x.xz, x.yw, u.y);
      return mix(y.x, y.y, u.z);
    }
    float worley(vec3 p, float period) {
      vec3 i = floor(p), f = p - i;
      float best = 1.0;
      for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec3 o = vec3(x, y, z), d = o + hash(mod(i + o, period) + 17.0) - f;
        best = min(best, dot(d, d));
      }
      return 1.0 - sqrt(best);
    }
    void main() {
      vec3 p = vec3(vUv, depth);
      float soft = 0.0, ridge = 0.0, gain = 1.0;
      for (int o = 0; o < 4; o++) {
        float f = 4.0 * exp2(float(o));
        float n = perlin(p * f, f);
        soft += n * gain; ridge += (1.0 - abs(perlin(p * f + 0.5, f)) * 2.6) * gain;
        gain *= 0.5;
      }
      soft = clamp(soft * 0.75 + 0.5, 0.0, 1.0);
      float w1 = worley(p * 4.0, 4.0) * 0.625 + worley(p * 8.0, 8.0) * 0.25 + worley(p * 16.0, 16.0) * 0.125;
      float w2 = worley(p * 8.0, 8.0) * 0.6 + worley(p * 16.0, 16.0) * 0.27 + worley(p * 32.0, 32.0) * 0.13;
      float w3 = worley(p * 16.0, 16.0) * 0.65 + worley(p * 32.0, 32.0) * 0.35;
      gl_FragColor = vec4(clamp(soft * 0.55 + w1 * 0.55 - 0.05, 0.0, 1.0), w2, w3, clamp(ridge / 1.875, 0.0, 1.0));
    }`, { depth: { value: 0 } });
  for (let z = 0; z < SIZE; z++) { material.uniforms.depth.value = (z + 0.5) / SIZE; fill(renderer, material, target, z); }
  renderer.setRenderTarget(null); material.dispose();
  return target.texture;
}
