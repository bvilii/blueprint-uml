import type { DiagramType } from '../model/types';

/* Small 16×16 icons for the sidebar and menus. Fixed markup: no user text ever goes in here. */

const svg = (body: string) => `<svg viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
const S = 'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"';

export const TYPE_ICONS: Record<DiagramType, string> = {
  // a class box with its name bar, and a second box it points to
  class: svg(`<rect x="1.5" y="2" width="7.5" height="6.5" rx="1" ${S}/><path d="M1.5 4.5h7.5" ${S}/><rect x="9" y="10" width="5.5" height="4" rx="1" ${S}/><path d="M5.25 8.5v3.5H9" ${S}/>`),
  // a cloud joined to a database
  architecture: svg(`<path d="M3.5 6.5a2 2 0 0 1 .2-4a2.6 2.6 0 0 1 4.9.6a1.7 1.7 0 0 1 0 3.4z" ${S}/><path d="M6 6.5v5h2.5" ${S}/><ellipse cx="11.5" cy="9.6" rx="3" ry="1.2" ${S}/><path d="M8.5 9.6v3.6c0 .7 1.3 1.2 3 1.2s3-.5 3-1.2V9.6" ${S}/>`),
  // a branch, as in git: a thread line with a second thread branching off it
  threads: svg(`<path d="M1.5 11.5h13" ${S}/><path d="M5 11.5c3 0 2.5-6 5.5-6h4" ${S}/><circle cx="3" cy="11.5" r="1.6" fill="currentColor"/><circle cx="12.5" cy="11.5" r="1.6" fill="currentColor"/><circle cx="12.5" cy="5.5" r="1.6" fill="currentColor"/>`),
};

export const ICONS = {
  folder: svg(`<path d="M1.5 4.5v8.2c0 .4.3.8.8.8h11.4c.4 0 .8-.4.8-.8V6.3c0-.4-.4-.8-.8-.8H7.6L6.1 3.7H2.3c-.5 0-.8.4-.8.8z" ${S}/>`),
  project: svg(`<rect x="2" y="2.5" width="12" height="11" rx="1.6" ${S}/><path d="M2 6h12M5 2.5V6" ${S}/>`),
  chevron: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 1.8L6.7 5 3.5 8.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  more: svg('<circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor"/>'),
  rename: svg(`<path d="M10.5 2.5l3 3-8 8H2.5v-3z M9 4l3 3" ${S}/>`),
  move: svg(`<path d="M1.5 4.5v8h7 M1.5 4.5h4l1.5 1.5h7.5v2.5" ${S}/><path d="M10 12.5h4.5M12.8 10.8l1.7 1.7-1.7 1.7" ${S}/>`),
  open: svg(`<path d="M6.5 3.5h-3v9h9v-3 M9 2.5h4.5V7 M13.5 2.5L7.5 8.5" ${S}/>`),
};

/** the six architecture shapes in miniature (toolbar, legend, inspector) */
export const ARCH_ICONS: Record<import('../model/types').ArchKind, string> = {
  component: svg(`<rect x="5" y="3" width="9.5" height="10" rx="1.5" ${S}/><rect x="2.5" y="5" width="5" height="2" rx=".5" ${S}/><rect x="2.5" y="9" width="5" height="2" rx=".5" ${S}/>`),
  container: svg(`<rect x="1.5" y="3.5" width="13" height="9" rx="1" ${S}/><path d="M5 5.5v5M8 5.5v5M11 5.5v5" ${S}/>`),
  database: svg(`<ellipse cx="8" cy="3.8" rx="5.5" ry="2" ${S}/><path d="M2.5 3.8v8.4c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2V3.8" ${S}/><path d="M2.5 8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2" ${S} opacity=".6"/>`),
  external: svg(`<rect x="1.5" y="4.5" width="10" height="9" rx="1.5" ${S}/><path d="M9 2h5v5M14 2L8 8" ${S}/>`),
  person: svg(`<circle cx="8" cy="4.5" r="2.6" ${S}/><path d="M2.5 14c0-3.2 2.5-5.3 5.5-5.3s5.5 2.1 5.5 5.3z" ${S}/>`),
  machine: svg(`<path d="M2 5.5h9.5v8.5H2z M2 5.5L4.5 3h9.5l-2.5 2.5 M14 3v8.5l-2.5 2.5" ${S}/>`),
  system: svg(`<rect x="1.5" y="2.5" width="13" height="11" rx="2" ${S}/><rect x="3.5" y="4.5" width="9" height="7" rx="1" ${S}/>`),
  queue: svg(`<path d="M3 4.5h9.5a2 3.5 0 010 7H3a2 3.5 0 010-7z" ${S}/><path d="M5.5 6.5v3M8 6.5v3M10.5 6.5v3" ${S}/>`),
};

export { ELEMENT_ICONS } from '../core/elementIcons';

/** thread diagram tools */
export const THREAD_ICONS: Record<'lane' | 'call' | 'shared', string> = {
  lane: svg(`<path d="M1.5 4.5h11M10 2l2.5 2.5L10 7" ${S}/><path d="M4.5 4.5v4a3 3 0 003 3h7" ${S}/><rect x="7" y="9.5" width="5" height="4" rx="1" fill="currentColor" stroke="none"/>`),
  call: svg(`<path d="M1 8h2.5M12.5 8H15" ${S}/><rect x="3.5" y="4.5" width="9" height="7" rx="1.5" ${S}/>`),
  shared: svg(`<rect x="1.5" y="2.5" width="13" height="11" rx="2" ${S} stroke-dasharray="2.2 1.6"/><path d="M4 8h8" ${S}/>`),
};
