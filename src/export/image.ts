import type { Doc } from '../core/doc';
import { computeGeom } from '../core/geometry';
import { SVG_CSS, diagramBox, renderWorld } from '../core/render';

/* PNG and SVG pictures of a diagram, with the current theme's colours and the embedded fonts. */

export const fileBase = (name: string): string => (name || 'diagram').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-') || 'diagram';

export function buildSvg(doc: Doc): { w: number; h: number; text: string } | null {
  const geom = computeGeom(doc);
  const b = diagramBox(doc, geom, true); if (!b) return null;
  const pad = 40, x = b.x1 - pad, y = b.y1 - pad - 30, w = b.x2 - b.x1 + pad * 2 + 30, h = b.y2 - b.y1 + pad * 2 + 30;
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue('--panel').trim();
  const css = SVG_CSS.replace(/var\((--[\w-]+)\)/g, (_m, v) => v === '--bg' ? bg : cs.getPropertyValue(v).trim());
  const font = document.getElementById('fontcss')?.textContent || '';
  return { w, h, text: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}"><style>${font}${css}</style><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}"/>${renderWorld({ doc, geom, interactive: false, legend: true })}</svg>` };
}

export async function pngBlob(doc: Doc): Promise<Blob | null> {
  const s = buildSvg(doc); if (!s) return null;
  const scale = 2, img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.text);
  await img.decode();
  const c = document.createElement('canvas'); c.width = Math.ceil(s.w * scale); c.height = Math.ceil(s.h * scale);
  const ctx = c.getContext('2d')!; ctx.scale(scale, scale); ctx.drawImage(img, 0, 0, s.w, s.h);
  return await new Promise(res => c.toBlob(res, 'image/png'));
}
