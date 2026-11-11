/**
 * ALL tunable numbers live here. Nothing in this file imports Three.js so it
 * can be shared by the pure simulation code and by tests.
 */

export type Difficulty = 'sandbox' | 'normal' | 'hard';
export type Quality = 'low' | 'medium' | 'high';

export const CONFIG = {
  /** Blueprint hologram colour used by every piece of design / info UI. */
  colors: {
    holo: 0x4fc3f7,
    holoCss: '#4FC3F7',
    holoDim: '#1d6f96',
    bad: 0xff5a4f,
    badCss: '#FF5A4F',
    good: 0x6ee7a0,
    goodCss: '#6EE7A0',
    warn: 0xffd166,
    warnCss: '#FFD166',
    enamel: 0xf2f3f1,
    aluminum: 0xb9bec4,
    foam: 0xc8642a,
    carbon: 0x1b1d21,
    safetyYellow: 0xf2b705,
    steel: 0x5d6570,
    floor: 0x9aa0a6,
    wall: 0xd9dde0,
  },

  /** Physical constants (real scale). */
  physics: {
    g0: 9.81,
    /** Delta-v targets shown as markers on the RANGE bar (m/s). */
    targets: [
      { id: 'space', label: 'Space', dv: 2000 },
      { id: 'orbit', label: 'Orbit', dv: 9400 },
      { id: 'moon', label: 'Moon', dv: 12500 },
      { id: 'mars', label: 'Mars', dv: 13500 },
    ],
    rangeBarMax: 15000,
    twrRed: 1.0,
    twrYellow: 1.2,
    /** Barrowman-style approximations for centre of pressure. */
    aero: {
      noseCn: 2.0,
      finCnPerArea: 3.5,
      bodyCnPerPlanform: 0.1,
      /** Stability margin (in body diameters) needed for a "green" balance. */
      stableMargin: 0.5,
    },
  },

  /** Size classes: diameter in metres. */
  sizes: { S: 1.25, M: 2.5, L: 3.75 } as const,

  player: {
    eyeHeight: 1.72,
    radius: 0.42,
    walkSpeed: 5.2,
    sprintSpeed: 9.5,
    accel: 9.0,
    decel: 7.0,
    baseFov: 68,
    sprintFovBoost: 6,
    fovLerp: 6,
    bobAmplitude: 0.028,
    bobFrequency: 1.75,
    maxPitch: 1.5,
    mouseSensitivity: 0.0022,
    smoothingRate: 22,
    interactRange: 14,
    panelRange: 4.5,
    gravity: 22,
    stepHeight: 0.6,
  },

  building: {
    /** Max distance from the eye to a node that can be targeted (m). */
    reach: 22,
    /** Perpendicular ray-to-node distance that counts as "near" (m). */
    snapRadius: 1.1,
    /** Crosshair on the rocket: nodes within this distance (+ node radius) of the hit point. */
    hitSnapRadius: 2.6,
    /** Parts that can stack or side-mount stack only when aimed within this height of the node. */
    stackPreferDistance: 0.9,
    mountSnapRadius: 3.0,
    radialAngleStep: Math.PI / 12,
    /** Shift + scroll. */
    radialFineStep: Math.PI / 180 * 3,
    radialHeightStep: 0.25,
    symmetryModes: [1, 2, 3, 4],
    attachAnimTime: 0.25,
    attachOvershoot: 1.3,
    cameraShake: 0.03,
    /** Held part: critically damped spring stiffness (rad/s) for the lightest parts. */
    holdOmega: 19,
    /** How much heavier parts lag: omega / (1 + k * log10(1 + kg / 50)). */
    holdMassLag: 0.32,
    /** Lean of the held part into its own motion (rad per m/s), clamped to holdMaxLean. */
    holdLean: 0.025,
    holdMaxLean: 0.1,
    looseSlots: 24,
  },

  /** Loose part physics (dropped parts). */
  partPhysics: {
    gravity: 18,
    /** Fraction of the impact speed that bounces back. */
    bounce: 0.28,
    /** Below this impact speed (m/s) a part just settles. */
    restSpeed: 1.1,
    groundFriction: 7,
    /** Tilt spring that stands a dropped part upright again. */
    tiltOmega: 13,
    tiltDamping: 0.45,
  },

  elevator: {
    maxHeight: 45,
    speed: 5.5,
    accel: 5,
  },

  /** World layout (metres). Hangar interior is centred on the origin. */
  world: {
    hangar: { halfWidth: 30, halfLength: 48, height: 54, doorWidth: 46, doorHeight: 46 },
    mount: { x: 0, z: -14, size: 8.5, height: 1.1 },
    spawn: { x: 1.5, z: 33, yaw: 0 },
    terminal: { x: 7.5, z: 9, yaw: -0.35 },
    wallDisplay: { width: 31, height: 15.5, y: 17.5 },
    tower: { x: -11.2, z: -14, width: 4, depth: 6 },
    elevator: { x: -6.9, z: -14, width: 4.6, depth: 5.4 },
    pads: { x0: 12.5, z0: -35, dx: 5.6, dz: 5.6, cols: 3, rows: 8 },
  },

  economy: {
    /** Cost of the cheapest sensible suborbital rocket; budgets derive from it. */
    referenceRocketCost: 3300,
    spare: { normal: 0.5, hard: 0.15 },
    refundUnused: 1.0,
    refundUsed: 0.8,
    startingTier: { sandbox: 3, normal: 1, hard: 1 } as Record<Difficulty, number>,
    /** Per-difficulty price multiplier (kept at 1 for now, hook for later). */
    priceMultiplier: { sandbox: 1, normal: 1, hard: 1 } as Record<Difficulty, number>,
    /** Enabled in a later milestone. */
    hard: { testStandCost: 150, launchFee: 400, reliabilityEnabled: true },
    deliveryTime: 1.5,
  },

  graphics: {
    low: { pixelRatio: 0.8, shadows: false, shadowMap: 0, post: false },
    medium: { pixelRatio: 1.0, shadows: true, shadowMap: 2048, post: true },
    high: { pixelRatio: 1.5, shadows: true, shadowMap: 4096, post: true },
    bloom: { intensity: 0.55, threshold: 1.05, smoothing: 0.2, radius: 0.72 },
    vignette: { offset: 0.32, darkness: 0.42 },
    exposure: 1.0,
  } as const,

  audio: { masterVolume: 0.7, ambientLevel: 0.11 },

  ui: { hintFadeSeconds: 16, autosaveSeconds: 20 },
};

/** Starting budget for a difficulty (Infinity for sandbox). */
export function startingBudget(d: Difficulty): number {
  if (d === 'sandbox') return Infinity;
  const spare = CONFIG.economy.spare[d];
  return Math.round((CONFIG.economy.referenceRocketCost * (1 + spare)) / 50) * 50;
}

export function sizeDiameter(size: 'S' | 'M' | 'L'): number {
  return CONFIG.sizes[size];
}
