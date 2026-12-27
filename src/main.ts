import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { Course } from './shared/course';
import { readOptions, writeOptions } from './shared/options';
import { Signals } from './shared/signals';
import type { Game, HudActions, Mode, Quality, RaceKind, RaceSetup, RiderModel, Skill, SkyKind } from './shared/types';
import { createWorld } from './world';
import { createEffects, createRenderer } from './render';
import { createRiderWorkshop } from './riders';
import { createRace } from './race';
import { createCareer } from './career';
import { createHud } from './hud';
import { createSound } from './sound';
import { createPreview } from './preview';

const query = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const game: Game = {
  scene: new Scene(), camera: new PerspectiveCamera(65, innerWidth / innerHeight, 0.3, 8000),
  renderer: new WebGLRenderer({ canvas, powerPreference: 'high-performance' }),
  course: new Course(), signals: new Signals(),
  quality: (query.get('quality') ?? localStorage.getItem('aetherwood.quality') ?? 'high') as Quality,
  options: readOptions(), sky: (query.get('sky') ?? 'day') as SkyKind,
  mode: 'loading', clock: 0, dt: 0,
  uniforms: { time: { value: 0 }, wind: { value: new Vector3(3, 0, 1.5) }, sunDirection: { value: new Vector3(-0.55, 0.38, -0.74).normalize() } },
};

async function main() {
  let models: RiderModel[] = [], ghost: RiderModel | null = null;
  let beforePhoto: Mode = 'title';
  const homeSky = game.sky;
  /** The view of the title page: through the start ring into the forest. */
  const home = () => {
    const f = game.course.frame(0);
    game.camera.up.set(0, 1, 0); game.camera.fov = 65; game.camera.updateProjectionMatrix();
    game.camera.position.copy(f.position).addScaledVector(f.forward, -30); game.camera.lookAt(f.position);
  };
  const clearModels = () => { models.forEach((m) => m.dispose()); models = []; ghost?.dispose(); ghost = null; effects.reset(); };
  const actions: HudActions = {
    preview: (outfit) => preview.show(outfit),
    begin(setup: RaceSetup) {
      preview.show(null);
      void sound.wake(); race.end(); clearModels(); game.sky = setup.sky; race.begin(setup);
      models = race.racers.map((r) => { const m = workshop.build(r.outfit); game.scene.add(m.root); return m; });
      if (race.ghost) { ghost = workshop.build(race.ghost.outfit, true); game.scene.add(ghost.root); }
      effects.follow(race.racers, models);
    },
    resume: () => race.pause(false),
    leave() { race.end(); clearModels(); game.sky = homeSky; home(); game.mode = 'title'; },
    setQuality(q) { game.quality = q; localStorage.setItem('aetherwood.quality', q); renderer.setQuality(q); world.setQuality(q); },
    setOptions(change) { Object.assign(game.options, change); writeOptions(game.options); },
    setVolume: (m, mu, e) => sound.setVolume(m, mu, e),
    photo(on) { if (on) { beforePhoto = game.mode; game.mode = 'photo'; } else game.mode = beforePhoto; },
    async saveStill(w, h) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await renderer.still(game, w, h));
      link.download = `aetherwood-${w}x${h}.png`; link.click(); URL.revokeObjectURL(link.href);
    },
  };
  const career = createCareer(game);
  const hud = createHud(document.querySelector<HTMLElement>('#hud')!, game, actions, career);
  const sound = createSound(game);
  hud.progress(0.05, 'Preparing the sky');
  const renderer = await createRenderer(game);
  hud.progress(0.25, 'Growing the forest');
  const world = await createWorld(game);
  hud.progress(0.7, 'Calling the riders');
  const workshop = await createRiderWorkshop(game);
  const preview = createPreview(game, workshop);
  const effects = await createEffects(game, world);
  const race = await createRace(game, world);
  const fit = () => { game.camera.aspect = innerWidth / innerHeight; game.camera.updateProjectionMatrix(); renderer.resize(innerWidth, innerHeight); };
  addEventListener('resize', fit); fit();
  home();
  hud.progress(1, 'Ready');
  game.mode = 'title';

  /** Test hooks for tools/shoot.mjs. view pins the camera; freeze stops the simulation. */
  const probe = {
    game, race, world, renderer, actions, career, ready: false, fps: 0, freeze: false, view: null as null | (() => void),
    look(from: number[], to: number[]) { probe.view = () => { game.camera.position.set(from[0], from[1], from[2]); game.camera.lookAt(to[0], to[1], to[2]); }; },
    lookAlong(along: number, up = 4) {
      const a = game.course.frame(along), b = game.course.frame(along + 60);
      probe.look([a.position.x, a.position.y + up, a.position.z], b.position.toArray());
    },
  };
  Object.assign(window, { __aether: probe });
  if (query.has('riders')) actions.begin({
    kind: (query.get('kind') ?? 'race') as RaceKind, sky: game.sky, event: null, riders: Number(query.get('riders')), laps: Number(query.get('laps') ?? 2), skill: (query.get('skill') ?? 'keen') as Skill, outfit: 0 });

  let last = performance.now(), frames = 0, since = last;
  game.renderer.setAnimationLoop(() => {
    const now = performance.now(), frame = Math.min(0.1, (now - last) / 1000);
    last = now; frames++;
    if (now - since > 1000) { probe.fps = (frames * 1000) / (now - since); frames = 0; since = now; }
    const still = probe.freeze || game.mode === 'paused' || game.mode === 'photo';
    game.dt = still ? 0 : frame; game.clock += game.dt; game.uniforms.time.value = game.clock;
    race.update(game, frame);
    probe.view?.();
    race.racers.forEach((r, i) => models[i]?.update(r, game));
    if (race.ghost) ghost?.update(race.ghost, game);
    preview.update();
    career.update(race); world.update(game); effects.update(game); hud.update(game, race); sound.update(game, race, world);
    renderer.draw(game);
    probe.ready = true;
  });
}

main().catch((error: unknown) => {
  console.error(error);
  document.querySelector('#hud')!.textContent = 'Aetherwood could not start. Check that WebGL 2 is enabled, then reload.';
});
