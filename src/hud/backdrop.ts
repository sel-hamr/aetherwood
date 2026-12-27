/**
 * The dark side of a page, as an image one pixel per screen pixel. A CSS gradient this wide and this dark is rounded to whole
 * colour steps and shows vertical bands; here every pixel is rounded at random, so the steps dissolve.
 */
const HEIGHT = 128, INK = [12, 21, 18];
/** Name, width of the solid part in em, and the opacity there. */
const SIDES = [['slim', 42, 0.93], ['page', 54, 0.93], ['wide', 66, 0.94], ['full', 122, 0.93]] as const;

export class Backdrop {
  private readonly urls: string[] = [];
  private timer = 0;
  constructor(private readonly root: HTMLElement) {}

  /** Redrawn once the window has settled. */
  fit(em: number): void { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.paint(em), this.urls.length ? 250 : 0); }

  private paint(em: number): void {
    const width = Math.ceil(innerWidth * devicePixelRatio), canvas = document.createElement('canvas'), ink = canvas.getContext('2d')!;
    canvas.width = width; canvas.height = HEIGHT;
    this.root.style.setProperty('--side-size', `${(width / devicePixelRatio).toFixed(2)}px ${(HEIGHT / devicePixelRatio).toFixed(2)}px`);
    const edge = Math.max(0, (innerWidth - 2.36 * innerHeight) / 2), pixels = ink.createImageData(width, HEIGHT), d = pixels.data;
    SIDES.forEach(([name, reach, strength], k) => {
      const solid = edge + reach * em;
      for (let x = 0; x < width; x++) {
        const t = Math.min(1, Math.max(0, (x / devicePixelRatio - solid * 0.62) / (solid * 0.9)));
        const alpha = strength * (1 - t * t * t * (t * (t * 6 - 15) + 10)) * 255;
        for (let y = 0; y < HEIGHT; y++) {
          const i = (y * width + x) * 4, grain = Math.random() * 7 - 3;
          d[i] = INK[0] + grain; d[i + 1] = INK[1] + grain; d[i + 2] = INK[2] + grain;
          d[i + 3] = alpha + (alpha > 0.5 ? Math.random() * 2 - 0.5 : 0);
        }
      }
      ink.putImageData(pixels, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const old = this.urls[k];
        this.urls[k] = URL.createObjectURL(blob);
        this.root.style.setProperty(`--side-${name}`, `url(${this.urls[k]})`);
        if (old) URL.revokeObjectURL(old);
      });
    });
  }
}
