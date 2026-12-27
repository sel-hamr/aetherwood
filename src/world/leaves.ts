import { Color, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, Mesh, ShaderMaterial } from 'three';
import type { Quality } from '../shared/types';
import { LAND_GLSL, type LandUniforms } from './ground';
import { dice } from './noise';

const COUNT = 900, BOX = 92;

/** Leaves that the wind takes out of the woods. They fill a box around the eye that repeats without end, and show only above wooded ground. */
export class Leaves {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  constructor(land: LandUniforms) {
    const g = new InstancedBufferGeometry(), seeds = new Float32Array(COUNT * 4), roll = dice(515); for (let i = 0; i < seeds.length; i++) seeds[i] = roll();
    // a leaf is a bent diamond of two triangles
    g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, -1, 0.52, 0.16, 0, 0, 0, 1, -0.52, 0.16, 0]), 3)); g.setIndex([0, 2, 1, 0, 3, 2]); g.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));
    const material = new ShaderMaterial({
      uniforms: { ...land, fogColor: { value: new Color() }, fogNear: { value: 0 }, fogFar: { value: 1 }, fogDensity: { value: 0 } }, fog: true, side: DoubleSide,
      vertexShader: `attribute vec4 seed; varying vec3 vTone; varying vec3 vN;
        #include <fog_pars_vertex>
        ${LAND_GLSL}
        void main() {
          vec3 fall = vec3(uBlown.x * (0.8 + seed.w * 0.5), -uTime * (0.7 + seed.w * 0.6), uBlown.y * (0.8 + seed.w * 0.5));
          vec3 middle = mod(seed.xyz * ${BOX}.0 + fall - uEye, ${BOX}.0) - ${BOX / 2}.0 + uEye;
          float t = uTime * (1.4 + seed.w * 2.0) + seed.x * 40.0; middle.xz += vec2(sin(t * 0.7), cos(t * 0.6)) * 0.8;
          vec4 zone = textureLod(uRegion, maskUv(middle.xz), 0.0); float wood = textureLod(uCover, maskUv(middle.xz), 4.0).r, high = middle.y - landHeight(middle.xz);
          float shown = step(seed.y * 0.8 + 0.04, wood * 1.5) * step(0.3, high) * smoothstep(30.0, 14.0, high) * smoothstep(${BOX / 2}.0, ${BOX / 2 - 8}.0, distance(middle, uEye));
          float a = t, b = t * 0.63 + seed.z * 9.0; mat3 turn = mat3(cos(a), sin(a), 0.0, -sin(a), cos(a), 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, cos(b), sin(b), 0.0, -sin(b), cos(b));
          vec3 p = middle + turn * position * (0.075 + seed.z * 0.06) * shown; vN = turn * vec3(0.0, 1.0, 0.0);
          vTone = zone.a > 0.45 && seed.z > 0.3 ? vec3(0.17, 0.014, 0.018) : seed.z < 0.45 ? vec3(0.26, 0.155, 0.028) : seed.z < 0.75 ? vec3(0.15, 0.075, 0.025) : vec3(0.07, 0.095, 0.028);
          vec4 mvPosition = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mvPosition; if (shown <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          #include <fog_vertex>
        }`,
      fragmentShader: `varying vec3 vTone; varying vec3 vN; uniform vec4 uMood;
        #include <common>
        #include <fog_pars_fragment>
        void main() { gl_FragColor = vec4(vTone * (1.5 + 1.9 * abs(vN.y)) * (1.0 - 0.55 * max(uMood.x, uMood.y)), 1.0);
          #include <fog_fragment>
        }`,
    });
    this.mesh = new Mesh(g, material); this.mesh.name = 'leaves'; this.mesh.frustumCulled = false; this.setQuality('high');
  }
  setQuality(q: Quality): void { this.mesh.geometry.instanceCount = COUNT * { low: 0.3, medium: 0.6, high: 1, ultra: 1 }[q]; }
}
