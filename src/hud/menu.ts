import { ABILITIES } from '../shared/abilities';
import { legend } from './controls';
import { clamp, draw, make } from './dom';
import { QUILL } from './ornament';

export type Step = 'up' | 'down' | 'left' | 'right' | 'press' | 'back' | 'previous' | 'next';

interface Row {
  el: HTMLElement;
  press?: () => void;
  shift?: (by: -1 | 1) => void;
  /** Rows that share a line lie side by side: left and right move between them, up and down leave the line. */
  line: number;
}
interface Choice {
  label: string; className?: string; options: Node[]; value: number; note?: HTMLElement; aside?: HTMLElement;
  show?: (value: number) => string; change: (value: number) => void;
}
interface Level { label: string; value: number; low?: number; high?: number; change: (value: number) => void }

/** One page of the interface: rows that work the same with keys, mouse and gamepad. */
export class Page {
  readonly el: HTMLElement;
  readonly body = make('div', 'body');
  /** Where new rows go. Point it at another element to build columns, groups and tabs. */
  into: HTMLElement = this.body;
  /** Called when the page opens (true) and closes (false). */
  onShow?: (open: boolean) => void;
  private readonly rows: Row[] = [];
  private current = 0;
  private lines = 0;
  private grouped = false;
  private turnTab?: (by: -1 | 1) => void;

  constructor(className: string, title: string, private readonly onBack?: () => void) {
    this.el = make('section', `page ${className}`);
    this.el.hidden = true;
    const sheet = make('div', 'sheet');
    if (title) sheet.append(make('h2', '', title), draw('0 0 620 48', QUILL, 'quill'));
    sheet.append(this.body);
    this.el.append(sheet, make('div', 'legend'));
    // A click beside the rows must not take the focus away from the keyboard.
    this.el.addEventListener('mousedown', (e) => { if (!(e.target as Element).closest('button, .row')) e.preventDefault(); });
  }

  /** Rows added inside build() share one line. */
  private line(build: () => void): void { this.grouped = true; build(); this.grouped = false; this.lines++; }

  private add(row: Omit<Row, 'line'>, hover = true): void {
    this.rows.push({ ...row, line: this.lines });
    if (!this.grouped) this.lines++;
    // One highlight for all devices: the mouse moves the same focus as the keys.
    if (hover) row.el.addEventListener('pointermove', () => { if (document.activeElement !== row.el) row.el.focus({ preventScroll: true }); });
  }

  /** Opens at the first row, or where the player left it when coming back from a page further on. */
  open(again = false): void {
    this.el.hidden = false;
    this.onShow?.(true);
    if (!again || !this.visible(this.rows[this.current])) this.current = Math.max(0, this.rows.findIndex((r) => this.visible(r)));
    this.el.scrollTop = 0;
    this.focus();
  }

  close(): void { this.el.hidden = true; this.onShow?.(false); }

  /** Makes a row the current one, for pages that know what the player wants next. */
  aim(el: HTMLElement): void {
    const i = this.rows.findIndex((r) => r.el === el);
    if (i < 0) return;
    this.current = i;
    if (!this.el.hidden) this.focus();
  }

  relabel(): void { this.el.querySelector('.legend')!.replaceChildren(...legend({ tabs: !!this.turnTab, back: !!this.onBack })); }

  private visible(r?: Row): boolean { return !!r && !r.el.closest('[hidden]'); }
  private focus(): void {
    const el = this.rows[this.current]?.el;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest' });
  }

  /** Focus can be lost to a click on the backdrop; the next key brings it back. */
  step(step: Step): void {
    if (step === 'back') { this.onBack?.(); return; }
    if (step === 'previous' || step === 'next') { this.turnTab?.(step === 'next' ? 1 : -1); return; }
    const active = this.rows.findIndex((r) => r.el === document.activeElement);
    if (active >= 0) this.current = active;
    const row = this.rows[this.current];
    if (active < 0 || !this.visible(row)) { if (!this.visible(row)) this.current = this.rows.findIndex((r) => this.visible(r)); this.focus(); return; }
    if (step === 'press') { row.press?.(); return; }
    const by = step === 'up' || step === 'left' ? -1 : 1, flat = step === 'left' || step === 'right';
    if (flat && row.shift) { row.shift(by); return; }
    const mates = this.rows.filter((r) => r.line === row.line && this.visible(r));
    if (flat) { const next = mates[mates.indexOf(row) + by]; if (next) this.current = this.rows.indexOf(next); this.focus(); return; }
    const lines = [...new Set(this.rows.filter((r) => this.visible(r)).map((r) => r.line))];
    if (lines.length < 2) this.current = this.rows.indexOf(mates[(mates.indexOf(row) + by + mates.length) % mates.length]);
    else {
      const line = lines[(lines.indexOf(row.line) + by + lines.length) % lines.length], x = row.el.getBoundingClientRect().left;
      let best = Infinity;
      this.rows.forEach((r, i) => { const d = Math.abs(r.el.getBoundingClientRect().left - x); if (r.line === line && this.visible(r) && d < best) { best = d; this.current = i; } });
    }
    this.focus();
  }

  /** Several buttons beside each other. */
  foot(...buttons: [text: string, press: () => void, className?: string][]): HTMLButtonElement[] {
    const foot = make('div', 'foot'), before = this.into, made: HTMLButtonElement[] = [];
    before.append(foot);
    this.into = foot;
    this.line(() => { for (const [text, press, className] of buttons) made.push(this.button(text, press, className)); });
    this.into = before;
    return made;
  }

  button(text: string, press: () => void, className = '', note?: Node): HTMLButtonElement {
    const el = make('button', `go ${className}`, make('span', 'go-text', text));
    if (note) el.append(note);
    el.type = 'button';
    el.onclick = press;
    this.into.append(el);
    this.add({ el, press });
    return el;
  }

  /** Free-form buttons on one line. A click selects, a second click or Enter presses; the mouse only passing over does nothing. */
  cells(cells: { el: HTMLButtonElement; select: () => void; press: () => void; selected: () => boolean }[]): void {
    this.line(() => {
      for (const c of cells) {
        c.el.type = 'button';
        c.el.addEventListener('focus', c.select);
        // The click that brings the focus only selects.
        let was = false;
        c.el.addEventListener('pointerdown', () => { was = c.selected(); });
        c.el.addEventListener('click', () => { if (was) c.press(); });
        this.add({ el: c.el, press: c.press }, false);
      }
    });
  }

  /**
   * A row that holds one value out of several. Each option can be clicked; left and right step through them.
   * show gives the spoken value.
   */
  choice(o: Choice): { el: HTMLElement; set(value: number): void } {
    const set = make('div', 'options', ...o.options.map((n) => make('span', 'option', n)));
    const label = make('div', 'label', make('span', '', o.label));
    if (o.aside) label.append(o.aside);
    const el = make('div', `row ${o.className ?? ''}`, label, set);
    if (o.note) el.append(o.note);
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', o.label);
    el.setAttribute('aria-valuemin', '1');
    el.setAttribute('aria-valuemax', String(o.options.length));
    let value = -1;
    const pick = (next: number, silent = false) => {
      const v = clamp(next, 0, o.options.length - 1);
      if (v === value) return;
      value = v;
      [...set.children].forEach((c, i) => { c.classList.toggle('on', i === v); c.classList.toggle('under', i <= v); });
      el.setAttribute('aria-valuenow', String(v + 1));
      el.setAttribute('aria-valuetext', o.show?.(v) ?? o.options[v].textContent ?? '');
      if (!silent) o.change(v);
    };
    [...set.children].forEach((c, i) => c.addEventListener('click', () => pick(i)));
    this.into.append(el);
    this.add({ el, shift: (by) => pick(value + by), press: () => pick((value + 1) % o.options.length) });
    pick(o.value, true);
    return { el, set: (v) => pick(v, true) };
  }

  toggle(label: string, on: boolean, note: string, change: (on: boolean) => void): { set(on: boolean): void } {
    const c = this.choice({
      label, className: 'toggle', options: ['Off', 'On'].map((t) => make('span', 'word', t)), value: on ? 1 : 0, note: make('p', 'row-note', note),
      change: (v) => change(v === 1),
    });
    return { set: (v) => c.set(v ? 1 : 0) };
  }

  /** Continuous value in steps of 5 %, drawn as a blade that fills. */
  level(o: Level): { set(value: number): void } {
    const low = o.low ?? 0, high = o.high ?? 1;
    const number = make('span', 'aside'), fill = make('i', 'fill'), track = make('div', 'track', make('div', 'bar', fill));
    const el = make('div', 'row level', make('div', 'label', make('span', '', o.label), number), track);
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', o.label);
    el.setAttribute('aria-valuemin', String(Math.round(low * 100)));
    el.setAttribute('aria-valuemax', String(Math.round(high * 100)));
    let v = o.value;
    const show = () => {
      number.textContent = `${Math.round(v * 100)}%`;
      fill.style.transform = `scaleX(${((v - low) / (high - low)).toFixed(3)})`;
      el.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    };
    const set = (next: number) => { const to = clamp(Math.round(next * 20) / 20, low, high); if (to !== v) { v = to; show(); o.change(v); } };
    const drag = (e: PointerEvent) => { const r = track.getBoundingClientRect(); set(low + ((e.clientX - r.left) / r.width) * (high - low)); };
    track.onpointerdown = (e) => { track.setPointerCapture(e.pointerId); drag(e); };
    track.onpointermove = (e) => { if (track.hasPointerCapture(e.pointerId)) drag(e); };
    this.into.append(el);
    this.add({ el, shift: (by) => set(v + by * 0.05) });
    show();
    return { set: (to) => { v = to; show(); } };
  }

  /** Groups of rows of which one shows at a time. Q and E, or the bumpers, turn them from anywhere on the page. Returns a call that fills the open group again. */
  tabs(label: string, groups: { name: string; build: () => void; show?: () => void }[]): () => void {
    const parts = groups.map(() => make('div', 'group'));
    let at = 0;
    const show = (i: number) => { at = i; parts.forEach((p, k) => { p.hidden = k !== i; }); groups[i].show?.(); };
    const row = this.choice({ label, className: 'tabs', options: groups.map((g) => make('span', 'word', g.name)), value: 0, change: show });
    this.turnTab = (by) => { const next = (at + by + groups.length) % groups.length; row.set(next); show(next); if (!this.el.contains(document.activeElement) || document.activeElement?.closest('[hidden]')) this.aim(row.el); };
    const before = this.into;
    before.append(...parts);
    groups.forEach((g, i) => { this.into = parts[i]; g.build(); });
    this.into = before;
    show(0);
    return () => show(at);
  }
}

const KEYS: Record<string, Step> = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Enter: 'press', NumpadEnter: 'press', Space: 'press', Escape: 'back', Backspace: 'back', KeyQ: 'previous', KeyE: 'next',
};
export const stepForKey = (code: string): Step | undefined => KEYS[code];

/** Turns the first connected gamepad into menu steps, with key repeat for directions. */
export class Pad {
  back = false;
  /** Any button or a clear push of the stick since the last read. */
  active = false;
  private held: Step | null = null;
  /** A direction that was down before the page changed belongs to what came before. It counts again after it was let go. */
  private stale = false;
  /** Index of the D-pad ability pressed since the last read, in the order of their keys; -1 when none. */
  ability = -1;
  private nextAt = 0;
  private readonly before = new Array<boolean>(17).fill(false);

  read(now: number, send: (step: Step) => void): Gamepad | null {
    this.back = this.active = false; this.ability = -1;
    let pad: Gamepad | null = null;
    for (const p of navigator.getGamepads()) if (p?.connected) { pad = p; break; }
    if (!pad) return null;
    const x = pad.axes[0] ?? 0, y = pad.axes[1] ?? 0;
    for (let i = 0; i < pad.buttons.length; i++) if (pad.buttons[i].pressed) this.active = true;
    if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) this.active = true;
    const direction: Step | null = this.down(pad, 12) || y < -0.55 ? 'up' : this.down(pad, 13) || y > 0.55 ? 'down' : this.down(pad, 14) || x < -0.55 ? 'left' : this.down(pad, 15) || x > 0.55 ? 'right' : null;
    for (let i = 0; i < ABILITIES.length; i++) if (this.hit(pad, ABILITIES[i].padButton)) this.ability = i;
    if (!direction) this.stale = false;
    if (this.stale) this.held = direction;
    else if (direction !== this.held) { this.held = direction; this.nextAt = now + 380; if (direction) send(direction); }
    else if (direction && now > this.nextAt) { this.nextAt = now + 110; send(direction); }
    if (this.hit(pad, 0)) send('press');
    if (this.hit(pad, 4)) send('previous');
    if (this.hit(pad, 5)) send('next');
    this.back = this.hit(pad, 1);
    if (this.back) send('back');
    return pad;
  }

  /** Call this when the pad begins to steer something else. */
  handOver(): void { this.stale = true; }

  private down(pad: Gamepad, i: number): boolean { return pad.buttons[i]?.pressed ?? false; }
  private hit(pad: Gamepad, i: number): boolean { const d = this.down(pad, i), first = d && !this.before[i]; this.before[i] = d; return first; }
}
