/** Small DOM helpers. Text and styles are written only when they change, so an idle HUD costs nothing. */
type Child = Node | string;

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.append(...children);
  return el;
}

export function draw(viewBox: string, inner: string, className = ''): SVGSVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  if (className) el.setAttribute('class', className);
  el.innerHTML = inner;
  return el;
}

/** A text slot that touches the DOM only when its value changes. */
export class Slot {
  readonly el: HTMLElement;
  private readonly node = document.createTextNode('');
  private last: string | number = '';

  constructor(className: string, tag: 'span' | 'div' | 'p' = 'span') {
    this.el = make(tag, className, this.node);
  }

  set(value: string | number): void {
    if (value === this.last) return;
    this.last = value;
    this.node.nodeValue = String(value);
  }
}

/** Toggles a class only on change. */
export class Flag {
  private on = false;
  constructor(private readonly el: Element, private readonly name: string) {}
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle(this.name, on);
  }
}

/** Who started an animation: a part inside of another one keeps its own. */
const owner = new WeakMap<Animation, HTMLElement>();
/** Plays the CSS animations of a class from the start. When the longest ends, the class goes, and with it the layer they needed. */
export function restart(el: HTMLElement, name: string, from = 0): void {
  el.classList.add(name);
  let last: Animation | null = null, end = -1;
  for (const a of el.getAnimations({ subtree: true })) {
    const stop = Number(a.effect?.getComputedTiming().endTime ?? Infinity);
    // What runs without end is a state of its own and belongs to another class.
    if (stop === Infinity || (owner.get(a) ?? el) !== el) continue;
    owner.set(a, el);
    a.cancel(); a.play(); a.currentTime = from; a.onfinish = null;
    if (stop > end) { end = stop; last = a; }
  }
  if (last) last.onfinish = () => el.classList.remove(name);
}

export const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens > 10 && tens < 14) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
}

export function clockText(seconds: number, digits = 2): string {
  const scale = 10 ** digits, units = Math.floor(seconds * scale + 1e-6);
  const minutes = Math.floor(units / (60 * scale)), rest = units - minutes * 60 * scale;
  return `${minutes}:${String(Math.floor(rest / scale)).padStart(2, '0')}.${String(rest % scale).padStart(digits, '0')}`;
}
