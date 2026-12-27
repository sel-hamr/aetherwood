import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, type Scene, ShaderMaterial, Vector3 } from 'three';
import type { Game } from '../shared/types';
import { OUTFITS } from '../shared/outfits';
import type { Simulation } from './simulation';

const LONG = 22;
const EMBER = new Color('#ff7a2a');
const view = new Vector3(), along = new Vector3(), side = new Vector3();

interface Tail { points: Vector3[]; alive: boolean; age: number }

/** Glowing ribbons behind flares, and ember trails that announce falling rocks. All in one draw call. */
export class Comets {
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private tails: Tail[] = [];
  private position = new Float32Array(0); private colour = new Float32Array(0);

  constructor(scene: Scene, time: { value: number }) {
    this.mesh = new Mesh(new BufferGeometry(), new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      vertexShader: `attribute vec4 tint; attribute vec2 spot; varying vec4 vTint; varying vec2 vSpot;
        void main() { vTint = tint; vSpot = spot; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      uniforms: { time: time },
      fragmentShader: `uniform float time; varying vec4 vTint; varying vec2 vSpot;
        float cell(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec4 h = fract(sin(vec4(i.x, i.x + 1.0, i.x, i.x + 1.0) * 12.99 + vec4(i.y, i.y, i.y + 1.0, i.y + 1.0) * 78.23) * 4375.5); return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
        void main() {
          float across = min(abs(vSpot.x), 1.0), core = exp(-across * across * 26.0), halo = exp(-across * across * 5.0) * (1.0 - across);
          float fade = pow(clamp(1.0 - vSpot.y, 0.0, 1.0), 2.2) * smoothstep(0.0, 0.03, vSpot.y);
          // Weak tails are burning dust: torn, without a hot core. Strong ones are light.
          float torn = smoothstep(0.35, 0.8, cell(vec2(vSpot.x * 2.5, vSpot.y * 26.0 - time * 3.0)) * 0.6 + cell(vec2(vSpot.x * 6.0, vSpot.y * 70.0 - time * 7.0)) * 0.5);
          float light = vTint.a * vTint.a;
          gl_FragColor = vec4((mix(vTint.rgb, vec3(1.0), 0.65) * core * 5.0 * light + vTint.rgb * halo * 1.6 * mix(torn, 1.0, light)) * fade * vTint.a, 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5; scene.add(this.mesh);
  }

  begin(sim: Simulation): void {
    const count = sim.powers.flares.length + sim.hazards.bodies.filter((b) => b.kind === 'boulder').length;
    this.tails = Array.from({ length: count }, () => ({ points: Array.from({ length: LONG }, () => new Vector3()), alive: false, age: 0 }));
    this.position = new Float32Array(count * LONG * 6); this.colour = new Float32Array(count * LONG * 8);
    const spot = new Float32Array(count * LONG * 4), index: number[] = [];
    for (let t = 0; t < count; t++) {
      for (let i = 0; i < LONG; i++) {
        const v = (t * LONG + i) * 2;
        spot.set([-1, i / (LONG - 1), 1, i / (LONG - 1)], v * 2);
        if (i < LONG - 1) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.position, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('tint', new BufferAttribute(this.colour, 4).setUsage(DynamicDrawUsage));
    g.setAttribute('spot', new BufferAttribute(spot, 2)); g.setIndex(index);
    this.mesh.geometry.dispose(); this.mesh.geometry = g; this.mesh.visible = true;
  }

  end(): void { this.mesh.visible = false; }

  update(sim: Simulation, game: Game): void {
    if (game.dt > 0) {
      sim.powers.flares.forEach((f, i) => this.trail(i, f.at, f.life > 0, game, 1.5, OUTFIT_GLOW[(sim.setup.outfit + f.owner) % OUTFIT_GLOW.length], 1));
      let i = sim.powers.flares.length;
      for (const b of sim.hazards.bodies) if (b.kind === 'boulder') this.trail(i++, b.at, b.broken <= 0 && b.velocity.y < -1, game, 2.9, EMBER, 0.4);
      this.mesh.geometry.attributes.position.needsUpdate = true; this.mesh.geometry.attributes.tint.needsUpdate = true;
    }
  }

  private trail(index: number, head: Vector3, alive: boolean, game: Game, width: number, colour: Color, strength: number): void {
    const t = this.tails[index], p = t.points;
    // A new flight, or a rock that starts again at the top, must not draw a line across the sky.
    if (alive && (!t.alive || p[0].distanceToSquared(head) > 80 * 80)) for (const q of p) q.copy(head);
    t.age = alive ? 1 : Math.max(0, t.age - game.dt * 3); t.alive = alive;
    const base = index * LONG * 2;
    if (t.age <= 0) { this.colour.fill(0, base * 4, (base + LONG * 2) * 4); return; }
    // The tail keeps its length in metres, whatever the frame rate.
    if (alive) {
      p[0].copy(head);
      const gap = width * 1.6;
      for (let i = 1; i < LONG; i++) {
        along.subVectors(p[i], p[i - 1]);
        const d = along.length();
        if (d > gap) p[i].copy(p[i - 1]).addScaledVector(along, gap / d);
      }
    }
    for (let i = 0; i < LONG; i++) {
      along.subVectors(p[Math.max(0, i - 1)], p[Math.min(LONG - 1, i + 1)]);
      side.crossVectors(along, view.subVectors(p[i], game.camera.position));
      const l = side.length(), w = l > 1e-6 ? (width * (1 - i / LONG)) / l : 0, v = (base + i * 2) * 3, c = (base + i * 2) * 4;
      side.multiplyScalar(w);
      this.position[v] = p[i].x - side.x; this.position[v + 1] = p[i].y - side.y; this.position[v + 2] = p[i].z - side.z;
      this.position[v + 3] = p[i].x + side.x; this.position[v + 4] = p[i].y + side.y; this.position[v + 5] = p[i].z + side.z;
      for (let k = 0; k < 8; k += 4) { this.colour[c + k] = colour.r; this.colour[c + k + 1] = colour.g; this.colour[c + k + 2] = colour.b; this.colour[c + k + 3] = strength * t.age; }
    }
  }
}
const OUTFIT_GLOW = OUTFITS.map((o) => new Color(o.glow));
