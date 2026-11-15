/**
 * The flight simulation: a rocket flying in a plane around a real-size Earth.
 *
 * - Fixed time step (50 Hz), fully deterministic.
 * - State lives in an inertial 2D frame with Earth's centre at the origin;
 *   the polar values (distance, angle, altitude) are derived from it.
 * - Forces: inverse-square gravity, thrust along the rocket axis, drag and
 *   body lift from the US Standard Atmosphere 1976.
 * - The rocket has an angle and an angular velocity: engine gimbal, fins, RCS
 *   and the flight computer steer it; air pushes on the centre of pressure.
 *
 * Pure TypeScript, no Three.js: the renderer only reads this object.
 */
import { CONFIG } from '../../config';
import type { RocketTree } from '../../building/rocketTree';
import type { DefLookup } from '../../parts/types';
import { atmosphere, SEA_LEVEL_PRESSURE, type Air } from './atmosphere';
import { orbitElements, type OrbitElements } from './orbit';
import { Vehicle, type DroppedPiece } from './vehicle';

export type FlightPhase = 'prelaunch' | 'ignition' | 'flight' | 'ended';
export type SasMode = 'hold' | 'prograde';

export type FlightEventType =
  | 'ignition' | 'liftoff' | 'no-liftoff' | 'pitch-start' | 'mach1' | 'high-q' | 'maxq'
  | 'booster-out' | 'meco' | 'engine-dead' | 'stage-sep' | 'stage-ignite' | 'plume-wide' | 'space'
  | 'apoapsis' | 'orbit' | 'fuel-out' | 'heating' | 'reentry' | 'unstable'
  | 'breakup' | 'crash' | 'landed' | 'ended';

export interface FlightEvent {
  /** Mission time (s since lift-off; negative before). */
  t: number;
  type: FlightEventType;
  alt: number;
  speed: number;
  info?: string;
  value?: number;
}

export type Outcome = 'orbit' | 'crash' | 'breakup' | 'landed' | 'ended' | 'no-liftoff';
export type BreakupCause = 'turn' | 'flip' | 'maxq' | 'heat' | 'reentry';

export interface FlightResult {
  outcome: Outcome;
  cause?: BreakupCause;
  /** Mission time when the flight ended (s). */
  t: number;
}

export interface TelemetrySample {
  t: number;
  /** m */
  alt: number;
  /** Speed over the ground / air (m/s). */
  surfaceSpeed: number;
  /** Speed around the Earth (m/s). */
  orbitalSpeed: number;
  vVert: number;
  vHorz: number;
  /** Pa */
  q: number;
  /** 0..1+ (1 = structural limit) */
  stress: number;
  /** 0..1+ (1 = temperature limit) */
  heat: number;
  throttle: number;
  /** Degrees above the horizon (90 = straight up). */
  pitch: number;
  /** Angle between nose and airflow (deg). */
  aoa: number;
  mass: number;
  apoAlt: number;
  periAlt: number;
  /** Distance over the ground from the pad (m). */
  downrange: number;
  mach: number;
}

export interface FlightInput {
  /** Commanded throttle 0..1. */
  throttle: number;
  /** -1 (tilt west / back) .. +1 (tilt east / forward). */
  pitch: number;
  sas: SasMode;
  /** Autopilot attitude target (inertial angle, rad). Overrides pitch / sas. */
  targetAng: number | null;
}

export interface SimEnv {
  /** false = vacuum everywhere (tests). */
  atmosphere: boolean;
  /** false = Earth does not spin (tests). */
  rotation: boolean;
  /** false = no gravity (tests). */
  gravity: boolean;
  /** false = no Moon (tests). */
  moon: boolean;
  /** Overrides the ambient pressure seen by the engines (Pa). */
  enginePressure?: (sim: FlightSim) => number;
}

export interface Debris {
  id: number;
  uids: string[];
  kind: 'radial' | 'stack';
  x: number;
  y: number;
  vx: number;
  vy: number;
  ang: number;
  angVel: number;
  /** Sideways offset from the flight plane at separation (m), and its speed (m/s). */
  side: number;
  sideVel: number;
  mass: number;
  dragArea: number;
  length: number;
  /** Centre of mass in the rocket layout frame (to place the meshes). */
  comX: number;
  comY: number;
  comZ: number;
  age: number;
  alive: boolean;
}

export interface FlightStats {
  maxAlt: number;
  maxSpeed: number;
  maxSurfaceSpeed: number;
  maxQ: number;
  maxQAlt: number;
  maxQTime: number;
  maxStress: number;
  maxHeat: number;
  maxG: number;
  maxAoaInAir: number;
  /** Delta-v actually produced by the engines (m/s). */
  dvUsed: number;
  /** Losses (m/s): fighting gravity, air drag, pointing away from the direction of travel. */
  gravityLoss: number;
  dragLoss: number;
  steeringLoss: number;
  /** Altitude where the rocket first tilted more than 2 degrees (m), or -1. */
  pitchStartAlt: number;
  reachedSpace: boolean;
  reachedOrbit: boolean;
  fuelOut: boolean;
  liftedOff: boolean;
  stagesFired: number;
}

const TWO_PI = Math.PI * 2;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Drag rise around the speed of sound (multiplier on the low-speed Cd). */
export function machDragFactor(mach: number): number {
  const peak = CONFIG.flight.drag.transonic;
  if (mach < 0.8) return 1;
  if (mach < 1.1) return 1 + peak * ((mach - 0.8) / 0.3);
  // falls off slowly at supersonic speed
  return 1 + peak * Math.exp(-(mach - 1.1) / 1.6);
}

/** Eastward wind speed at an altitude (m/s): a smooth jet-stream bump. */
export function windAt(alt: number): number {
  const W = CONFIG.flight.wind;
  const d = (alt - W.altitude) / W.width;
  return W.peak * Math.exp(-d * d);
}

/**
 * Recommended tilt for a gravity turn: degrees above the horizon for an altitude.
 * Straight up for the first kilometre, 45 degrees near 20 km, flat by ~75 km.
 */
export function guidancePitch(alt: number): number {
  const a0 = 1000;
  const a1 = 75_000;
  if (alt <= a0) return 90;
  const k = clamp((alt - a0) / (a1 - a0), 0, 1);
  return 90 * (1 - Math.pow(k, 0.5));
}

/** Guidance aims to lift the top of the path to this altitude before going flat (m). */
export const GUIDANCE_APO = 160_000;

export class FlightSim {
  readonly vehicle: Vehicle;
  readonly env: SimEnv;
  readonly input: FlightInput = { throttle: 1, pitch: 0, sas: 'hold', targetAng: null };
  /** Story: multiplier on engine thrust (damage, overheating). */
  thrustScale = 1;
  /** Story: the guidance computer may hold prograde even with the capsule's basic avionics. */
  progradeAllowed = false;
  /** Story: STABILITY ASSIST. Off = no automatic hold, the rocket drifts unless steered. */
  private assist = true;
  /** Cockpit: extra angular acceleration from wind gusts (rad/s^2) and a multiplier on the stress limit (easy mode). */
  disturb = 0;
  stressLimit = 1;

  setAssist(on: boolean): void {
    this.assist = on;
  }
  phase: FlightPhase = 'prelaunch';
  result: FlightResult | null = null;

  /** Simulated seconds since the sim was created. */
  time = 0;
  /** Mission elapsed time: 0 at lift-off (clamp release). */
  met = 0;
  private releaseTime = 0;

  // ---- inertial state
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  /** Direction the nose points (inertial angle, rad). */
  ang = Math.PI / 2;
  angVel = 0;
  /** Actual throttle after engine lag (0..1). */
  throttle = 0;

  // ---- derived every step (read by HUD / renderer)
  /** Distance from Earth's centre (m) and angle around it (rad). */
  r = 0;
  theta = Math.PI / 2;
  /** Altitude of the rocket's lowest point above the ground (m). */
  alt = 0;
  /** Altitude of the centre of mass above sea level (m). */
  altCom = 0;
  orbitalSpeed = 0;
  surfaceSpeed = 0;
  /** Up / along-the-ground speed (m/s); horizontal is relative to the ground. */
  vVert = 0;
  vHorz = 0;
  /** Horizontal speed in the inertial frame (m/s). */
  vHorzInertial = 0;
  q = 0;
  mach = 0;
  /** Angle between nose and airflow (rad). */
  aoa = 0;
  stress = 0;
  stressQ = 0;
  stressTurn = 0;
  temperature = CONFIG.flight.heat.ambient;
  heat = 0;
  thrust = 0;
  massFlow = 0;
  /** Thrust / weight right now. */
  twr = 0;
  /** Felt acceleration in g. */
  gForce = 1;
  /** Degrees above the local horizon the nose points (90 = up, 0 = east). */
  pitchDeg = 90;
  /** Degrees above the horizon of the direction of travel (ground-relative when low). */
  progradeDeg = 90;
  /** Inertial angle of the direction of travel used for the prograde marker. */
  progradeAng = Math.PI / 2;
  /** 0..1: how hard the steering is working (1 = cannot hold the rocket). */
  controlLoad = 0;
  /** Ambient pressure / sea level pressure. */
  pressureRatio = 1;
  airDensity = 1.225;
  /** Current engine efficiency (s), thrust weighted; 0 when engines are off. */
  isp = 0;
  orbit!: OrbitElements;
  inOrbit = false;
  onGround = true;
  liftedOff = false;
  /** Distance over the ground from the pad (m). */
  downrange = 0;
  /** Engines producing thrust right now. */
  burning = 0;

  readonly debris: Debris[] = [];
  readonly events: FlightEvent[] = [];
  readonly telemetry: TelemetrySample[] = [];
  readonly stats: FlightStats = {
    maxAlt: 0, maxSpeed: 0, maxSurfaceSpeed: 0, maxQ: 0, maxQAlt: 0, maxQTime: 0, maxStress: 0, maxHeat: 0, maxG: 1,
    maxAoaInAir: 0, dvUsed: 0, gravityLoss: 0, dragLoss: 0, steeringLoss: 0, pitchStartAlt: -1,
    reachedSpace: false, reachedOrbit: false, fuelOut: false, liftedOff: false, stagesFired: 0,
  };
  /** New events since the last drainEvents() call. */
  private fresh: FlightEvent[] = [];

  private air: Air = { density: 0, pressure: 0, temperature: 0, soundSpeed: 340 };
  private acc = 0;
  private holdAng: number | null = null;
  private lastPitchInput = -1e9;
  private overStress = 0;
  private once = new Set<string>();
  private qPeak = 0;
  private telemetryTimer = 0;
  private telemetryStep = CONFIG.flight.telemetryInterval;
  private groundTime = 0;
  private prevVVert = 0;
  private prevBurning = 0;
  private padTheta0 = Math.PI / 2;
  private debrisId = 0;
  private omega: number;

  constructor(tree: RocketTree, getDef: DefLookup, env: Partial<SimEnv> = {}) {
    this.env = { atmosphere: true, rotation: true, gravity: true, moon: true, ...env };
    this.vehicle = new Vehicle(tree, getDef);
    this.omega = this.env.rotation ? CONFIG.flight.earth.rotationRate : 0;
    this.placeOnPad();
    this.updateDerived();
  }

  // ------------------------------------------------------------------ pad
  /** Angle of the launch pad around the Earth right now (it turns with the planet). */
  padTheta(): number {
    return this.padTheta0 + this.omega * this.time;
  }

  private baseOffset(): number {
    return this.vehicle.comY - this.vehicle.minY;
  }

  private placeOnPad(): void {
    const R = CONFIG.flight.earth.radius;
    const th = this.padTheta();
    const r = R + this.baseOffset();
    this.x = r * Math.cos(th);
    this.y = r * Math.sin(th);
    this.vx = -this.omega * this.y;
    this.vy = this.omega * this.x;
    this.ang = th;
    this.angVel = this.omega;
  }

  // -------------------------------------------------------------- commands
  /** T-3: liquid engines start while the clamps still hold the rocket. */
  ignite(): void {
    if (this.phase !== 'prelaunch') return;
    this.phase = 'ignition';
    const lit = this.vehicle.ignite({ liquid: true, solid: false });
    this.emit('ignition', String(lit.length));
  }

  /** T-0: solid boosters light and the clamps let go. */
  release(): void {
    if (this.phase === 'prelaunch') this.ignite();
    if (this.phase !== 'ignition') return;
    this.vehicle.ignite({ liquid: true, solid: true });
    this.phase = 'flight';
    this.releaseTime = this.time;
    this.met = 0;
    this.holdAng = null;
  }

  /** Ignite and release in one go (tests, autopilot runs). */
  launch(): void {
    this.ignite();
    // tests start with engines at full power
    for (const p of this.vehicle.list) if (p.ignited) p.spool = 1;
    this.throttle = this.input.throttle;
    this.release();
    for (const p of this.vehicle.list) if (p.ignited) p.spool = 1;
  }

  /** Space: fire the next separation and light the engines it uncovers. */
  stage(): boolean {
    if (this.phase !== 'flight' || !this.vehicle.hasNextStage) return false;
    const kind = this.vehicle.events[this.vehicle.nextEvent].kind;
    const comBefore = this.vehicle.comY;
    const pieces = this.vehicle.separate();
    // the simulated point is the centre of mass: it jumps along the axis when mass leaves
    const shift = this.vehicle.comY - comBefore;
    const ax = Math.cos(this.ang);
    const ay = Math.sin(this.ang);
    this.x += ax * shift;
    this.y += ay * shift;
    this.spawnDebris(pieces, comBefore, ax, ay);
    this.stats.stagesFired++;
    this.emit('stage-sep', kind, pieces.length);
    const lit = this.vehicle.ignite({ liquid: true, solid: true });
    if (lit.length) this.emit('stage-ignite', String(lit.length));
    this.updateDerived();
    return true;
  }

  /**
   * Puts the rocket straight into free flight at a given state (tests and
   * debug: e.g. a ready-made orbit). Engines stay off until staged / ignited.
   */
  setState(x: number, y: number, vx: number, vy: number, ang = Math.atan2(vy, vx)): void {
    if (this.phase === 'prelaunch') this.phase = 'ignition';
    if (this.phase === 'ignition') {
      this.phase = 'flight';
      this.releaseTime = this.time;
    }
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.ang = ang;
    this.angVel = 0;
    this.holdAng = ang;
    this.liftedOff = true;
    this.stats.liftedOff = true;
    this.onGround = false;
    this.once.add('liftoff');
    this.updateDerived();
    this.prevVVert = this.vVert;
  }

  /** Player chose to stop the flight. */
  end(): void {
    if (this.phase === 'ended') return;
    this.finish(this.inOrbit ? 'orbit' : !this.liftedOff ? 'no-liftoff' : 'ended');
  }

  /** Events raised since the last call (for callouts, sound and effects). */
  drainEvents(): FlightEvent[] {
    const out = this.fresh;
    this.fresh = [];
    return out;
  }

  // ------------------------------------------------------------- time warp
  /** Highest warp level that is safe right now and not above the request. */
  allowedWarp(request: number): number {
    const F = CONFIG.flight;
    let cap = F.warpLevels[F.warpLevels.length - 1];
    if (this.phase !== 'flight') cap = 1;
    else if (this.stress > 0.55 || this.heat > 0.7) cap = 1;
    else if (this.burning > 0 || this.onGround || (this.input.throttle > 0 && this.vehicle.burnableNow())) cap = 4;
    else if (this.altCom < F.earth.spaceAlt) cap = 4;
    else if (this.altCom < F.earth.atmosphereTop) cap = 50;
    else if (this.altCom < F.farWarpAltitude || (this.env.moon && this.moonDistance < CONFIG.flight.moon.radius + F.farWarpAltitude * 0.5)) cap = Math.min(cap, 1000);
    let best = 1;
    for (const l of F.warpLevels) if (l <= request && l <= cap) best = l;
    return best;
  }

  /**
   * Advances the simulation by a frame. Normal play uses fixed 50 Hz steps;
   * warp above 4x coasts with larger steps (only allowed with engines off,
   * above the thick air), so the physics stays stable at every speed.
   * Returns the warp factor actually used.
   */
  advance(frameDt: number, warpRequest = 1): number {
    if (this.phase === 'ended') return 1;
    const dt = CONFIG.flight.dt;
    const warp = this.allowedWarp(warpRequest);
    if (warp <= 4) {
      this.acc += frameDt * warp;
      let guard = 0;
      while (this.acc >= dt && guard++ < 40) {
        this.step(dt);
        this.acc -= dt;
        if (this.isOver()) break;
      }
      if (guard >= 40) this.acc = 0;
      return warp;
    }
    let left = frameDt * warp;
    while (left > 1e-9 && !this.isOver()) {
      // re-check every sub-step: the rocket may dip into the air or come close to its highest point
      if (this.allowedWarp(warp) < warp) break;
      // adaptive coast step: small near a body, large out in deep space
      const near = this.env.moon ? Math.min(Math.hypot(this.x, this.y), this.moonDistance) : Math.hypot(this.x, this.y);
      const sp = Math.hypot(this.vx, this.vy) + 1;
      const hMax = this.altCom < CONFIG.flight.earth.atmosphereTop + 5000 ? 0.2 : Math.min(60, Math.max(2, (0.002 * near) / sp));
      const h = Math.min(left, hMax);
      this.coast(h);
      left -= h;
    }
    return warp;
  }

  private isOver(): boolean {
    return this.phase === 'ended';
  }

  // ------------------------------------------------------------------ step
  private gravity(x: number, y: number): [number, number] {
    if (!this.env.gravity) return [0, 0];
    const r2 = x * x + y * y;
    const k = -CONFIG.flight.earth.mu / (r2 * Math.sqrt(r2));
    let gx = x * k;
    let gy = y * k;
    if (this.env.moon) {
      // the Moon pulls the craft, and the Earth (our frame) towards it: use the difference
      const [mx, my] = moonPosition(this.time);
      const dx = mx - x;
      const dy = my - y;
      const d2 = dx * dx + dy * dy;
      const mu = CONFIG.flight.moon.mu;
      const kd = mu / (d2 * Math.sqrt(d2));
      const rm2 = mx * mx + my * my;
      const km = mu / (rm2 * Math.sqrt(rm2));
      gx += dx * kd - mx * km;
      gy += dy * kd - my * km;
    }
    return [gx, gy];
  }

  /** Distance from the craft to the Moon's centre (m). */
  get moonDistance(): number {
    const [mx, my] = moonPosition(this.time);
    return Math.hypot(mx - this.x, my - this.y);
  }

  /**
   * Coasting prediction under Earth + Moon gravity: closest approach to the
   * Moon in the next `days`, and points of the path (every ~2 h) for the map.
   */
  predictMoon(days = 6): { minDist: number; tMin: number; path: Array<[number, number]>; moonAt: [number, number] } {
    let x = this.x;
    let y = this.y;
    let vx = this.vx;
    let vy = this.vy;
    let t = this.time;
    const end = t + days * 86400;
    let minDist = Infinity;
    let tMin = 0;
    const path: Array<[number, number]> = [[x, y]];
    let lastPt = t;
    const acc = (px: number, py: number, tt: number): [number, number] => {
      const r2 = px * px + py * py;
      const k = -CONFIG.flight.earth.mu / (r2 * Math.sqrt(r2));
      const [mx, my] = moonPosition(tt);
      const dx = mx - px;
      const dy = my - py;
      const d2 = dx * dx + dy * dy;
      const mu = CONFIG.flight.moon.mu;
      const kd = mu / (d2 * Math.sqrt(d2));
      const rm2 = mx * mx + my * my;
      const km = mu / (rm2 * Math.sqrt(rm2));
      return [px * k + dx * kd - mx * km, py * k + dy * kd - my * km];
    };
    let guard = 0;
    while (t < end && guard++ < 6000) {
      const r = Math.hypot(x, y);
      const [mx, my] = moonPosition(t);
      const dm = Math.hypot(mx - x, my - y);
      if (dm < minDist) {
        minDist = dm;
        tMin = t;
      }
      if (r < CONFIG.flight.earth.radius || dm < CONFIG.flight.moon.radius) break;
      const v = Math.hypot(vx, vy) + 1;
      const h = Math.min(1800, Math.max(5, (0.01 * Math.min(r, dm)) / v));
      // RK4
      const a1 = acc(x, y, t);
      const a2 = acc(x + (vx * h) / 2, y + (vy * h) / 2, t + h / 2);
      const v2x = vx + (a1[0] * h) / 2;
      const v2y = vy + (a1[1] * h) / 2;
      const a3 = acc(x + (v2x * h) / 2, y + (v2y * h) / 2, t + h / 2);
      const v3x = vx + (a2[0] * h) / 2;
      const v3y = vy + (a2[1] * h) / 2;
      const a4 = acc(x + v3x * h, y + v3y * h, t + h);
      const v4x = vx + a3[0] * h;
      const v4y = vy + a3[1] * h;
      x += (h / 6) * (vx + 2 * v2x + 2 * v3x + v4x);
      y += (h / 6) * (vy + 2 * v2y + 2 * v3y + v4y);
      vx += (h / 6) * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0]);
      vy += (h / 6) * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1]);
      t += h;
      if (t - lastPt > 7200) {
        lastPt = t;
        path.push([x, y]);
      }
    }
    return { minDist, tMin, path, moonAt: moonPosition(tMin) };
  }

  /** Classic RK4 for position + velocity under gravity plus a constant extra acceleration. */
  private integrate(dt: number, ax: number, ay: number): void {
    const { x, y, vx, vy } = this;
    const g1 = this.gravity(x, y);
    const k1vx = g1[0] + ax;
    const k1vy = g1[1] + ay;
    const g2 = this.gravity(x + (vx * dt) / 2, y + (vy * dt) / 2);
    const k2vx = g2[0] + ax;
    const k2vy = g2[1] + ay;
    const k2x = vx + (k1vx * dt) / 2;
    const k2y = vy + (k1vy * dt) / 2;
    const g3 = this.gravity(x + (k2x * dt) / 2, y + (k2y * dt) / 2);
    const k3vx = g3[0] + ax;
    const k3vy = g3[1] + ay;
    const k3x = vx + (k2vx * dt) / 2;
    const k3y = vy + (k2vy * dt) / 2;
    const g4 = this.gravity(x + k3x * dt, y + k3y * dt);
    const k4vx = g4[0] + ax;
    const k4vy = g4[1] + ay;
    const k4x = vx + k3vx * dt;
    const k4y = vy + k3vy * dt;
    this.x = x + (dt / 6) * (vx + 2 * k2x + 2 * k3x + k4x);
    this.y = y + (dt / 6) * (vy + 2 * k2y + 2 * k3y + k4y);
    this.vx = vx + (dt / 6) * (k1vx + 2 * k2vx + 2 * k3vx + k4vx);
    this.vy = vy + (dt / 6) * (k1vy + 2 * k2vy + 2 * k3vy + k4vy);
  }

  /** Air state and airflow at the rocket. Returns the air-relative velocity. */
  private airflow(): { ux: number; uy: number; speed: number } {
    const R = CONFIG.flight.earth.radius;
    const r = Math.hypot(this.x, this.y);
    const alt = r - R;
    if (this.env.atmosphere) atmosphere(alt, this.air);
    else {
      this.air.density = 0;
      this.air.pressure = 0;
      this.air.soundSpeed = 300;
    }
    // the air turns with the planet, plus a little wind from the west
    const w = this.env.atmosphere && this.air.density > 0 ? windAt(alt) : 0;
    const ex = -this.y / r;
    const ey = this.x / r;
    const ux = this.vx + this.omega * this.y - w * ex;
    const uy = this.vy - this.omega * this.x - w * ey;
    return { ux, uy, speed: Math.hypot(ux, uy) };
  }

  /** One fixed physics step. */
  step(dt: number): void {
    if (this.phase === 'ended') return;
    const F = CONFIG.flight;
    const E = F.earth;
    const v = this.vehicle;
    this.time += dt;
    if (this.phase === 'flight') this.met = this.time - this.releaseTime;
    else this.met = -1e-9;

    // ---- throttle follows the command with a short lag
    const cmd = clamp(this.input.throttle, 0, 1);
    this.throttle += (cmd - this.throttle) * (1 - Math.exp(-dt / F.throttleLag));
    if (cmd === 0 && this.throttle < 0.005) this.throttle = 0;

    v.massProps();
    const flow = this.airflow();
    const rho = this.air.density;
    const q = 0.5 * rho * flow.speed * flow.speed;
    const mach = flow.speed / this.air.soundSpeed;

    // ---- engines
    const enginePressure = this.env.enginePressure ? this.env.enginePressure(this) : this.air.pressure;
    const burn = this.phase === 'prelaunch'
      ? { thrust: 0, massFlow: 0, gimbalMoment: 0, burning: 0, flameouts: [] as string[], shutdowns: [] as string[], exhaustSpeed: 0 }
      : v.burn(dt, this.throttle, cmd, enginePressure);
    // story: damaged / overheating engines push less
    if (this.thrustScale !== 1) burn.thrust *= this.thrustScale;
    const mass = v.mass;
    const ax = Math.cos(this.ang);
    const ay = Math.sin(this.ang);

    // ---- aerodynamics (body frame: along the axis and across it)
    let fx = 0;
    let fy = 0;
    let torque = 0;
    let aoa = 0;
    let dragAccel = 0;
    if (rho > 0 && flow.speed > 0.5) {
      const va = flow.ux * ax + flow.uy * ay;
      const nx = flow.ux - va * ax;
      const ny = flow.uy - va * ay;
      const vn = Math.hypot(nx, ny);
      const sinA = vn / flow.speed;
      const cosA = va / flow.speed;
      aoa = Math.atan2(vn, va);
      const mf = machDragFactor(mach);
      // axial drag (more when flying tail first)
      const axial = -Math.sign(va) * q * cosA * cosA * v.cdA * mf * (va < 0 ? 1.4 : 1);
      fx += axial * ax;
      fy += axial * ay;
      if (vn > 1e-6) {
        const ux = -nx / vn;
        const uy = -ny / vn;
        // body lift acts at the centre of pressure, broadside drag at the middle of the body
        const lift = q * v.refArea * v.cnAlpha * sinA * Math.abs(cosA);
        const cross = q * F.drag.crossflow * v.sideArea * sinA * sinA;
        fx += ux * (lift + cross);
        fy += uy * (lift + cross);
        const turn = ax * uy - ay * ux;
        torque += (v.copY - v.comY) * lift * turn + (v.sideY - v.comY) * cross * turn;
      }
      // air resists spinning
      torque -= 0.6 * q * v.sideArea * v.length * v.length * (this.angVel - this.omega) / Math.max(40, flow.speed);
      dragAccel = Math.abs(axial) / mass;
    }

    // ---- steering: flight computer turns the command into a torque
    const authority = burn.gimbalMoment * Math.sin(F.gimbalMax) + v.controlTorque(q);
    let ctrl = 0;
    let load = 0;
    if (this.phase === 'flight' && !this.onGround && authority > 0) {
      const maxAcc = authority / v.inertia;
      let rateCmd: number | null = null;
      let target: number | null = null;
      if (this.input.targetAng !== null) {
        target = this.input.targetAng;
      } else if (Math.abs(this.input.pitch) > 0.01) {
        rateCmd = clamp(this.input.pitch, -1, 1) * F.pitchRate;
        this.holdAng = null;
        this.lastPitchInput = this.time;
      } else if (this.input.sas === 'prograde' && (v.brainLevel >= 2 || this.progradeAllowed) && this.progradeSpeed() > 15) {
        target = this.progradeAng;
        this.holdAng = null;
      } else if (!this.assist) {
        // stability assist off: nothing holds the attitude
        this.holdAng = null;
      } else {
        // stability hold: keep the angle the rocket had when the keys were released
        if (this.holdAng === null) this.holdAng = this.ang + (this.angVel - this.omega) * 0.3;
        target = this.holdAng;
      }
      if (target !== null) {
        const err = wrap(target - this.ang);
        // never ask for more speed than the steering can brake again
        const lim = Math.min(F.pitchRate * 1.6, Math.sqrt(2 * maxAcc * Math.abs(err)) * 0.7);
        rateCmd = clamp(err * 2.2, -lim, lim);
      }
      if (rateCmd !== null) {
        const want = v.inertia * 5 * (rateCmd - (this.angVel - this.omega)) - torque;
        ctrl = clamp(want, -authority, authority);
        load = Math.min(1, Math.abs(want) / authority);
      }
    }
    this.controlLoad += (load - this.controlLoad) * Math.min(1, dt * 6);

    // ---- forces -> motion
    const thrustAcc = burn.thrust / mass;
    const accX = thrustAcc * ax + fx / mass;
    const accY = thrustAcc * ay + fy / mass;
    const clamped = this.phase !== 'flight';
    if (clamped) {
      this.placeOnPad();
    } else {
      if (!this.onGround) {
        this.angVel += ((torque + ctrl) / v.inertia + this.disturb) * dt;
        this.ang = wrap(this.ang + this.angVel * dt);
      }
      this.integrate(dt, accX, accY);
      this.groundContact(dt, burn.thrust);
    }

    // ---- bookkeeping: losses (only while the engines push)
    if (burn.thrust > 0 && !clamped && !this.onGround) {
      const sp = Math.hypot(this.vx, this.vy);
      this.stats.dvUsed += thrustAcc * dt;
      if (sp > 1) {
        const rr = Math.hypot(this.x, this.y);
        const g = E.mu / (rr * rr);
        const sinGamma = (this.x * this.vx + this.y * this.vy) / (rr * sp);
        this.stats.gravityLoss += g * Math.max(0, sinGamma) * dt;
        const cosSteer = (ax * this.vx + ay * this.vy) / sp;
        this.stats.steeringLoss += thrustAcc * (1 - cosSteer) * dt;
      }
      this.stats.dragLoss += dragAccel * dt;
    } else if (burn.thrust > 0 && !clamped) {
      this.stats.dvUsed += thrustAcc * dt;
    }

    // ---- heating: hot air piles up in front of a fast rocket (~ sqrt(density) * speed^3)
    this.heatStep(dt, rho, flow.speed);

    this.thrust = burn.thrust;
    this.massFlow = burn.massFlow;
    this.burning = burn.burning;
    this.isp = burn.massFlow > 0 ? burn.exhaustSpeed / CONFIG.physics.g0 : 0;
    this.q = q;
    this.mach = mach;
    this.aoa = aoa;
    this.airDensity = rho;
    this.pressureRatio = this.air.pressure / SEA_LEVEL_PRESSURE;
    const gr = Math.hypot(this.x, this.y);
    this.gForce = Math.hypot(accX, accY) / CONFIG.physics.g0 + (this.onGround || clamped ? 1 : 0);
    this.twr = burn.thrust / (mass * (E.mu / (gr * gr)));

    this.structureCheck(dt, q, aoa);
    this.updateDerived();
    this.detectEvents(burn.flameouts, burn.shutdowns);
    this.record(dt);
    this.stepDebris(dt);
  }

  /** Large-step coasting for time warp: no thrust, attitude frozen, drag and heat still apply. */
  private coast(dt: number): void {
    const v = this.vehicle;
    this.time += dt;
    this.met = this.time - this.releaseTime;
    this.throttle = 0;
    v.massProps();
    const flow = this.airflow();
    const rho = this.air.density;
    const q = 0.5 * rho * flow.speed * flow.speed;
    let accX = 0;
    let accY = 0;
    if (rho > 0 && flow.speed > 0.5) {
      // tumbling average between nose-on and broadside
      const area = v.cdA * machDragFactor(flow.speed / this.air.soundSpeed) + 0.3 * v.sideArea;
      const d = (q * area) / v.mass;
      accX = (-flow.ux / flow.speed) * d;
      accY = (-flow.uy / flow.speed) * d;
    }
    // keep the attitude fixed against the stars, or follow the path when prograde hold is on
    if (this.input.sas === 'prograde' && (v.brainLevel >= 2 || this.progradeAllowed)) this.ang = Math.atan2(this.vy, this.vx);
    this.angVel = 0;
    this.holdAng = this.ang;
    this.integrate(dt, accX, accY);
    this.groundContact(dt, 0);
    this.heatStep(dt, rho, flow.speed);
    this.thrust = 0;
    this.massFlow = 0;
    this.burning = 0;
    this.isp = 0;
    this.q = q;
    this.mach = flow.speed / this.air.soundSpeed;
    this.aoa = 0;
    this.airDensity = rho;
    this.pressureRatio = this.air.pressure / SEA_LEVEL_PRESSURE;
    this.gForce = Math.hypot(accX, accY) / CONFIG.physics.g0;
    this.twr = 0;
    this.structureCheck(dt, q, 0);
    this.updateDerived();
    this.detectEvents([], []);
    this.record(dt);
    this.stepDebris(dt);
  }

  private heatStep(dt: number, rho: number, airSpeed: number): void {
    const H = CONFIG.flight.heat;
    const flux = rho > 0 ? H.k * Math.sqrt(rho) * airSpeed ** 3 : 0;
    const sigma = 5.670374e-8;
    // implicit-ish update so large warp steps cannot overshoot the cooling
    const n = Math.max(1, Math.ceil(dt / 0.25));
    const h = dt / n;
    let t = this.temperature;
    for (let i = 0; i < n; i++) {
      const cool = H.emissivity * sigma * (t ** 4 - H.ambient ** 4);
      t += ((flux - cool) / H.capacity) * h;
      if (t < H.ambient) t = H.ambient;
    }
    this.temperature = t;
    this.heat = (t - H.ambient) / (CONFIG.flight.limits.temperature - H.ambient);
    if (this.heat >= 1 && this.phase === 'flight') this.breakup('heat');
  }

  private structureCheck(dt: number, q: number, aoa: number): void {
    const L = CONFIG.flight.limits;
    this.stressQ = q / L.maxQ;
    this.stressTurn = (q * Math.min(aoa, Math.PI / 2)) / L.qAlpha;
    this.stress = Math.max(this.stressQ, this.stressTurn);
    if (this.phase !== 'flight' || this.onGround) return;
    if (this.stress >= this.stressLimit) this.overStress += dt * Math.min(4, this.stress);
    else this.overStress = Math.max(0, this.overStress - dt);
    if (this.overStress > 0.25) {
      if (this.vVert < -50 && this.stats.maxAlt > 40_000) {
        // falling back into thick air: the airframe was never built for that
        this.breakup('reentry');
      } else if (this.stressTurn >= this.stressQ) {
        // nobody asked for the turn: the rocket swung round by itself
        const commanded = this.time - this.lastPitchInput < 2.5 || this.input.targetAng !== null;
        this.breakup(commanded ? 'turn' : 'flip');
      } else {
        this.breakup('maxq');
      }
    }
  }

  private groundContact(dt: number, thrust: number): void {
    const R = CONFIG.flight.earth.radius;
    const r = Math.hypot(this.x, this.y);
    const base = this.baseOffset();
    const bottom = r - R - base;
    if (bottom > 0) {
      if (bottom > 1.5 && !this.liftedOff) {
        this.liftedOff = true;
        this.stats.liftedOff = true;
        this.emit('liftoff');
      }
      this.onGround = false;
      return;
    }
    const th = Math.atan2(this.y, this.x);
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const gvx = -this.omega * this.y;
    const gvy = this.omega * this.x;
    const vr = (this.vx - gvx) * ux + (this.vy - gvy) * uy;
    const vt = -(this.vx - gvx) * uy + (this.vy - gvy) * ux;
    if (this.liftedOff) {
      const tilt = Math.abs(wrap(this.ang - th));
      const hard = Math.hypot(vr, vt) > CONFIG.flight.limits.landingSpeed || tilt > 0.35;
      // put it exactly on the surface for the final picture
      this.x = (R + base) * ux;
      this.y = (R + base) * uy;
      this.finish(hard ? 'crash' : 'landed');
      this.emit(hard ? 'crash' : 'landed', undefined, Math.hypot(vr, vt));
      return;
    }
    // still sitting on the pad: the ground carries what the engines cannot lift
    if (vr <= 0) {
      this.x = (R + base) * ux;
      this.y = (R + base) * uy;
      this.vx = -this.omega * this.y;
      this.vy = this.omega * this.x;
      this.ang = th;
      this.angVel = this.omega;
      this.onGround = true;
      this.groundTime += dt;
      if (thrust > 0 && this.groundTime > 2.5 && !this.once.has('no-liftoff')) {
        this.once.add('no-liftoff');
        this.emit('no-liftoff', undefined, this.twr);
      }
    }
  }

  private progradeSpeed(): number {
    return this.altCom < 45_000 ? this.surfaceSpeed : this.orbitalSpeed;
  }

  private updateDerived(): void {
    const E = CONFIG.flight.earth;
    const r = Math.hypot(this.x, this.y);
    const th = Math.atan2(this.y, this.x);
    this.r = r;
    this.theta = th;
    this.altCom = r - E.radius;
    // standing on the pad is exactly zero (no rounding noise in the read-out)
    this.alt = this.onGround && !this.liftedOff ? 0 : Math.max(0, r - E.radius - this.baseOffset());
    const ux = Math.cos(th);
    const uy = Math.sin(th);
    const ex = -uy;
    const ey = ux;
    this.orbitalSpeed = Math.hypot(this.vx, this.vy);
    const sx = this.vx + this.omega * this.y;
    const sy = this.vy - this.omega * this.x;
    this.surfaceSpeed = Math.hypot(sx, sy);
    this.vVert = this.vx * ux + this.vy * uy;
    this.vHorz = sx * ex + sy * ey;
    this.vHorzInertial = this.vx * ex + this.vy * ey;
    this.pitchDeg = 90 - (wrap(this.ang - th) * 180) / Math.PI;
    // direction of travel: over the ground while low, around the Earth once high
    const k = clamp((this.altCom - 35_000) / 20_000, 0, 1);
    const px = sx + (this.vx - sx) * k;
    const py = sy + (this.vy - sy) * k;
    if (Math.hypot(px, py) > 1) this.progradeAng = Math.atan2(py, px);
    else this.progradeAng = th;
    this.progradeDeg = 90 - (wrap(this.progradeAng - th) * 180) / Math.PI;
    this.orbit = orbitElements(this.x, this.y, this.vx, this.vy, E.mu, E.radius);
    this.inOrbit = this.orbit.bound && this.orbit.periAlt >= E.orbitPeriapsis && this.orbit.h > 0;
    this.downrange = wrap(th - this.padTheta()) * E.radius;

    const s = this.stats;
    if (this.alt > s.maxAlt) s.maxAlt = this.alt;
    if (this.orbitalSpeed > s.maxSpeed) s.maxSpeed = this.orbitalSpeed;
    if (this.surfaceSpeed > s.maxSurfaceSpeed) s.maxSurfaceSpeed = this.surfaceSpeed;
    if (this.q > s.maxQ) {
      s.maxQ = this.q;
      s.maxQAlt = this.alt;
      s.maxQTime = this.met;
    }
    if (this.stress > s.maxStress) s.maxStress = this.stress;
    if (this.heat > s.maxHeat) s.maxHeat = this.heat;
    if (this.gForce > s.maxG && this.phase === 'flight') s.maxG = this.gForce;
    if (this.q > 3000 && this.aoa > s.maxAoaInAir) s.maxAoaInAir = this.aoa;
  }

  private detectEvents(flameouts: string[], shutdowns: string[]): void {
    if (this.phase !== 'flight') return;
    const E = CONFIG.flight.earth;
    const v = this.vehicle;
    const s = this.stats;
    const first = (key: string) => {
      if (this.once.has(key)) return false;
      this.once.add(key);
      return true;
    };

    if (this.liftedOff && s.pitchStartAlt < 0 && Math.abs(90 - this.pitchDeg) > 2 && this.vVert > 0 && !s.reachedSpace) {
      s.pitchStartAlt = this.alt;
      this.emit('pitch-start');
    }
    if (this.mach >= 1 && this.altCom < 60_000 && first('mach1')) this.emit('mach1');
    if (this.stressQ > 0.5 && this.vVert > 0 && first('high-q')) this.emit('high-q', undefined, this.q);
    // Max-Q: the pressure peak is behind us once it has dropped a little
    if (this.q > this.qPeak) this.qPeak = this.q;
    if (this.qPeak > 8000 && this.q < this.qPeak * 0.93 && this.vVert > 0 && first('maxq')) {
      this.emit('maxq', undefined, this.qPeak);
    }
    if (this.thrust > 0 && this.pressureRatio < 0.03 && first('plume-wide')) this.emit('plume-wide');
    if (this.altCom >= E.spaceAlt && first('space')) {
      s.reachedSpace = true;
      this.emit('space');
    }
    if (this.heat > 0.6 && first('heating')) this.emit(this.vVert < 0 ? 'reentry' : 'heating');
    if (this.liftedOff && this.prevVVert > 0 && this.vVert <= 0 && this.altCom > 1000) {
      this.emit('apoapsis', undefined, this.alt);
    }
    this.prevVVert = this.vVert;
    if (this.inOrbit && first('orbit')) {
      s.reachedOrbit = true;
      this.emit('orbit');
    }
    if (this.liftedOff && v.staticMargin() < 0 && this.q > 4000 && this.controlLoad > 0.97 && this.aoa > 0.12 && first('unstable')) {
      this.emit('unstable');
    }

    // engines running dry / shut down for good
    if (flameouts.length && this.burning > 0) this.emit('booster-out');
    if (shutdowns.length) this.emit('engine-dead', v.parts[shutdowns[0]].def.name);
    if (this.prevBurning > 0 && this.burning === 0 && this.liftedOff) {
      this.emit('meco', this.input.throttle === 0 ? 'cut' : 'empty');
    }
    this.prevBurning = this.burning;
    if (this.liftedOff && !this.inOrbit && !v.canStillThrust() && first('fuel-out')) {
      s.fuelOut = true;
      this.emit('fuel-out');
    }
  }

  private record(dt: number): void {
    if (this.phase === 'prelaunch' || this.phase === 'ignition') return;
    this.telemetryTimer -= dt;
    if (this.telemetryTimer > 0) return;
    this.telemetryTimer = this.telemetryStep;
    this.telemetry.push({
      t: this.met, alt: this.alt, surfaceSpeed: this.surfaceSpeed, orbitalSpeed: this.orbitalSpeed,
      vVert: this.vVert, vHorz: this.vHorzInertial, q: this.q, stress: this.stress, heat: this.heat,
      throttle: this.throttle, pitch: this.pitchDeg, aoa: (this.aoa * 180) / Math.PI, mass: this.vehicle.mass,
      apoAlt: this.orbit.apoAlt, periAlt: this.orbit.periAlt, downrange: this.downrange, mach: this.mach,
    });
    // keep long flights bounded: thin out and sample less often
    if (this.telemetry.length > 3000) {
      const kept = this.telemetry.filter((_, i) => i % 2 === 0);
      this.telemetry.length = 0;
      this.telemetry.push(...kept);
      this.telemetryStep *= 2;
    }
  }

  // ---------------------------------------------------------------- debris
  private spawnDebris(pieces: DroppedPiece[], comBefore: number, ax: number, ay: number): void {
    // perpendicular to the axis, in the flight plane
    const px = -ay;
    const py = ax;
    pieces.forEach((pc, i) => {
      const along = pc.comY - comBefore;
      // which side of the rocket the piece hangs on: push it away from the core
      const lateral = Math.hypot(pc.comX, pc.comZ);
      const inPlane = lateral > 0.05 ? pc.comX / lateral : 0;
      const outPlane = lateral > 0.05 ? pc.comZ / lateral : 0;
      const kick = pc.kind === 'radial' ? 4.5 : 0;
      const back = pc.kind === 'radial' ? 1.0 : 2.2;
      const spin = pc.kind === 'radial' ? 0.35 : 0.12;
      const sign = i % 2 === 0 ? 1 : -1;
      this.debris.push({
        id: ++this.debrisId, uids: pc.uids, kind: pc.kind,
        // layout +x maps to the pitch plane's "east" side: -perp for a rocket pointing up
        // rocket frame: +x of the layout is the "east" side of an upright rocket
        x: this.x - ax * (this.vehicle.comY - comBefore) + ax * along + px * pc.comX,
        y: this.y - ay * (this.vehicle.comY - comBefore) + ay * along + py * pc.comX,
        vx: this.vx - ax * back + px * inPlane * kick,
        vy: this.vy - ay * back + py * inPlane * kick,
        ang: this.ang,
        angVel: this.angVel + (pc.kind === 'radial' && Math.abs(inPlane) > 0.2 ? -Math.sign(inPlane) * spin : sign * spin),
        side: pc.comZ, sideVel: outPlane * kick,
        mass: pc.mass, dragArea: 0.6 * pc.sideArea, length: pc.length,
        comX: pc.comX, comY: pc.comY, comZ: pc.comZ, age: 0, alive: true,
      });
    });
  }

  private stepDebris(dt: number): void {
    if (!this.debris.length) return;
    const E = CONFIG.flight.earth;
    const air: Air = { density: 0, pressure: 0, temperature: 0, soundSpeed: 300 };
    for (const d of this.debris) {
      if (!d.alive) continue;
      d.age += dt;
      const n = Math.max(1, Math.ceil(dt / 0.25));
      const h = dt / n;
      for (let i = 0; i < n && d.alive; i++) {
        const r = Math.hypot(d.x, d.y);
        const alt = r - E.radius;
        if (alt <= 0) {
          d.alive = false;
          break;
        }
        const g = this.env.gravity ? -E.mu / (r * r * r) : 0;
        let axx = d.x * g;
        let ayy = d.y * g;
        if (this.env.atmosphere && alt < E.atmosphereTop) {
          atmosphere(alt, air);
          const ux = d.vx + this.omega * d.y;
          const uy = d.vy - this.omega * d.x;
          const sp = Math.hypot(ux, uy);
          // drag can never do more than stop the piece in the air within a step
          const k = Math.min((0.5 * air.density * sp * d.dragArea) / d.mass, 0.9 / h);
          axx -= ux * k;
          ayy -= uy * k;
          d.angVel *= Math.exp(-air.density * 0.02 * h);
        }
        d.vx += axx * h;
        d.vy += ayy * h;
        d.x += d.vx * h;
        d.y += d.vy * h;
      }
      d.ang = wrap(d.ang + d.angVel * dt);
      d.side += d.sideVel * dt;
      if (d.age > CONFIG.flight.debrisLifetime) d.alive = false;
    }
    for (let i = this.debris.length - 1; i >= 0; i--) if (!this.debris[i].alive) this.debris.splice(i, 1);
  }

  // ------------------------------------------------------------- endings
  private breakup(cause: BreakupCause): void {
    if (this.phase === 'ended') return;
    this.emit('breakup', cause);
    this.finish('breakup', cause);
  }

  private finish(outcome: Outcome, cause?: BreakupCause): void {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.result = { outcome, cause, t: this.met };
    if (outcome === 'ended' || outcome === 'orbit' || outcome === 'no-liftoff') this.emit('ended', outcome);
    // one last sample so the graphs end where the flight ended
    this.telemetryTimer = 0;
    this.record(0);
  }

  private emit(type: FlightEventType, info?: string, value?: number): void {
    const ev: FlightEvent = { t: this.met, type, alt: this.alt, speed: this.surfaceSpeed, info, value };
    this.events.push(ev);
    this.fresh.push(ev);
  }

  /** Guidance: recommended pitch (degrees above the horizon) right now. */
  guidance(): number {
    const base = guidancePitch(this.alt);
    if (this.altCom < 30_000) return base;
    // high enough: the path already tops out in space, so just add sideways speed
    if (this.orbit.apoAlt >= GUIDANCE_APO) return Math.max(0, Math.min(base, this.progradeDeg));
    // weak upper stage: tilt up so the top of the arc stays ~40 s ahead
    const tApo = this.vVert > 0 ? this.orbit.timeToApo : 0;
    const lift = clamp((40 - tApo) * 1.5, 0, 50);
    return Math.max(base, lift);
  }

  /** Circular-orbit speed at the current height (m/s). */
  circularSpeedHere(): number {
    return Math.sqrt(CONFIG.flight.earth.mu / this.r);
  }

  /** Angle wrap helper for callers. */
  static wrap = wrap;
  static TWO_PI = TWO_PI;
}

/** The Moon's position (m) in the inertial flight frame at sim time t (s). */
export function moonPosition(t: number): [number, number] {
  const M = CONFIG.flight.moon;
  const a = M.phase0 + (2 * Math.PI * t) / M.period;
  return [Math.cos(a) * M.distance, Math.sin(a) * M.distance];
}
