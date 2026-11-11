/** Tiny typed event bus used to decouple game systems. */

export interface GameEvents {
  /** The rocket tree changed (attach / detach / load). */
  'rocket-changed': void;
  /** Credits changed. */
  'credits-changed': void;
  /** Owned parts changed (bought, sold, picked up, dropped). */
  'inventory-changed': void;
  /** A whole new game state was installed (new game / continue). */
  'state-loaded': void;
  'settings-changed': void;
  /** Short message for the player (bottom of the screen). */
  toast: { text: string; kind?: 'info' | 'bad' | 'good' };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<string, Set<Handler<never>>>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  emit<K extends keyof GameEvents>(type: K, ...payload: GameEvents[K] extends void ? [] : [GameEvents[K]]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of set) (fn as Handler<unknown>)(payload[0]);
  }
}

export const bus = new EventBus();
