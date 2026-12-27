import { draw, make, Slot } from './dom';
import { shardRing } from './ornament';
import { keep } from './parts';

const TIPS = [
  'The middle third of a ring gives more speed than its edge.',
  'Press boost in the last half second before the start signal.',
  'Sit up to 48 metres behind a rival. The slipstream fills your feathers.',
  'Dive to gain speed, then spend it on the climb.',
  'A barrel roll shakes off a flare that is within 40 metres.',
  'Pass close to rock at speed and your feathers fill.',
  'Brake while you boost: the wing turns harder.',
  'Close to grass or water the air carries you.',
  'A ward takes one blow, even a crash into stone.',
  'With a power already in hand, a relic fills your feathers.',
  'Each orb holds one ability. Its place never changes, so learn the route.',
  'Surge is too fast for tight bends. Save it for a long straight.',
  'Skyfall reaches 80 metres. Wait until rivals are close.',
  'A gate keeps your speed. Go in fast and you come out fast.',
  'Whiteout reaches every rider. Use it when you are behind.',
  'Frozen? Turn left and right again and again to break the ice.',
  'A ward stops Skyfall and Whiteout too.',
];
/** Start of each stage as main reports it. Within a stage the bar moves only when a file has arrived. */
const STAGES = [0.05, 0.25, 0.7, 1], KEY = 'aetherwood.load';

export class Loading {
  private readonly ring = draw('-100 -100 200 200', `<path d="${shardRing(74, 36, 26, 1.7)}"/>`, 'load-ring');
  private readonly text = new Slot('load-text');
  private readonly files = new Slot('load-files');
  private readonly tip = make('p', 'load-tip');
  private readonly fill = make('i', 'fill');
  readonly el = make('section', 'loading', this.ring, make('h1', '', 'Aetherwood'), make('div', 'track', make('div', 'bar', this.fill)), make('div', 'load-line', this.text.el, this.files.el), this.tip);
  private readonly usual: number[];
  private readonly counts = STAGES.map(() => 0);
  private stage = 0;
  private bytes = 0;
  private count = 0;
  private turn = Math.floor(Math.random() * TIPS.length);
  private readonly timer: number;
  private readonly watch: PerformanceObserver;

  constructor() {
    let raw: unknown = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { /* Not readable: use the usual numbers. */ }
    // How many files each stage took last time on this device.
    this.usual = STAGES.map((_, i) => (Array.isArray(raw) && Number(raw[i]) > 0 ? Number(raw[i]) : 30));
    const tell = () => { this.turn = (this.turn + 1) % TIPS.length; this.tip.textContent = TIPS[this.turn]; this.tip.getAnimations().forEach((a) => { a.cancel(); a.play(); }); };
    tell();
    this.timer = window.setInterval(tell, 5200);
    this.watch = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as PerformanceResourceTiming[]) {
        if (!/\.(glb|webp|png|jpg|bin|json|ogg|mp3|wasm|otf|m4a|opus)(\?|$)/.test(e.name)) continue;
        this.counts[this.stage]++; this.count++; this.bytes += e.decodedBodySize;
      }
      this.show();
    });
    this.watch.observe({ type: 'resource' });
  }

  private show(): void {
    const from = STAGES[this.stage], to = STAGES[this.stage + 1] ?? 1, share = Math.min(0.96, this.counts[this.stage] / this.usual[this.stage]);
    this.fill.style.transform = `scaleX(${(from + (to - from) * share).toFixed(3)})`;
    if (this.bytes > 1e6) this.files.set(`${this.count} files, ${Math.round(this.bytes / 1e6)} MB`);
  }

  /** Returns true when everything is ready. */
  progress(fraction: number, text: string): boolean {
    this.text.set(text);
    this.stage = Math.max(0, STAGES.filter((s) => fraction >= s - 1e-6).length - 1);
    this.show();
    if (fraction < 1) return false;
    clearInterval(this.timer); this.watch.disconnect(); keep(KEY, this.counts);
    this.el.classList.add('done');
    setTimeout(() => this.el.remove(), 1400);
    return true;
  }
}
