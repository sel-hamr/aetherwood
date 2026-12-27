import { Matrix4, Vector3 } from 'three';
import { roll, seed, type Arcs, type Spark } from './arcs';

/** Where lightning takes hold of rider and glider, in the space of the model: wing tips, wings, nose, tail, hands, elbows, hood, back, knees. */
const HOLDS = [
  [-2.25, -0.1, 0.45], [2.25, -0.1, 0.45], [-1.5, 0.18, 0.1], [1.5, 0.18, 0.1], [-0.8, 0.2, -0.1], [0.8, 0.2, -0.1], [0, 0.1, -1.1], [0, 0, 0.75],
  [-0.95, 1.3, -0.1], [0.95, 1.3, -0.1], [-0.55, 1.35, 0.05], [0.55, 1.35, 0.05], [0, 1.95, 0], [0, 1.3, 0.25], [-0.5, 0.7, 0], [0.5, 0.7, 0],
].map((p) => new Vector3(...p));
/** The first ones belong to the glider. In front of the chase camera arcs keep to them and leave the figure clear. */
const GLIDER = 8;
const CENTRE = new Vector3(0, 0.9, 0);

const a = new Vector3(), b = new Vector3(), out = new Vector3();

/** Arcs that run over a rider and leap off. Each slot forms a new arc many times per second; between two forms the arc stays and fades. */
export function crackle(arcs: Arcs, frame: Matrix4, clock: number, id: number, body: number, loose: number, reach: number, chased: boolean, skin: Spark, leap: Spark, power: number): void {
  for (let k = 0; k < body + loose; k++) {
    seed(id * 131 + k * 17); const rate = 11 + roll() * 11, beat = clock * rate + roll() * 9, turn = Math.floor(beat), age = beat - turn;
    seed(id * 7919 + k * 104729 + turn * 31);
    const strength = power * (0.45 + 0.75 * roll()) * (1 - age * age * 0.75);
    if (roll() < 0.16) continue;
    const from = HOLDS[Math.floor(roll() * (chased ? GLIDER : HOLDS.length))];
    out.subVectors(from, CENTRE).normalize();
    if (k < body) {
      const to = HOLDS[Math.floor(roll() * (chased && roll() < 0.7 ? GLIDER : HOLDS.length))];
      if (to === from) continue;
      b.copy(to).applyMatrix4(frame);
      const bow = 0.25 + roll() * 0.5;
      out.addVectors(from, to).multiplyScalar(0.5).sub(CENTRE).transformDirection(frame).multiplyScalar(bow);
      a.copy(from).applyMatrix4(frame);
      arcs.bolt(a, b, skin, false, out, strength);
    } else {
      // Off the body, and swept back by the speed.
      b.copy(from).addScaledVector(out, reach * (0.3 + 0.7 * roll())); b.z += reach * roll() * 1.1; b.y += (roll() - 0.6) * reach * 0.5; b.x += (roll() - 0.5) * reach * 0.5;
      a.copy(from).applyMatrix4(frame); b.applyMatrix4(frame);
      arcs.bolt(a, b, leap, true, null, strength);
    }
  }
}
