import { Quaternion, Vector3 } from 'three';
import type { Course } from '../shared/course';
import type { Catalog } from './catalog';
import type { LandMap } from './map';
import { clamp01, dice, fbm, mix, noise2, smooth } from './noise';
import type { Lamp, Trail } from './ground';
import { DRIFT } from './solids';

export interface Placement {
  model: string; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; scale: number;
  drift: number; phase: number;
  /** Colour multiplier. */
  tint: [number, number, number];
}
/** A curtain of falling sand or water: lip, foot height, width, facing. */
export interface SandFall { x: number; y: number; z: number; foot: number; width: number; yaw: number; water?: boolean }
export interface Layout { placements: Placement[]; falls: SandFall[]; serpent: Vector3[]; trails: Trail[]; lamps: Lamp[] }

/** Seats of the two great landmarks. tools/world-bake.ts levels the ground there. */
export const TREE_SEAT = { x: -797, y: 14, z: -545, yaw: 0.02 };
export const TOWER_SEAT = { x: -907, y: 138, z: 640, yaw: 3.35 };

const UP = new Vector3(0, 1, 0);

export function createLayout(course: Course, map: LandMap, catalog: Catalog): Layout {
  const placements: Placement[] = [], trails: Trail[] = [], lamps: Lamp[] = [], roll = dice(20331), q = new Quaternion(), tilt = new Quaternion(), axis = new Vector3(), p = new Vector3();
  const range = (a: number, b: number) => a + (b - a) * roll();
  const gapTo = routeGap(course);
  const WHITE: [number, number, number] = [1, 1, 1];

  /** Free distance between the route and the solids of a model placed there. */
  const freeRoom = (model: string, x: number, y: number, z: number, turn: Quaternion, scale: number): number => {
    let room = Infinity;
    for (const s of catalog.entry(model).solids) {
      if (s.kind === 'pill') {
        const long = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]), n = Math.max(1, Math.ceil(long / Math.max(3, s.r)));
        for (let i = 0; i <= n; i++) { const t = i / n; p.set(mix(s.a[0], s.b[0], t), mix(s.a[1], s.b[1], t), mix(s.a[2], s.b[2], t)).multiplyScalar(scale).applyQuaternion(turn); room = Math.min(room, gapTo(x + p.x, y + p.y, z + p.z) - s.r * scale); }
      } else if (s.kind === 'ball') { p.set(s.at[0], s.at[1], s.at[2]).multiplyScalar(scale).applyQuaternion(turn); room = Math.min(room, gapTo(x + p.x, y + p.y, z + p.z) - s.r * scale); }
      else {
        const spin = s.turn ? new Quaternion(s.turn[0], s.turn[1], s.turn[2], s.turn[3]) : null, steps = s.half.map((h) => Math.max(1, Math.ceil((h * scale) / 6)));
        for (let i = -steps[0]; i <= steps[0]; i++) for (let j = -steps[1]; j <= steps[1]; j++) for (let k = -steps[2]; k <= steps[2]; k++) {
          if (Math.abs(i) !== steps[0] && Math.abs(j) !== steps[1] && Math.abs(k) !== steps[2]) continue;
          p.set((s.half[0] * i) / steps[0], (s.half[1] * j) / steps[1], (s.half[2] * k) / steps[2]); if (spin) p.applyQuaternion(spin);
          p.set(p.x + s.at[0], p.y + s.at[1], p.z + s.at[2]).multiplyScalar(scale).applyQuaternion(turn); room = Math.min(room, gapTo(x + p.x, y + p.y, z + p.z));
        }
      }
    }
    return room;
  };

  interface Options { drift?: number; tint?: [number, number, number]; force?: boolean }
  const put = (model: string, x: number, y: number, z: number, turn: Quaternion, scale = 1, o: Options = {}): boolean => {
    if (!o.force && freeRoom(model, x, y, z, turn, scale) < course.clearance + (o.drift === DRIFT.lantern ? 3.6 : o.drift ? 1.2 : 0.8)) return false;
    placements.push({ model, x, y, z, qx: turn.x, qy: turn.y, qz: turn.z, qw: turn.w, scale, drift: o.drift ?? 0, phase: roll(), tint: o.tint ?? WHITE });
    return true;
  };
  const yawed = (yaw: number, lean = 0) => { q.setFromAxisAngle(UP, yaw); if (lean) { const a = roll() * 6.283; q.premultiply(tilt.setFromAxisAngle(axis.set(Math.cos(a), 0, Math.sin(a)), lean)); } return q; };
  const tumbled = () => q.setFromAxisAngle(axis.set(roll() - 0.5, roll() - 0.5, roll() - 0.5).normalize(), roll() * 6.283);
  /** Lowest ground under a footprint, so nothing hovers on a slope. */
  const seat = (x: number, z: number, r: number) => { let h = map.height(x, z); for (let i = 0; i < 6; i++) h = Math.min(h, map.height(x + Math.cos(i * 1.047) * r, z + Math.sin(i * 1.047) * r)); return h; };
  const onGround = (model: string, x: number, z: number, yaw: number, scale = 1, sink = 0, lean = 0, o: Options = {}) => {
    const [sx, , sz] = catalog.entry(model).size;
    return put(model, x, seat(x, z, Math.min(sx, sz) * 0.36 * scale) - sink * scale, z, yawed(yaw, lean), scale, o);
  };
  const frame = course.frame(0);
  /** World point beside the route: metres along, metres to the right. */
  const beside = (along: number, right: number) => { course.frame(along, frame); const f = Math.hypot(frame.right.x, frame.right.z); return { x: frame.position.x + (frame.right.x / f) * right, y: frame.position.y, z: frame.position.z + (frame.right.z / f) * right, yaw: Math.atan2(-frame.forward.x, -frame.forward.z) }; };
  const set = (model: string, along: number, right: number, turn = 0, scale = 1, sink = 0, lean = 0, o: Options = {}) => { const b = beside(along, right); return onGround(model, b.x, b.z, b.yaw + turn, scale, sink, lean, o); };
  const pick = (stem: string, count: number) => `${stem}_${1 + Math.floor(roll() * count)}`;

  /** Open ground around landmarks and between them and the route, so they are seen. */
  const clearings: { x: number; z: number; r: number }[] = [];
  const show = (along: number, right: number, r: number) => { for (let t = 0; t <= 1; t += 0.2) { const b = beside(along - (1 - t) * r * 1.6, right * t + Math.sign(right) * 20 * (1 - t)); clearings.push({ x: b.x, z: b.z, r: r * (0.6 + 0.4 * t) }); } };
  const inClearing = (x: number, z: number) => clearings.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < c.r * c.r);

  // ---- Story: what people left behind --------------------------------------------------------------------------------
  interface Spot { x: number; y: number; z: number; yaw: number; scale: number; along: number; right: number }
  const STONE: [number, number, number] = [0.60, 0.61, 0.60], BURNT: [number, number, number] = [0.36, 0.30, 0.26], WET: [number, number, number] = [0.40, 0.44, 0.45], CRIMSON: [number, number, number] = [1.25, 0.17, 0.18];
  interface Seat { turn?: number; scale?: number; sink?: number; lean?: number; tint?: [number, number, number]; clear?: number; rough?: number; search?: number; lift?: number }
  /** Builds a piece near the wanted place, where the ground under it is most even. turn 0 faces along the route. */
  const build = (model: string, along: number, right: number, o: Seat = {}): Spot | null => {
    const { turn = 0, scale = 1, sink = 0.3, lean = 0, rough = 7, search = 1 } = o, [sx, , sz] = catalog.entry(model).size, side = Math.sign(right) || 1;
    let best: Spot | null = null, worst = Infinity;
    for (let i = 0; i <= 6 * search; i++) for (let j = 0; j <= 4 * search; j++) {
      const da = ((i + 1) >> 1) * (i % 2 ? 9 : -9), b = beside(along + da, right + side * j * 7), yaw = b.yaw + turn, cos = Math.cos(yaw), sin = Math.sin(yaw);
      let low = Infinity, high = -Infinity;
      for (let u = -2; u <= 2; u++) for (let v = -1; v <= 1; v++) { const px = u * 0.22 * sx * scale, pz = v * 0.42 * sz * scale, h = map.height(b.x + px * cos + pz * sin, b.z - px * sin + pz * cos); low = Math.min(low, h); high = Math.max(high, h); }
      const score = high - low + Math.abs(da) * 0.02 + j * 0.25; if (high - low > rough || score >= worst) continue;
      const y = low - sink * scale; if (freeRoom(model, b.x, y, b.z, yawed(yaw), scale) < course.clearance + 0.8) continue;
      worst = score; best = { x: b.x, y, z: b.z, yaw, scale, along: along + da, right: right + side * j * 7 };
    }
    if (!best || !put(model, best.x, best.y, best.z, yawed(best.yaw, lean), scale, { tint: o.tint ?? STONE })) return null;
    if (o.clear) show(best.along, best.right, o.clear);
    return best;
  };
  /** A point of a placed piece, in metres of the model. */
  const from = (s: Spot, x: number, z: number) => ({ x: s.x + (x * Math.cos(s.yaw) + z * Math.sin(s.yaw)) * s.scale, z: s.z + (z * Math.cos(s.yaw) - x * Math.sin(s.yaw)) * s.scale });
  const lamp = (x: number, z: number, reach: number) => lamps.push({ x, z, reach });
  /** Turn that makes a piece look at the route from its side. */
  const facing = (right: number) => (right > 0 ? 1 : -1) * Math.PI / 2;
  const keeper = (along: number, right: number, scale = 1, o: Seat = {}) => { const s = build('keeper', along, right, { turn: facing(right), scale, sink: 0.6, clear: 17 * scale, ...o }); if (s) { const l = from(s, 0, -9); lamp(l.x, l.z, 15 * scale); } return s; };
  const tower = (along: number, right: number, scale = 1, o: Seat = {}) => { const s = build('watchtower', along, right, { turn: facing(right) + along, scale, sink: 0.8, clear: 20 * scale, ...o }); if (s) lamp(s.x, s.z, 17 * scale); return s; };
  const camp = (along: number, right: number, o: Seat = {}) => {
    const s = build('camp', along, right, { turn: facing(right) + 0.5, scale: 1.25, sink: 0.05, rough: 2.5, clear: 14, tint: [1, 1, 1], ...o }); if (!s) return null;
    const hang = from(s, 3.8, -5.7), fire = from(s, 0, -5.6), y = s.y + 4.0 * s.scale; put('lantern_1', hang.x, y - 1.3, hang.z, yawed(s.yaw), 0.75, {}); lamp(fire.x, fire.z, 13);
    return s;
  };
  const banners = (from_: number, to: number, count: number, right: number, tint: [number, number, number]) => { for (let i = 0; i < count; i++) for (const side of [-1, 1]) { const b = beside(mix(from_, to, i / (count - 1)) + range(-4, 4), side * (right + range(0, 5))); onGround('banner', b.x, b.z, b.yaw + (side > 0 ? Math.PI : 0) + range(-0.3, 0.3), range(0.95, 1.25), 0, 0.04, { tint }); } };
  /** A trodden path beside the route: metres to the right for each metre along. Paving stones are left here and there. */
  const trail = (start: number, end: number, right: (t: number) => number, width: number, paved: number, tint = STONE) => {
    const points: [number, number][] = [];
    for (let a = start; a <= end; a += 9) { const b = beside(a, right(a)); if (map.height(b.x, b.z) < 1.4) { if (points.length > 1) trails.push({ points: points.slice(), width }); points.length = 0; continue; } points.push([b.x, b.z]); if (roll() < paved && map.slope(b.x, b.z, 5) < 0.02) onGround('paving', b.x, b.z, b.yaw + range(-0.2, 0.2), range(0.55, 0.85), 0.02, 0, { tint }); }
    if (points.length > 1) trails.push({ points, width });
  };
  const spur = (a: { x: number; z: number } | null, along: number, right: number, width = 3.4) => { if (!a) return; const b = beside(along, right), n = 6, bend = range(-9, 9); trails.push({ width, points: Array.from({ length: n + 1 }, (_, i): [number, number] => { const t = i / n, w = Math.sin(t * Math.PI) * bend; return [mix(a.x, b.x, t) + w * 0.6, mix(a.z, b.z, t) + w]; }) }); };

  // Forest: a road runs under the race from the starting field to the pillars. Everything stands along it.
  const road = (a: number) => Math.sin(a / 118) * 21 + Math.sin(a / 47 + 1) * 6;
  trail(-60, 1590, road, 5.5, 0.11); trail(6890, course.length - 60, road, 5, 0.07);
  banners(-30, 210, 7, 44, CRIMSON);
  keeper(262, 58); keeper(270, -58);
  spur(camp(48, 74), 60, road(60)); spur(camp(30, -80), 80, road(80));
  spur(tower(352, -92, 1.05), 372, road(372)); build('wall', 372, -112, { turn: 0.5, scale: 1.2, clear: 12 });
  for (const side of [-1, 1]) build('viaduct', 640, side * 86.5, { turn: side > 0 ? Math.PI : 0, scale: 1, sink: 1.5, rough: 13, clear: 46, search: 2 });
  build('keeper_head', 800, 60, { turn: -0.6, scale: 1.1, sink: 1.2, clear: 22 }); spur(camp(842, 78), 850, road(850));
  spur(build('terrace', 925, 88, { turn: facing(88), scale: 0.95, sink: 1, rough: 11, clear: 34, search: 2 }), 925, road(925), 4.5);
  for (let i = 0; i < 4; i++) { const b = beside(1085, -128); const x = b.x - Math.cos(b.yaw - 0.35) * 84 * i, z = b.z + Math.sin(b.yaw - 0.35) * 84 * i, h = seat(x, z, 16); if (h > 3) put('viaduct', x, Math.max(h - 2.5, 12) - 6, z, yawed(b.yaw - 0.35 + (i % 2 ? Math.PI : 0)), 1.12, { tint: STONE }); } // an aqueduct strides away over the woods
  spur(build('gate', 1195, 66, { turn: 0.25, scale: 1.05, sink: 0.6, clear: 24 }), 1195, road(1195), 4.5); build('gate', 1405, -64, { turn: -0.35, scale: 0.9, sink: 0.6, clear: 20, lean: 0.05 });
  keeper(1475, 62, 0.95); tower(1530, -84, 1.1); spur(camp(1352, 72), 1352, road(1352));
  spur(tower(7020, 78, 1), 7020, road(7020)); keeper(7180, -62, 0.95); build('viaduct', 7110, -98, { turn: 0.15, sink: 1.5, rough: 14, clear: 44, search: 2 }); spur(camp(7300, 72), 7300, road(7300)); build('keeper_head', 6960, -66, { turn: 0.8, sink: 1.5, clear: 18 });

  // Coast: half drowned stairs and gates between the pillars, bridges that still hang where the walls broke away
  trail(1590, 2380, (a) => road(a) * 0.8 - 6, 4.5, 0.08, WET);
  keeper(1652, 60, 1, { tint: WET }); keeper(1660, -60, 1, { tint: WET }); banners(1680, 1800, 4, 46, CRIMSON);
  build('terrace', 1765, -76, { turn: facing(-76), scale: 0.9, sink: 1, rough: 16, clear: 24, search: 2, tint: WET });
  for (const [along, y, tilt] of [[1985, -13, 0.03], [2300, -6, -0.04]]) for (const side of [-1, 1]) { const b = beside(along + side * 7, side * 88); put('viaduct', b.x, b.y + y - 23 + side * 4, b.z, yawed(b.yaw + (side > 0 ? Math.PI : 0) + tilt), 1, { tint: WET }); }
  camp(1870, 44, { rough: 5, search: 2 }); keeper(2140, -58, 0.9, { tint: WET, rough: 10 }); tower(2420, -88, 1.05, { tint: WET, rough: 12, search: 2 });

  // Shore: the sea took this road. Keepers stand in the water, wreckage lies along the tide line
  for (const [along, right, sink, scale] of [[2705, 62, 9, 1.1], [2835, -60, 6, 1], [3390, 66, 11, 1.15], [3560, 60, 13, 1.2], [3575, -64, 7, 1]]) { const b = beside(along, right), h = Math.max(-14, map.height(b.x, b.z)); if (put('keeper', b.x, Math.min(h, 2) - Math.max(0, sink + Math.min(h, 0)), b.z, yawed(b.yaw + facing(right), 0.09), scale, { tint: WET })) lamp(b.x, b.z, 14); }
  for (let i = 0; i < 3; i++) { const b = beside(3655 + i * 14, 100 + i * 86); put('viaduct', b.x, -12 - i * 3.5, b.z, yawed(b.yaw + 0.16 * i, 0.035), 1.05, { tint: WET }); }
  build('ribs', 3150, -66, { turn: 2.1, scale: 1.25, sink: 1.1, rough: 6, tint: [0.8, 0.82, 0.85], clear: 20, search: 2 }); build('ribs', 2880, -68, { turn: 0.5, scale: 1, sink: 2, rough: 7, tint: [0.8, 0.82, 0.85], search: 2 });
  for (let i = 0; i < 60; i++) { const b = beside(range(2760, 3480), -range(46, 110)), h = map.height(b.x, b.z); if (h > 0.1 && h < 5 && map.slope(b.x, b.z) < 0.08) onGround('flotsam', b.x, b.z, roll() * 6.28, range(0.6, 1.35), 0.1, 0, { tint: [0.85, 0.88, 0.9] }); }
  for (let i = 0; i < 90; i++) { const b = beside(range(2560, 3480), -range(44, 100)), h = map.height(b.x, b.z); if (h > 0.4 && h < 9 && map.slope(b.x, b.z) < 0.1) put(pick('lantern', 2), b.x, h + 0.5, b.z, tumbled(), range(0.8, 1.5)); } // lanterns that came down
  spur(camp(3035, -112, { rough: 4, search: 2 }), 3090, -84); tower(3320, -92, 1.15, { tint: WET, rough: 12, search: 2 }); banners(2990, 3090, 3, 62, [1, 1, 1]);

  // The Pale Tree: its roots break out of the ground far around it, pilgrims' stairs lead down to it
  for (let i = 0; i < 11; i++) { const a = i * 0.571 + 0.3 + range(-0.12, 0.12), r = range(66, 150), x = TREE_SEAT.x + Math.cos(a) * r, z = TREE_SEAT.z + Math.sin(a) * r; if (map.height(x, z) > 1) put(i % 3 === 1 ? 'root_coil' : 'root_arch', x, seat(x, z, 20) - 1, z, yawed(-a + range(-0.35, 0.35)), range(0.85, 1.35), { tint: [0.82, 0.84, 0.84] }); }
  for (const [along, right, turn, scale] of [[4130, -92, 0.6, 0.9], [4270, 84, -0.4, 1], [4420, -96, 1.2, 0.9], [4860, 88, 0.3, 1.05], [5010, -90, 2.2, 0.95], [5150, 86, 0.9, 0.85]]) build(right > 0 ? 'root_arch' : 'root_coil', along, right, { turn, scale, sink: 1.2, rough: 22, search: 2, tint: [0.78, 0.8, 0.8] });
  for (let i = 0; i < 5; i++) { const a = 1.9 + i * 0.46, x = TREE_SEAT.x + Math.cos(a) * 62, z = TREE_SEAT.z + Math.sin(a) * 62; if (put('keeper', x, seat(x, z, 4) - 0.6, z, yawed(Math.atan2(Math.cos(a), Math.sin(a))), 0.62, { tint: STONE })) lamp(x - Math.cos(a) * 6, z - Math.sin(a) * 6, 10); }
  keeper(4950, 70, 1.1, { rough: 12, search: 2 }); build('gate', 5200, -70, { turn: 0.2, scale: 1.1, sink: 0.8, rough: 9, clear: 20, search: 2 }); tower(5090, 82, 1, { rough: 10, search: 2 });

  // Ember Summit: a processional way of gates and lit keepers climbs to the tower
  const way: [number, number][] = [];
  for (let i = 0; i <= 13; i++) { const t = i / 13, b = beside(5420 + t * 290, 58 - t * 6), x = mix(b.x, TOWER_SEAT.x + 58, t * t), z = mix(b.z, TOWER_SEAT.z - 58, t * t); way.push([x, z]); }
  trails.push({ points: way, width: 7 });
  for (let i = 1; i < way.length; i++) { const [x, z] = way[i], dx = x - way[i - 1][0], dz = z - way[i - 1][1], yaw = Math.atan2(-dx, -dz), l = Math.hypot(dx, dz); if (map.slope(x, z, 6) < 0.1) onGround('paving', x, z, yaw, 0.8, 0.02, 0, { tint: BURNT }); if (i % 4 === 2) onGround('gate', x, z, yaw, 1.0, 0.7, 0.02, { tint: BURNT }); else if (i % 2) for (const s of [-1, 1]) { const kx = x + (dz / l) * 13 * s, kz = z - (dx / l) * 13 * s; if (onGround('keeper', kx, kz, yaw - s * Math.PI / 2, 0.62, 0.6, 0, { tint: BURNT })) lamp(kx, kz, 11); } }
  keeper(5560, -62, 1.15, { tint: BURNT, rough: 12, search: 2 }); keeper(5760, 60, 1.15, { tint: BURNT, rough: 14, search: 2 }); keeper(6110, -62, 1.1, { tint: BURNT, rough: 14, search: 2 });
  for (const [along, right] of [[5480, -84], [6060, 82], [6330, -80], [6620, 84]]) build('terrace', along, right, { turn: facing(right), scale: 0.95, sink: 1.2, rough: 20, search: 2, clear: 30, tint: BURNT });
  build('viaduct', 6440, -92, { turn: 0.1, sink: 2, rough: 24, search: 2, tint: BURNT }); build('viaduct', 6440, 92, { turn: Math.PI, sink: 2, rough: 24, search: 2, tint: BURNT });
  tower(6230, 82, 1.1, { tint: BURNT, rough: 14, search: 2 }); tower(6760, -80, 1.05, { tint: BURNT, rough: 12, search: 2 }); camp(6700, 60, { rough: 5, search: 2 }); trail(6100, 6890, (a) => 30 + Math.sin(a / 70) * 22, 4.5, 0.12, BURNT); banners(6560, 6700, 4, 46, CRIMSON);

  // ---- Landmarks ----------------------------------------------------------------------------------------------------
  put('pale_tree', TREE_SEAT.x, TREE_SEAT.y, TREE_SEAT.z, yawed(TREE_SEAT.yaw), 1, { force: true });
  put('ember_tower', TOWER_SEAT.x, TOWER_SEAT.y, TOWER_SEAT.z, yawed(TOWER_SEAT.yaw), 1, { force: true });

  // ---- Whispering Forest: jars frame the start, islands on stalks lead the eye down the valley ----------------------
  const jar = (model: string, along: number, right: number, turn: number, scale: number, lean = 0) => { if (set(model, along, right, turn, scale, 1.6, lean)) show(along, right, 34 * scale); };
  jar('jar_lying', 122, -70, 0.75, 1.15); jar('jar_standing', 172, 64, 0.4, 1.1, 0.12); jar('jar_standing', 800, -74, 2.2, 1, 0.24); jar('jar_lying', 1130, 72, -0.6, 1); jar('jar_lying', 7130, 76, 2.5, 1);
  for (const [along, right, scale] of [[400, -150, 1], [690, 235, 1.25], [980, -260, 1.1], [1190, 175, 0.85], [150, 330, 1.2], [6960, -230, 1.1], [1420, -170, 0.9]]) set('stalk_island', along, right, along, scale, 3);
  const ruin = (along: number, right: number, scale: number) => {
    if (!set('rotunda', along, right, 0.4, scale, 1.5)) return;
    show(along, right, 58 * scale);
    set('steps', along - 34 * scale, right - Math.sign(right) * 14, 1.2, scale, 1);
    for (let i = 0; i < 9; i++) { const a = i * 0.7 + 0.3, r = range(27, 48) * scale; set('column', along + Math.cos(a) * r, right + Math.sin(a) * r, a, range(0.7, 1.15), range(0.2, 2.5), range(0, 0.2)); }
    for (let i = 0; i < 6; i++) { const a = i * 1.1, r = range(34, 60) * scale; set('wall', along + Math.cos(a) * r, right + Math.sin(a) * r, a + 1.4, range(0.8, 1.2), 0.6, 0.05); }
  };
  ruin(520, 118, 1.35); ruin(1290, -98, 1); ruin(7240, 96, 1.1);
  for (let i = 0; i < 16; i++) set('wall', range(20, 1500), (roll() < 0.5 ? -1 : 1) * range(46, 95), roll() * 3, range(0.7, 1.3), 0.8, 0.06);

  // ---- Pillar Coast: walls of basalt close in, the great arch spans the route ---------------------------------------
  for (const [along, scale] of [[1868, 1], [2196, 1]]) {
    const b = beside(along, 0), ground = Math.min(map.height(b.x, b.z), b.y - 40);
    put('pillar_arch', b.x, Math.max(b.y - 47, ground - 4), b.z, yawed(b.yaw), scale);
  }
  for (let along = 1640; along < 2560; along += 19) for (const side of [-1, 1]) for (let row = 0; row < 3; row++) {
    const rise = smooth(1600, 1800, along) * smooth(2620, 2380, along), chance = noise2(along / 90, side * 5 + row, 401) + rise * 0.75 - row * 0.12;
    if (chance < 0.18) continue;
    const right = side * (64 + row * 27 + range(-5, 8)), b = beside(along, right), h = map.height(b.x, b.z); if (h < -20) continue;
    const wanted = b.y + 46 * rise * (0.55 + roll() * 0.8) + row * 8 - h, kind = wanted > 72 ? 'pillars_3' : wanted > 44 ? 'pillars_2' : 'pillars_1';
    const scale = Math.min(1.35, Math.max(0.7, wanted / catalog.entry(kind).size[1]));
    for (const push of [0, 9, 18, 30]) { const c = beside(along, right + side * push); if (onGround(kind, c.x, c.z, c.yaw + Math.PI / 2 + range(-0.5, 0.5), scale, 4)) break; }
  }
  for (let i = 0; i < 90; i++) { // stacks scattered along every cliffed shore
    const x = range(150, 1650), z = range(-1000, 300), h = map.height(x, z), coast = map.mask(x, z, 0);
    if (coast < 0.5 || h < -12 || h > 40 || noise2(x / 120, z / 120, 402) < 0.05) continue;
    onGround(pick('pillars', h < 4 ? 2 : 3), x, z, roll() * 6.28, range(0.55, 1.1), 5);
  }

  // ---- Drowned Shore: wreck on the left, stacks and serpent on the open side ----------------------------------------
  { const b = beside(3035, -78); put('ship', b.x, map.height(b.x, b.z) - 1.5, b.z, q.setFromAxisAngle(UP, b.yaw + 0.7).multiply(tilt.setFromAxisAngle(axis.set(0, 0, 1), 0.2)), 1.25); }
  for (let i = 0; i < 46; i++) { const along = range(2620, 3760), b = beside(along, -range(58, 210)), h = map.height(b.x, b.z); if (h > -6 && h < 32 && Math.abs(along - 3020) > 75) onGround(pick('pillars', roll() < 0.3 ? 2 : 1), b.x, b.z, roll() * 6.28, range(0.45, 0.95), 6, 0.05); }
  show(3035, -78, 50);
  for (const [along, right, scale] of [[2700, 120, 1.1], [2745, 165, 1.5], [2930, 210, 1], [3230, 120, 0.8], [3290, 260, 1.6], [3420, 175, 1.1], [3560, 230, 1.4], [3700, 120, 0.9], [3130, 420, 1.9], [2820, 520, 2]]) {
    const b = beside(along, right); put(pick('cliff', 3), b.x, Math.max(-16, map.height(b.x, b.z)) - 3, b.z, yawed(roll() * 6.28, 0.06), scale);
    for (let i = 0; i < 5; i++) { const c = beside(along + range(-60, 60), right + range(-50, 50)); put(pick('boulder', 4), c.x, range(-2.5, 0), c.z, tumbled(), range(1, 3)); }
  }

  for (let i = 0; i < 900; i++) { // broken rock along the tide line
    const x = range(-900, 1700), z = range(-1250, 0), h = map.height(x, z); if (h < -3 || h > 4 || noise2(x / 50, z / 50, 405) < -0.05) continue;
    put(pick('boulder', 4), x, h - 0.6, z, tumbled(), 0.3 + roll() ** 2.5 * 2);
  }

  // ---- Rock faces, boulders -----------------------------------------------------------------------------------------
  for (let i = 0; i < 9000; i++) {
    const x = range(-1500, 1700), z = range(-1400, 1500), s = map.slope(x, z, 7), h = map.height(x, z); if (h < 1) continue;
    if (s > 0.2 && roll() < 0.35) {
      const gx = map.height(x + 7, z) - map.height(x - 7, z), gz = map.height(x, z + 7) - map.height(x, z - 7), scale = range(0.45, 1.05);
      onGround(pick('cliff', 3), x, z, Math.atan2(-gx, -gz), scale, catalog.entry('cliff_1').size[1] * 0.42);
    } else if (s > 0.02 && noise2(x / 60, z / 60, 411) > 0.12 && !inClearing(x, z)) onGround(pick('boulder', 4), x, z, roll() * 6.28, range(0.25, 1.5) ** 1.6, 1.3, range(0, 0.5));
  }

  const faces: { x: number; z: number }[] = []; // sheer faces near the route get real rock in front of the height map
  for (let i = 0; i < 60000 && faces.length < 620; i++) {
    const x = range(-1500, 1650), z = range(-1300, 1450), s = map.slope(x, z, 8); if (s < 0.3 || map.height(x, z) < 6) continue;
    const near = gapTo(x, map.height(x, z), z); if (near > 165 || inClearing(x, z) || faces.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < 23 * 23)) continue;
    const gx = map.height(x + 8, z) - map.height(x - 8, z), gz = map.height(x, z + 8) - map.height(x, z - 8), scale = range(0.6, 1.15);
    if (onGround(pick('cliff', 3), x, z, Math.atan2(-gx, -gz) + range(-0.3, 0.3), scale, 14, 0.06)) faces.push({ x, z });
  }

  // ---- Burnt highland: rows of scorched basalt, dead woods and black boulders fill the slopes around the tower ----------
  for (let i = 0; i < 5200; i++) {
    const x = range(-1450, -420), z = range(120, 1250), h = map.height(x, z), ember = map.mask(x, z, 2); if (ember < 0.4 || h < 8 || inClearing(x, z) || Math.hypot(x - TOWER_SEAT.x, z - TOWER_SEAT.z) < 92) continue;
    const ridge = noise2(x / 95, z / 60, 415), s = map.slope(x, z, 6), glowing = range(0.8, 1.15);
    if (ridge > 0.34 && roll() < 0.045) onGround(pick('pillars', 2), x, z, roll() * 6.28, range(0.22, 0.62), 5, 0.12, { tint: [0.95 * glowing, 0.72 * glowing, 0.55 * glowing] });
    else if (ridge < -0.12 && s < 0.2 && noise2(x / 38, z / 38, 416) > 0.0) onGround('deadtree', x, z, roll() * 6.28, range(0.5, 1.25), 0.3, range(0, 0.16), { tint: [0.26, 0.225, 0.2] });
    else if (s < 0.16 && roll() < 0.07) onGround(pick('boulder', 4), x, z, roll() * 6.28, range(0.3, 1.8), 1.3, 0.3, { tint: [0.62, 0.5, 0.42] });
  }

  // ---- Trees and plants ---------------------------------------------------------------------------------------------
  // The wood is made of stands: one kind leads in each, others are mixed in, and glades open between them. Old giants stand apart with open ground below.
  const grove = (x: number, z: number) => fbm(x / 210, z / 210, 3, 431), glade = (x: number, z: number) => smooth(0.24, 0.42, noise2(x / 52, z / 52, 435) + noise2(x / 19, z / 19, 436) * 0.25);
  type Tint = [number, number, number];
  /** Light and hue of a tree: its stand sets the tone, chance the rest. */
  const leafTint = (x: number, z: number, low: number, high: number): Tint => {
    const shade = range(low, high) * (1 + noise2(x / 120, z / 120, 440) * 0.28), warm = noise2(x / 150, z / 150, 441) * 0.30 + range(-0.13, 0.15);
    return [shade * (1 + warm), shade * (1 + warm * 0.25), shade * (1 - warm * 0.9)];
  };
  const giants: { x: number; z: number; r: number }[] = [];
  for (let i = 0; i < 5200 && giants.length < 170; i++) {
    const x = range(-1500, 1650), z = range(-1100, 1500), h = map.height(x, z); if (h < 5 || h > 260 || map.slope(x, z, 5) > 0.13 || inClearing(x, z)) continue;
    const forest = 1 - map.mask(x, z, 0) * 0.9 - map.mask(x, z, 1) * 0.6 - map.mask(x, z, 2) * 0.95, route = gapTo(x, h + 14, z);
    if (roll() > forest || route < 58 || grove(x, z) < (route < 120 ? 0.0 : -0.12) || giants.some((g) => (g.x - x) ** 2 + (g.z - z) ** 2 < 58 * 58)) continue;
    const scale = range(0.75, 1.25); if (onGround('oldtree', x, z, roll() * 6.28, scale, 0.5, 0.03, { tint: leafTint(x, z, 0.8, 1.15) })) giants.push({ x, z, r: 14 * scale });
  }
  const shade = new Set<number>(), spotOf = (x: number, z: number) => Math.floor(x / 4) * 4096 + Math.floor(z / 4); // cells under the giants
  for (const g of giants) for (let a = -g.r; a <= g.r; a += 4) for (let b = -g.r; b <= g.r; b += 4) if (a * a + b * b < g.r * g.r) shade.add(spotOf(g.x + a, g.z + b));
  const underGiant = (x: number, z: number) => shade.has(spotOf(x, z));
  const spacing = 7.6;
  for (let z = -1500; z < 1700; z += spacing) for (let x = -1500; x < 1700; x += spacing) {
    const px = x + range(-0.48, 0.48) * spacing, pz = z + range(-0.48, 0.48) * spacing, h = map.height(px, pz); if (h < 3.2 || h > 330) continue;
    const s = map.slope(px, pz, 4); if (s > 0.26) continue;
    const coast = map.mask(px, pz, 0), tree = map.mask(px, pz, 1), ember = map.mask(px, pz, 2), red = map.mask(px, pz, 3);
    if (inClearing(px, pz)) continue;
    const forest = clamp01(1 - coast * 0.86 - tree * 0.72 - ember * 0.9);
    const wood = grove(px, pz), route = gapTo(px, h + 14, pz), open = glade(px, pz);
    const line = smooth(130, 60, route) * 0.22 - smooth(84, 46, route + noise2(px / 75, pz / 75, 433) * 26) * 0.55; // ragged edge of the meadow, wood gathering behind it
    const dense = smooth(0.0, 0.2, wood + line + forest * 0.3 - 0.26) * (0.25 + 0.75 * forest);
    if (roll() > dense) { // the hem of a wood: bushes and young trees
      if (dense > 0.02 && roll() < 0.3) onGround('thicket', px, pz, roll() * 6.28, range(0.4, 1.05), 0.2, 0.06, { tint: leafTint(px, pz, 0.8, 1.3) });
      continue;
    }
    if (underGiant(px, pz)) { if (roll() < 0.10) onGround(roll() < 0.7 ? 'log' : 'stump', px, pz, roll() * 6.28, range(0.8, 1.3), 0.12); continue; }
    if (open > 0.5) {
      const what = roll();
      if (what < 0.05) onGround('log', px, pz, roll() * 6.28, range(0.8, 1.6), 0.12); else if (what < 0.08) onGround('stump', px, pz, roll() * 6.28, range(0.8, 1.4), 0.1);
      else if (what < 0.12) onGround('thicket', px, pz, roll() * 6.28, range(0.4, 0.9), 0.2, 0.06, { tint: leafTint(px, pz, 0.8, 1.3) });
      continue;
    }
    // what grows here: height, wetness and the noise of the stand decide
    const stand = noise2(px / 135, pz / 135, 437), kind = noise2(px / 108, pz / 108, 438), chance = roll(), wet = smooth(17, 6, h) * (1 - coast * 0.5), high = smooth(95, 170, h) + coast * 0.55 + tree * 0.25;
    let name = pick('roundtree', 3), scale = 0.55 + roll() ** 0.8 * 0.85, tint = leafTint(px, pz, 0.78, 1.35);
    if (ember > 0.45) name = chance < 0.6 ? 'deadtree' : 'pine';
    else if (red > 0.5 && roll() < red * 0.8) { name = 'roundtree_red'; const t = range(0.7, 1.35); tint = [t * 1.05, t * range(0.8, 1.7), t]; }
    else if (wet > 0.3 && kind > -0.05 && chance < 0.72) name = 'weeptree';
    else if (high * 0.8 + stand > 0.42 && chance < 0.78) name = chance < 0.55 ? 'pine' : 'spiretree';
    else if (stand < -0.27 && chance < 0.8) { name = 'goldtree'; const t = range(0.62, 1.05); tint = [t * range(0.72, 1), t, t * range(0.9, 1.5)]; }
    else if (kind > 0.34 && chance < 0.6) name = 'spiretree';
    else if (chance > 0.985) name = 'deadtree'; else if (chance > 0.95) name = 'goldtree'; else if (chance > 0.92) name = 'pine';
    if (name === 'pine') scale = range(0.62, 1.08); else if (name === 'goldtree') scale = range(0.6, 1.1); else if (name === 'deadtree') { scale = range(0.6, 1.15); tint = ember > 0.45 ? [0.34, 0.31, 0.3] : [0.75, 0.72, 0.68]; }
    onGround(name, px, pz, roll() * 6.28, scale * (1 + wood * 0.4), 0.35, range(0, 0.07), { tint });
    if (dense < 0.75 && roll() < 0.22) onGround('thicket', px + range(-6, 6), pz + range(-6, 6), roll() * 6.28, range(0.4, 0.95), 0.2, 0.06, { tint: leafTint(px, pz, 0.8, 1.3) });
  }
  for (let i = 0; i < 18000; i++) {
    const x = range(-1300, 1500), z = range(-1200, 1300), h = map.height(x, z); if (h < 2.5 || map.slope(x, z) > 0.3) continue;
    if (noise2(x / 45, z / 45, 451) + noise2(x / 14, z / 14, 452) * 0.4 < 0.2) continue;
    const shade = range(0.7, 1.15); onGround('shrub', x, z, roll() * 6.28, range(0.5, 1.7), 0.08, 0.1, { tint: [shade, shade, shade] });
  }
  const kelp = (along: number, right: number, count: number, spread: number) => { for (let i = 0; i < count * 0.55; i++) { const a = roll() * 6.28, r = Math.sqrt(roll()) * spread * 1.5; set('kelp', along + Math.cos(a) * r, right + Math.sin(a) * r, roll() * 6.28, 1 + roll() ** 1.3 * 2, 0.2, 0.06); } };
  for (const [a, r, n, s] of [[150, 52, 16, 13], [205, 74, 22, 18], [110, -52, 9, 11], [330, 58, 16, 16], [470, -58, 18, 17], [600, 60, 14, 15], [760, -54, 20, 18], [900, 58, 20, 20], [1060, -60, 18, 16], [1240, 56, 16, 16], [1400, -60, 14, 16], [7060, -58, 16, 18], [7330, 56, 16, 16], [7390, -60, 12, 14], [2840, -90, 12, 14], [3330, -100, 14, 16]]) kelp(a, r, n, s);

  // ---- The Pale Tree: spires and rock around the basin --------------------------------------------------------------
  for (let i = 0; i < 26; i++) { const a = (i / 26) * 6.283 + range(-0.1, 0.1), r = range(70, 130), x = TREE_SEAT.x + Math.cos(a) * r, z = TREE_SEAT.z + Math.sin(a) * r; onGround(pick('boulder', 4), x, z, roll() * 6, range(1.4, 3.6), 2, 0.3); onGround('spiretree', x + range(-18, 18), z + range(-18, 18), roll() * 6, range(0.8, 1.4), 0.3, 0.05); }

  // ---- Floating stones ----------------------------------------------------------------------------------------------
  // Sizes follow a power law, like real rubble: swarms of crumbs around few great blocks. Every swarm has its own mix of shapes.
  const stone = (x: number, y: number, z: number, scale: number, kind = 0) => {
    if (y <= map.height(x, z) + 6 * scale + 3 || y <= 4) return;
    const chance = roll(), name = kind === 1 && chance < 0.6 ? 'stone_8' : kind === 2 && chance < 0.55 ? 'stone_6' : kind === 3 && chance < 0.5 ? 'stone_5' : chance < 0.16 ? 'stone_7' : chance < 0.24 ? 'stone_5' : chance < 0.34 ? 'stone_6' : pick('stone', 4), shade = range(0.72, 1.2), warm = range(-0.07, 0.09);
    put(name, x, y, z, tumbled(), scale, { drift: name === 'stone_5' ? DRIFT.stone : DRIFT.tumble, tint: [shade * (1 + warm), shade, shade * (1 - warm)] });
  };
  const size = (big: number) => 0.28 + 0.5 * roll() + roll() ** 5.5 * big * 1.5;
  const swarm = (x: number, y: number, z: number, r: number, count: number, big: number, kind: number, flat = 0.5) => { // one block and what broke off it
    stone(x, y, z, big, kind);
    for (let i = 0; i < count; i++) { const a = roll() * 6.283, d = big * 0.8 + r * roll() ** 1.6; stone(x + Math.cos(a) * d, y + (roll() - 0.5) * r * flat * 1.6, z + Math.sin(a) * d, (0.16 + 0.34 * roll() ** 2.5) * (0.5 + big * 0.34), kind); }
  };
  const stream = (x: number, y0: number, y1: number, z: number, r: number, count: number, big: number, kind = 0) => { for (let i = 0; i < count; i++) { const a = roll() * 6.283 + i * 0.05, t = roll(), d = r * Math.sqrt(roll()) * (0.35 + 0.65 * Math.abs(Math.sin(t * 9 + r))); stone(x + Math.cos(a) * d * (1 + t), mix(y0, y1, t), z + Math.sin(a) * d * (1 + t), size(big), kind); } };
  for (const [along, right, kind] of [[520, 118, 1], [545, 150, 1], [500, 160, 0], [1290, -98, 1], [7240, 96, 1], [400, -150, 0], [690, 235, 3], [980, -260, 0], [640, 92, 1], [1195, 66, 1]]) { const b = beside(along, right), h = map.height(b.x, b.z); stream(b.x, h + 34, h + 260, b.z, 26, 110, 5, kind); }
  for (let i = 0; i < 300; i++) { // swarms that follow the route high on both sides, with empty sky between them
    const along = roll() * course.length, side = roll() < 0.5 ? -1 : 1, belt = noise2(along / 260, side * 9, 461); if (belt < -0.1 && roll() < 0.7) continue;
    const b = beside(along, side * (62 + Math.abs(belt) * 120 + roll() ** 2 * 190)), big = 0.9 + roll() ** 2.6 * 8;
    swarm(b.x, b.y + 28 + belt * 60 + range(-22, 100), b.z, 9 + big * 3.4, Math.round(range(3, 11)), big, Math.floor(roll() * 6));
  }
  for (let ring = 0; ring < 6; ring++) for (let i = 0; i < 300; i++) { // rings around the tower
    const a = roll() * 6.283, r = 98 + ring * 27 + range(-9, 9), y = TOWER_SEAT.y + 84 + ring * 34 + Math.sin(a * 2 + ring) * 24 + range(-7, 7);
    stone(TOWER_SEAT.x + Math.cos(a) * r, y, TOWER_SEAT.z + Math.sin(a) * r, size(4.5), 3);
  }
  for (let i = 0; i < 110; i++) { const a = roll() * 6.283, r = range(80, 330), big = 0.9 + roll() ** 2.4 * 8.5; swarm(TREE_SEAT.x + Math.cos(a) * r, range(90, 420), TREE_SEAT.z + Math.sin(a) * r, 10 + big * 3, Math.round(range(3, 9)), big, i % 5); }

  // ---- Dark slabs in the sky ----------------------------------------------------------------------------------------
  const slab = (x: number, y: number, z: number, scale: number, yaw: number, lean: number, dark = false) => put(pick('shard', 3), x, y, z, yawed(yaw, lean), scale, { drift: DRIFT.stone, tint: dark ? [0.42, 0.40, 0.42] : [0.86, 0.88, 0.9] });
  for (let i = 0; i < 34; i++) { const a = (i / 34) * 6.283 + range(-0.08, 0.08), r = [150, 205, 390, 470][i % 4] * range(0.92, 1.08), y = TOWER_SEAT.y + [150, 215, 225, 310][i % 4] + range(-26, 36); slab(TOWER_SEAT.x + Math.cos(a) * r, y, TOWER_SEAT.z + Math.sin(a) * r, range(0.2, 0.62) * (r > 300 ? 1.25 : 0.8), -a + 1.571 + range(-0.3, 0.3), range(0.15, 0.6), true); }
  for (let i = 0; i < 38; i++) { const b = beside(roll() * course.length, range(-1000, 1000)), scale = 0.35 + roll() ** 1.8 * 1.9; slab(b.x, b.y + range(230, 520) + scale * 120, b.z, scale, roll() * 6.283, range(0, 0.22)); }
  for (let i = 0; i < 9; i++) { const a = range(0, 6.283), r = range(170, 380); slab(TREE_SEAT.x + Math.cos(a) * r, range(330, 520), TREE_SEAT.z + Math.sin(a) * r, range(0.25, 0.6), roll() * 6.28, range(0.1, 0.4)); }

  // ---- Lanterns drifting over the coast -----------------------------------------------------------------------------
  for (let i = 0; i < 620; i++) {
    const along = 1620 + roll() ** 1.15 * 1750, side = noise2(along / 170, 3, 471) > 0 ? 1 : -1, sweep = Math.sin(along / 130) * 26;
    const b = beside(along, side * (roll() < 0.3 ? -1 : 1) * range(20, 92)); const y = b.y + sweep + range(6, 74);
    if (y > map.height(b.x, b.z) + 6) put(pick('lantern', 2), b.x, y, b.z, tumbled(), 1.3 + roll() ** 1.8 * 3, { drift: DRIFT.lantern });
  }

  // ---- Sand pouring over the cliffs near the tree -------------------------------------------------------------------
  const falls: SandFall[] = [];
  const candidates: (SandFall & { score: number })[] = [];
  for (let i = 0; i < 24000; i++) {
    const x = range(-1180, -420), z = range(-900, 160), h = map.height(x, z); if (h < 70) continue;
    const gx = map.height(x + 6, z) - map.height(x - 6, z), gz = map.height(x, z + 6) - map.height(x, z - 6), l = Math.hypot(gx, gz) || 1, dx = -gx / l, dz = -gz / l;
    const foot = map.height(x + dx * 26, z + dz * 26), drop = h - foot, back = map.height(x - dx * 9, z - dz * 9) - h; if (drop < 24 || back > 6) continue;
    const near = gapTo(x, h, z); if (near < 60 || near > 330) continue;
    candidates.push({ x: x + dx * 3, y: h + 0.6, z: z + dz * 3, foot, width: range(8, 20), yaw: Math.atan2(dx, dz), score: drop - near * 0.12 });
  }
  const water: (SandFall & { score: number })[] = [];
  for (let i = 0; i < 30000; i++) { // streams that leap over the cliffs of the coast and of the inner valley
    const x = range(-560, 1500), z = range(-1080, 60), h = map.height(x, z); if (h < 14 || h > 130) continue;
    const near = gapTo(x, h, z); if (near < 46 || near >= 200) continue;
    const gx = map.height(x + 6, z) - map.height(x - 6, z), gz = map.height(x, z + 6) - map.height(x, z - 6), l = Math.hypot(gx, gz) || 1, dx = -gx / l, dz = -gz / l;
    const foot = map.height(x + dx * 20, z + dz * 20), drop = h - foot, back = map.height(x - dx * 9, z - dz * 9) - h; if (drop < 24 || back > 5) continue;
    water.push({ x: x + dx * 2.5, y: h + 0.4, z: z + dz * 2.5, foot: Math.max(foot, 0), width: range(4, 9), yaw: Math.atan2(dx, dz), water: true, score: drop - near * 0.1 + (foot < 1 ? 6 : 0) });
  }
  water.sort((a, b) => b.score - a.score);
  for (const c of water) { const { score: _, ...fall } = c; if (falls.length >= 14) break; if (falls.every((f) => Math.hypot(f.x - c.x, f.z - c.z) > 90)) falls.push(fall); }
  const wet = falls.length;
  candidates.sort((a, b) => b.score - a.score);
  for (const c of candidates) { if (falls.length >= 26 + wet) break; if (falls.every((f) => Math.hypot(f.x - c.x, f.z - c.z) > 24)) falls.push({ x: c.x, y: c.y, z: c.z, foot: c.foot, width: c.width, yaw: c.yaw }); }

  for (let i = 0; i < 16; i++) { // and trickling from the sky around the crown
    const a = i * 0.39 + range(-0.12, 0.12), r = range(95, 260), x = TREE_SEAT.x + Math.cos(a) * r, z = TREE_SEAT.z + Math.sin(a) * r, y = range(250, 400), foot = Math.max(map.height(x, z), y - range(130, 230));
    if (gapTo(x, y, z) > 55 && gapTo(x, (y + foot) / 2, z) > 55 && gapTo(x, foot, z) > 55) falls.push({ x, y, z, foot, width: range(2.5, 6), yaw: roll() * 6.283 });
  }

  // ---- Serpent: a loop beside the wreck, so every rider meets it; the far side lies under water -----------------------------------------
  const serpent = [[2895, 118, 34], [3010, 84, 50], [3120, 74, 34], [3220, 88, 52], [3290, 135, 60], [3300, 200, 24], [3225, 250, -16], [3100, 262, -24], [2980, 238, -20], [2895, 180, 8]]
    .map(([along, right, y]) => { const b = beside(along, right); return new Vector3(b.x, y, b.z); });

  return { placements, falls, serpent, trails, lamps };
}

/** Distance from any point to the route, exact below 170 m. */
export function routeGap(course: Course): (x: number, y: number, z: number) => number {
  const cell = 56, reach = 3, grid = new Map<number, number[]>(), key = (a: number, b: number) => (a + 500) * 1000 + b + 500;
  course.dots.forEach((d, i) => { for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) { const k = key(Math.floor(d.x / cell) + a, Math.floor(d.z / cell) + b), list = grid.get(k); if (list) list.push(i); else grid.set(k, [i]); } });
  return (x, y, z) => {
    const list = grid.get(key(Math.floor(x / cell), Math.floor(z / cell))); if (!list) return 200;
    let best = 40000; for (const i of list) { const d = course.dots[i], dx = d.x - x, dy = d.y - y, dz = d.z - z; best = Math.min(best, dx * dx + dy * dy + dz * dz); }
    return Math.max(0, Math.sqrt(best) - 0.1);
  };
}
