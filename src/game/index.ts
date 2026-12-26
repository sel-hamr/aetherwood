import { Matrix4, Quaternion, Vector3 } from 'three';
import type { ControlInput, GameContext, GameSystem, RacerState, WorldSystem } from '../core/types';
import { LIVERIES } from '../core/liveries';
export function createGame(ctx: GameContext, _world: WorldSystem): GameSystem {
  const m = new Matrix4(), look = new Vector3(), up = new Vector3(0, 1, 0);
  const g: GameSystem = {
    racers: [], player: null, config: null, raceTime: 0,
    start(c) {
      g.config = c; g.raceTime = 0;
      g.racers = Array.from({ length: c.racers }, (_, id): RacerState => {
        const livery = LIVERIES[(c.livery + id) % LIVERIES.length];
        return { id, name: livery.pilot, livery, isPlayer: id === 0, pos: new Vector3(), vel: new Vector3(), quat: new Quaternion(), speed: 70, steer: 0, climb: 0, bank: 0, energy: 1, boosting: false, braking: false, drafting: false, roll: 0, rollDir: 1, stun: 0, shield: 0, item: null, s: id * 12, progress: id * 12, lap: 0, nextGate: 1, place: id + 1, finished: false, finishTime: 0, bestLap: 0 };
      });
      g.player = g.racers[0]; ctx.phase = 'racing';
    },
    stop() { g.racers = []; g.player = null; }, setPaused(p) { ctx.phase = p ? 'paused' : 'racing'; },
    update(_c, dt) {
      if (ctx.phase !== 'racing') return;
      g.raceTime += dt;
      for (const r of g.racers) { r.s = ctx.track.wrap(r.s + r.speed * dt); r.progress += r.speed * dt; const f = ctx.track.frameAt(r.s); r.pos.copy(f.pos).addScaledVector(f.right, ((r.id % 5) - 2) * 6); r.vel.copy(f.tangent).multiplyScalar(r.speed); m.lookAt(r.pos, look.copy(r.pos).add(f.tangent), up); r.quat.setFromRotationMatrix(m); }
      const p = g.player; if (p) { const f = ctx.track.frameAt(p.s); ctx.camera.position.copy(p.pos).addScaledVector(f.tangent, -9).addScaledVector(f.up, 3); ctx.camera.lookAt(p.pos.clone().addScaledVector(f.tangent, 20)); }
    },
  };
  return g;
}
export type { ControlInput };
