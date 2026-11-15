/**
 * Sound registry: one entry per sound ID. Files live in public/audio (see docs/ASSETS_TODO.md).
 * A missing file is silent (the engine falls back to the old synthesised sounds where one exists).
 */
export type Bus = 'sfx' | 'voice' | 'ambient' | 'music';
export const BUSES: Array<Bus | 'master'> = ['master', 'sfx', 'voice', 'ambient', 'music'];

export interface SoundDef {
  file: string;
  bus: Bus;
  mode: 'oneshot' | 'loop' | 'fit';
  volume: number;
  positional?: boolean;
  /** +- fraction of random pitch per play. */
  pitchRandom?: number;
  maxInstances?: number;
  /** Seconds into the file that must land on the game event (e.g. the spoken "liftoff"). */
  syncPoint?: number;
  /** Routed through the engine chain: lowpass by air density, ducked by voice. */
  engine?: boolean;
}

const s = (file: string, bus: Bus, mode: SoundDef['mode'], volume: number, extra: Partial<SoundDef> = {}): SoundDef => ({ file: `audio/${file}`, bus, mode, volume, ...extra });

/** Flight Director lines (one voice file each, optional). */
export const FD_LINES = [
  'controls', 'power', 'fuel', 'arm', 'hold', 'ignition', 'liftoff', 'throttle_up', 'maxq', 'throttle_back', 'stage', 'coast', 'prograde',
  'circularize', 'orbit', 'seat_release', 'tli', 'transfer', 'correction', 'brake', 'lunar_orbit', 'complete', 'failed',
] as const;
export type FdLine = (typeof FD_LINES)[number];

const base = {
  countdown_t60: s('countdown_t60.ogg', 'voice', 'oneshot', 0.9),
  countdown_t10: s('countdown_t10.ogg', 'voice', 'oneshot', 1, { syncPoint: 10 }),
  ignition: s('ignition.ogg', 'sfx', 'oneshot', 1, { engine: true }),
  engine_loop: s('engine_loop.ogg', 'sfx', 'loop', 0.9, { engine: true }),
  maxq_rattle: s('maxq_rattle.ogg', 'sfx', 'loop', 0.6, { engine: true }),
  stage_thump: s('stage_thump.ogg', 'sfx', 'oneshot', 1),
  booster_sep: s('booster_sep.ogg', 'sfx', 'oneshot', 0.9),
  engine_cutoff: s('engine_cutoff.ogg', 'sfx', 'oneshot', 0.8),
  wind_loop: s('wind_loop.ogg', 'sfx', 'loop', 0.5, { engine: true }),
  cabin_fan_loop: s('cabin_fan_loop.ogg', 'ambient', 'loop', 0.25),
  master_alarm: s('master_alarm.ogg', 'sfx', 'fit', 0.7, { maxInstances: 1 }),
  switch_click: s('switch_click.ogg', 'sfx', 'oneshot', 0.7, { positional: true, pitchRandom: 0.06, maxInstances: 4 }),
  guard_flip: s('guard_flip.ogg', 'sfx', 'oneshot', 0.7, { positional: true, pitchRandom: 0.04 }),
  button_press: s('button_press.ogg', 'sfx', 'oneshot', 0.7, { positional: true, pitchRandom: 0.05, maxInstances: 4 }),
  quindar: s('quindar.ogg', 'voice', 'oneshot', 0.35, { maxInstances: 1 }),
  part_grab: s('part_grab.ogg', 'sfx', 'oneshot', 0.5, { positional: true, pitchRandom: 0.1, maxInstances: 3 }),
  snap_click: s('snap_click.ogg', 'sfx', 'oneshot', 0.9, { positional: true, pitchRandom: 0.04 }),
  part_impact: s('part_impact.ogg', 'sfx', 'oneshot', 0.8, { positional: true, pitchRandom: 0.15, maxInstances: 6 }),
  throw_whoosh: s('throw_whoosh.ogg', 'sfx', 'oneshot', 0.5, { positional: true, pitchRandom: 0.1, maxInstances: 2 }),
  ui_tick: s('ui_tick.ogg', 'sfx', 'oneshot', 0.4, { pitchRandom: 0.03, maxInstances: 4 }),
  airlock_hiss: s('airlock_hiss.ogg', 'sfx', 'fit', 0.7),
  hatch: s('hatch.ogg', 'sfx', 'oneshot', 0.9, { positional: true }),
  suit_breath_loop: s('suit_breath_loop.ogg', 'ambient', 'loop', 0.35),
  gas_puff: s('gas_puff.ogg', 'sfx', 'oneshot', 0.5, { pitchRandom: 0.12, maxInstances: 3 }),
  mission_complete: s('mission_complete.ogg', 'music', 'oneshot', 0.8),
  failure: s('failure.ogg', 'music', 'oneshot', 0.8),
} satisfies Record<string, SoundDef>;

export type SoundId = keyof typeof base | `fd_line_${FdLine}`;

export const REGISTRY: Record<SoundId, SoundDef> = {
  ...base,
  ...(Object.fromEntries(FD_LINES.map((k) => [`fd_line_${k}`, s(`fd_line_${k}.ogg`, 'voice', 'oneshot', 1, { maxInstances: 1 })])) as Record<`fd_line_${FdLine}`, SoundDef>),
};

/** Named game events -> sounds to start (a leading '-' stops a loop). */
export const EVENTS: Record<string, string[]> = {
  countdown_start: ['countdown_t60', 'cabin_fan_loop'],
  ignition: ['ignition', 'engine_loop', 'wind_loop'],
  maxq_on: ['maxq_rattle'],
  maxq_off: ['-maxq_rattle'],
  staging: ['stage_thump'],
  booster_sep: ['booster_sep'],
  engine_cutoff: ['engine_cutoff', '-engine_loop', '-maxq_rattle'],
  engine_restart: ['engine_loop'],
  alarm: ['master_alarm'],
  radio: ['quindar'],
  airlock: ['airlock_hiss'],
  hatch: ['hatch'],
  eva_start: ['suit_breath_loop', '-cabin_fan_loop'],
  eva_end: ['-suit_breath_loop', 'cabin_fan_loop'],
  complete: ['mission_complete', '-engine_loop', '-wind_loop', '-maxq_rattle'],
  failed: ['failure', '-engine_loop', '-wind_loop', '-maxq_rattle', '-master_alarm'],
  flight_end: ['-engine_loop', '-wind_loop', '-maxq_rattle', '-cabin_fan_loop', '-suit_breath_loop', '-master_alarm'],
};
