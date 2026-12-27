/** Player preferences. The interface writes them through HudActions.setOptions; everyone else reads game.options each frame. */
export interface Options {
  /** 0..1, scales all camera shake. */
  shake: number;
  motionBlur: boolean;
  invertPitch: boolean;
  /** 0.6..1.4, scales how strongly keys and stick turn the glider. */
  steering: number;
  /** 0.8..1.3, scale of the whole interface. */
  textSize: number;
  /** Lowers the inner picture resolution when the frame rate drops below 60, and raises it again. */
  adaptive: boolean;
}

const KEY = 'aetherwood.options';
const DEFAULTS: Options = { shake: 1, motionBlur: true, invertPitch: false, steering: 1, textSize: 1, adaptive: true };

export function readOptions(): Options {
  const start = { ...DEFAULTS, invertPitch: localStorage.getItem('aetherwood.invert') === '1' };
  try { return { ...start, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Options>) }; } catch { return start; }
}
export function writeOptions(options: Options): void { localStorage.setItem(KEY, JSON.stringify(options)); }
