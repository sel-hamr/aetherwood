import {
  BufferGeometry, DynamicDrawUsage, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, LinearFilter, Mesh, PerspectiveCamera, RGBAFormat, Vector3, WebGLRenderTarget,
  type Object3D, type Texture, type WebGLRenderer,
} from 'three';
import type { Game, World } from '../../../shared/types';
import type { Spare } from '../../../world/scatter';
import { afterDraw } from '../../stage';

/** Half the picture of a glimpse at one metre, sideways and upwards: wider than any lens of the race. */
export const GLIMPSE_WIDE = 1.45, GLIMPSE_HIGH = 1;
const WIDTH = 928, HEIGHT = 640;
/** Only the copies for a glimpse are drawn on this layer. */
const LAYER = 29;
/** Frames over which the trees, stones and grass of the picture are drawn. */
const SHARES = 3;

/** A mesh of the world whose lists change with the eye, and a copy that draws the lists of the glimpse. Grass has no spare lists: its own are copied. */
interface Twin { from: Mesh; copy: Mesh; tiles: InstancedBufferAttribute | null }

/**
 * One photograph of the land from another place, for the opening of a gate. It is taken once per gate, because a second view in every
 * frame would cost as much as the first. What lies far away has no parallax, so directions are all that is needed to look through it,
 * and the picture is the one the player will have right after the passage.
 *
 * Even one such picture costs two frames of work for the processor. It is spread over the ends of a few frames, while the ring is still
 * being drawn: first the land arranges itself for the other eye and the ground is drawn, then the copies in shares.
 */
export class Glimpse {
  /** Whether the picture shows the place that was asked for last. */
  ready = false;
  private readonly target = new WebGLRenderTarget(WIDTH, HEIGHT, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, samples: 4 });
  private readonly camera = new PerspectiveCamera((Math.atan(GLIMPSE_HIGH) * 360) / Math.PI, GLIMPSE_WIDE / GLIMPSE_HIGH, 0.3, 8000);
  private readonly ahead = new Vector3();
  /** The game as the land sees it while it arranges itself for another eye: no time passes. */
  private readonly still: Game;
  private readonly roots: Object3D[];
  private readonly twins: Twin[] = [];
  private readonly copies = new Group();
  private readonly shown: Mesh[] = [];
  /** The eye as the materials of the land know it. */
  private eye: Vector3 | null = null;
  private readonly before = new Vector3();
  private step = -1;

  constructor(private readonly game: Game, private readonly world: World) {
    const { scene, renderer } = game;
    this.still = Object.create(game, { camera: { value: this.camera }, dt: { value: 0 } }) as Game;
    renderer.initRenderTarget(this.target);
    this.roots = scene.children.filter((o) => o.name === 'scatter' || o.name === 'meadow');
    for (const root of this.roots) for (const o of root.children) if (o instanceof Mesh && !/_shadow\d$/.test(o.name)) this.twins.push(this.twin(o));
    for (const o of scene.children) if ((o as { isLight?: boolean }).isLight) o.layers.enable(LAYER);
    this.copies.name = 'glimpse'; scene.add(this.copies);
    afterDraw.run = () => this.advance();
  }

  get picture(): Texture { return this.target.texture; }

  /** Asks for the view from a place. It is ready four frames later. */
  take(from: Vector3, way: Vector3): void {
    this.camera.position.copy(from); this.camera.lookAt(this.ahead.addVectors(from, way));
    this.ready = false; this.step = 0;
  }

  private advance(): void {
    if (this.step < 0) return;
    const { game: { renderer, scene }, camera } = this;
    renderer.setRenderTarget(this.target);
    if (this.step === 0) this.ground(renderer);
    else {
      this.eye ??= this.find(renderer);
      if (this.eye) { this.before.copy(this.eye); this.eye.copy(camera.position); }
      this.shown.forEach((m, i) => { m.visible = i % SHARES === this.step - 1; });
      const { autoClear } = renderer;
      renderer.autoClear = false; camera.layers.set(LAYER);
      renderer.render(scene, camera);
      camera.layers.set(0); renderer.autoClear = autoClear;
      this.eye?.copy(this.before);
      for (const m of this.shown) m.visible = false;
    }
    renderer.setRenderTarget(null);
    this.step = this.step === SHARES ? -1 : this.step + 1;
    this.ready = this.step < 0;
  }

  /** The world goes back to the eye of the race by itself, at its next update. */
  private ground(renderer: WebGLRenderer): void {
    this.world.update(this.still);
    this.shown.length = 0;
    for (const { from, copy, tiles } of this.twins) {
      if (tiles) {
        const { attributes: { tileAt }, instanceCount } = from.geometry as InstancedBufferGeometry, n = instanceCount * 2;
        if (!from.visible || !n) continue;
        (copy.geometry as InstancedBufferGeometry).instanceCount = instanceCount;
        tiles.array.set((tileAt as InstancedBufferAttribute).array.subarray(0, n)); tiles.clearUpdateRanges(); tiles.addUpdateRange(0, n); tiles.needsUpdate = true;
      } else {
        const { count } = from.userData.spare as Spare;
        if (!count) continue;
        (copy as InstancedMesh).count = count;
      }
      this.shown.push(copy);
    }
    for (const r of this.roots) r.visible = false;
    renderer.render(this.game.scene, this.camera);
    for (const r of this.roots) r.visible = true;
  }

  private twin(from: Mesh): Twin {
    const spare = from.userData.spare as Spare | undefined, g = spare ? new BufferGeometry() : new InstancedBufferGeometry();
    for (const [key, a] of Object.entries(from.geometry.attributes)) g.setAttribute(key, a);
    g.setIndex(from.geometry.index);
    let copy: Mesh, tiles: InstancedBufferAttribute | null = null;
    if (spare) {
      const m = new InstancedMesh(g, from.material, 0);
      m.instanceMatrix = spare.matrix; m.instanceColor = spare.colour; g.setAttribute('motion', spare.motion); copy = m;
    } else {
      tiles = new InstancedBufferAttribute(new Float32Array(from.geometry.attributes.tileAt.array.length), 2); tiles.setUsage(DynamicDrawUsage);
      g.setAttribute('tileAt', tiles); (g as InstancedBufferGeometry).instanceCount = 0; copy = new Mesh(g, from.material);
    }
    copy.frustumCulled = false; copy.receiveShadow = from.receiveShadow; copy.visible = false; copy.layers.set(LAYER);
    this.copies.add(copy);
    return { from, copy, tiles };
  }

  private find(renderer: WebGLRenderer): Vector3 | null {
    for (const { from } of this.twins) {
      const { uniforms } = renderer.properties.get(from.material) as { uniforms?: Record<string, { value: unknown }> };
      if (uniforms?.uEye?.value instanceof Vector3) return uniforms.uEye.value;
    }
    return null;
  }
}
