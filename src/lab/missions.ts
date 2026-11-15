/** Missions (paper cards on the stand) and the live checklist that judges the design. */
import { CONFIG } from '../config';
import type { GameState } from '../core/state';
import { getDef } from '../parts/catalog';
import type { RocketStats } from '../sim/stats';
import type { Recipe } from './recipes';

export interface Mission {
  id: string;
  name: string;
  text: string;
  /** Range needed (m/s). */
  dv: number;
  crew: number;
  days: number;
  /** Far from Earth: needs the big dish. */
  far: boolean;
  /** Electric power the mission needs (W). */
  powerW: number;
  recipe: Recipe;
  stretch?: boolean;
}

export const MISSIONS: Mission[] = [
  { id: 'first-orbit', name: 'First Orbit', text: 'Mission 1, about 8 minutes. Build with the guide arrows, roll out, count down and fly to orbit (lowest point above 150 km). Bonus star: the spacewalk.', dv: 9400, crew: 1, days: 1, far: false, powerW: 300, recipe: 'crew' },
  { id: 'station-crew', name: 'Space Station Crew', text: 'Take two astronauts up for a three-day stay in orbit.', dv: 9700, crew: 2, days: 3, far: false, powerW: 600, recipe: 'crew' },
  { id: 'moon-trip', name: 'To the Moon', text: 'Mission 2, about 10 minutes (fly First Orbit first). TLI burn in the window, three-day coast, brake into lunar orbit. No landing.', dv: 12500, crew: 2, days: 8, far: true, powerW: 900, recipe: 'crew', stretch: true },
];

export function missionOf(state: GameState): Mission {
  return MISSIONS.find((m) => m.id === state.mission) ?? MISSIONS[0];
}

export type Light = 'green' | 'yellow' | 'red';

export interface CheckRow {
  key: string;
  title: string;
  light: Light;
  advice: string;
}

/** What the rocket carries besides engines and tanks. */
export function equipment(state: GameState): { seats: number; supplyDays: number; solarW: number; batteryWh: number; near: number; far: number; science: string[] } {
  const e = { seats: 0, supplyDays: 0, solarW: 0, batteryWh: 0, near: 0, far: 0, science: [] as string[] };
  for (const n of Object.values(state.rocket.nodes)) {
    const d = getDef(n.defId);
    e.seats += d.crew?.seats ?? 0;
    const u = d.utility;
    if (!u) continue;
    e.supplyDays += u.supplyDays ?? 0;
    e.solarW += u.solarW ?? 0;
    e.batteryWh += u.batteryWh ?? 0;
    if (u.comms === 'near') e.near++;
    if (u.comms === 'far') e.far++;
    if (u.science) e.science.push(u.science);
  }
  return e;
}

/** The seven lines of the checklist board. One simple sentence of advice each. */
export function checklist(state: GameState, st: RocketStats): CheckRow[] {
  const m = missionOf(state);
  const e = equipment(state);
  const km = (v: number) => (v / 1000).toFixed(1);
  const rows: CheckRow[] = [];
  const row = (key: string, title: string, light: Light, advice: string) => rows.push({ key, title, light, advice });

  row('range', 'RANGE', st.totalDeltaV >= m.dv ? 'green' : st.totalDeltaV >= m.dv * 0.9 ? 'yellow' : 'red',
    st.totalDeltaV >= m.dv ? `${km(st.totalDeltaV)} km/s: enough to finish the mission.`
      : `You have ${km(st.totalDeltaV)} of ${km(m.dv)} km/s. Add fuel, a better engine or a second stage.`);
  const tw = CONFIG.physics;
  row('liftoff', 'LIFT-OFF', st.twr >= tw.twrYellow ? 'green' : st.twr >= tw.twrRed ? 'yellow' : 'red',
    st.twr >= tw.twrYellow ? 'The engines push harder than the rocket weighs.'
      : st.twr >= tw.twrRed ? 'It lifts off, but slowly. More push or less weight helps.' : 'Too heavy! The engines cannot lift it. Add push or remove weight.');
  row('balance', 'BALANCE', st.stable ? 'green' : st.gimbalAssist ? 'yellow' : 'red',
    st.stable ? 'Heavy end up, fins low: it flies straight like a dart.'
      : st.gimbalAssist ? 'A bit wobbly. The steering engine can hold it; fins at the bottom help.' : 'It will tumble. Put fins at the bottom and heavy things higher.');
  const need = Math.max(m.crew, e.seats) * m.days;
  row('supplies', 'CREW SUPPLIES', e.seats < m.crew ? 'red' : e.supplyDays >= need ? 'green' : e.supplyDays >= need * 0.7 ? 'yellow' : 'red',
    e.seats < m.crew ? `This mission needs ${m.crew} seat(s). You have ${e.seats}.`
      : e.supplyDays >= need ? `Food, water and air for ${e.supplyDays} crew-days. You need ${need}.`
        : `${Math.max(m.crew, e.seats)} crew x ${m.days} days = ${need} crew-days. You carry ${e.supplyDays}. Add a Supply Ring.`);
  const batteryOnly = e.batteryWh >= m.powerW * 24 * m.days;
  row('power', 'POWER', e.solarW >= m.powerW ? 'green' : e.solarW >= m.powerW * 0.5 || batteryOnly ? 'yellow' : 'red',
    e.solarW >= m.powerW ? (e.batteryWh > 0 ? 'Solar panels for the day, batteries for the night side.' : 'Enough solar power. A battery keeps the lights on in the shadow.')
      : `You make ${e.solarW} W and need ${m.powerW} W. Add Solar Panels.`);
  row('comms', 'COMMUNICATIONS', m.far ? (e.far ? 'green' : e.near ? 'yellow' : 'red') : e.near + e.far ? 'green' : 'red',
    m.far ? (e.far ? 'The Big Dish reaches Earth from the Moon.' : e.near ? 'The small antenna is too weak at the Moon. Add the Big Dish.' : 'No radio! Far missions need the Big Dish.')
      : e.near + e.far ? 'Mission Control can hear you.' : 'No radio! Add a Small Antenna to talk to Earth.');
  const left = state.credits;
  row('budget', 'BUDGET', left >= state.budget * 0.1 ? 'green' : left >= 0 ? 'yellow' : 'red',
    left >= state.budget * 0.1 ? `$${Math.round(left).toLocaleString('en-US')} left. Under budget.` : 'Almost all the money is spent. Refund parts you do not need.');
  return rows;
}

/** Missions that must be completed first. */
export const REQUIRES: Record<string, string> = { 'moon-trip': 'first-orbit' };
