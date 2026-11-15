/**
 * The ONE flight state machine. Objectives, the progress board, seat release and the airlock
 * all read `fsm.state`. Pure: it only sees a snapshot of the sim and the player's actions.
 *
 * PRELAUNCH -> COUNTDOWN -> ASCENT -> COAST -> ORBIT -> (CABIN | EVA) -> TLI -> TRANSFER
 *   -> LUNAR_ORBIT -> COMPLETE | FAILED
 */
export type FlightState =
  | 'PRELAUNCH' | 'COUNTDOWN' | 'ASCENT' | 'COAST' | 'ORBIT' | 'CABIN' | 'EVA'
  | 'TLI' | 'TRANSFER' | 'LUNAR_ORBIT' | 'COMPLETE' | 'FAILED';

export type FailReason =
  | 'weak' | 'flipped' | 'breakup' | 'crashed' | 'fuel' | 'stage' | 'supplies' | 'power' | 'missed_moon';

export type MissionGoal = 'orbit' | 'moon';

/** Orbit = periapsis above this (m). */
export const ORBIT_PERIAPSIS = 150_000;
export const SPACE_ALT = 70_000;

export interface Snapshot {
  /** Mission time (s). */
  met: number;
  alt: number;
  vVert: number;
  /** Thrust now (N) and thrust / weight. */
  thrust: number;
  twr: number;
  throttle: number;
  apoAlt: number;
  periAlt: number;
  liftedOff: boolean;
  ignited: boolean;
  /** The current stage can still burn. */
  canThrust: boolean;
  hasNextStage: boolean;
  /** Angle between nose and airflow (rad) and dynamic pressure (Pa). */
  aoa: number;
  q: number;
  /** Sim verdicts. */
  broke: boolean;
  crashed: boolean;
  /** Crew supplies and battery left, 0..1. */
  supplies: number;
  battery: number;
  /** Moon: distance to its centre (m), its radius, closed orbit around it. */
  moonDist: number;
  moonCaptured: boolean;
  /** The Earth-orbit path reaches out to the Moon's distance. */
  reachesMoon: boolean;
}

export interface Actions {
  seatRelease?: boolean;
  backInSeat?: boolean;
  hatchOpen?: boolean;
  hatchClosed?: boolean;
  /** Player ends the mission from orbit (go home). */
  endMission?: boolean;
}

export function isOrbit(periAlt: number): boolean {
  return periAlt > ORBIT_PERIAPSIS;
}

const ORDER: FlightState[] = ['PRELAUNCH', 'COUNTDOWN', 'ASCENT', 'COAST', 'ORBIT', 'CABIN', 'EVA', 'TLI', 'TRANSFER', 'LUNAR_ORBIT', 'COMPLETE'];

export class FlightFSM {
  state: FlightState = 'PRELAUNCH';
  failure: FailReason | null = null;
  /** Every state entered, in order. */
  readonly history: FlightState[] = ['PRELAUNCH'];
  onChange: (to: FlightState, from: FlightState) => void = () => {};
  /** The spacewalk was done (bonus star). */
  evaDone = false;
  // failure timers
  private weakT = 0;
  private flipT = 0;
  private dryT = 0;
  private lunarT = 0;
  private minMoon = Infinity;

  constructor(readonly goal: MissionGoal = 'orbit') {}

  private go(to: FlightState): void {
    if (to === this.state) return;
    const from = this.state;
    this.state = to;
    this.history.push(to);
    this.onChange(to, from);
  }

  /** Seated and strapped in: the count starts. */
  start(): void {
    if (this.state === 'PRELAUNCH') this.go('COUNTDOWN');
  }

  fail(reason: FailReason): void {
    if (this.over) return;
    this.failure = reason;
    this.go('FAILED');
  }

  get over(): boolean {
    return this.state === 'COMPLETE' || this.state === 'FAILED';
  }

  /** Has the flight been through this state? */
  reached(s: FlightState): boolean {
    return this.history.includes(s);
  }

  /** 0..1 along the mission (progress board). */
  get progress(): number {
    const last = this.goal === 'moon' ? ORDER.indexOf('LUNAR_ORBIT') : ORDER.indexOf('ORBIT');
    let best = 0;
    for (const h of this.history) best = Math.max(best, ORDER.indexOf(h));
    return this.state === 'COMPLETE' ? 1 : Math.min(1, best / last);
  }

  get seatReleaseActive(): boolean {
    return this.state === 'ORBIT';
  }

  /** Failure detection for this frame (null = fine). */
  detect(s: Snapshot, dt: number): FailReason | null {
    if (this.over || this.state === 'PRELAUNCH') return null;
    if (s.broke) return 'breakup';
    if (s.crashed) return 'crashed';
    // too weak to lift off: engines at full, still on the pad
    if (this.state === 'COUNTDOWN' || (this.state === 'ASCENT' && s.alt < 3)) {
      this.weakT = s.ignited && s.throttle > 0.9 && s.twr < 1 && s.met < 1 ? this.weakT + dt : 0;
      if (this.weakT > 5) return 'weak';
    }
    if (this.state === 'ASCENT' || this.state === 'COAST') {
      // flipped: nose more than 100 deg off the airflow in thick air
      this.flipT = s.q > 1500 && s.aoa > 1.75 ? this.flipT + dt : 0;
      if (this.flipT > 1.2) return 'flipped';
      const falling = s.vVert < 0 && s.alt < SPACE_ALT && s.met > 30;
      if (!isOrbit(s.periAlt)) {
        // empty stage never dropped, and the rocket is coming down
        if (falling && !s.canThrust && s.hasNextStage) return 'stage';
        // nothing left to burn and the path does not stay up
        this.dryT = !s.canThrust && !s.hasNextStage ? this.dryT + dt : 0;
        if (this.dryT > 3 && (falling || s.apoAlt < SPACE_ALT)) return 'fuel';
        if (falling && s.alt < 40_000 && s.thrust <= 0) return 'fuel';
      }
    }
    if (s.supplies <= 0) return 'supplies';
    if (s.battery <= 0) return 'power';
    if (this.state === 'TRANSFER') {
      this.minMoon = Math.min(this.minMoon, s.moonDist);
      // flew past: the Moon is falling behind again and no orbit was closed
      if (!s.moonCaptured && s.moonDist > this.minMoon * 1.5 && s.moonDist > this.minMoon + 2e7) return 'missed_moon';
    }
    return null;
  }

  update(s: Snapshot, a: Actions = {}, dt = 1 / 60): FlightState {
    const bad = this.detect(s, dt);
    if (bad) {
      this.fail(bad);
      return this.state;
    }
    switch (this.state) {
      case 'COUNTDOWN':
        if (s.liftedOff) this.go('ASCENT');
        break;
      case 'ASCENT':
        if (isOrbit(s.periAlt)) this.go('ORBIT');
        else if (s.thrust <= 0 && s.alt > SPACE_ALT) this.go('COAST');
        break;
      case 'COAST':
        // the circularising burn happens inside COAST: orbit = periapsis above 150 km
        if (isOrbit(s.periAlt)) this.go('ORBIT');
        break;
      case 'ORBIT':
        if (a.seatRelease) this.go('CABIN');
        else if (a.endMission && this.goal === 'orbit') this.go('COMPLETE');
        else if (this.goal === 'moon' && s.thrust > 0) this.go('TLI');
        break;
      case 'CABIN':
        if (a.hatchOpen) this.go('EVA');
        else if (a.backInSeat) this.go('ORBIT');
        break;
      case 'EVA':
        if (a.hatchClosed) {
          this.evaDone = true;
          this.go('CABIN');
        }
        break;
      case 'TLI':
        if (s.thrust <= 0) this.go(s.reachesMoon ? 'TRANSFER' : 'ORBIT');
        break;
      case 'TRANSFER':
        if (s.moonCaptured) this.go('LUNAR_ORBIT');
        break;
      case 'LUNAR_ORBIT':
        this.lunarT = s.moonCaptured ? this.lunarT + dt : 0;
        if (this.lunarT > 4) this.go('COMPLETE');
        break;
      default:
        break;
    }
    return this.state;
  }
}

/** Countdown logic (pure): T-60, switches in order, automatic HOLD at T-10 until all are on. */
export const SWITCH_ORDER = ['POWER', 'FUEL', 'ARM'] as const;
export const HOLD_AT = 10;

export class Countdown {
  t = 60;
  holding = false;
  readonly on = [false, false, false];

  /** Index of the switch that must be used next (-1 = all done). */
  get next(): number {
    return this.on.indexOf(false);
  }

  get go(): boolean {
    return this.next === -1;
  }

  /** Flip a switch; false = out of order (it stays off). */
  flip(i: number, on: boolean): boolean {
    if (!on) {
      // switching off: only the last one that is on
      if (i < 2 && this.on[i + 1]) return false;
      this.on[i] = false;
      return true;
    }
    if (i !== this.next) return false;
    this.on[i] = true;
    return true;
  }

  /** Advance; returns whole seconds crossed (for ticks). Holds at T-10 until go, and at T-0 until ignition. */
  step(dt: number, ignited: boolean): number {
    const before = Math.ceil(this.t);
    const floor = !this.go ? HOLD_AT : ignited ? 0 : 0;
    this.holding = (!this.go && this.t <= HOLD_AT) || (this.t <= 0 && !ignited);
    if (!this.holding) this.t = Math.max(floor, this.t - dt);
    // ignition before T-3 jumps the count down to engine start
    if (ignited && this.t > 3) this.t = 3;
    return before - Math.ceil(this.t);
  }
}
