/** Player settings (graphics, mouse, volume), persisted separately from saves. */
import { CONFIG, type Quality } from '../config';
import { bus } from './events';

export interface Settings {
  quality: Quality;
  /** Multiplier on the base mouse sensitivity (0.2 .. 3). */
  sensitivity: number;
  mouseSmoothing: boolean;
  /** 0 .. 1 */
  volume: number;
  /** Bus volumes 0 .. 1 (under the master volume). */
  sfxVolume: number;
  voiceVolume: number;
  ambientVolume: number;
  musicVolume: number;
  /** First-time learning cards in flight. */
  learningCards: boolean;
  /** Head bob / camera tilt intensity 0..1 (motion sickness). */
  headBob: number;
  /** VR render resolution scale 0.8 .. 1.0. */
  xrScale: number;
  locomotion: 'smooth' | 'teleport';
  /** Comfort vignette while moving in VR. */
  vignette: boolean;
  /** Snap turn angle (degrees). */
  snapTurn: number;
  /** VR seated play: the floor is raised by 0.4 m. */
  seated: boolean;
}

const KEY = 'rocketsim.settings.v1';

const DEFAULTS: Settings = {
  quality: 'medium',
  sensitivity: 1,
  mouseSmoothing: true,
  volume: CONFIG.audio.masterVolume,
  sfxVolume: 1,
  voiceVolume: 1,
  ambientVolume: 0.8,
  musicVolume: 0.7,
  learningCards: true,
  headBob: 1,
  xrScale: 0.8,
  locomotion: 'smooth',
  vignette: true,
  snapTurn: 30,
  seated: false,
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULTS };
}

export const settings: Settings = load();

export function updateSettings(patch: Partial<Settings>): void {
  Object.assign(settings, patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
  bus.emit('settings-changed');
}
