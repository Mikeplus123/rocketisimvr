/**
 * Game state: one plain serializable object (money, owned parts, rocket tree,
 * difficulty). Everything else in the game is derived from it.
 */
import { startingBudget, type Difficulty } from '../config';
import { createTree, type RocketTree } from '../building/rocketTree';

export interface ItemState {
  uid: string;
  defId: string;
  /** Price actually paid (for refunds). */
  paid: number;
  /** Was ever attached to a rocket -> lower refund. */
  everAttached: boolean;
}

/** A part standing on the hangar floor / delivery pad. */
export interface LooseState {
  x: number;
  z: number;
  /** Height of the part's base (0 = floor). Missing in old saves. */
  y?: number;
  rotY: number;
  /** Delivery pad index, or -1 when dropped on the open floor. */
  pad: number;
}

export interface GameState {
  version: 1;
  difficulty: Difficulty;
  /**
   * Spare money. Whatever is left after a mission carries to the next one
   * (later milestone). Ignored in sandbox.
   */
  credits: number;
  /** Budget this build started with (for "cost vs budget"). 0 in sandbox. */
  budget: number;
  nextUid: number;
  /** Every part instance the player owns. */
  items: Record<string, ItemState>;
  /** Owned parts that are not attached to the rocket. */
  loose: Record<string, LooseState>;
  rocket: RocketTree;
  /** Lift height when saved (parts may rest on the deck). The lift loads parked. */
  liftHeight?: number;
}

export function newGameState(difficulty: Difficulty): GameState {
  const budget = startingBudget(difficulty);
  return {
    version: 1,
    difficulty,
    credits: isFinite(budget) ? budget : 0,
    budget: isFinite(budget) ? budget : 0,
    nextUid: 1,
    items: {},
    loose: {},
    rocket: createTree(),
  };
}

export function isSandbox(state: GameState): boolean {
  return state.difficulty === 'sandbox';
}
