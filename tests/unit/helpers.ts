import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setMeasurer } from '../../src/core/measure';

/** Node has no canvas: a deterministic stand-in for text widths (about the real IBM Plex proportions). */
export function useFakeMeasure(): void {
  setMeasurer((text, font) => {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] || 13);
    const mono = font.includes('Mono');
    return text.length * size * (mono ? 0.6 : 0.55);
  });
}

export const FIXTURES = ['Client.json', 'server.json'];
export const readFixture = (name: string): string => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'legacy', name), 'utf8');

/** a diagram without the ids that tie its boxes and arrows to project elements and relations (they differ between copies) */
export const withoutModelIds = <T>(d: T): T => JSON.parse(JSON.stringify(d, (k, v) => (k === 'elementId' || k === 'relationId' ? undefined : v)));
