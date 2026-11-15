/**
 * Wires the file-based engine into the game: created on the first user gesture (audio.ensure),
 * bus volumes from settings, synth fallbacks for sounds whose file is missing.
 */
import type * as THREE from 'three';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import { settings } from '../core/settings';
import { controlFx } from '../interact/controls';
import { AudioEngine, type PlayOpts } from './engine';
import type { SoundId } from './registry';

let engine: AudioEngine | null = null;

/** Old synthesised sounds stand in for missing files (never blocks, never throws). */
const SYNTH: Partial<Record<SoundId, (o: PlayOpts) => void>> = {
  countdown_t10: () => audio.countTick(true),
  ignition: () => audio.rumbleShort(3),
  stage_thump: () => audio.bang(0.8),
  booster_sep: () => audio.bang(0.5),
  engine_cutoff: () => audio.clunk(0.7),
  master_alarm: () => audio.warning(true),
  switch_click: () => audio.click(),
  guard_flip: () => audio.clunk(0.3),
  button_press: () => audio.click(),
  quindar: () => audio.callout('info'),
  part_grab: () => audio.pickup(),
  snap_click: () => {
    audio.click();
    audio.clunk(0.5);
  },
  part_impact: (o) => audio.drop(o.volume ?? 0.3),
  throw_whoosh: () => audio.whoosh(0.3),
  ui_tick: () => audio.tick(0.8),
  airlock_hiss: () => audio.whoosh(0.9),
  hatch: () => audio.clunk(0.9),
  gas_puff: () => audio.whoosh(0.15),
  mission_complete: () => audio.callout('good'),
  failure: () => audio.callout('bad'),
};

function applyVolumes(): void {
  if (!engine) return;
  engine.setBusVolume('sfx', settings.sfxVolume);
  engine.setBusVolume('voice', settings.voiceVolume);
  engine.setBusVolume('ambient', settings.ambientVolume);
  engine.setBusVolume('music', settings.musicVolume);
}

/** Call once at start-up. The engine itself appears on the first gesture / Enter VR. */
export function installAudio(): void {
  audio.onReady = () => {
    if (engine || !audio.ctx || !audio.master) return;
    engine = new AudioEngine(audio.ctx, audio.master);
    engine.fallback = (id, o) => SYNTH[id]?.(o);
    applyVolumes();
    engine.preload();
  };
  audio.play = (id, o) => (engine ? engine.play(id, o) : SYNTH[id]?.(o ?? {}));
  audio.stop = (id, fade) => engine?.stop(id, fade);
  audio.event = (name, o) => engine?.event(name, o);
  audio.setFlight = (t, d, q) => engine?.setFlight(t, d, q);
  audio.hasFile = (id) => !!engine?.has(id);
  audio.follow = (camera: THREE.Camera) => {
    if (!engine) return;
    const l = engine.listener;
    camera.matrixWorld.decompose(l.position, l.quaternion, l.scale);
    l.updateMatrixWorld(true);
  };
  bus.on('settings-changed', applyVolumes);
  controlFx.sound = (id, strength = 1) => audio.play(id, { volume: strength });
}
