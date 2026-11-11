/** Holds the current game state object (replaced on New Game / Continue). */
import { newGameState, type GameState } from './state';

export const store: { state: GameState } = { state: newGameState('sandbox') };
