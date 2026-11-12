/**
 * Mission-control callouts and first-time learning cards.
 *
 * A callout is a short line at the top of the screen. A learning card
 * explains a concept in one or two sentences the first time it happens,
 * with a real NASA example. Cards never pause the game.
 */
import type { FlightEvent, FlightSim } from '../sim/flight/flightSim';

export type Tone = 'info' | 'good' | 'warn' | 'bad';

export interface Callout {
  text: string;
  tone: Tone;
}

export interface Card {
  id: string;
  title: string;
  body: string;
  /** Real-world example. */
  nasa: string;
}

export const CARDS: Record<string, Card> = {
  east: {
    id: 'east', title: 'Why launch east?',
    body: 'The Earth spins eastwards at 465 m/s at the equator. Launch that way and you start with that speed for free - orbit needs about 7,800 m/s sideways.',
    nasa: 'NASA launches from Florida fly east over the Atlantic and collect about 410 m/s from the Earth\'s spin.',
  },
  turn: {
    id: 'turn', title: 'Gravity turn',
    body: 'Tilt a little, then let gravity bend the path. Height gets you out of the air; sideways speed is what keeps you up. Keep the nose near the prograde marker.',
    nasa: 'The Saturn V began its pitch program about 12 seconds after lift-off and leaned over for the next two and a half minutes.',
  },
  maxq: {
    id: 'maxq', title: 'Max-Q',
    body: 'Dynamic pressure is air density times speed squared. It peaks about a minute into flight: you are already fast, and the air is still thick. Too much and the rocket breaks.',
    nasa: 'Every NASA launch throttles down near Max-Q - the Space Shuttle dropped to about 65% thrust.',
  },
  mach: {
    id: 'mach', title: 'Breaking the sound barrier',
    body: 'Faster than sound, the air cannot move out of the way in time. Drag jumps, and in humid air a cloud of vapour can flash around the rocket.',
    nasa: 'Space Shuttle launches went supersonic about 45 seconds after lift-off, often wrapped in a short-lived vapour cone.',
  },
  boosters: {
    id: 'boosters', title: 'Booster separation',
    body: 'Solid boosters give a huge push but cannot be throttled or shut down. Once empty they are dead weight - drop them.',
    nasa: 'The Space Shuttle dropped its two solid rocket boosters about two minutes into flight, 45 km up.',
  },
  staging: {
    id: 'staging', title: 'Staging',
    body: 'An empty tank is dead weight. Throw it away and the next engine pushes a much lighter rocket, so the same fuel adds far more speed.',
    nasa: 'The Saturn V dropped its first stage 2 minutes 42 seconds after lift-off, having burned about 2,000 tonnes of propellant.',
  },
  meco: {
    id: 'meco', title: 'MECO - main engine cut-off',
    body: 'Engines stop on command or when a stage runs dry. Above the air nothing slows the rocket down: it keeps coasting along its path.',
    nasa: 'Space Shuttle MECO came about eight and a half minutes after lift-off, at roughly 7.8 km/s.',
  },
  plume: {
    id: 'plume', title: 'The plume spreads out',
    body: 'At the pad, air pressure squeezes the exhaust into a tight flame. As the air thins, nothing holds it in and the plume fans out wide.',
    nasa: 'On Saturn V tracking footage the first-stage exhaust grows into a giant fan just before staging.',
  },
  space: {
    id: 'space', title: 'Thin air, better engines',
    body: 'With no air pushing back on the nozzle, the same engine gets more push out of every kilogram of fuel. That efficiency is called specific impulse.',
    nasa: 'The Space Shuttle Main Engine delivered 366 s of specific impulse at sea level and 452 s in vacuum.',
  },
  apoapsis: {
    id: 'apoapsis', title: 'Apoapsis',
    body: 'The highest point of your path. Speeding up here lifts the lowest point (periapsis) on the far side - this is where you burn to make the orbit round.',
    nasa: 'The Space Shuttle fired its OMS engines at apogee (the "OMS-2" burn) to round out its orbit.',
  },
  orbit: {
    id: 'orbit', title: 'Orbit!',
    body: 'You are falling around the Earth: moving sideways so fast that the ground curves away as quickly as you drop. No more fuel needed to stay up.',
    nasa: 'The International Space Station does this at 7.66 km/s, circling the Earth every 92 minutes.',
  },
  twr: {
    id: 'twr', title: 'Thrust-to-weight',
    body: 'A rocket only rises if its engines push up harder than gravity pulls down. Below a ratio of 1 it just sits on the pad burning fuel.',
    nasa: 'The Saturn V left the pad with a ratio of only about 1.2 and needed some ten seconds to clear the tower.',
  },
  stability: {
    id: 'stability', title: 'Stability',
    body: 'If the air pushes on the rocket ahead of its centre of mass, the nose is shoved further off course - like a dart flying backwards. Fins at the bottom fix that.',
    nasa: 'Early rockets such as the V-2 and Redstone carried large fins; modern ones steer by swivelling their engines.',
  },
  heat: {
    id: 'heat', title: 'Aerodynamic heating',
    body: 'A very fast rocket squeezes the air in front of it faster than it can escape, and squeezed air gets hot. Heating grows with the cube of speed.',
    nasa: 'The Space Shuttle\'s nose and wing edges reached about 1,650 degrees C during re-entry.',
  },
  fuel: {
    id: 'fuel', title: 'Out of fuel',
    body: 'With the engines silent the rocket is a thrown stone: it follows its arc. Only sideways speed of about 7.8 km/s turns that arc into an orbit.',
    nasa: 'Sounding rockets fly exactly this way: straight up above the atmosphere and back down within minutes.',
  },
};

export interface CalloutResult {
  callouts: Callout[];
  card?: string;
}

/** What mission control says for a simulation event. */
export function describeEvent(ev: FlightEvent, sim: FlightSim): CalloutResult {
  const v = sim.vehicle;
  const c = (text: string, tone: Tone = 'info'): Callout => ({ text, tone });
  switch (ev.type) {
    case 'ignition': return { callouts: [c('Main engine ignition')] };
    case 'liftoff': return { callouts: [c('LIFT-OFF', 'good'), c('Heading east: +465 m/s from the Earth\'s spin')], card: 'east' };
    case 'no-liftoff': return { callouts: [c('No lift-off: the engines are too weak for this weight', 'bad')], card: 'twr' };
    case 'pitch-start': return { callouts: [c('Roll program - pitching downrange')], card: 'turn' };
    case 'mach1': return { callouts: [c('Vehicle is supersonic')], card: 'mach' };
    case 'high-q': return { callouts: [c('Max-Q - throttle down to protect the rocket', 'warn')], card: 'maxq' };
    case 'maxq': return { callouts: [c('Through Max-Q - throttle up')] };
    case 'booster-out': return { callouts: [c(v.hasNextStage ? 'Boosters burned out - press SPACE to drop them' : 'Engine burned out', 'warn')], card: 'boosters' };
    case 'meco': {
      const empty = ev.info === 'empty';
      const lines = [c('MECO - main engine cut-off')];
      if (empty && v.hasNextStage) lines.push(c('Stage empty - press SPACE to separate', 'warn'));
      return { callouts: lines, card: 'meco' };
    }
    case 'engine-dead': return { callouts: [c(`${ev.info ?? 'Engine'} shut down - this engine cannot restart`, 'warn')] };
    case 'stage-sep': return { callouts: [c(ev.info === 'radial' ? 'Booster separation' : 'Stage separation', 'good')], card: ev.info === 'radial' ? 'boosters' : 'staging' };
    case 'stage-ignite': return { callouts: [c('Next stage ignition')] };
    case 'plume-wide': return { callouts: [c('Thin air: the exhaust plume is spreading out')], card: 'plume' };
    case 'space': return { callouts: [c('Entering space - engines now more efficient', 'good')], card: 'space' };
    case 'apoapsis': return { callouts: [c(`Apoapsis reached - ${Math.round(ev.alt / 1000)} km`)], card: 'apoapsis' };
    case 'orbit': return { callouts: [c('ORBIT ACHIEVED', 'good')], card: 'orbit' };
    case 'fuel-out': return { callouts: [c('Out of fuel - coasting', 'warn')], card: 'fuel' };
    case 'heating': return { callouts: [c('Skin heating up - too fast for this altitude', 'warn')], card: 'heat' };
    case 'reentry': return { callouts: [c('Re-entry heating', 'warn')], card: 'heat' };
    case 'unstable': return { callouts: [c('Losing control - the rocket is unstable', 'bad')], card: 'stability' };
    case 'breakup': return { callouts: [c('Vehicle break-up', 'bad')] };
    case 'crash': return { callouts: [c('Impact', 'bad')] };
    case 'landed': return { callouts: [c('Touchdown')] };
    default: return { callouts: [] };
  }
}

const SEEN_KEY = 'rocketsim.cards.v1';

/** Remembers which learning cards the player has already seen (across sessions). */
export class CardMemory {
  private seen = new Set<string>();

  constructor() {
    try {
      const raw = localStorage.getItem(SEEN_KEY);
      if (raw) (JSON.parse(raw) as string[]).forEach((id) => this.seen.add(id));
    } catch {
      /* ignore */
    }
  }

  /** True the first time an id is asked for. */
  take(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify([...this.seen]));
    } catch {
      /* ignore */
    }
    return true;
  }

  reset(): void {
    this.seen.clear();
    try {
      localStorage.removeItem(SEEN_KEY);
    } catch {
      /* ignore */
    }
  }
}
