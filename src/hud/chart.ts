import type { AbilityKind, Game, Race } from '../shared/types';
import { ABILITIES } from '../shared/abilities';
import { make } from './dom';

const TONE = Object.fromEntries(ABILITIES.map((a) => [a.kind, a.colour])) as Record<AbilityKind, string>;

/** Course map. The route is drawn once; only the orbs and riders are redrawn, a few times per second. */
export class Chart {
  readonly el = make('canvas', 'chart');
  private readonly ink = this.el.getContext('2d')!;
  private readonly route = document.createElement('canvas');
  private readonly left: number;
  private readonly top: number;
  private readonly span: number;
  private size = 0;

  constructor(private readonly game: Game) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const d of game.course.dots) { x0 = Math.min(x0, d.x); x1 = Math.max(x1, d.x); z0 = Math.min(z0, d.z); z1 = Math.max(z1, d.z); }
    this.span = Math.max(x1 - x0, z1 - z0) * 1.14;
    this.left = (x0 + x1 - this.span) / 2;
    this.top = (z0 + z1 - this.span) / 2;
  }

  private x(v: number): number { return ((v - this.left) / this.span) * this.size; }
  private y(v: number): number { return ((v - this.top) / this.span) * this.size; }

  resize(): void {
    this.size = Math.round(this.el.clientWidth * Math.min(2, devicePixelRatio)) || 300;
    this.el.width = this.el.height = this.route.width = this.route.height = this.size;
    const c = this.route.getContext('2d')!, { dots, regions, length } = this.game.course, unit = this.size / 240;
    const line = (width: number, colour: string) => {
      c.beginPath();
      for (let i = 0; i < dots.length; i += 3) c.lineTo(this.x(dots[i].x), this.y(dots[i].z));
      c.closePath(); c.lineWidth = width * unit; c.strokeStyle = colour; c.lineJoin = 'round'; c.stroke();
    };
    line(10, 'rgb(12 21 18 / .28)'); line(6, 'rgb(12 21 18 / .5)'); line(2.8, '#f4ecd8');
    const across = (along: number, reach: number, width: number, colour: string) => {
      const f = this.game.course.frame(along), x = this.x(f.position.x), y = this.y(f.position.z), l = Math.hypot(f.right.x, f.right.z);
      const dx = (f.right.x / l) * reach * unit, dy = (f.right.z / l) * reach * unit;
      c.beginPath(); c.moveTo(x - dx, y - dy); c.lineTo(x + dx, y + dy); c.lineWidth = width * unit; c.strokeStyle = colour; c.stroke();
    };
    for (const r of regions) if (r.start > 0 && r.start < length) across(r.start, 4, 1.4, '#f4ecd8');
    across(0, 8, 5, 'rgb(12 21 18 / .6)'); across(0, 7, 2.6, '#e2b765');
  }

  paint(race: Race): void {
    const c = this.ink, unit = this.size / 240;
    c.clearRect(0, 0, this.size, this.size);
    c.drawImage(this.route, 0, 0);
    c.lineWidth = 1.6 * unit;
    c.strokeStyle = '#0c1512';
    for (let i = 0; i < race.orbs.length; i++) {
      const o = race.orbs[i];
      if (o.away > 0) continue;
      const x = this.x(o.at.x), y = this.y(o.at.z), r = 4.6 * unit;
      c.beginPath(); c.moveTo(x, y - r * 1.25); c.lineTo(x + r, y); c.lineTo(x, y + r * 1.25); c.lineTo(x - r, y); c.closePath();
      c.fillStyle = TONE[o.kind]; c.stroke(); c.fill();
    }
    for (let i = race.racers.length - 1; i >= 0; i--) {
      const r = race.racers[i];
      if (r.human) continue;
      c.beginPath(); c.arc(this.x(r.position.x), this.y(r.position.z), 4.4 * unit, 0, 7);
      c.fillStyle = r.outfit.glow; c.stroke(); c.fill();
    }
    const p = race.player;
    if (!p) return;
    c.save();
    c.translate(this.x(p.position.x), this.y(p.position.z));
    c.rotate(Math.atan2(p.velocity.x, -p.velocity.z));
    c.scale(unit * 1.2, unit * 1.2);
    c.beginPath(); c.moveTo(0, -11); c.quadraticCurveTo(3, -1, 8, 7); c.quadraticCurveTo(0, 2, -8, 7); c.quadraticCurveTo(-3, -1, 0, -11);
    c.lineWidth = 3; c.stroke(); c.fillStyle = '#fff'; c.fill();
    c.restore();
  }
}
