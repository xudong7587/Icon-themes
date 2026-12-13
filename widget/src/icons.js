import {html} from 'lit';
export const icon = path => html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${path}/></svg>`;
export const market = icon('M4 11v9h16v-9M2 8l2-5h16l2 5a3 3 0 0 1-5 2 3 3 0 0 1-5 0 3 3 0 0 1-5 0 3 3 0 0 1-5-2ZM9 20v-5h6v5');
export const more = icon('M5 12a.7.7 0 1 1 0 .1m7-.1a.7.7 0 1 1 0 .1m7-.1a.7.7 0 1 1 0 .1');
export const settings = icon('M3 6h3m5 0h10M3 18h10m5 0h3M6 6a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0m7 12a2.5 2.5 0 1 1 5 0 2.5 2.5 0 1 1-5 0');
export const full = icon('M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5');
export const restore = icon('M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5');
export const close = icon('M6 6l12 12M18 6 6 18');
