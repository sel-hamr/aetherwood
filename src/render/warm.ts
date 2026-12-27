import {
  InstancedBufferGeometry, InstancedMesh, LOD, Mesh, Texture, type BufferGeometry, type Camera, type Material, type Object3D, type PerspectiveCamera, type Scene, type ShaderMaterial,
  type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { NEAR_SHADOWS } from './shadows';

/** Only things that are being warmed are drawn on this layer. */
const LAYER = 31;
/** Models at their coarsest level stand far away: the nearest shadow map can never show them, so it does not draw them. */
const DISTANT = /_lod[23]$/;

/**
 * Shaders, textures and buffers are normally made ready the first time something is seen, which stops the picture for a moment.
 * This finds everything new in a scene, loads and compiles it, and draws it once into a target that is overwritten right after.
 */
export class WarmUp {
  private readonly known = new WeakMap<Material, WeakSet<BufferGeometry>>();
  private readonly pinned = new WeakSet<object>();
  private readonly fresh: Mesh[] = [];
  private readonly undo: (() => void)[] = [];

  constructor(private readonly renderer: WebGLRenderer) {}

  /** Everything drawable in the scene that has not been drawn before, seen or not. */
  private find(scene: Scene): Mesh[] {
    this.fresh.length = 0;
    scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
      if (mesh.castShadow && !mesh.layers.isEnabled(NEAR_SHADOWS) && !DISTANT.test(mesh.name)) mesh.layers.enable(NEAR_SHADOWS);
      for (const m of listed(mesh.material)) if (!this.known.get(m)?.has(mesh.geometry)) { this.fresh.push(mesh); return; }
    });
    return this.fresh;
  }

  /** Compiles side by side in the driver while the page stays alive, then draws once. For loading time. */
  async load(scene: Scene, camera: PerspectiveCamera, target: WebGLRenderTarget): Promise<void> {
    this.renderer.setRenderTarget(target); // the target is part of what a program is compiled for
    const compiled = this.renderer.compileAsync(scene, camera);
    this.renderer.setRenderTarget(null);
    // Hundreds of meshes share a hundred textures, and each pause below takes about 5 ms: every texture has one turn.
    const waiting = new Set<Texture>();
    for (const mesh of this.find(scene)) for (const t of textures(mesh)) waiting.add(t);
    for (const t of waiting) {
      this.renderer.initTexture(t);
      if (((t.image as { width?: number }).width ?? 0) > 1000) await new Promise((r) => setTimeout(r));
    }
    await compiled;
    // The graphics card has its own copy now. The decoded pictures would hold more than a gigabyte in the page.
    for (const t of waiting) if (t.image instanceof ImageBitmap) t.image.close();
  }

  /** Draws what is new. Returns true when there was something, so that the caller redraws its shadow maps. */
  run(scene: Scene, camera: Camera, target: WebGLRenderTarget, shadows: () => void): boolean {
    const fresh = this.find(scene);
    if (!fresh.length) return false;
    for (const mesh of fresh) {
      for (const m of listed(mesh.material)) { let set = this.known.get(m); if (!set) this.known.set(m, (set = new WeakSet())); set.add(mesh.geometry); }
      this.expose(mesh);
    }
    const { mask } = camera.layers;
    scene.traverseVisible((o) => { if ((o as { isLight?: boolean }).isLight && !o.layers.isEnabled(LAYER)) { o.layers.enable(LAYER); this.undo.push(() => o.layers.disable(LAYER)); } });
    camera.layers.set(LAYER);
    shadows();
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, camera);
    camera.layers.mask = mask;
    for (let i = this.undo.length - 1; i >= 0; i--) this.undo[i]();
    this.undo.length = 0;
    // Riders and props are thrown away after each race; their programs stay for the next one.
    for (const p of this.renderer.info.programs ?? []) if (!this.pinned.has(p)) { this.pinned.add(p); p.usedTimes++; }
    return true;
  }

  private expose(mesh: Mesh): void {
    const { undo } = this;
    if (!mesh.layers.isEnabled(LAYER)) { mesh.layers.enable(LAYER); undo.push(() => mesh.layers.disable(LAYER)); }
    if (mesh.frustumCulled) { mesh.frustumCulled = false; undo.push(() => { mesh.frustumCulled = true; }); }
    if (mesh instanceof InstancedMesh && mesh.count === 0 && mesh.instanceMatrix.count > 0) { mesh.count = 1; undo.push(() => { mesh.count = 0; }); }
    const g = mesh.geometry;
    if (g instanceof InstancedBufferGeometry && g.instanceCount === 0) { g.instanceCount = 1; undo.push(() => { g.instanceCount = 0; }); }
    for (let o: Object3D | null = mesh; o; o = o.parent) {
      const node = o;
      if (node instanceof LOD && node.autoUpdate) { node.autoUpdate = false; undo.push(() => { node.autoUpdate = true; }); }
      if (!node.visible) { node.visible = true; undo.push(() => { node.visible = false; }); }
    }
  }
}

const listed = (m: Material | Material[]): Material[] => (Array.isArray(m) ? m : [m]);

function* textures(mesh: Mesh): Generator<Texture> {
  for (const m of listed(mesh.material)) {
    for (const v of Object.values(m)) if (v instanceof Texture && v.image) yield v;
    const { uniforms } = m as ShaderMaterial;
    if (uniforms) for (const u of Object.values(uniforms)) if (u.value instanceof Texture && !u.value.isRenderTargetTexture && u.value.image) yield u.value;
  }
}
