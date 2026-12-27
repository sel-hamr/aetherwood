import { type BufferGeometry, Color, Group, LOD, type Material, Mesh, type MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { AbilityKind, Game, Solids } from '../shared/types';
import { Beacons } from './beacons';
import { Comets } from './comets';
import type { Debris } from './debris';
import { Halo } from './halo';
import { loadModel, type Model } from './library';
import type { Simulation } from './simulation';
import { smooth } from './maths';
import { TUNE as T } from './tuning';
import { Whirlwinds } from './whirlwinds';

const FAR = 1700, LEVELS = [0, 90, 260];
const RING_NEXT = new Color('#ffc266'), RING_REST = new Color('#c98a45'), RING_DONE = new Color('#7fe8ff');
const Y = new Vector3(0, 1, 0);

interface Piece { lod: LOD; glow: MeshStandardMaterial[]; heat: number }
const KINDS = ['ring', 'relic', 'lantern_1', 'lantern_2', 'boulder_1', 'boulder_2', 'orb_surge', 'orb_thunder', 'orb_gate', 'orb_frost'] as const;
type Kind = (typeof KINDS)[number];
const orbName = (kind: AbilityKind) => `orb_${kind}` as const;

/** Everything the race itself puts into the world: rings, relics, flares and moving hazards. */
export class Props {
  private readonly rings: Piece[] = [];
  private relics: Piece[] = [];
  private bodies: Piece[] = [];
  private orbs: Piece[] = [];
  private readonly live = new Group();
  private readonly comets: Comets;
  private readonly winds: Whirlwinds;
  private readonly halo: Halo;
  private readonly beacons: Beacons;
  private readonly spin = new Quaternion();
  private readonly pulses: number[];
  private sim: Simulation | null = null;

  /** Everything is there before the first race, so that nothing has to be read or sent to the graphics card during one. */
  static async load(game: Game, solids: Solids, debris: Promise<Debris>): Promise<Props> {
    const [ready, ...models] = await Promise.all([debris, ...KINDS.map((name) => loadModel(name, name !== 'ring'))]);
    return new Props(game, solids, ready, new Map(KINDS.map((name, i) => [name, models[i]])));
  }

  private constructor(private readonly game: Game, solids: Solids, readonly debris: Debris, private readonly models: Map<Kind, Model>) {
    game.scene.add(this.live);
    this.comets = new Comets(game.scene, game.uniforms.time); this.winds = new Whirlwinds(game, solids); this.halo = new Halo(game); this.beacons = new Beacons(game);
    this.pulses = game.course.rings.map(() => 0);
    game.signals.on('ring', ({ racer, index, perfect }) => {
      if (racer !== 0 || !this.sim) return;
      this.pulses[index] = 1; this.halo.flash(game.course.rings[index], perfect);
    });
    this.buildRings();
    // One of each stays in the scene unseen: the renderer prepares the shaders and textures of whatever it finds there.
    const store = new Group(); store.visible = false; store.name = 'race store';
    for (const name of KINDS) if (name !== 'ring') store.add(this.piece(name).lod);
    game.scene.add(store);
  }

  begin(sim: Simulation): void {
    this.end(); this.sim = sim;
    this.relics = sim.powers.relics.map((r) => { const p = this.piece('relic'); p.lod.position.copy(r.at); this.live.add(p.lod); return p; });
    this.bodies = sim.hazards.bodies.map((b, i) => {
      const p = this.piece(b.kind === 'lantern' ? (i % 2 ? 'lantern_1' : 'lantern_2') : i % 2 ? 'boulder_1' : 'boulder_2');
      this.live.add(p.lod); return p;
    });
    this.orbs = sim.abilities.orbs.map((o) => { const p = this.piece(orbName(o.kind)); p.lod.position.copy(o.at); this.live.add(p.lod); return p; });
    this.debris.begin(); this.beacons.begin(sim.abilities.orbs); this.comets.begin(sim); this.winds.begin(sim.hazards);
  }

  end(): void {
    this.sim = null; this.live.clear();
    for (const p of [...this.relics, ...this.bodies, ...this.orbs]) p.glow.forEach((m) => m.dispose());
    this.relics = []; this.bodies = []; this.orbs = []; this.debris.end(); this.comets.end(); this.winds.end(); this.halo.end(); this.beacons.end();
  }

  private buildRings(): void {
    for (const ring of this.game.course.rings) {
      const p = this.piece('ring');
      p.lod.position.copy(ring.position); p.lod.up.copy(ring.up); p.lod.lookAt(ring.position.clone().add(ring.forward));
      this.game.scene.add(p.lod); this.rings.push(p);
    }
  }

  private piece(name: Kind): Piece {
    const lod = new LOD(), glow: MeshStandardMaterial[] = [], own = new Map<Material, Material>();
    this.models.get(name)?.forEach((parts, level) => {
      const group = new Group();
      for (const part of parts) {
        let material = part.material;
        if (material.name.startsWith('glow')) {
          if (!own.has(material)) { const copy = material.clone() as MeshStandardMaterial; own.set(material, copy); glow.push(copy); }
          material = own.get(material)!;
        }
        const mesh = new Mesh<BufferGeometry, Material>(part.geometry, material);
        mesh.castShadow = level < 2; mesh.receiveShadow = true; group.add(mesh);
      }
      lod.addLevel(group, LEVELS[level] * (name === 'ring' ? 1.6 : 0.7));
    });
    return { lod, glow, heat: 1 };
  }

  update(sim: Simulation | null, game: Game, between: number): void {
    const eye = game.camera.position, dt = game.dt, next = sim && !sim.flyers[0].racer.done ? sim.flyers[0].racer.nextRing : -1;
    this.rings.forEach((p, i) => {
      p.lod.visible = p.lod.position.distanceToSquared(eye) < FAR * FAR;
      this.pulses[i] = Math.max(0, this.pulses[i] - dt * 0.9);
      const beat = i === next ? 16 + Math.sin(game.clock * 4.5) * 5 : 0.45;
      p.heat += (beat - p.heat) * Math.min(1, dt * 4);
      for (const m of p.glow) {
        m.emissive.copy(i === next ? RING_NEXT : RING_REST).lerp(RING_DONE, this.pulses[i]);
        m.emissiveIntensity = p.heat + this.pulses[i] * 9;
      }
    });
    if (sim) {
      sim.powers.relics.forEach((r, i) => {
        const p = this.relics[i], t = game.clock * 1.1 + i;
        p.lod.visible = r.away < 0.5;
        p.lod.scale.setScalar(Math.max(0.01, 1 - r.away * 2) * 1.9);
        p.lod.position.set(r.at.x, r.at.y + Math.sin(t) * 0.5, r.at.z); p.lod.quaternion.setFromAxisAngle(Y, t);
        for (const m of p.glow) m.emissiveIntensity = 8 + Math.sin(t * 3) * 2;
      });
      sim.abilities.orbs.forEach((o, i) => {
        const p = this.orbs[i], t = game.clock * 0.9 + i * 1.7, lift = Math.sin(t * 1.2) * 0.4;
        p.lod.visible = o.away < 0.5;
        p.lod.scale.setScalar(Math.max(0.01, 1 - o.away * 2) * 1.5);
        p.lod.position.set(o.at.x, o.at.y + lift, o.at.z); p.lod.quaternion.setFromAxisAngle(Y, t); this.beacons.place(i, o, lift);
      });
      sim.hazards.bodies.forEach((b, i) => {
        const p = this.bodies[i], t = game.clock * b.spin + b.phase;
        p.lod.visible = b.broken <= 0;
        // Drawn where it is between two steps of the race, like everything else that moves.
        p.lod.position.copy(b.at).addScaledVector(b.velocity, (between - 1) * T.step); p.lod.quaternion.setFromAxisAngle(b.axis, t);
        if (b.kind === 'lantern') p.lod.quaternion.multiply(this.spin.setFromAxisAngle(Y, t * 0.4));
        p.lod.scale.setScalar(b.kind === 'lantern' ? T.lanternScale : 0.97 * Math.max(0.01, smooth(sim.hazards.formed(i))));
      });
      if (sim.loose) this.debris.update(sim.loose, between);
      this.comets.update(sim, game); this.winds.update(game);
      this.halo.update(next < 0 || game.mode === 'flyby' ? null : game.course.rings[next], sim.flyers[0]);
    }
  }
}
