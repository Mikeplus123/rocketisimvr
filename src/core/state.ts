/**
 * Game state: one plain serializable object (money, owned parts, rocket tree,
 * difficulty). Everything else in the game is derived from it.
 */
import { CONFIG, startingBudget, type Difficulty, type StoryDifficulty } from '../config';
import { createTree, type RocketTree } from '../building/rocketTree';

export interface ItemState {
  uid: string;
  defId: string;
  /** Price actually paid (for refunds). */
  paid: number;
  /** Was ever attached to a rocket -> lower refund. */
  everAttached: boolean;
  /** Story: 0 = perfect .. 1 = wrecked. Missing = undamaged. */
  damage?: number;
  /** Story: false until the player has seen it (Salvage Log). Missing = known. */
  found?: boolean;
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

/** Where the story is (Act 0 = the field and the facility, before launch). */
export type StoryLocation = 'field' | 'facility' | 'flight';

/** Power system save data (see story/power.ts). */
export interface PowerSave {
  fuel: number;
  running: boolean;
  battery: number;
  switches: Record<string, boolean>;
  tripped: boolean;
}

/** Everything the story needs on top of the sandbox state. */
export interface StoryState {
  act: number;
  location: StoryLocation;
  /** One-way flags: picked up the flashlight, opened the gate, heard a radio call... */
  flags: Record<string, boolean>;
  /** Flashlight battery 0..1. */
  flashlight: number;
  /** Spare flashlight batteries carried (picked up). */
  batteries: number;
  /** Ids of notes found, in order. */
  notes: string[];
  /** Ids of world pickups already taken (parts, cans, batteries, modules). */
  taken: string[];
  /** Storm timer: seconds left before the second wave. */
  timeLeft: number;
  /** Cockpit modules found (ids) and installed in the capsule. */
  modules: string[];
  installed: string[];
  power?: PowerSave;
  /** Player pose when saved. */
  pose?: { x: number; y: number; z: number; yaw: number };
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
  /** Story mode only. */
  story?: StoryState;
}

export function newStoryState(d: StoryDifficulty): StoryState {
  return {
    act: 0,
    location: 'field',
    flags: {},
    flashlight: 1,
    batteries: 0,
    notes: [],
    taken: [],
    timeLeft: CONFIG.story.stormTimer[d],
    modules: [],
    installed: [],
  };
}

export function newGameState(difficulty: Difficulty): GameState {
  // Story mode has no money: parts are scavenged.
  const budget = difficulty === 'sandbox' ? startingBudget(difficulty) : 0;
  return {
    version: 1,
    difficulty,
    credits: isFinite(budget) ? budget : 0,
    budget: isFinite(budget) ? budget : 0,
    nextUid: 1,
    items: {},
    loose: {},
    rocket: createTree(),
    story: difficulty === 'sandbox' ? undefined : newStoryState(difficulty),
  };
}

export function isStory(state: GameState): boolean {
  return state.difficulty !== 'sandbox' && !!state.story;
}

export function isSandbox(state: GameState): boolean {
  return state.difficulty === 'sandbox';
}
