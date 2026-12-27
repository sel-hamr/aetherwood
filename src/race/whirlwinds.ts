import { CylinderGeometry, DoubleSide, Group, Mesh, ShaderMaterial, Vector3 } from 'three';
import { air, AIR_GLSL } from '../render/air';
import type { Game, Solids } from '../shared/types';
import type { Hazards } from './hazards';

const TALL = 95;

/** Columns of turning spray and sand. Three nested shells, drawn as streaks of torn mist. */
export class Whirlwinds {
  private readonly columns: Group[] = [];
  private readonly material: ShaderMaterial;
  private hazards: Hazards | null = null;

  constructor(game: Game, private readonly solids: Solids) {
    this.material = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide,
      uniforms: { time: game.uniforms.time, sun: game.uniforms.sunDirection, aeAir: { value: air } },
      vertexShader: `uniform float time; varying vec2 vUv; varying vec3 vNormal2; varying vec3 vView; varying float vFar;
        void main() {
          vUv = uv; vec3 p = position; float h = uv.y;
          float bend = 1.0 - h; p.xz *= 1.0 + 2.2 * exp(-h * 26.0); p.x += sin(time * 1.3 + h * 5.0) * (1.5 + 4.0 * bend); p.z += cos(time * 1.1 + h * 4.0) * (1.5 + 4.0 * bend);
          vec4 w = modelMatrix * vec4(p, 1.0); vNormal2 = normalize(mat3(modelMatrix) * normal); vView = normalize(cameraPosition - w.xyz);
          vFar = distance(cameraPosition, w.xyz); gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `${AIR_GLSL}
        uniform float time; uniform vec3 sun; varying vec2 vUv; varying vec3 vNormal2; varying vec3 vView; varying float vFar;
        float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p, float wrap) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec2 a = vec2(mod(i.x, wrap), i.y), b = vec2(mod(i.x + 1.0, wrap), i.y);
          return mix(mix(hash(a), hash(b), f.x), mix(hash(a + vec2(0, 1)), hash(b + vec2(0, 1)), f.x), f.y);
        }
        void main() {
          vec2 p = vec2(vUv.x + vUv.y * 1.1 + time * 0.55, vUv.y);
          float n = noise(vec2(p.x * 6.0, p.y * 9.0 - time * 1.4), 6.0) * 0.5 + noise(vec2(p.x * 14.0, p.y * 26.0 - time * 2.6), 14.0) * 0.32 + noise(vec2(p.x * 40.0, p.y * 60.0 - time * 5.0), 40.0) * 0.18;
          float facing = abs(dot(normalize(vNormal2), normalize(vView)));
          float body = smoothstep(0.3, 0.72, n + 0.25 * exp(-vUv.y * 16.0)) * smoothstep(0.03, 0.6, facing);
          float ends = smoothstep(0.0, 0.06, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
          // Dense spray is darker than the bright haze behind it; its thin rim and the side facing the sun catch the light.
          float lit = 0.35 * (1.0 - facing) + 0.45 * max(0.0, dot(normalize(vNormal2), sun)) + 0.5 * smoothstep(0.62, 0.85, n) + 0.8 * exp(-vUv.y * 22.0);
          vec3 colour = mix(vec3(0.13, 0.16, 0.18), vec3(0.72, 0.74, 0.74), clamp(lit, 0.0, 1.0));
          float alpha = body * ends * 0.75 * smoothstep(3.0, 14.0, vFar);
          gl_FragColor = vec4(aeFog(colour, -vView * vFar), alpha);
        }`,
    });
    const shells = [3.2, 5.2, 7.6].map((r) => new CylinderGeometry(r * 1.7, r * 0.6, TALL, 48, 32, true).translate(0, TALL / 2, 0));
    for (let i = 0; i < 4; i++) {
      const column = new Group();
      shells.forEach((s, k) => { const m = new Mesh(s, this.material); m.rotation.y = k * 2.1; m.frustumCulled = false; m.renderOrder = 4; column.add(m); });
      column.visible = false; this.columns.push(column); game.scene.add(column);
    }
  }

  begin(hazards: Hazards): void { this.hazards = hazards; }
  end(): void { this.hazards = null; for (const c of this.columns) c.visible = false; }

  update(game: Game): void {
    this.hazards?.gales.forEach((g, i) => {
      const c = this.columns[i], foot = this.foot(g.at);
      c.position.set(g.at.x, foot, g.at.z);
      c.visible = c.position.distanceToSquared(game.camera.position) < 1500 * 1500;
    });
  }

  /** Columns stand on the sea or the ground; high above a valley they hang in the air and fade out below. */
  private foot(at: Vector3): number { return Math.max(this.solids.ground(at.x, at.z) - 0.5, at.y - TALL * 0.5); }
}
