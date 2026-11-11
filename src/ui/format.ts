/** Player-friendly number formatting shared by the HUD, shop and wall display. */

export function fmtDv(ms: number): string {
  return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)} km/s`;
}

export function fmtMass(kg: number): string {
  if (kg >= 1000) return `${(kg / 1000).toFixed(kg >= 100000 ? 0 : 1)} t`;
  return `${Math.round(kg)} kg`;
}

export function fmtTime(s: number): string {
  if (!isFinite(s) || s <= 0) return '-';
  if (s < 100) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  if (s < 86400 * 2) return `${(s / 3600).toFixed(1)} h`;
  return `${Math.round(s / 86400)} days`;
}

export function fmtThrust(kn: number): string {
  if (kn < 1) return `${(kn * 1000).toFixed(0)} N`;
  return `${kn.toLocaleString('en-US')} kN`;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', html = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (html) e.innerHTML = html;
  return e;
}
