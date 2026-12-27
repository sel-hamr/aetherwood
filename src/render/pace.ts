/** Milliseconds of GPU work per frame that leave room for 60 frames per second, and the limits between which nothing changes. */
const GOAL = 14, LOW = 12, HIGH = 15.4;
/** Largest change of the scale per second: slow enough that nobody sees it. */
const GLIDE = 0.12;
/** Below this scale the picture gets visibly soft, so it must have proved to help: at least this share of the frame saved. */
const DOUBT = 0.8, PROOF = 0.12;

/**
 * Chooses the inner resolution. It follows the time the GPU really needs, so a slow processor or a 30 Hz screen never blurs the picture.
 * Without a GPU timer it watches the frame rate, and tries a sharper picture only after a long calm.
 */
export class Pace {
  private readonly timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly waiting: WebGLQuery[] = [];
  private readonly spare: WebGLQuery[] = [];
  private cost = 0;
  private rate = 1 / 60;
  private calm = 0;
  private frame = 0;
  private goal = 1;
  /** Cost of a frame when the picture was last at full size. */
  private whole = 0;
  scale = 1;

  constructor(private readonly gl: WebGL2RenderingContext) { this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'); }

  /** Runs the work and times every fourth frame of it on the GPU. */
  measure(work: () => void): void {
    const { gl, timer, waiting, spare } = this;
    if (!timer || this.frame++ % 4 || waiting.length > 5) { work(); return; }
    const query = spare.pop() ?? gl.createQuery()!;
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query); work(); gl.endQuery(timer.TIME_ELAPSED_EXT);
    waiting.push(query);
    while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
      const first = waiting.shift()!, ms = gl.getQueryParameter(first, gl.QUERY_RESULT) / 1e6;
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT) && ms < 200) this.cost += (ms - this.cost) * (this.cost ? 0.12 : 1);
      spare.push(first);
    }
  }

  /** Moves towards the best scale and returns it. */
  follow(on: boolean, frame: number, least: number): number {
    if (!on) { this.goal = this.scale = 1; this.cost = 0; return 1; }
    if (frame > 0.25) return this.scale; // a pause, not a slow machine
    this.rate += (frame - this.rate) * 0.05;
    if (this.scale === 1) this.whole = this.cost;
    // Work that does not depend on pixels, such as geometry, cannot be saved by a softer picture.
    if (this.scale <= DOUBT + 0.01 && this.timer && this.cost > this.whole * (1 - PROOF)) least = Math.max(least, DOUBT);
    if (this.timer) {
      // Most of the cost grows with the number of pixels, some does not: half a step at a time finds the balance.
      if (this.cost > HIGH || (this.cost > 0 && this.cost < LOW && this.goal < 1)) this.goal = this.scale * (1 + (Math.sqrt(GOAL / this.cost) - 1) * 0.5);
      else this.goal = this.scale;
    } else if (this.rate > 1 / 54) { this.goal = this.scale - 0.06; this.calm = 0; } else if ((this.calm += frame) > 8) { this.goal = this.scale + 0.04; if (this.calm > 9) this.calm = 0; } else this.goal = this.scale;
    this.goal = Math.min(1, Math.max(least, this.goal));
    const gap = this.goal - this.scale, step = GLIDE * frame;
    this.scale = Math.abs(gap) <= step ? this.goal : this.scale + Math.sign(gap) * step;
    return this.scale;
  }
}
