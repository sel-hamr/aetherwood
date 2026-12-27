import { Euler, Quaternion, Vector3 } from 'three';
import type { Game, HudActions } from '../shared/types';
import { device } from './controls';
import { clamp, make } from './dom';

const SIZES = [
  { name: 'Full HD', width: 1920, height: 1080 },
  { name: '4K', width: 3840, height: 2160 },
  { name: '8K', width: 7680, height: 4320 },
];
const MOVE: Record<string, [number, number, number]> = {
  KeyW: [0, 0, -1], KeyS: [0, 0, 1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0],
};
const LOOK: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const REACH = 160;
const HELP = {
  keys: 'Drag or arrow keys to look, WASD to move, Q and E for height, Z and C to tilt, wheel to zoom, H to hide this bar',
  pad: 'Right stick to look, left stick to move, triggers for height, bumpers to zoom, X for the size, A to save, B to leave',
};

/** Free camera over the frozen world, and stills up to 7680 x 4320. */
export class Photo {
  readonly el = make('section', 'photo');
  private readonly keys = new Set<string>();
  private readonly home = new Vector3();
  private readonly homeTurn = new Quaternion();
  private homeFov = 65;
  private readonly angles = new Euler(0, 0, 0, 'YXZ');
  private readonly step = new Vector3();
  private readonly sizes: HTMLButtonElement[];
  private readonly status = make('p', 'photo-status');
  private readonly help = make('p', 'photo-help');
  private readonly save: HTMLButtonElement;
  private size = 2;
  private busy = false;
  private padHeld = false;
  private padHelp: boolean | null = null;
  private last = 0;

  constructor(private readonly game: Game, private readonly actions: HudActions, private readonly leave: () => void) {
    this.el.hidden = true;
    this.sizes = SIZES.map((s, i) => { const b = make('button', 'size', `${s.name}  ${s.width} × ${s.height}`); b.onclick = () => this.pick(i); return b; });
    this.save = make('button', 'go main', make('span', '', 'Save still'));
    this.save.onclick = () => void this.shoot();
    const back = make('button', 'go', make('span', '', 'Back'));
    back.onclick = leave;
    this.el.append(make('div', 'photo-bar', make('div', 'photo-text', this.help, this.status), make('div', 'sizes', ...this.sizes), this.save, back));
    const surface = make('div', 'photo-surface');
    surface.onpointerdown = (e) => surface.setPointerCapture(e.pointerId);
    surface.onpointermove = (e) => { if (surface.hasPointerCapture(e.pointerId)) this.look(-e.movementX, -e.movementY, game.camera.fov / 65 * 0.0032); };
    surface.addEventListener('wheel', (e) => this.zoom(Math.sign(e.deltaY) * 3), { passive: true });
    this.el.prepend(surface);
    this.pick(2);
  }

  private pick(i: number): void { this.size = i; this.sizes.forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-pressed', String(k === i)); }); }

  open(): void {
    const { camera } = this.game;
    this.home.copy(camera.position); this.homeTurn.copy(camera.quaternion); this.homeFov = camera.fov;
    this.angles.setFromQuaternion(camera.quaternion);
    this.keys.clear(); this.status.textContent = ''; this.el.hidden = false; this.el.classList.remove('bare');
    this.last = performance.now();
    // The press that opened photo mode must not take a still as well.
    this.padHeld = true;
    this.save.focus({ preventScroll: true });
  }

  close(): void {
    const { camera } = this.game;
    this.el.hidden = true;
    camera.position.copy(this.home); camera.quaternion.copy(this.homeTurn);
    camera.fov = this.homeFov; camera.updateProjectionMatrix();
  }

  private look(x: number, y: number, amount: number): void {
    this.angles.y += x * amount;
    this.angles.x = clamp(this.angles.x + y * amount, -1.5, 1.5);
  }

  private zoom(by: number): void {
    const { camera } = this.game;
    camera.fov = clamp(camera.fov + by, 14, 95);
    camera.updateProjectionMatrix();
  }

  /** Returns true when the key belongs to photo mode. */
  key(code: string, down: boolean): boolean {
    if (code in MOVE || code in LOOK || code === 'KeyZ' || code === 'KeyC' || code.startsWith('Shift')) {
      if (down) this.keys.add(code); else this.keys.delete(code);
      return true;
    }
    if (!down) return false;
    if (code === 'Escape') this.leave();
    else if (code === 'KeyH') this.el.classList.toggle('bare');
    else if (/^Digit[123]$/.test(code)) this.pick(Number(code.slice(5)) - 1);
    else if (code === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) void this.shoot();
    else return false;
    return true;
  }

  private async shoot(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const s = SIZES[this.size];
    this.status.textContent = `Developing ${s.width} × ${s.height}. This can take a few seconds.`;
    // Let the message reach the screen before the long render.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
    try {
      await this.actions.saveStill(s.width, s.height);
      this.status.textContent = `Saved a still of ${s.width} × ${s.height} to your downloads.`;
    } catch (error) {
      console.error(error);
      this.status.textContent = `The ${s.name} still could not be made. Close other programs that use the graphics card, or pick a smaller size.`;
    }
    this.busy = false;
  }

  update(now: number, pad: Gamepad | null): void {
    const dt = Math.min(0.1, (now - this.last) / 1000), { camera } = this.game;
    this.last = now;
    if (this.padHelp !== device.pad) { this.padHelp = device.pad; this.help.textContent = HELP[device.pad ? 'pad' : 'keys']; }
    if (this.busy) return;
    this.step.set(0, 0, 0);
    for (const k of this.keys) {
      const m = MOVE[k], l = LOOK[k];
      if (m) this.step.set(this.step.x + m[0], this.step.y + m[1], this.step.z + m[2]);
      if (l) this.look(l[0], l[1], dt * 0.9 * (camera.fov / 65));
    }
    if (this.keys.has('KeyZ')) this.angles.z += dt * 0.5;
    if (this.keys.has('KeyC')) this.angles.z -= dt * 0.5;
    if (pad) {
      const dead = (v = 0) => (Math.abs(v) < 0.14 ? 0 : v), value = (i: number) => pad.buttons[i]?.value ?? 0;
      this.step.x += dead(pad.axes[0]); this.step.z += dead(pad.axes[1]); this.step.y += value(7) - value(6);
      this.look(-dead(pad.axes[2]), -dead(pad.axes[3]), dt * 1.5 * (camera.fov / 65));
      if (value(4)) this.zoom(-dt * 30);
      if (value(5)) this.zoom(dt * 30);
      const held = value(0) > 0 || value(2) > 0;
      if (held && !this.padHeld) { if (value(2)) this.pick((this.size + 1) % SIZES.length); else void this.shoot(); }
      this.padHeld = held;
    }
    camera.quaternion.setFromEuler(this.angles);
    const height = this.step.y, pace = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 60 : 14) * dt;
    this.step.y = 0;
    this.step.applyQuaternion(camera.quaternion);
    this.step.y += height;
    camera.position.addScaledVector(this.step, pace);
    const away = camera.position.distanceTo(this.home);
    if (away > REACH) camera.position.lerpVectors(this.home, camera.position, REACH / away);
    camera.position.y = Math.max(1.5, camera.position.y);
  }
}
