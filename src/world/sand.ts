import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial } from 'three';
import { LAND_GLSL, type LandUniforms } from './ground';
import type { SandFall } from './layout';
import { dice } from './noise';

/** Sand and water pouring over cliffs: a few overlapping veils per fall, all in one draw call. */
export function createSand(falls: SandFall[], land: LandUniforms): Mesh {
  const ROWS = 28, COLUMNS = 6, VEILS = 4, at: number[] = [], flow: number[] = [], index: number[] = [], roll = dice(77);
  for (const f of falls) for (let v = 0; v < VEILS; v++) {
    const base = at.length / 3, seed = roll(), wide = f.width * (v === 0 ? 1 : 0.35 + roll() * 0.75), shift = v === 0 ? 0 : (roll() - 0.5) * f.width * 0.8, throwOut = 1.2 + roll() * 2.2 + v * 0.5;
    const drop = f.y - f.foot + 2, ox = Math.sin(f.yaw), oz = Math.cos(f.yaw), speed = 9 + roll() * 5;
    for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLUMNS; c++) {
      const t = (r / ROWS) ** 1.5, side = c / COLUMNS - 0.5, w = wide * (0.8 + t * 0.75), bulge = (0.25 - side * side) * 2.2, out = throwOut * Math.sqrt(t) * 2.1 + bulge - 1.4;
      at.push(f.x + ox * out + oz * (side * w + shift), f.y - drop * t + (r === 0 ? 0.4 : 0), f.z + oz * out - ox * (side * w + shift));
      flow.push(side + 0.5, drop * t, seed * 40 + v * 7 + (f.water ? 100 : 0), speed, drop, wide);
    }
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLUMNS; c++) { const a = base + r * (COLUMNS + 1) + c, b = a + COLUMNS + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  const geometry = new BufferGeometry(), pairs = Float32Array.from(flow), a = new Float32Array((flow.length / 6) * 3), b = new Float32Array((flow.length / 6) * 3);
  for (let i = 0; i < flow.length / 6; i++) { a.set(pairs.subarray(i * 6, i * 6 + 3), i * 3); b.set(pairs.subarray(i * 6 + 3, i * 6 + 6), i * 3); }
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(at), 3)); geometry.setAttribute('flow', new BufferAttribute(a, 3)); geometry.setAttribute('fall', new BufferAttribute(b, 3)); geometry.setIndex(index);
  const material = new ShaderMaterial({
    uniforms: { ...land, fogColor: { value: new Color() }, fogNear: { value: 0 }, fogFar: { value: 1 }, fogDensity: { value: 0 } },
    fog: true, transparent: true, depthWrite: false, side: DoubleSide,
    vertexShader: `attribute vec3 flow; attribute vec3 fall; varying vec3 vFlow; varying vec3 vFall; varying vec3 vLand;
      #include <fog_pars_vertex>
      void main() { vFlow = flow; vFall = fall; vLand = position; vec4 mvPosition = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `varying vec3 vFlow; varying vec3 vFall; varying vec3 vLand;
      #include <common>
      #include <fog_pars_fragment>
      ${LAND_GLSL}
      void main() {
        bool water = vFlow.z > 90.0; float down = vFlow.y, t = down / vFall.y, across = vFlow.x * vFall.z;
        // grains speed up on the way down, so the streaks stretch
        float s = sqrt(down + 1.0) * 2.0 - uTime * vFall.x * 0.42;
        float thread = texture(uNoise, vec2(across / 9.0 + vFlow.z, s / 60.0)).g, strand = texture(uNoise, vec2(across / 2.6 + vFlow.z * 1.7, s / 26.0)).g, clump = texture(uNoise, vec2(across / 30.0 + vFlow.z, s / 17.0)).r;
        float edge = smoothstep(0.0, 0.34, vFlow.x + (thread - 0.5) * 0.3) * smoothstep(1.0, 0.66, vFlow.x + (thread - 0.5) * 0.3);
        float body = smoothstep(0.40, 0.66, thread * 0.5 + strand * 0.5 + (1.0 - t) * 0.07) * (0.35 + 0.9 * clump);
        float alpha = edge * body * smoothstep(1.0, water ? 0.86 : 0.5, t) * smoothstep(0.0, 0.02, t) * (water ? 0.95 : 0.8);
        if (water) alpha = max(alpha * 0.8, edge * smoothstep(0.25, 0.6, clump * 0.5 + strand * 0.4) * smoothstep(1.0, 0.8, t) * 0.42 * (1.0 - t * 0.4));
        if (alpha < 0.004) discard;
        float sun = landSun(vLand); vec3 grain = mix(vec3(0.16, 0.11, 0.065), vec3(0.50, 0.38, 0.24), smoothstep(0.3, 0.7, strand));
        if (water) grain = mix(vec3(0.10, 0.145, 0.15), vec3(0.34, 0.37, 0.37), smoothstep(0.45, 0.75, strand + thread * 0.25 + t * 0.10));
        gl_FragColor = vec4(grain * (vec3(0.42, 0.50, 0.56) + vec3(1.15, 0.92, 0.66) * sun), alpha);
        #include <fog_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material); mesh.name = 'sand'; mesh.renderOrder = 4; return mesh;
}
