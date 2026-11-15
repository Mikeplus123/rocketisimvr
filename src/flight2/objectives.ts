/** Mission objectives, ticking live from the flight state machine (cockpit panel + lab mission board). */
import type { FlightFSM, MissionGoal } from './fsm';
import type { Objective } from './screens';

export interface ObjectiveFlags {
  switches: boolean;
  ignited: boolean;
  /** Spacewalk tasks done. */
  bolt?: boolean;
  photo?: boolean;
  /** Moon mission extras. */
  stageDropped?: boolean;
  corrected?: boolean;
}

export function objectivesFor(goal: MissionGoal, fsm: FlightFSM, f: ObjectiveFlags): Objective[] {
  const r = (s: Parameters<FlightFSM['reached']>[0]): boolean => fsm.reached(s);
  const list: Array<[string, boolean]> = [
    ['Switches: POWER, FUEL, ARM', f.switches],
    ['Guard up, IGNITION', f.ignited],
    ['Lift off, follow the diamond', r('COAST') || r('ORBIT')],
    ['Coast to the top of the arc', r('ORBIT')],
    ['Orbit: periapsis above 150 km', r('ORBIT')],
  ];
  if (goal === 'orbit') {
    list.push(['Bonus: spacewalk (bolt + photo)', !!f.bolt && !!f.photo]);
  } else {
    list.push(['TLI burn: path reaches the Moon', r('TRANSFER')]);
    list.push(['Coast: drop the stage, correct', !!f.stageDropped && !!f.corrected]);
    list.push(['Brake into lunar orbit', r('LUNAR_ORBIT')]);
  }
  let activeSet = false;
  return list.map(([text, done]) => {
    const active = !done && !activeSet && !text.startsWith('Bonus');
    if (active) activeSet = true;
    return { text, done, active };
  });
}

export const MISSION_TITLE: Record<MissionGoal, string> = { orbit: 'FIRST ORBIT', moon: 'TO THE MOON' };
