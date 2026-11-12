/**
 * ALL tunable numbers live here. Nothing in this file imports Three.js so it
 * can be shared by the pure simulation code and by tests.
 */

export type Difficulty = 'sandbox' | 'normal' | 'hard';
/** Story difficulties only. */
export type StoryDifficulty = 'normal' | 'hard';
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

  /** Flight simulation (real Earth, real scale). */
  flight: {
    earth: {
      /** Mean radius (m). */
      radius: 6_371_000,
      /** Gravitational parameter GM (m^3/s^2). */
      mu: 3.986004418e14,
      /** Sidereal rotation rate (rad/s): 465 m/s eastwards at the equator. */
      rotationRate: 7.2921159e-5,
      /** Air is treated as vacuum above this altitude (m). */
      atmosphereTop: 140_000,
      /** "Entering space" callout altitude (m). */
      spaceAlt: 70_000,
      /** A closed orbit needs its lowest point above this altitude (m). */
      orbitPeriapsis: 140_000,
    },
    /** The Moon: real mass / distance, circular orbit in the flight plane. */
    moon: {
      radius: 1_737_400,
      mu: 4.9048695e12,
      distance: 384_400_000,
      /** Sidereal month (s). */
      period: 27.321661 * 86400,
      /** Angle of the Moon around the Earth at t = 0 (rad). */
      phase0: 2.2,
    },
    /** Fixed physics step (s): 50 Hz. */
    dt: 0.02,
    /** Throttle response time constant (s). */
    throttleLag: 0.3,
    /** Engine spool-up time at ignition (s). */
    spoolLiquid: 1.6,
    spoolSolid: 0.35,
    /** Max engine swivel (rad). */
    gimbalMax: (6 * Math.PI) / 180,
    /** Pitch rate while A / D is held (rad/s). */
    pitchRate: (9 * Math.PI) / 180,
    /** Built-in attitude thrusters of the flight computer (N*m) by brain level. */
    brainTorque: { 1: 6000, 2: 18000 } as Record<number, number>,
    /** Thrust of one RCS block per unit of control authority (N). */
    rcsForce: 6000,
    /** Fin steering force coefficient per unit of authority. */
    finControl: 1.2,
    drag: {
      /** Cd = base + perDrag * (part drag factor of the front-most part). */
      base: 0.12,
      perDrag: 0.72,
      /** Sideways (broadside) drag coefficient. */
      crossflow: 1.1,
      /** Extra drag around Mach 1 (multiplier peak). */
      transonic: 0.75,
    },
    /** Jet-stream style wind (eastward, m/s) so a climb is never perfectly calm. */
    wind: { peak: 18, altitude: 11_000, width: 4_500 },
    limits: {
      /** Dynamic pressure the airframe survives flying straight (Pa). */
      maxQ: 95_000,
      /** Dynamic pressure x angle of attack limit (Pa*rad): turning in thick air. */
      qAlpha: 9_000,
      /** Skin temperature limit (K). */
      temperature: 1250,
      /** Touchdown faster than this is a crash (m/s). */
      landingSpeed: 6,
    },
    heat: {
      /** Sutton-Graves constant for Earth air (W/m^2 with rho in kg/m^3, v in m/s). */
      k: 2.4e-4,
      /** Skin heat capacity per area (J/m^2/K). */
      capacity: 15_000,
      emissivity: 0.8,
      ambient: 290,
    },
    /** Time-warp factors; the sim picks the highest allowed one <= the request. */
    warpLevels: [1, 2, 4, 10, 50, 100, 1000, 10000, 50000],
    /** Warp above 1000x only this far from Earth / the Moon (m). */
    farWarpAltitude: 20_000_000,
    /** Seconds between telemetry samples. */
    telemetryInterval: 0.5,
    /** Debris is simulated for this long after separation (s). */
    debrisLifetime: 900,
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
    /**
     * Movement feel (phase 1.5). Bob is driven by distance walked, not time.
     * Too strong? lower bob* / sway* / roll* (or the Head bob slider in Settings);
     * too weak? raise them. Angles are in degrees.
     */
    feel: {
      /** Metres per step when walking / sprinting (sets the step rhythm). */
      stepWalk: 0.75,
      stepSprint: 1.05,
      /** Vertical dip per step (m). */
      bobWalk: 0.035,
      bobSprint: 0.06,
      /** Sideways sway, once per two steps (m). */
      swayWalk: 0.02,
      swaySprint: 0.035,
      /** Roll with the sway (deg). */
      rollWalk: 0.4,
      rollSprint: 0.8,
      /** 0 = plain sine, 1 = sharp cusp at foot-down. */
      footSharpness: 0.6,
      /** How fast the bob fades in with speed (1/s). */
      bobFadeIn: 7,
      /** Time for the camera to settle back to centre after stopping (s). */
      settleTime: 0.3,
      /** Roll into a strafe (deg). */
      strafeRollWalk: 1.5,
      strafeRollSprint: 2.5,
      /** Smoothing rate of all tilts (1/s). */
      tiltRate: 6,
      /** Forward pitch dip per m/s^2 of forward acceleration (deg) and its limit. */
      pitchDip: 0.11,
      pitchDipMax: 0.8,
      /** Extra lean when turning fast while sprinting (deg per rad/s) and its limit. */
      turnLean: 0.6,
      turnLeanMax: 2.0,
      /** How much of the bob a held part follows (0 = none, 1 = all of it). */
      heldBobFollow: 0.45,
    },
    stamina: {
      /** Seconds of continuous sprint from full. */
      sprintSeconds: 6,
      /** Regeneration starts this long after sprinting stops (s). */
      regenDelay: 1,
      /** Empty -> full while standing still (s); walking regenerates at `regenWalk` of that rate. */
      regenSeconds: 4,
      regenWalk: 0.55,
      /** After running empty, sprint is locked until stamina is back to this level. */
      resumeAt: 0.25,
      /** Sprint speed eases out over the last part of the stamina (fraction). */
      easeOut: 0.15,
      /** Low-stamina colour + breathing threshold. */
      low: 0.25,
      breathFrom: 0.4,
      /** The UI line fades out this long after stamina is full again (s). */
      hideDelay: 0.8,
    },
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
  },

  /** World layout (metres). Hangar interior is centred on the origin. */
  world: {
    hangar: { halfWidth: 30, halfLength: 48, height: 54, doorWidth: 46, doorHeight: 46 },
    mount: { x: 0, z: -14, size: 8.5, height: 1.1 },
    spawn: { x: 1.5, z: 33, yaw: 0 },
    terminal: { x: 7.5, z: 9, yaw: -0.35 },
    launchConsole: { x: -7.5, z: 9, yaw: 0.35 },
    /** Width of the door gap while building (m); the doors open fully for the rollout. */
    doorGap: 28,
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

  /**
   * Story mode ("Last Light"). Every per-difficulty number is { normal, hard }.
   * Times are real seconds of play (the storm timer pauses in menus).
   */
  story: {
    /** Real-time countdown to the second storm wave = the launch window (s). */
    stormTimer: { normal: 40 * 60, hard: 30 * 60 },
    /** Radio / alarm warnings at these remaining times (s). */
    warnings: [20 * 60, 10 * 60, 5 * 60, 2 * 60, 60],
    /** Diesel already in the generator at the start (litres). */
    generatorFuel: { normal: 20, hard: 10 },
    /** Fuel cans placed around the facility, litres each. */
    fuelCans: { normal: 6, hard: 4 },
    fuelCanLitres: 20,
    /** Chance that a scavenged part is damaged. */
    damageChance: { normal: 0.25, hard: 0.5 },
    /** Seconds between random storm surges (min, max). */
    surgeInterval: { normal: [170, 300], hard: [90, 170] } as Record<StoryDifficulty, [number, number]>,
    /** Chance per minute of flight of a random malfunction (more with damaged parts). */
    malfunctionsPerMinute: { normal: 0.25, hard: 0.7 },
    /** Flashlight battery life at full charge (s) and one battery pickup (fraction). */
    flashlightLife: 420,
    batteryPickup: 0.6,
    /** Seconds of subtitle per character (min 2.4 s per line). */
    subtitleCharTime: 0.055,
    /** Act 2: transmit the restart signal within this distance of the Moon's centre (m). */
    transmitRange: 40_000_000,
    /**
     * Van Allen belts: dose rate (units per hour) by altitude band and the limit.
     * A direct crossing after TLI costs ~3 units; lingering in the belts is fatal.
     */
    radiation: {
      bands: [
        { from: 1_000_000, to: 6_000_000, rate: 1.6 },
        { from: 13_000_000, to: 60_000_000, rate: 0.5 },
      ],
      limit: 12,
    },
  },

  /**
   * Facility power (story). Gameplay-compressed: a generator tank lasts minutes,
   * not hours. kW = load units, "kW-min" = battery energy units.
   */
  power: {
    /** Generator output limit (kW). */
    generatorKW: { normal: 32, hard: 26 },
    /** Diesel burned per kW of load per minute (L), plus idling. */
    fuelPerKWMinute: 0.22,
    idleFuelPerMinute: 0.6,
    /** Battery bank: energy (kW-min), max discharge / charge rate (kW), start charge (0..1). */
    batteryKWMin: 40,
    batteryMaxKW: 12,
    batteryChargeKW: 8,
    batteryStart: 0.5,
    /** Seconds the generator cranks before it runs. */
    crankTime: 2.4,
    /** Breaker circuits and their steady loads (kW). */
    circuits: [
      { id: 'warehouse', name: 'Warehouse doors', kw: 6 },
      { id: 'lab', name: 'Propulsion Lab', kw: 14 },
      { id: 'bunker', name: 'Storage Bunker', kw: 5 },
      { id: 'vabLights', name: 'VAB lights', kw: 8 },
      { id: 'crane', name: 'Assembly crane', kw: 12 },
      { id: 'workbench', name: 'Workbench', kw: 6 },
      { id: 'launch', name: 'Launch systems', kw: 18 },
    ],
    /** Extra load while something works (kW). */
    extra: { craneMoving: 6, repairing: 8, cartMoving: 3 },
    /** Workbench: seconds to repair a fully damaged part. */
    repairSeconds: 14,
  },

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
