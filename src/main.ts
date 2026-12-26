import { LoadingManager, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { createAssetStore } from './core/assets';
import { EventBus } from './core/events';
import { Track } from './core/track';
import type { GameContext, QualityLevel, RaceConfig, RiderVisual } from './core/types';
import { createWorld } from './world';
import { createRenderSystem, createVfx } from './render';
import { createRiderFactory } from './entities/riderFactory';
import { createGame } from './game';
import { createUi } from './ui';
import { createAudio } from './audio';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
const loading = new LoadingManager();
const ctx: GameContext = {
  scene: new Scene(), camera: new PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 9000), renderer, loading,
  assets: createAssetStore(renderer, loading), track: new Track(), bus: new EventBus(),
  quality: (params.get('q') as QualityLevel) || (localStorage.getItem('skyrift.quality') as QualityLevel) || 'high',
  phase: 'loading', time: 0, dt: 0,
  shared: { uTime: { value: 0 }, uWind: { value: new Vector3(4, 0, 2) }, uSunDir: { value: new Vector3(-0.62, 0.34, -0.7).normalize() } },
};

let visuals: RiderVisual[] = [];

async function boot() {
  const start = (c: RaceConfig) => {
    game.stop(); visuals.forEach((v) => v.dispose()); vfx.clear();
    game.start(c);
    visuals = game.racers.map((r) => { const v = riders.create(r.livery); ctx.scene.add(v.root); return v; });
    vfx.attach(game.racers);
  };
  const quit = () => { game.stop(); visuals.forEach((v) => v.dispose()); visuals = []; vfx.clear(); ctx.phase = 'menu'; };
  let beforePhoto = ctx.phase;
  const ui = createUi(document.getElementById('ui')!, ctx, {
    onStart: (c) => { void audio.unlock(); start(c); },
    onResume: () => { if (ctx.phase === 'photo') ctx.phase = beforePhoto; game.setPaused(false); },
    onRestart: () => { if (game.config) start(game.config); },
    onQuit: quit,
    onQuality: (q) => { ctx.quality = q; localStorage.setItem('skyrift.quality', q); render.setQuality(q); world.setQuality(q); },
    onVolume: (a, b, c) => audio.setVolume(a, b, c),
    onPhoto: () => { beforePhoto = ctx.phase; ctx.phase = 'photo'; },
    onCapture: async (w, h) => {
      const url = URL.createObjectURL(await render.captureStill(ctx, w, h));
      const a = document.createElement('a'); a.href = url; a.download = `skyrift-${w}x${h}.png`; a.click(); URL.revokeObjectURL(url);
    },
  });
  loading.onProgress = (_u, n, total) => ui.setLoading(n / total, 'Loading world');
  const audio = createAudio(ctx);
  const render = await createRenderSystem(ctx);
  const riders = createRiderFactory(ctx);
  const [world, vfx] = await Promise.all([createWorld(ctx), createVfx(ctx), riders.preload()]);
  const game = createGame(ctx, world);
  const resize = () => { ctx.camera.aspect = innerWidth / innerHeight; ctx.camera.updateProjectionMatrix(); render.resize(innerWidth, innerHeight); };
  addEventListener('resize', resize); resize();
  ctx.phase = 'menu';

  const free = { on: false };
  let last = performance.now(), frames = 0, fpsT = last;
  const debug = {
    ctx, game, world, render, riders, fps: 0, ready: false, start, frozen: false,
    /** Freeze gameplay and look from pos to target. */
    freeCam(p: number[], t: number[]) { free.on = true; ctx.camera.position.set(p[0], p[1], p[2]); ctx.camera.lookAt(t[0], t[1], t[2]); },
    /** Free camera on the track line at s: back/up offsets in metres, looking along the track. */
    trackCam(s: number, back = 12, up = 4) { const f = ctx.track.frameAt(s); const p = f.pos.clone().addScaledVector(f.tangent, -back).addScaledVector(f.up, up); const t = f.pos.clone().addScaledVector(f.tangent, 60); this.freeCam(p.toArray(), t.toArray()); },
    releaseCam() { free.on = false; },
  };
  (window as unknown as { __sky: typeof debug }).__sky = debug;

  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const stopped = ctx.phase === 'paused' || ctx.phase === 'photo' || debug.frozen;
    ctx.dt = stopped ? 0 : dt; ctx.time += ctx.dt; ctx.shared.uTime.value = ctx.time;
    const keep = free.on ? { p: ctx.camera.position.clone(), q: ctx.camera.quaternion.clone() } : null;
    if (!debug.frozen) game.update(ctx, dt);
    if (keep) { ctx.camera.position.copy(keep.p); ctx.camera.quaternion.copy(keep.q); }
    ctx.camera.updateMatrixWorld();
    game.racers.forEach((r, i) => visuals[i]?.update(r, ctx, r.pos.distanceTo(ctx.camera.position)));
    world.update(ctx); vfx.update(ctx); audio.update(ctx, game); ui.update(ctx, game);
    render.render(ctx, ctx.camera);
    if (++frames && now - fpsT > 1000) { debug.fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now; }
    debug.ready = true;
    requestAnimationFrame(loop);
  };
  if (params.has('auto')) start({ racers: Number(params.get('racers')) || 8, laps: 2, difficulty: 'normal', livery: Number(params.get('livery')) || 0 });
  requestAnimationFrame(loop);
}
void boot();
