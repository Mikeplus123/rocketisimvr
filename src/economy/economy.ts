/**
 * Money and shop rules. Pure logic on the game state (no Three.js, no DOM).
 *
 * "Spare" money: whatever credits are left after building. It will carry to
 * the next mission in a later milestone, so thrifty designs are rewarded.
 */
import { CONFIG } from '../config';
import { bus } from '../core/events';
import type { GameState, ItemState } from '../core/state';
import { store } from '../core/store';
import { getDef } from '../parts/catalog';
import type { PartDef } from '../parts/types';

export type BuyResult = { ok: true; item: ItemState } | { ok: false; reason: string };

export function isSandbox(state: GameState = store.state): boolean {
  return state.difficulty === 'sandbox';
}

/** Credits available right now (Infinity in sandbox). */
export function credits(state: GameState = store.state): number {
  return isSandbox(state) ? Infinity : state.credits;
}

/** Money left over - carried to the next mission later. */
export function spare(state: GameState = store.state): number {
  return credits(state);
}

export function price(def: PartDef, state: GameState = store.state): number {
  return Math.round(def.cost * CONFIG.economy.priceMultiplier[state.difficulty]);
}

export function isUnlocked(def: PartDef, state: GameState = store.state): boolean {
  return def.tier <= CONFIG.economy.startingTier[state.difficulty];
}

export function canAfford(def: PartDef, state: GameState = store.state): boolean {
  return credits(state) >= price(def, state);
}

/** Number of owned parts that are not on the rocket. */
export function looseCount(state: GameState = store.state): number {
  return Object.keys(state.items).length - Object.keys(state.rocket.nodes).length;
}

/** How many unattached copies of a part the player owns. */
export function ownedLoose(defId: string, state: GameState = store.state): string[] {
  return Object.values(state.items)
    .filter((i) => i.defId === defId && !state.rocket.nodes[i.uid])
    .map((i) => i.uid);
}

export function buy(defId: string, state: GameState = store.state): BuyResult {
  const def = getDef(defId);
  if (!isUnlocked(def, state)) return { ok: false, reason: `Tier ${def.tier} parts unlock later` };
  if (!canAfford(def, state)) return { ok: false, reason: 'Not enough credits' };
  if (looseCount(state) >= CONFIG.building.looseSlots) {
    return { ok: false, reason: 'Delivery bay is full - attach or sell parts first' };
  }
  const paid = price(def, state);
  if (!isSandbox(state)) state.credits -= paid;
  const item: ItemState = { uid: `i${state.nextUid++}`, defId, paid, everAttached: false };
  state.items[item.uid] = item;
  bus.emit('credits-changed');
  bus.emit('inventory-changed');
  return { ok: true, item };
}

/** Refund for selling an unattached part: 100 % if never used, 80 % after. */
export function refundValue(item: ItemState): number {
  const rate = item.everAttached ? CONFIG.economy.refundUsed : CONFIG.economy.refundUnused;
  return Math.round(item.paid * rate);
}

export function sell(uid: string, state: GameState = store.state): number | null {
  const item = state.items[uid];
  if (!item || state.rocket.nodes[uid]) return null;
  const value = refundValue(item);
  if (!isSandbox(state)) state.credits += value;
  delete state.items[uid];
  delete state.loose[uid];
  bus.emit('credits-changed');
  bus.emit('inventory-changed');
  return value;
}

export function formatCredits(n: number): string {
  if (!isFinite(n)) return '∞';
  return Math.round(n).toLocaleString('en-US');
}
