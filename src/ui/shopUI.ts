/** The shop terminal UI: category tabs, part cards, buy and sell. */
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import { store } from '../core/store';
import { canAfford, credits, formatCredits, isUnlocked, price, refundValue, type BuyResult } from '../economy/economy';
import { PART_LIST, getDef } from '../parts/catalog';
import { partIcon } from '../parts/icons';
import { CATEGORY_LABELS, FUEL_LABELS, type Category, type PartDef } from '../parts/types';
import type { ItemState } from '../core/state';
import { el, fmtMass, fmtThrust } from './format';

type Tab = Category | 'owned';
const TABS: Tab[] = ['tank', 'engine', 'structure', 'control', 'top', 'payload', 'brain', 'owned'];

const yes = (b: boolean) => (b ? 'Yes' : 'No');

/** Key stats shown on a part card, as [label, value] pairs. */
export function partStats(def: PartDef): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (def.engine) {
    const e = def.engine;
    out.push(['Thrust', e.thrustSL > 0 ? `${fmtThrust(e.thrustSL)} (${fmtThrust(e.thrustVac)} in space)` : `${fmtThrust(e.thrustVac)} - space only`]);
    out.push(['Efficiency', e.ispSL > 0 ? `${e.ispSL} s (${e.ispVac} s in space)` : `${e.ispVac} s`]);
    out.push(['Fuel', FUEL_LABELS[e.fuelType] + (def.tank ? ` - ${fmtMass(def.tank.fuelMass)} built in` : '')]);
    out.push(['Throttle / Steer', `${yes(e.throttleable)} / ${yes(e.gimbal)}`]);
    out.push(['Restart', yes(e.restartable)]);
  } else if (def.tank) {
    out.push(['Fuel', FUEL_LABELS[def.tank.fuelType]]);
    out.push(['Fuel mass', fmtMass(def.tank.fuelMass)]);
  }
  if (def.structure) {
    out.push(['Strength', `${def.structure.strength} t`]);
    if (def.structure.separator) out.push(['Type', def.structure.separator === 'stack' ? 'Stage separator' : 'Side separator']);
  }
  if (def.control) {
    out.push(['Control', `${Math.round(def.control.authority * 100)} %`]);
    out.push(['Works in', [def.control.atmosphere ? 'air' : '', def.control.vacuum ? 'space' : ''].filter(Boolean).join(' + ')]);
  }
  if (def.category === 'top') out.push(['Drag', `${Math.round(def.drag * 100)} % of a flat top`]);
  if (def.brain) out.push(['Assists', def.brain.assists.join(', ')]);
  if (def.payload) out.push(['Mission', def.payload.missionTag]);
  out.push([def.tank && !def.engine ? 'Empty mass' : 'Mass', fmtMass(def.dryMass)]);
  if (def.size !== 'radial') out.push(['Size', `${def.size} - ${CONFIG.sizes[def.size]} m`]);
  else out.push(['Mounting', 'Side of a tank']);
  return out;
}

export interface ShopActions {
  /** Buys a part through the part lifecycle (creates it and starts the delivery). */
  buy(defId: string): BuyResult;
  /** Sells an unattached part through the part lifecycle. */
  sell(uid: string): number | null;
  close(): void;
}

export class ShopUI {
  private root: HTMLDivElement;
  private cards: HTMLDivElement;
  private tabsEl: HTMLDivElement;
  private wallet: HTMLDivElement;
  private footer: HTMLElement;
  private tab: Tab = 'tank';
  /** Story mode: the terminal is a read-only Salvage Log of found parts. */
  private salvage = false;
  private title!: HTMLHeadingElement;

  constructor(parent: HTMLElement, private actions: ShopActions) {
    this.root = el('div', 'overlay shop hidden');
    const win = el('div', 'window panel');
    const header = el('header', '', '<h1>PARTS SHOP</h1>');
    this.title = header.querySelector('h1')!;
    this.wallet = el('div', 'wallet');
    const close = el('button', 'btn small', 'Close  [Tab]');
    close.addEventListener('click', () => this.actions.close());
    header.append(this.wallet, close);
    this.tabsEl = el('div', 'tabs');
    this.cards = el('div', 'cards');
    this.footer = el('footer');
    win.append(header, this.tabsEl, this.cards, this.footer);
    this.root.append(win);
    parent.append(this.root);

    bus.on('credits-changed', () => this.visible && this.refresh());
    bus.on('inventory-changed', () => this.visible && this.refresh());
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(salvage = false): void {
    this.salvage = salvage;
    this.title.textContent = salvage ? 'SALVAGE LOG' : 'PARTS SHOP';
    this.root.classList.remove('hidden');
    this.refresh();
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  /** Programmatic tab switch (debug / screenshots). */
  selectTab(tab: Tab): void {
    this.tab = tab;
    this.refresh();
  }

  private owned(): ItemState[] {
    const s = store.state;
    return Object.values(s.items).filter((i) => !s.rocket.nodes[i.uid]);
  }

  private refresh(): void {
    if (this.salvage) {
      this.renderSalvage();
      return;
    }
    const s = store.state;
    this.wallet.classList.remove('hidden');
    this.wallet.innerHTML = `${formatCredits(credits())}<small>CREDITS</small>`;
    this.tabsEl.innerHTML = '';
    for (const t of TABS) {
      const label = t === 'owned' ? 'Owned' : CATEGORY_LABELS[t];
      const count = t === 'owned' ? `<span class="count">${this.owned().length}</span>` : '';
      const b = el('button', `tab${t === this.tab ? ' active' : ''}`, label + count);
      b.addEventListener('click', () => {
        audio.click();
        this.tab = t;
        this.refresh();
      });
      this.tabsEl.append(b);
    }
    const scroll = this.cards.scrollTop;
    this.cards.innerHTML = '';
    if (this.tab === 'owned') this.renderOwned();
    else PART_LIST.filter((p) => p.category === this.tab).forEach((p) => this.cards.append(this.card(p)));
    this.cards.scrollTop = scroll;
    const spare = s.difficulty === 'sandbox'
      ? 'Sandbox: unlimited credits, every tier unlocked.'
      : 'Credits you do not spend are kept as spare money for the next mission.';
    this.footer.innerHTML = `<span>${spare}</span><span>Unused parts sell back for 100 %, used parts for ${Math.round(CONFIG.economy.refundUsed * 100)} %.</span>`;
  }

  private statsHtml(def: PartDef): string {
    return partStats(def).map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
  }

  private card(def: PartDef): HTMLDivElement {
    const unlocked = isUnlocked(def);
    const afford = canAfford(def);
    const c = el('div', `card${unlocked ? '' : ' locked'}`);
    c.dataset.part = def.id;
    c.innerHTML = `
      <img src="${partIcon(def.id)}" alt="">
      <div class="body">
        <div class="name">${def.name}</div>
        <div class="meta"><span class="badge">TIER ${def.tier}</span><span>${CATEGORY_LABELS[def.category].toUpperCase()}</span></div>
        <div class="stats">${this.statsHtml(def)}</div>
        <div class="desc">${def.description}</div>
        <div class="real">${def.realWorld}</div>
        <div class="buyrow"><span class="price${afford ? '' : ' cant'}">${formatCredits(price(def))} cr</span></div>
      </div>`;
    const btn = el('button', 'btn small', unlocked ? 'Buy' : `Locked - tier ${def.tier}`);
    btn.disabled = !unlocked || !afford;
    btn.addEventListener('click', () => {
      const res = this.actions.buy(def.id);
      if (!res.ok) {
        audio.error();
        bus.emit('toast', { text: res.reason, kind: 'bad' });
        return;
      }
      audio.buy();
      // refresh() rebuilt the cards; flash the new copy of this card
      const fresh = this.cards.querySelector(`[data-part="${def.id}"]`);
      fresh?.classList.add('bought');
    });
    c.querySelector('.buyrow')!.append(btn);
    return c;
  }

  /** Story: every part found so far, where it is, its condition and key stats. */
  private renderSalvage(): void {
    const s = store.state;
    this.wallet.classList.add('hidden');
    this.tabsEl.innerHTML = '';
    this.cards.innerHTML = '';
    const items = Object.values(s.items).filter((i) => i.found !== false);
    if (!items.length) {
      this.cards.append(el('div', 'empty', 'NO PARTS FOUND YET - SEARCH THE WAREHOUSE, THE PROPULSION LAB AND THE STORAGE BUNKER'));
    }
    for (const item of items) {
      const def = getDef(item.defId);
      const dmg = item.damage ?? 0;
      const where = s.rocket.nodes[item.uid] ? 'ON THE ROCKET' : 'SPARE';
      const cond = dmg <= 0 ? '<div class="cond good">Condition: good</div>'
        : `<div class="cond bad">Condition: damaged ${Math.round(dmg * 100)} % - ${def.engine && !def.tank ? 'lower thrust, overheats' : def.tank ? 'leaks propellant in flight' : 'may fail under load'}</div>`;
      const c = el('div', 'card');
      c.innerHTML = `
        <img src="${partIcon(def.id)}" alt="">
        <div class="body">
          <div class="name">${def.name}</div>
          <div class="meta"><span class="badge">${where}</span><span>${CATEGORY_LABELS[def.category].toUpperCase()}</span></div>
          <div class="stats">${this.statsHtml(def)}</div>
          ${cond}
          <div class="real">${def.realWorld}</div>
        </div>`;
      this.cards.append(c);
    }
    this.footer.innerHTML = '<span>Damaged parts can be repaired at the workbench (time + power).</span><span>Big parts travel by rail cart and crane; small parts by hand.</span>';
  }

  private renderOwned(): void {
    const items = this.owned();
    if (!items.length) {
      this.cards.append(el('div', 'empty', 'NO SPARE PARTS - EVERYTHING YOU OWN IS ON THE ROCKET'));
      return;
    }
    for (const item of items) {
      const def = getDef(item.defId);
      const value = refundValue(item);
      const c = el('div', 'card');
      c.innerHTML = `
        <img src="${partIcon(def.id)}" alt="">
        <div class="body">
          <div class="name">${def.name}</div>
          <div class="meta"><span class="badge">${item.everAttached ? 'USED' : 'UNUSED'}</span><span>PAID ${formatCredits(item.paid)} CR</span></div>
          <div class="desc">${item.everAttached
            ? `Has been attached before: sells for ${Math.round(CONFIG.economy.refundUsed * 100)} % of its price.`
            : 'Never attached: full refund.'}</div>
          <div class="buyrow"><span class="price">+${formatCredits(value)} cr</span></div>
        </div>`;
      const btn = el('button', 'btn small', 'Sell');
      btn.addEventListener('click', () => {
        if (this.actions.sell(item.uid) !== null) audio.sell();
      });
      c.querySelector('.buyrow')!.append(btn);
      this.cards.append(c);
    }
  }
}
