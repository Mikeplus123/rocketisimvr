/**
 * Four item slots (story mode). One slot is "in hand" (shown as the
 * viewmodel). 1-4 or the wheel switch, E picks things up into the first free
 * slot, Q drops the item in hand. Key items (flashlight, radio, keycard)
 * cannot be dropped. Item ids: 'flashlight' | 'radio' | 'keycard' |
 * 'can:<id>' | 'mod:<id>'.
 */
export const SLOTS = 4;
export const KEY_ITEMS = ['flashlight', 'radio', 'keycard'];

export type ItemKind = 'flashlight' | 'radio' | 'keycard' | 'can' | 'module';

export function itemKind(id: string): ItemKind {
  if (id.startsWith('can:')) return 'can';
  if (id.startsWith('mod:')) return 'module';
  return id as ItemKind;
}

export class Inventory {
  readonly slots: Array<string | null> = new Array<string | null>(SLOTS).fill(null);
  current = 0;
  /** Bumped on every change (HUD / viewmodel refresh). */
  version = 0;

  get held(): string | null {
    return this.slots[this.current];
  }

  get full(): boolean {
    return this.slots.every((s) => s !== null);
  }

  has(id: string): boolean {
    return this.slots.includes(id);
  }

  clear(): void {
    this.slots.fill(null);
    this.current = 0;
    this.version++;
  }

  /** Puts the item into the first free slot and takes it in hand. False = no room. */
  add(id: string, select = true): boolean {
    if (this.has(id)) return true;
    const i = this.slots.indexOf(null);
    if (i < 0) return false;
    this.slots[i] = id;
    if (select) this.current = i;
    this.version++;
    return true;
  }

  remove(id: string): void {
    const i = this.slots.indexOf(id);
    if (i < 0) return;
    this.slots[i] = null;
    this.version++;
  }

  select(i: number): void {
    if (i < 0 || i >= SLOTS || i === this.current) return;
    this.current = i;
    this.version++;
  }

  /** Wheel: next / previous slot that holds something (stays put when there is none). */
  cycle(dir: number): void {
    for (let k = 1; k <= SLOTS; k++) {
      const i = (this.current + dir * k + SLOTS * 4) % SLOTS;
      if (this.slots[i]) return this.select(i);
    }
  }

  /** Key items follow the story flags (a continued save has them at once). */
  syncFlags(flags: Record<string, boolean | undefined>): void {
    for (const id of KEY_ITEMS) {
      if (flags[id] && !this.has(id)) this.add(id, !this.held);
      else if (!flags[id] && this.has(id)) this.remove(id);
    }
    // the keycard stays with the gate reader's use; nothing else is consumed by flags
  }
}
