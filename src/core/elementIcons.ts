import type { ArchIcon } from '../model/types';

/* Built-in icons for architecture elements: inline SVG paths in a 16×16 box, stroked in currentColor. No network. */

const S = 'fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"';

/** the built-in element icons (drawn inside architecture boxes; 16×16, stroked in the box's colour) */
export const ELEMENT_ICONS: Record<ArchIcon, { label: string; body: string }> = {
  proxy: { label: 'Proxy', body: `<path d="M1.5 8h4M10.5 8h4M12.5 6l2 2-2 2" ${S}/><rect x="5.5" y="4.5" width="5" height="7" rx="1" ${S}/>` },
  balancer: { label: 'Load balancer', body: `<circle cx="3.5" cy="8" r="2" ${S}/><path d="M5.5 8h2M7.5 8l5-4.5M7.5 8h5M7.5 8l5 4.5" ${S}/><circle cx="13" cy="3.5" r="1" fill="currentColor"/><circle cx="13" cy="8" r="1" fill="currentColor"/><circle cx="13" cy="12.5" r="1" fill="currentColor"/>` },
  firewall: { label: 'Firewall', body: `<path d="M1.5 3.5h13v9h-13z M1.5 6.5h13M1.5 9.5h13M5.5 3.5v3M10.5 3.5v3M3.5 6.5v3M8 6.5v3M12.5 6.5v3M5.5 9.5v3M10.5 9.5v3" ${S}/>` },
  dns: { label: 'DNS', body: `<circle cx="8" cy="8" r="6.2" ${S}/><path d="M1.8 8h12.4M8 1.8c2 2 2 10.4 0 12.4M8 1.8c-2 2-2 10.4 0 12.4" ${S}/>` },
  cdn: { label: 'CDN', body: `<circle cx="8" cy="8" r="2" ${S}/><circle cx="2.8" cy="3.5" r="1.3" ${S}/><circle cx="13.2" cy="3.5" r="1.3" ${S}/><circle cx="2.8" cy="12.5" r="1.3" ${S}/><circle cx="13.2" cy="12.5" r="1.3" ${S}/><path d="M4 4.5l2.5 2M12 4.5l-2.5 2M4 11.5l2.5-2M12 11.5l-2.5-2" ${S}/>` },
  cache: { label: 'Cache', body: `<path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z" ${S}/>` },
  cloud: { label: 'Cloud', body: `<path d="M4.5 12.5h7.5a3 3 0 00.4-6A4.2 4.2 0 004.4 6a3.3 3.3 0 00.1 6.5z" ${S}/>` },
  server: { label: 'Server', body: `<rect x="2" y="2" width="12" height="5" rx="1" ${S}/><rect x="2" y="9" width="12" height="5" rx="1" ${S}/><circle cx="4.8" cy="4.5" r=".9" fill="currentColor"/><circle cx="4.8" cy="11.5" r=".9" fill="currentColor"/>` },
  phone: { label: 'Phone', body: `<rect x="4.5" y="1.5" width="7" height="13" rx="1.5" ${S}/><path d="M7 12.3h2" ${S}/>` },
  browser: { label: 'Browser', body: `<rect x="1.5" y="2.5" width="13" height="11" rx="1.5" ${S}/><path d="M1.5 5.5h13" ${S}/><circle cx="3.5" cy="4" r=".6" fill="currentColor"/><circle cx="5.3" cy="4" r=".6" fill="currentColor"/>` },
};
