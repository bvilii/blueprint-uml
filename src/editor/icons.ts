import type { DiagramType } from '../model/types';

/* Small 16×16 icons for the sidebar and menus. Fixed markup: no user text ever goes in here. */

const svg = (body: string) => `<svg viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
const S = 'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"';

export const TYPE_ICONS: Record<DiagramType, string> = {
  // a class box with its name bar, and a second box it points to
  class: svg(`<rect x="1.5" y="2" width="7.5" height="6.5" rx="1" ${S}/><path d="M1.5 4.5h7.5" ${S}/><rect x="9" y="10" width="5.5" height="4" rx="1" ${S}/><path d="M5.25 8.5v3.5H9" ${S}/>`),
  // a container holding two components, and a database
  architecture: svg(`<rect x="1.5" y="2" width="8.5" height="8" rx="1.2" ${S} stroke-dasharray="2 1.4"/><rect x="3.3" y="4" width="2.2" height="2" rx=".4" ${S}/><rect x="6.2" y="6.2" width="2.2" height="2" rx=".4" ${S}/><ellipse cx="12.3" cy="10.3" rx="2.2" ry=".9" ${S}/><path d="M10.1 10.3v3.2c0 .5 1 .9 2.2.9s2.2-.4 2.2-.9v-3.2" ${S}/>`),
  // three lanes with a hand-off between them
  threads: svg(`<path d="M1.5 3.5h13M1.5 8h13M1.5 12.5h13" ${S} opacity=".55"/><circle cx="4.5" cy="3.5" r="1.3" fill="currentColor"/><circle cx="11.5" cy="12.5" r="1.3" fill="currentColor"/><path d="M5 5l5.5 6" ${S}/>`),
  // two lifelines and messages between them
  sequence: svg(`<rect x="1.5" y="1.5" width="4" height="2.5" rx=".6" ${S}/><rect x="10.5" y="1.5" width="4" height="2.5" rx=".6" ${S}/><path d="M3.5 4v10.5M12.5 4v10.5" ${S} stroke-dasharray="1.5 1.3"/><path d="M3.5 7.5h8.2M10.3 6.3l1.4 1.2-1.4 1.2" ${S}/><path d="M12.5 11H4.3M5.7 9.8L4.3 11l1.4 1.2" ${S} stroke-dasharray="1.6 1.1"/>`),
  // a start dot, a state and an arrow (Phase 4)
  state: svg(`<circle cx="3" cy="8" r="1.6" fill="currentColor"/><rect x="7" y="4.5" width="7.5" height="7" rx="3" ${S}/><path d="M4.8 8h1.8" ${S}/>`),
};

export const ICONS = {
  folder: svg(`<path d="M1.5 4.5v8.2c0 .4.3.8.8.8h11.4c.4 0 .8-.4.8-.8V6.3c0-.4-.4-.8-.8-.8H7.6L6.1 3.7H2.3c-.5 0-.8.4-.8.8z" ${S}/>`),
  project: svg(`<rect x="2" y="2.5" width="12" height="11" rx="1.6" ${S}/><path d="M2 6h12M5 2.5V6" ${S}/>`),
  chevron: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 1.8L6.7 5 3.5 8.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  more: svg('<circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor"/>'),
  rename: svg(`<path d="M10.5 2.5l3 3-8 8H2.5v-3z M9 4l3 3" ${S}/>`),
  move: svg(`<path d="M1.5 4.5v8h7 M1.5 4.5h4l1.5 1.5h7.5v2.5" ${S}/><path d="M10 12.5h4.5M12.8 10.8l1.7 1.7-1.7 1.7" ${S}/>`),
  open: svg(`<path d="M6.5 3.5h-3v9h9v-3 M9 2.5h4.5V7 M13.5 2.5L7.5 8.5" ${S}/>`),
  type: svg(`<rect x="2" y="2" width="5" height="5" rx="1" ${S}/><rect x="9" y="2" width="5" height="5" rx="2.5" ${S}/><rect x="2" y="9" width="5" height="5" rx="1" ${S} stroke-dasharray="1.6 1.1"/><path d="M9 9h5v5H9z" ${S}/>`),
};
