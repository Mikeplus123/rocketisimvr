/**
 * Flight Director: ONE short subtitle line at a time on the console strip.
 * Every line is "what + why" and names the gauge that shows it.
 */
import type { FdLine } from '../audio/registry';
import type { FlightState } from './fsm';

export interface Line {
  text: string;
  /** Gauge / control the line points at (it is highlighted). */
  gauge: 'switches' | 'ignition' | 'throttle' | 'q' | 'stage' | 'fuel' | 'map' | 'window' | 'stick' | 'warp' | 'seat' | 'supplies';
  tone: 'info' | 'good' | 'warn' | 'bad';
}

export const LINES: Record<FdLine, Line> = {
  controls: { text: 'Grab the stick or use the thumbsticks: left = throttle, right = steering.', gauge: 'stick', tone: 'info' },
  power: { text: 'POWER on: the cabin and computers need electricity first.', gauge: 'switches', tone: 'info' },
  fuel: { text: 'FUEL on: the pumps must fill the engine lines before ignition.', gauge: 'switches', tone: 'info' },
  arm: { text: 'ARM on: this unlocks the engines so IGNITION can fire.', gauge: 'switches', tone: 'info' },
  hold: { text: 'HOLD at T-10: a rocket never launches with a switch off. Finish them.', gauge: 'switches', tone: 'warn' },
  ignition: { text: 'Lift the red guard and press IGNITION: the engines need 3 s to reach full thrust.', gauge: 'ignition', tone: 'good' },
  throttle_up: { text: 'Throttle up: thrust must beat the weight or we stay on the pad.', gauge: 'throttle', tone: 'info' },
  liftoff: { text: 'Lift-off! Keep the circle on the diamond: leaning over builds sideways speed.', gauge: 'window', tone: 'good' },
  maxq: { text: 'Max-Q: air pressure peaks here. Watch the Q needle.', gauge: 'q', tone: 'info' },
  throttle_back: { text: 'Needle in the red: throttle back, less speed means less air force.', gauge: 'q', tone: 'warn' },
  stage: { text: 'Stage empty: press STAGE to drop the dead weight and light the next engine.', gauge: 'stage', tone: 'warn' },
  coast: { text: 'Engines off. We coast up to the top of the arc: use the WARP lever.', gauge: 'warp', tone: 'good' },
  prograde: { text: 'Point at the prograde marker: thrust along the path adds the most speed.', gauge: 'window', tone: 'info' },
  circularize: { text: 'BOOST HERE: burn at the top until periapsis is above 150 km.', gauge: 'map', tone: 'good' },
  orbit: { text: 'Orbit! We now fall around the Earth without hitting it.', gauge: 'map', tone: 'good' },
  seat_release: { text: 'SEAT RELEASE is live: unstrap and float.', gauge: 'seat', tone: 'info' },
  tli: { text: 'TLI WINDOW: burn prograde now so the path reaches the Moon where it WILL be.', gauge: 'map', tone: 'good' },
  transfer: { text: 'On the way: 3 days of coasting. Supplies and battery count down.', gauge: 'supplies', tone: 'info' },
  correction: { text: 'Small burn through the ring: a tiny push now moves the arrival by thousands of km.', gauge: 'window', tone: 'info' },
  brake: { text: 'BRAKE HERE: burn retrograde so the Moon\'s gravity can catch us.', gauge: 'map', tone: 'warn' },
  lunar_orbit: { text: 'Captured! The path closes around the Moon.', gauge: 'map', tone: 'good' },
  complete: { text: 'Mission complete. Well flown.', gauge: 'map', tone: 'good' },
  failed: { text: 'Flight over. We will find out why in the lab.', gauge: 'map', tone: 'bad' },
};

/** Line said when a state is entered. */
export const STATE_LINE: Partial<Record<FlightState, FdLine>> = {
  COUNTDOWN: 'power',
  ASCENT: 'liftoff',
  COAST: 'coast',
  ORBIT: 'orbit',
  TLI: 'tli',
  TRANSFER: 'transfer',
  LUNAR_ORBIT: 'lunar_orbit',
  COMPLETE: 'complete',
  FAILED: 'failed',
};

export class Director {
  current: Line | null = null;
  key: FdLine | null = null;
  private said = new Set<FdLine>();
  private age = 0;
  onSay: (key: FdLine, line: Line) => void = () => {};

  /** Say a line now (replaces the current one). `once` = never repeat it. */
  say(key: FdLine, once = false): boolean {
    if (once && this.said.has(key)) return false;
    if (this.key === key && this.age < 4) return false;
    this.said.add(key);
    this.key = key;
    this.current = LINES[key];
    this.age = 0;
    this.onSay(key, this.current);
    return true;
  }

  update(dt: number): void {
    this.age += dt;
  }

  /** Seconds the current line has been up. */
  get shownFor(): number {
    return this.age;
  }
}
