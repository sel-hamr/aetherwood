import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshStandardMaterial, Vector3 } from 'three';
import type { Course } from '../shared/course';
import { extend, type LandUniforms } from './ground';
import type { LandMap } from './map';
import { dice } from './noise';

/** Where a flock lives: metres along the route, metres to the right, height above the ground or the sea; 0 is a flock that feeds on the ground. */
const HOMES: { along: number; right: number; up: number; count: number; colour: string; size: number }[] = [
  { along: 135, right: -22, up: 0, count: 26, colour: '#1b1a1c', size: 0.62 }, { along: 455, right: 24, up: 0, count: 24, colour: '#cfc9ba', size: 0.66 }, { along: 735, right: -18, up: 0, count: 28, colour: '#1b1a1c', size: 0.62 },
  { along: 1020, right: 20, up: 0, count: 24, colour: '#8a7a5c', size: 0.58 }, { along: 1330, right: -24, up: 0, count: 26, colour: '#cfc9ba', size: 0.66 }, { along: 7060, right: 22, up: 0, count: 26, colour: '#1b1a1c', size: 0.62 }, { along: 7290, right: -20, up: 0, count: 24, colour: '#cfc9ba', size: 0.66 },
  { along: 1860, right: 26, up: 78, count: 22, colour: '#17161a', size: 0.8 }, { along: 2260, right: -24, up: 62, count: 24, colour: '#d8d8d4', size: 0.8 }, { along: 2650, right: 30, up: 17, count: 24, colour: '#e2e2de', size: 0.85 }, { along: 3010, right: -52, up: 32, count: 30, colour: '#e2e2de', size: 0.85 }, { along: 3440, right: 28, up: 22, count: 24, colour: '#e2e2de', size: 0.85 },
  { along: 4500, right: 46, up: 150, count: 26, colour: '#23262b', size: 0.9 }, { along: 5900, right: -50, up: 96, count: 26, colour: '#141214', size: 0.95 }, { along: 6500, right: 40, up: 74, count: 22, colour: '#141214', size: 0.9 },
];
/** Flocks farther away than this rest. */
const AWAKE = 620;
interface Flock { x: number; y: number; z: number; ground: boolean; first: number; count: number; phase: number; alarm: number; up: boolean; ax: number; ay: number; az: number }

/** Birds: some feed on the meadow and burst into the air when a rider comes close, others circle and break apart. One draw call. */
export class Flocks {
  readonly mesh: InstancedMesh;
  private readonly flocks: Flock[] = [];
  /** Position and velocity of every bird, and its own place in the flock. */
  private readonly at: Float32Array; private readonly go: Float32Array; private readonly own: Float32Array;
  private readonly beat: InstancedBufferAttribute;
  private readonly size: Float32Array;
  private readonly from = new Vector3(Infinity, 0, 0);

  constructor(course: Course, private readonly map: LandMap, land: LandUniforms) {
    const total = HOMES.reduce((n, h) => n + h.count, 0), roll = dice(909), tone = new Color();
    this.at = new Float32Array(total * 3); this.go = new Float32Array(total * 3); this.own = new Float32Array(total * 4); this.size = new Float32Array(total);
    const material = new MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: DoubleSide });
    extend(material, 'world-bird', land, (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 beat;').replace('#include <begin_vertex>', `vec3 transformed = position;
        float wing = abs(position.x), stroke = sin(uTime * (11.0 + beat.x * 4.0) + beat.x * 40.0 - wing * 1.6); // the tip follows the shoulder
        transformed.x *= mix(0.22, 1.0, min(beat.y, 1.0)); transformed.z += wing * mix(0.55, 0.0, min(beat.y, 1.0));
        transformed.y += wing * (stroke * 0.62 * smoothstep(0.35, 1.2, beat.y) + 0.12 * beat.y);`);
    });
    this.mesh = new InstancedMesh(bird(), material, total); this.mesh.name = 'flocks'; this.mesh.frustumCulled = false; this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.beat = new InstancedBufferAttribute(new Float32Array(total * 2), 2); this.beat.setUsage(DynamicDrawUsage); this.mesh.geometry.setAttribute('beat', this.beat);
    let first = 0;
    for (const h of HOMES) {
      const f = course.frame(h.along), x = f.position.x + f.right.x * h.right, z = f.position.z + f.right.z * h.right, ground = h.up === 0, y = Math.max(0, map.height(x, z)) + h.up;
      this.flocks.push({ x, y, z, ground, first, count: h.count, phase: roll() * 6, alarm: 0, up: !ground, ax: 0, ay: 0, az: 0 });
      for (let i = first; i < first + h.count; i++) {
        const a = roll() * 6.283, r = Math.sqrt(roll()) * (ground ? 11 : 9);
        this.own.set([Math.cos(a) * r, (roll() - 0.5) * 6, Math.sin(a) * r, roll()], i * 4); this.size[i] = h.size * (0.85 + roll() * 0.3); this.beat.array[i * 2] = roll();
        this.mesh.setColorAt(i, tone.set(h.colour).multiplyScalar(0.8 + roll() * 0.4));
      }
      this.settle(this.flocks[this.flocks.length - 1]); first += h.count;
    }
    this.pose();
  }

  /** Puts a flock back where it lives. */
  private settle(f: Flock): void {
    f.up = !f.ground; f.alarm = 0;
    for (let i = f.first; i < f.first + f.count; i++) {
      const o = i * 3, x = f.x + this.own[i * 4], z = f.z + this.own[i * 4 + 2];
      this.at[o] = x; this.at[o + 1] = f.ground ? Math.max(0, this.map.height(x, z)) + 0.14 : f.y + this.own[i * 4 + 1]; this.at[o + 2] = z;
      const a = this.own[i * 4 + 3] * 6.283; this.go[o] = Math.cos(a) * (f.ground ? 0.01 : 9); this.go[o + 1] = 0; this.go[o + 2] = Math.sin(a) * (f.ground ? 0.01 : 9);
    }
  }

  update(eye: Vector3, clock: number, dt: number): void {
    if (dt <= 0) return;
    // the camera hangs behind the player, so its motion tells where the riders are going
    const speed = Math.min(160, this.from.distanceTo(eye) / dt), ahead = this.from.x < 1e9 && speed < 159 ? Math.min(0.35, dt * 20) / dt : 0;
    const rx = eye.x + (eye.x - this.from.x) * ahead, ry = eye.y + (eye.y - this.from.y) * ahead, rz = eye.z + (eye.z - this.from.z) * ahead; this.from.copy(eye);
    let moved = false;
    for (const f of this.flocks) {
      const far = Math.hypot(f.x - eye.x, f.z - eye.z);
      if (far > AWAKE) { if (f.alarm > 0 || (f.ground && f.up)) { this.settle(f); moved = true; } continue; }
      moved = true;
      const dx = f.x - rx, dy = f.y - ry, dz = f.z - rz, close = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (f.alarm <= 0 && close < (f.ground ? 92 : 58)) { // away from the riders, and up
        const l = Math.hypot(dx, dz) || 1; f.alarm = 9; f.up = true; f.ax = dx / l; f.ay = 0.75; f.az = dz / l;
      }
      f.alarm = Math.max(0, f.alarm - dt);
      if (f.up) this.fly(f, clock, dt);
    }
    if (moved) this.pose();
  }

  private fly(f: Flock, clock: number, dt: number): void {
    const { at, go, own } = this, panic = Math.min(1, f.alarm / 5), turn = clock * 0.32 + f.phase, wide = f.ground ? 46 : 30, high = f.ground ? 34 : 0;
    const tx = f.x + Math.cos(turn) * wide + f.ax * panic * 90, ty = f.y + high + Math.sin(turn * 1.7) * 5 + f.ay * panic * 26, tz = f.z + Math.sin(turn) * wide + f.az * panic * 90;
    for (let i = f.first; i < f.first + f.count; i++) {
      const o = i * 3, k = i * 4, late = f.ground && f.alarm > 8.9 - own[k + 3] * 0.7; if (late) continue; // they do not all leave in the same moment
      const spread = 1 + panic * 1.9, wx = tx + own[k] * spread + Math.sin(clock * 1.3 + i) * 3 - at[o], wy = ty + own[k + 1] * spread + Math.sin(clock * 1.9 + i * 2.1) * 2 - at[o + 1], wz = tz + own[k + 2] * spread + Math.cos(clock * 1.1 + i) * 3 - at[o + 2];
      const l = Math.sqrt(wx * wx + wy * wy + wz * wz) || 1, want = (10 + panic * 13) * Math.min(1, l / 6 + 0.55), ease = Math.min(1, dt * (1.5 + panic * 2.2));
      go[o] += ((wx / l) * want - go[o]) * ease; go[o + 1] += ((wy / l) * want - go[o + 1]) * ease; go[o + 2] += ((wz / l) * want - go[o + 2]) * ease;
      at[o] += go[o] * dt; at[o + 1] += go[o + 1] * dt; at[o + 2] += go[o + 2] * dt;
      const floor = Math.max(0, this.map.height(at[o], at[o + 2])) + 1; if (at[o + 1] < floor && f.alarm < 8.6) { at[o + 1] = floor; go[o + 1] = Math.max(go[o + 1], 2); }
    }
  }

  /** Birds look where they fly and lean into it; on the ground they fold their wings. */
  private pose(): void {
    const { at, go } = this, m = this.mesh.instanceMatrix.array;
    for (let i = 0; i < this.size.length; i++) {
      const o = i * 3, e = i * 16, s = this.size[i], v = Math.sqrt(go[o] ** 2 + go[o + 1] ** 2 + go[o + 2] ** 2) || 1, resting = v < 1;
      const fx = go[o] / v, fy = resting ? 0 : go[o + 1] / v, fz = go[o + 2] / v, l = Math.sqrt(fx * fx + fz * fz) || 1, rx = -fz / l, rz = fx / l; // right hand of the bird
      m[e] = rx * s; m[e + 1] = 0; m[e + 2] = rz * s;
      m[e + 4] = -rz * fy * s; m[e + 5] = l * s; m[e + 6] = rx * fy * s;
      m[e + 8] = -fx * s; m[e + 9] = -fy * s; m[e + 10] = -fz * s;
      m[e + 12] = at[o]; m[e + 13] = at[o + 1]; m[e + 14] = at[o + 2]; m[e + 15] = 1;
      this.beat.array[i * 2 + 1] = resting ? 0 : 0.75 + Math.max(0, fy) * 1.2 + (v > 14 ? 0.35 : 0);
    }
    this.mesh.instanceMatrix.needsUpdate = true; this.beat.needsUpdate = true;
  }
}

/** One bird with its head at -Z: a slim body, a fanned tail and wings of two joints. */
function bird(): BufferGeometry {
  const at = [0, 0.02, -0.62, 0.10, 0.0, -0.18, 0, 0.13, -0.16, -0.10, 0, -0.18, 0, -0.09, -0.12, 0, 0.03, 0.36, 0.16, 0.03, 0.66, -0.16, 0.03, 0.66,
    0.07, 0.05, -0.26, 0.07, 0.03, 0.18, 0.62, 0.07, -0.34, 0.60, 0.04, 0.10, 1.32, 0.02, 0.06, -0.07, 0.05, -0.26, -0.07, 0.03, 0.18, -0.62, 0.07, -0.34, -0.60, 0.04, 0.10, -1.32, 0.02, 0.06];
  const index = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 1, 5, 2, 2, 5, 3, 3, 5, 4, 4, 5, 1, 5, 6, 7, 8, 9, 10, 10, 9, 11, 10, 11, 12, 13, 15, 14, 14, 15, 16, 15, 17, 16];
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3)); g.setIndex(index); g.computeVertexNormals(); return g;
}
