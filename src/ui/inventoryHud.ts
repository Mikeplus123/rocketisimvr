/**
 * Minimal inventory HUD: only the icon of the item in hand and four dots
 * (filled = slot used, bright = current). It appears when something changes
 * and fades out after two seconds.
 */
import { SLOTS, itemKind, type Inventory, type ItemKind } from '../player/inventory';
import { el } from './format';

const ICONS: Record<ItemKind, string> = {
  flashlight: '<path d="M4 13h13l5-4h6v14h-6l-5-4H4z"/><path d="M22 9v14" />',
  radio: '<rect x="10" y="10" width="13" height="19" rx="2"/><path d="M13 10V3"/><path d="M13 22h7M13 25h7"/><rect x="13" y="13" width="7" height="5"/>',
  keycard: '<rect x="4" y="8" width="24" height="16" rx="2"/><path d="M4 13h24"/><rect x="7" y="15" width="6" height="7"/><path d="M16 17h9M16 20h6"/>',
  can: '<path d="M7 11h14l4 4v13H7z"/><path d="M10 11V7h8v4"/><path d="M10 16l10 9M20 16l-10 9"/>',
  module: '<rect x="6" y="9" width="20" height="14" rx="1"/><path d="M10 13h7v6h-7zM20 13h3M20 16h3M20 19h3M11 23v4M21 23v4"/>',
};

export class InventoryHud {
  private root: HTMLDivElement;
  private icon: HTMLDivElement;
  private bar: HTMLDivElement;
  private dots: HTMLDivElement;
  private seen = -1;
  private timer = 0;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'inv');
    this.icon = el('div', 'inv-icon');
    this.bar = el('div', 'inv-bar', '<i></i>');
    this.dots = el('div', 'inv-dots');
    this.root.append(this.icon, this.bar, this.dots);
    parent.append(this.root);
  }

  /** @param battery flashlight charge 0..1 (shown as a thin line while the flashlight is in hand) */
  update(dt: number, inv: Inventory | null, battery: number, flashOn: boolean): void {
    if (!inv) {
      this.root.classList.remove('show');
      this.seen = -1;
      return;
    }
    const low = battery < 0.2 && inv.held === 'flashlight' && flashOn;
    if (inv.version !== this.seen) {
      this.seen = inv.version;
      this.timer = 2;
      const held = inv.held;
      this.icon.innerHTML = held ? `<svg viewBox="0 0 32 32">${ICONS[itemKind(held)]}</svg>` : '';
      let dots = '';
      for (let i = 0; i < SLOTS; i++) dots += `<span class="${inv.slots[i] ? 'has' : ''}${i === inv.current ? ' cur' : ''}"></span>`;
      this.dots.innerHTML = dots;
    }
    this.bar.classList.toggle('on', inv.held === 'flashlight');
    (this.bar.firstElementChild as HTMLElement).style.width = `${Math.round(battery * 100)}%`;
    this.bar.classList.toggle('low', battery < 0.25);
    this.timer = Math.max(low ? 0.5 : 0, this.timer - dt);
    this.root.classList.toggle('show', this.timer > 0);
  }
}
