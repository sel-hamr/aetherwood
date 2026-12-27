/** GPU time per pass, for tuning. Off by default; `__aether.renderer.meter.on = true` starts it, `read()` gives medians in ms. */
export class Meter {
  on = false;
  private readonly timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly waiting: { name: string; query: WebGLQuery }[] = [];
  private readonly samples = new Map<string, number[]>();

  constructor(private readonly gl: WebGL2RenderingContext) { this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'); }

  run(name: string, work: () => void): void {
    if (!this.on || !this.timer) { work(); return; }
    const query = this.gl.createQuery()!;
    this.gl.beginQuery(this.timer.TIME_ELAPSED_EXT, query);
    work();
    this.gl.endQuery(this.timer.TIME_ELAPSED_EXT);
    this.waiting.push({ name, query });
    while (this.waiting.length && this.gl.getQueryParameter(this.waiting[0].query, this.gl.QUERY_RESULT_AVAILABLE)) {
      const first = this.waiting.shift()!;
      if (!this.gl.getParameter(this.timer.GPU_DISJOINT_EXT)) {
        const list = this.samples.get(first.name) ?? [];
        list.push(this.gl.getQueryParameter(first.query, this.gl.QUERY_RESULT) / 1e6);
        if (list.length > 240) list.shift();
        this.samples.set(first.name, list);
      }
      this.gl.deleteQuery(first.query);
    }
  }

  read(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [name, list] of this.samples) out[name] = Number([...list].sort((a, b) => a - b)[list.length >> 1].toFixed(3));
    this.samples.clear();
    return out;
  }
}
