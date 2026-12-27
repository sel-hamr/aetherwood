import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Vector3, type ShaderMaterial } from 'three';
import type { Game, World } from '../../shared/types';
import { bolt, strike } from '../air';
import { effectScene } from '../stage';
import { effectMaterial } from './shared';

const TRUNK = 34, BRANCH = 12, BRANCHES = 5, POINTS = TRUNK + BRANCH * BRANCHES;

/** The channel of a lightning strike: a jagged trunk from the cloud to the ground with branches that die out. Built once per strike. */
export class Bolts {
  private readonly place = new Float32Array(POINTS * 2 * 4);
  private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly path = Array.from({ length: TRUNK }, () => new Vector3());
  private readonly twig = Array.from({ length: BRANCH }, () => new Vector3());
  private readonly eye = new Vector3();
  private readonly side = new Vector3();

  constructor(private readonly game: Game, private readonly world: World) {
    const g = new BufferGeometry(), across = new Float32Array(POINTS * 2 * 2), index: number[] = [];
    let v = 0;
    for (let line = 0; line <= BRANCHES; line++) {
      const n = line ? BRANCH : TRUNK;
      for (let i = 0; i < n; i++, v += 2) {
        across.set([-1, line ? 1 - i / (n - 1) : 1, 1, line ? 1 - i / (n - 1) : 1], v * 2);
        if (i < n - 1) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    // position holds the middle of the channel and, in w, half its width with the side it lies on.
    g.setAttribute('position', new BufferAttribute(new Float32Array(POINTS * 2 * 3), 3).setUsage(DynamicDrawUsage));
    g.setAttribute('place', new BufferAttribute(this.place, 4).setUsage(DynamicDrawUsage));
    g.setAttribute('across', new BufferAttribute(across, 2)); g.setIndex(index);
    this.mesh = new Mesh(g, effectMaterial(VERTEX, FRAGMENT));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 0;
    effectScene.add(this.mesh);
    game.signals.on('lightning', ({ at }) => this.build(at));
  }

  update(): void { this.mesh.visible = bolt.flash > 0.01 && bolt.flash >= strike.flash; }

  private build(at: Vector3): void {
    const { path, twig } = this, land = this.world.solids.ground(at.x, at.z);
    this.eye.copy(this.game.camera.position);
    this.side.set(at.z - this.eye.z, 0, this.eye.x - at.x).normalize();
    let x = 0, z = 0, lean = 0;
    for (let i = 0; i < TRUNK; i++) {
      const t = i / (TRUNK - 1);
      lean += (Math.random() - 0.5) * 1.3 - lean * 0.35;
      x += lean * 17 + (Math.random() - 0.5) * 15; z += (Math.random() - 0.5) * 16;
      path[i].set(at.x + this.side.x * x + z * this.side.z, at.y + 320 + (Math.max(land, 0) - at.y - 320) * t, at.z + this.side.z * x - z * this.side.x);
    }
    let v = this.lay(path, TRUNK, 1.5, 0);
    for (let b = 0; b < BRANCHES; b++) {
      const from = 6 + Math.floor(Math.random() * (TRUNK - 14)), hand = Math.random() < 0.5 ? -1 : 1, drop = (path[from].y - path[TRUNK - 1].y) * (0.25 + Math.random() * 0.4);
      twig[0].copy(path[from]);
      for (let i = 1; i < BRANCH; i++) twig[i].copy(twig[i - 1]).addScaledVector(this.side, hand * (6 + Math.random() * 26)).setY(twig[i - 1].y - (drop / BRANCH) * (0.4 + Math.random() * 1.2));
      v = this.lay(twig, BRANCH, 0.6, v);
    }
    this.mesh.geometry.attributes.place.needsUpdate = true;
  }

  private lay(line: Vector3[], n: number, width: number, v: number): number {
    for (let i = 0; i < n; i++, v += 2) for (let k = 0; k < 2; k++) {
      const o = (v + k) * 4, p = line[i];
      this.place[o] = p.x; this.place[o + 1] = p.y; this.place[o + 2] = p.z; this.place[o + 3] = width;
    }
    return v;
  }
}

const VERTEX = /* glsl */`
attribute vec4 place;
attribute vec2 across;
varying vec2 vAcross;
void main() {
  // The glow is much wider than the channel itself; the strip carries both.
  vec3 side = normalize(vec3(place.z - cameraPosition.z, 0.0, cameraPosition.x - place.x));
  vAcross = across;
  finish(place.xyz + side * across.x * atLeast(place.w, 1.3, place.xyz) * 9.0);
}`;

const FRAGMENT = /* glsl */`
varying vec2 vAcross;
void main() {
  float x = abs(vAcross.x) * 9.0, power = aeAir[9].x * vAcross.y;
  vec3 light = vec3(1.0) * exp(-x * x * 1.4) * 9.0 + AE_BOLT * (exp(-x * 0.9) * 0.9) * (1.0 - vAcross.x * vAcross.x);
  float left = exp(-aeDepth(cameraPosition, vWorld - cameraPosition) * 0.45);
  gl_FragColor = vec4(light * min(power, 1.4) * left * soften(8.0) * smoothstep(1250.0, 950.0, vWorld.y), 0.0);
}`;
