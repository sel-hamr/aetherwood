import { type BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, type MeshStandardMaterial, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import { air, AIR_GLSL } from '../render/air';
import type { Game } from '../shared/types';
import { loadModel, type Model } from './library';
import type { Body, Loose, Shapes } from './loose';
import { smooth } from './maths';
import { cloud, cutLantern, lanternPieces, PIECES } from './shapes';

const STONES = ['stone_1', 'stone_2', 'stone_3', 'stone_4', 'boulder_1', 'boulder_2'], LANTERNS = ['lantern_1', 'lantern_2'];
/** Stones beyond this many metres per metre of size are not drawn. */
const REACH = 420, ROOM = 80;
const at = new Vector3(), turn = new Quaternion(), size = new Vector3(), matrix = new Matrix4(), UP = new Vector3(0, 1, 0);

interface Batch { meshes: InstancedMesh[]; count: number }

/** Draws the loose bodies: one instanced batch per stone model and per piece of a lantern, and the splashes. */
export class Debris {
  readonly shapes: Shapes;
  private readonly root = new Group();
  private readonly stones: Batch[];
  private readonly chips: Batch[][];
  private readonly spray: InstancedMesh<PlaneGeometry, ShaderMaterial>;
  private readonly spot: InstancedBufferAttribute;

  static async load(game: Game): Promise<Debris> {
    const load = (names: string[]) => Promise.all(names.map((n) => loadModel(n, true)));
    const [stones, lanterns] = await Promise.all([load(STONES), load(LANTERNS)]);
    return new Debris(game, stones, lanterns);
  }

  private constructor(private readonly game: Game, stones: Model[], lanterns: Model[]) {
    const places = lanterns.map((m) => lanternPieces(m[0].map((p) => p.geometry)));
    this.shapes = { stones: stones.map((m) => cloud(m[m.length - 1].map((p) => p.geometry))), lanterns: places };
    this.stones = stones.map((m, i) => this.batch(m[i < 4 ? 0 : 1].map((p) => [p.geometry, p.material as MeshStandardMaterial]), true));
    this.chips = lanterns.map((m, k) => {
      const pieces: [BufferGeometry, MeshStandardMaterial][][] = Array.from({ length: PIECES }, () => []), all = m[0].map((p) => p.geometry);
      for (const p of m[0]) {
        const material = (p.material as MeshStandardMaterial).clone(); material.side = DoubleSide;
        cutLantern(p.geometry, all, places[k].map((x) => x.at)).forEach((g, i) => { if (g) pieces[i].push([g, material]); });
      }
      return pieces.map((p) => this.batch(p, false, 3));
    });
    this.spot = new InstancedBufferAttribute(new Float32Array(20 * 2), 2).setUsage(DynamicDrawUsage);
    this.spray = this.makeSpray();
    this.root.visible = false; game.scene.add(this.root);
  }

  private batch(parts: [BufferGeometry, MeshStandardMaterial][], shadow: boolean, room = ROOM): Batch {
    return { count: 0, meshes: parts.map(([geometry, material]) => {
      const mesh = new InstancedMesh(geometry, material, room);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.frustumCulled = false; mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.count = 0; mesh.visible = false;
      this.root.add(mesh);
      return mesh;
    }) };
  }

  begin(): void { this.root.visible = true; }
  end(): void { this.root.visible = false; }

  update(loose: Loose, between: number): void {
    const eye = this.game.camera.position, t = this.game.clock;
    for (const b of this.stones) b.count = 0;
    for (const c of this.chips) for (const b of c) b.count = 0;
    loose.bodies.forEach((b, i) => {
      if (!b.live) return;
      const far = REACH * Math.max(0.4, b.reach);
      if (b.at.distanceToSquared(eye) > far * far) return;
      loose.shown(b, between, at, turn);
      // Floating stones breathe a little; it fades out as soon as something moves them.
      if (b.floating && !b.awake) at.y += Math.sin(t * 0.5 + i * 1.7) * 0.12 * smooth(b.age / 4);
      this.put(b.sort === 'chip' ? this.chips[b.source][b.shape] : this.stones[b.shape], b, loose.size(b));
    });
    for (const b of this.stones) this.show(b);
    for (const c of this.chips) for (const b of c) this.show(b);
    this.drawSplashes(loose);
  }

  private put(batch: Batch, b: Body, grown: number): void {
    const n = batch.count;
    if (n >= batch.meshes[0]?.instanceMatrix.count) return;
    matrix.compose(at, turn, size.setScalar(b.scale * Math.max(0.001, grown)));
    for (const m of batch.meshes) m.setMatrixAt(n, matrix);
    batch.count++;
  }

  private show(batch: Batch): void {
    for (const m of batch.meshes) {
      m.visible = batch.count > 0; m.count = batch.count;
      if (batch.count) { m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, batch.count * 16); m.instanceMatrix.needsUpdate = true; }
    }
  }

  /** Every splash is a standing sheet of spray and a spreading ring of foam. */
  private drawSplashes(loose: Loose): void {
    let n = 0;
    for (const s of loose.splashes) {
      if (s.age > 1.6) continue;
      const wide = s.size * (1 + s.age * 1.6), tall = s.size * 1.9;
      turn.setFromAxisAngle(UP, Math.atan2(this.game.camera.position.x - s.at.x, this.game.camera.position.z - s.at.z));
      this.spray.setMatrixAt(n, matrix.compose(at.copy(s.at).setY(tall * 0.92), turn, size.set(wide * 0.8, tall, 1))); this.spot.setXY(n++, s.age, 0);
      turn.setFromAxisAngle(at.set(1, 0, 0), -Math.PI / 2);
      this.spray.setMatrixAt(n, matrix.compose(at.copy(s.at).setY(0.25), turn, size.setScalar(s.size * 3.2))); this.spot.setXY(n++, s.age, 1);
    }
    this.spray.count = n; this.spray.visible = n > 0;
    if (n) { this.spray.instanceMatrix.needsUpdate = true; this.spot.needsUpdate = true; }
  }

  private makeSpray(): InstancedMesh<PlaneGeometry, ShaderMaterial> {
    const geometry = new PlaneGeometry(2, 2);
    geometry.setAttribute('spot', this.spot);
    const mesh = new InstancedMesh(geometry, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, uniforms: { aeAir: { value: air }, tint: { value: new Color(0.62, 0.68, 0.7) } },
      vertexShader: `attribute vec2 spot; varying vec2 p, vSpot; varying vec3 ray;
        void main() { p = position.xy; vSpot = spot; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); ray = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `${AIR_GLSL}
        uniform vec3 tint; varying vec2 p, vSpot; varying vec3 ray;
        float hash(vec2 q) { q = fract(q * vec2(123.34, 456.21)); q += dot(q, q + 45.32); return fract(q.x * q.y); }
        float cells(vec2 q) { vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          float t = vSpot.x, a;
          if (vSpot.y < 0.5) {
            // Drops rise fast, slow down and fall back: the sheet is torn from the top.
            float h = p.y * 0.5 + 0.5, top = clamp(4.2 * t - 3.6 * t * t, 0.0, 1.0) * (1.0 - 0.55 * abs(p.x));
            float n = cells(vec2(p.x * 9.0, h * 7.0 - t * 5.0)) * 0.6 + cells(vec2(p.x * 24.0, h * 17.0 - t * 11.0)) * 0.4;
            a = smoothstep(top, top * 0.35, h) * smoothstep(0.28 + 0.4 * h + 0.25 * t, 0.75 + 0.2 * h, n + 0.25) * (1.0 - smoothstep(0.55, 1.0, abs(p.x)));
          } else {
            float r = length(p), wave = 0.15 + 0.75 * sqrt(t / 1.6);
            a = exp(-pow((r - wave) * 14.0, 2.0)) * (0.4 + 0.6 * cells(p * 11.0)) * 0.7 + 0.35 * (1.0 - smoothstep(0.0, wave, r)) * cells(p * 17.0 + t);
          }
          gl_FragColor = vec4(aeFog(tint, ray), a * (1.0 - smoothstep(0.7, 1.6, t)));
        }`,
    }), 20);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage); mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.count = 0; mesh.visible = false;
    this.root.add(mesh);
    return mesh;
  }
}
