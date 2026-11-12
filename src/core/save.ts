/**
 * Save / load to localStorage. Always wrapped in try/catch (private mode etc.).
 * Two slots: the Sandbox hangar and the Story run.
 */
import type { GameState } from './state';

export type SaveSlot = 'sandbox' | 'story';

const KEYS: Record<SaveSlot, string> = {
  sandbox: 'rocketsim.save.v1',
  story: 'rocketsim.story.v1',
};

export function slotOf(state: GameState): SaveSlot {
  return state.difficulty === 'sandbox' ? 'sandbox' : 'story';
}

export function saveGame(state: GameState): boolean {
  try {
    localStorage.setItem(KEYS[slotOf(state)], JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function loadGame(slot: SaveSlot): GameState | null {
  try {
    const raw = localStorage.getItem(KEYS[slot]);
    if (!raw) return null;
    const data = JSON.parse(raw) as GameState;
    if (data?.version !== 1 || !data.rocket || !data.items) return null;
    if (slot === 'story' && !data.story) return null;
    if (slot === 'sandbox' && data.difficulty !== 'sandbox') {
      // pre-story saves of Normal / Hard games load as sandbox
      data.difficulty = 'sandbox';
    }
    return data;
  } catch {
    return null;
  }
}

export function hasSave(slot: SaveSlot): boolean {
  try {
    return localStorage.getItem(KEYS[slot]) !== null;
  } catch {
    return false;
  }
}

export function clearSave(slot: SaveSlot): void {
  try {
    localStorage.removeItem(KEYS[slot]);
  } catch {
    /* ignore */
  }
}
