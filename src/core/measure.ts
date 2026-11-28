/* Text width measuring. In the browser it uses a canvas with the real fonts; tests plug in a stand-in. */

export const F_NAME = '600 14px "IBM Plex Sans", system-ui, sans-serif';
export const F_NAME_I = 'italic 600 14px "IBM Plex Sans", system-ui, sans-serif';
export const F_STEREO = '400 11px "IBM Plex Sans", system-ui, sans-serif';
export const F_MEM = '400 12.5px "IBM Plex Mono", ui-monospace, Consolas, monospace';
export const F_NOTE = '400 13px "IBM Plex Sans", system-ui, sans-serif';
export const F_GLABEL = '600 12px "IBM Plex Sans", system-ui, sans-serif';
export const F_AKIND = '400 11px "IBM Plex Mono", ui-monospace, Consolas, monospace';
export const F_ADESC = '400 12.5px "IBM Plex Sans", system-ui, sans-serif';
export const F_LIFE = '400 11.5px "IBM Plex Sans", system-ui, sans-serif';
export const F_STEPM = '600 12.5px "IBM Plex Mono", ui-monospace, Consolas, monospace';
export const F_SNAME = '600 13px "IBM Plex Sans", system-ui, sans-serif';
export const F_ELABEL = '500 12px "IBM Plex Sans", system-ui, sans-serif';
export const F_BADGE = '500 10.5px "IBM Plex Sans", system-ui, sans-serif';

type Measurer = (text: string, font: string) => number;

let measurer: Measurer | null = null;
const cache = new Map<string, number>();

function canvasMeasurer(): Measurer {
  const ctx = document.createElement('canvas').getContext('2d')!;
  return (text, font) => { ctx.font = font; return ctx.measureText(text).width; };
}

/** Width of `text` in `font`, cached. */
export function tw(text: string, font: string): number {
  const k = font + '|' + text;
  let v = cache.get(k);
  if (v == null) {
    if (!measurer) measurer = canvasMeasurer();
    v = measurer(text, font);
    cache.set(k, v);
  }
  return v;
}

/** Call when web fonts finish loading: widths measured with fallback fonts are discarded. */
export const clearMeasureCache = (): void => cache.clear();

/** For tests: a deterministic measurer (no canvas in Node). */
export function setMeasurer(m: Measurer): void { measurer = m; cache.clear(); }
