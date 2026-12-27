import { Vector3 } from 'three';
import type { Course } from '../shared/course';
import type { Racer, SkyKind, Solids } from '../shared/types';
import { TOWER_SEAT, TREE_SEAT } from '../world/layout';
import type { Bank, Bed, Loop } from './bank';
import type { Conductor } from './conductor';
import type { Ear } from './ear';
import type { Mixer, Room } from './mixer';
import type { Orchestra } from './orchestra';
import type { Ground, Strikes } from './strikes';

const NAMES = ['Whispering Forest', 'Pillar Coast', 'Drowned Shore', 'The Pale Tree', 'Ember Summit'] as const;
const ROOMS: Room[] = ['forest', 'canyon', 'sea', 'glade', 'cavern'];
/** What one hits there. Over the sea it is the water, wherever that is. */
const GROUNDS: Ground[] = ['wood', 'stone', 'stone', 'wood', 'stone'];
const BEDS: Bed[] = ['birds', 'insects', 'leaves', 'surf', 'sea', 'rain', 'timber', 'lava', 'embers', 'storm', 'whistle', 'sand', 'hum'];

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const spot = () => Math.random() * 1.6 - 0.8;

/** The voice of the land. Every bed follows where the listener is: the region, the height above ground and sea, the distance to ship, tree and tower, and the weather. */
export class Places {
  /** Share of each region, 0..1, moving smoothly over the borders. */
  readonly share = [1, 0, 0, 0, 0];
  private readonly beds: Record<Bed, Loop>;
  private readonly bells: GainNode;
  private readonly choir: { gain: GainNode; at: number };
  private readonly tree = new Vector3(TREE_SEAT.x, TREE_SEAT.y + 200, TREE_SEAT.z);
  private readonly tower = new Vector3(TOWER_SEAT.x, TOWER_SEAT.y + 90, TOWER_SEAT.z);
  private readonly ship: Vector3;
  private readonly next = [0, 0, 0, 0, 0];
  private creakAt = 0;
  private room = -1;
  private dusk = 0; private storm = 0; private height = 30;

  constructor(private readonly mixer: Mixer, private readonly bank: Bank, private readonly band: Orchestra, private readonly conductor: Conductor, private readonly strikes: Strikes, private readonly ear: Ear, course: Course) {
    const { ctx } = mixer, far = ctx.createGain(), hall = ctx.createGain();
    this.bells = ctx.createGain(); far.gain.value = 0.8;
    this.bells.connect(mixer.place); this.bells.connect(far).connect(mixer.eventsHall);
    this.beds = Object.fromEntries(BEDS.map((b) => [b, bank.loop(b, mixer.place)])) as Record<Bed, Loop>;
    this.choir = { gain: ctx.createGain(), at: 0 }; hall.gain.value = 0.7;
    this.choir.gain.connect(mixer.place); this.choir.gain.connect(hall).connect(mixer.eventsHall);
    // The wreck lies left of the route, see createLayout in the world.
    const f = course.frame(3035);
    this.ship = f.position.addScaledVector(f.right, -78); this.ship.y = 6;
  }

  static region(name: string): number { return Math.max(0, NAMES.indexOf(name as (typeof NAMES)[number])); }

  /** What a rider hits at a point. */
  ground(at: Vector3, solids: Solids): Ground { return at.y < 4 && solids.ground(at.x, at.z) <= 0.5 ? 'water' : GROUNDS[this.room < 0 ? 0 : this.room]; }

  /** level scales everything: full on the title, a little lower under the roar of a race. */
  update(region: number, sky: SkyKind, player: Racer | null, solids: Solids, level: number, quick: boolean): void {
    const now = this.mixer.ctx.currentTime, { beds, share, ear } = this, pace = quick ? 0.1 : 0.022;
    for (let i = 0; i < share.length; i++) share[i] += ((i === region ? 1 : 0) - share[i]) * pace;
    if (region !== this.room) { this.mixer.enter(ROOMS[region], this.room < 0 ? 0.05 : 0.9); this.room = region; }
    this.dusk += ((sky === 'dusk' ? 1 : 0) - this.dusk) * pace; this.storm += ((sky === 'storm' ? 1 : 0) - this.storm) * pace;
    const { dusk, storm } = this, day = clamp(1 - dusk - storm), [forest, coast, shore, tree, summit] = share;
    const floor = solids.ground(ear.at.x, ear.at.z);
    this.height += (Math.max(0, ear.at.y - floor) - this.height) * 0.1;
    const low = 1 / (1 + (this.height / 45) ** 2), sea = 1 / (1 + (Math.max(0, ear.at.y) / 60) ** 2);
    const toTree = ear.nearness(this.tree, 230, 1200), toTower = ear.nearness(this.tower, 190, 1000), toShip = ear.nearness(this.ship, 70, 420);
    const set = (bed: Bed, v: number, rate = 1, hz?: number) => beds[bed].set(v * level, 0.25, rate, hz);

    set('birds', (forest * (0.45 + 0.55 * low) + tree * 0.12) * (day + dusk * 0.3) * 0.75);
    set('insects', (forest * 0.8 + coast * 0.2 + tree * 0.25) * dusk * (0.3 + 0.7 * low));
    set('leaves', forest * low * (0.13 + storm * 0.35) + tree * 0.05);
    set('surf', (coast * 0.85 + shore * 0.35) * (0.25 + 0.75 * sea) * (0.8 + storm * 0.45));
    set('sea', shore * (0.35 + 0.65 * sea) * (0.65 + storm * 0.5));
    set('rain', clamp(shore * 0.4 + storm * (0.75 - summit * 0.25)) * 0.8);
    set('timber', toShip * 1.1, 0.92);
    set('lava', summit * 0.12 + toTower * 0.9, 0.85, 900 + toTower * 6000);
    set('embers', (summit * 0.35 + toTower * 0.4) * (1 - storm * 0.5));
    set('storm', storm * 0.65 + coast * 0.12 + summit * 0.14);
    set('whistle', coast * 0.34 * (1 + storm * 0.6) + summit * 0.1, 0.8 + 0.1 * Math.sin(now * 0.31));
    set('sand', tree * (0.2 + 0.8 * toTree) * 0.62);
    set('hum', tree * 0.25 + toTree * 0.65);
    this.bells.gain.setTargetAtTime(0.7 * level, now, 0.2); this.choir.gain.gain.setTargetAtTime(level, now, 0.3);

    if (toShip > 0.15 && now > this.creakAt) { this.creakAt = now + 0.6 + Math.random() * 2; this.bank.play('creak', { level: toShip * level * (0.4 + Math.random() * 0.5), rate: 0.45 + Math.random() * 0.25, pan: ear.side(this.ship), hall: 0.6, out: this.mixer.place }); }
    for (let i = 0; i < share.length; i++) if (share[i] > 0.4 && now > this.next[i]) this.next[i] = now + (this.next[i] === 0 ? 0.8 : this.event(i, level * share[i], player));
  }

  /** Something small happens. Returns the seconds until the next one. */
  private event(region: number, level: number, player: Racer | null): number {
    const { bank, strikes, dusk, storm } = this, pan = spot(), out = this.mixer.place, now = this.mixer.ctx.currentTime;
    switch (region) {
      case 0: {
        if (storm > 0.5) { bank.play('creak', { level: 0.3 * level, rate: 0.6, pan, hall: 0.7, low: 2500, out }); return 2.5 + Math.random() * 4; }
        if (dusk > 0.5) {
          // An owl far off.
          for (const [d, s] of [[0, 0.32], [0.62, 0.2], [0.88, 0.5]]) strikes.tone({ from: 415, to: 392, seconds: s, level: 0.045 * level, attack: 0.06, delay: d, pan, hall: 1 });
          return 5 + Math.random() * 6;
        }
        const rate = 0.85 + Math.random() * 0.4, calls = 2 + Math.floor(Math.random() * 3), step = 0.3 + Math.random() * 0.12;
        for (let i = 0; i < calls; i++) bank.play('wren', { level: (0.35 + Math.random() * 0.1) * level, rate, pan, hold: step * 0.8, delay: i * step, hall: 0.8, out });
        return 2 + Math.random() * 4;
      }
      case 1: {
        if (Math.random() < 0.35 && storm < 0.5) { bank.play('gull', { level: 0.5 * level, rate: 0.9 + Math.random() * 0.2, pan, hall: 0.9, low: 5000, out }); return 2 + Math.random() * 3; }
        // Lanterns that knock together.
        const n = 86 + Math.floor(Math.random() * 3) * 5;
        this.band.play('glock', n, now, 0.8, 0.22 * level, this.bells); if (Math.random() < 0.6) this.band.play('glock', n + 7, now + 0.17, 0.8, 0.15 * level, this.bells);
        return 1.4 + Math.random() * 2.6;
      }
      case 2:
        if (Math.random() < 0.5 && storm < 0.5) bank.play('thunder_far', { level: 0.4 * level, low: 700, rate: 0.85, attack: 0.8, pan, out });
        else {
          // The call of the serpent: a long bowed groan that sinks into the water.
          bank.play('growl', { level: 0.75 * level, rate: 0.75 + Math.random() * 0.2, pan, hall: 1, out });
          strikes.tone({ from: 210, to: 118, seconds: 2.8, level: 0.1 * level, attack: 0.5, pan, hall: 1 }); strikes.tone({ from: 316, to: 176, seconds: 2.5, level: 0.05 * level, attack: 0.6, delay: 0.1, shape: 'triangle', pan, hall: 1 });
        }
        return 5 + Math.random() * 5;
      case 3:
        // Voices in the aurora, on the chord of the music.
        if (now > this.choir.at) {
          this.choir.at = now + 5.5;
          for (const t of [0, 2, 4]) { const n = this.conductor.tone(t); bank.tone('choir', n - (n > 76 ? 12 : 0), { level: 0.32, attack: 2, hold: 5, pan: t * 0.3 - 0.6, hall: 0, out: this.choir.gain }); }
        }
        this.band.play('glock', this.conductor.tone(3 + Math.floor(Math.random() * 4)) + 12, now, 1, 0.17 * level, this.bells);
        return 0.7 + Math.random() * 2;
      default:
        if (Math.random() < 0.3) { bank.play('thunder_far', { level: 0.55 * level, low: 260, rate: 0.6, attack: 0.3, pan, out }); if (player) strikes.tone({ from: 46, to: 30, seconds: 2, level: 0.3 * level, attack: 0.3 }); }
        else bank.play('grit', { level: 0.3 * level, rate: 0.8, pan, hall: 0.8, low: 3000, out });
        return 1.6 + Math.random() * 3.2;
    }
  }
}
