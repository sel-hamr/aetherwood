import { Vector3 } from 'three';
import { OUTFITS } from '../shared/outfits';
import type { Game, Mode, Race, RaceSetup, World } from '../shared/types';
import { ChaseCamera, FLYBY_TIME } from './camera';
import { Debris } from './debris';
import { Ghost, loadRun, saveRun } from './ghost';
import { Input } from './input';
import { Line } from './line';
import { startPhysics } from './loose';
import { clamp, smooth } from './maths';
import { Props } from './props';
import { Simulation } from './simulation';
import { TUNE as T } from './tuning';

const COUNT = 3;
/** Seconds between the player's finish and the results, and how slow the first moment of it is. */
const FINISH_TIME = 4.2, HOLD = 1.1, SLOW = 0.3;

export async function createRace(game: Game, world: World): Promise<Race> {
  const [props] = await Promise.all([Props.load(game, world.solids, Debris.load(game)), startPhysics()]), { shapes } = props.debris;
  const line = new Line(game.course), camera = new ChaseCamera(game.camera, game.course, world.solids, game.options);
  let sim: Simulation | null = null, stage = 0, owed = 0, left = 0, resumeTo: Mode = 'race', relieved = false, ghost: Ghost | null = null;

  const threat = { at: new Vector3(), distance: 0 };

  const enter = (mode: Mode) => { game.mode = mode; stage = 0; };
  const pause = (on: boolean) => {
    if (!sim) return;
    if (on && (game.mode === 'race' || game.mode === 'countdown' || game.mode === 'flyby')) { resumeTo = game.mode; game.mode = 'paused'; input.release(); }
    else if (!on && game.mode === 'paused') game.mode = resumeTo;
  };
  const input = new Input(game, () => pause(game.mode !== 'paused'));

  const mine = (id: number) => race.player?.id === id;
  game.signals.on('crash', ({ racer, force }) => { if (mine(racer)) { camera.shake(clamp(0.2 + force / 60, 0, 1)); camera.blow(force); } });
  game.signals.on('knock', ({ racer, force, mass }) => {
    if (!mine(racer)) return;
    const felt = (force * mass) / (mass + T.riderMass);
    camera.shake(clamp(0.06 + felt / 40, 0, 0.9)); camera.blow(felt);
  });
  game.signals.on('bump', ({ a, b, force }) => { if (mine(a) || mine(b)) camera.shake(clamp(0.2 + force / 50, 0, 0.7)); });
  game.signals.on('hit', ({ racer }) => { if (mine(racer)) { camera.shake(0.85); camera.blow(30); } });
  game.signals.on('boost', ({ racer, on }) => { if (on && mine(racer)) camera.shake(0.25); });
  game.signals.on('nearMiss', ({ racer }) => { if (mine(racer)) camera.shake(0.2); });
  game.signals.on('ability', ({ racer, kind }) => { if (mine(racer) && kind === 'surge') { camera.shake(0.55); camera.launch(); } });
  game.signals.on('thunder', ({ racer, at }) => {
    if (!race.player) return;
    const near = clamp(1 - at.distanceTo(race.player.position) / 500, 0, 1);
    camera.shake(mine(racer) ? 0.95 : near * near); if (mine(racer)) camera.blow(34);
  });
  game.signals.on('gate', ({ racer }) => { if (mine(racer)) camera.approach(true); });
  game.signals.on('jump', ({ racer }) => { if (mine(racer) && sim) { camera.jump(sim.flyers[0]); camera.shake(0.45); } });
  game.signals.on('afflict', ({ racer, kind }) => { if (mine(racer)) { camera.approach(false); camera.shake(kind === 'thunder' ? 1 : 0.45); camera.blow(kind === 'thunder' ? 42 : 20); } });
  game.signals.on('thaw', ({ racer }) => { if (mine(racer)) { camera.shake(0.5); camera.blow(18); } });
  game.signals.on('go', () => { camera.shake(0.4); camera.launch(); });

  /** A trial that beats the stored run replaces it. */
  const keep = (setup: RaceSetup, time: number) => { if (sim?.recorder && (!ghost || time < ghost.run.time)) saveRun(setup.laps, setup.sky, sim.recorder.finish(time, setup.outfit)); };

  const race: Race = {
    racers: [], player: null, ghost: null, setup: null, elapsed: 0, cut: Infinity, threat: null, orbs: [],
    begin(setup) {
      sim?.dispose();
      sim = new Simulation(game.course, world.solids, game.signals, setup, (Math.random() * 2 ** 31) | 0, line, false, shapes);
      const run = setup.kind === 'trial' ? loadRun(setup.laps, setup.sky, OUTFITS.length) : null;
      ghost = run && new Ghost(run, game.course, OUTFITS[run.outfit]); sim.pace = run?.rings ?? null;
      race.setup = setup; race.elapsed = 0; race.racers = sim.flyers.map((f) => f.racer); race.player = race.racers[0]; race.ghost = ghost?.racer ?? null; race.cut = sim.cut; race.threat = null; race.orbs = sim.abilities.orbs;
      owed = 0; relieved = false; left = COUNT + 1; input.release(); camera.cut(); props.begin(sim); enter('flyby');
    },
    end() { props.end(); sim?.dispose(); sim = ghost = null; race.racers = []; race.player = race.setup = race.ghost = null; race.threat = null; race.cut = Infinity; race.orbs = []; },
    pause,
    update(g, frame) {
      if (!sim) { props.update(null, g, 0); return; }
      input.read(frame);
      const dt = g.dt, player = sim.flyers[0];
      if (dt > 0 && g.mode !== 'title') {
        // The finish holds its breath for a moment.
        const calm = relieved && g.mode === 'race' ? SLOW + (1 - SLOW) * smooth(stage / HOLD) : 1;
        stage += dt; owed += dt * calm;
        if (g.mode === 'flyby' && (stage >= FLYBY_TIME || input.take('Enter', 'Space'))) { camera.cut(); enter('countdown'); input.take('Enter', 'Space'); }
        sim.countdown = g.mode === 'countdown' ? COUNT - stage : Infinity;
        if (g.mode === 'countdown') {
          const now = Math.max(0, COUNT - Math.floor(stage));
          if (now < left) {
            left = now;
            if (now > 0) g.signals.send('count', { left: now });
            else { sim.start(); g.signals.send('go', {}); enter('race'); }
          }
        }
        if (!sim.abilities.busy(player, 'gate')) camera.approach(false);
        if (input.take('KeyR') && g.mode === 'race' && !player.racer.done) sim.recover(player);
        player.steering = g.options.steering; player.lookBack = input.lookBack && g.mode === 'race';
        while (owed >= T.step) { sim.step(input.controls); input.spent(); owed -= T.step; }
        for (const f of sim.flyers) f.publish(owed / T.step);
        if (player.racer.done && g.mode === 'race') {
          if (!relieved) { relieved = true; keep(sim.setup, player.racer.totalTime); sim.relieve(player); stage = 0; }
          if (stage > FINISH_TIME) enter('results');
        }
        race.elapsed = sim.time; race.cut = sim.cut;
        const flare = sim.powers.chasing(player);
        if (flare) { threat.at.copy(flare.at); threat.distance = flare.at.distanceTo(player.at); }
        race.threat = flare ? threat : null;
        ghost?.pose(sim.started ? sim.time - T.step + owed : 0);
      }
      if (dt > 0) {
        if (g.mode === 'flyby') camera.flyby(stage, player, dt);
        else if (player.racer.done) camera.finish(player, dt, g.mode === 'results');
        else camera.chase(player, dt, input.lookBack, sim.lastRing);
      }
      props.update(sim, g, owed / T.step);
    },
  };
  return race;
}
