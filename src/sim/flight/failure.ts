/**
 * Flight debrief: one clear verdict per flight. `diagnose` looks at how the flight ended and
 * at the rocket that flew and returns WHAT happened, WHY in simple physics words, HOW TO FIX it
 * with numbers computed for this rocket, and a one-line true NASA story.
 * Success uses the same report with stars and cause -> effect lines.
 *
 * Pure TypeScript (no Three.js): unit-tested in failure.test.ts.
 */
import { CONFIG } from '../../config';
import type { DefLookup, PartDef } from '../../parts/types';
import type { RocketStats } from '../stats';
import { CREW_DAY_KG } from '../nasaData';
import type { FlightSim } from './flightSim';

export type FailureKind =
  | 'success' | 'weak' | 'flip' | 'maxq' | 'crash' | 'suborbital' | 'fell' | 'nohose' | 'deadweight'
  | 'supplies' | 'battery' | 'missmoon' | 'moonimpact';

export interface FlightReport {
  kind: FailureKind;
  ok: boolean;
  /** Board headline. */
  title: string;
  what: string;
  why: string;
  fix: string;
  /** One-line real NASA story (lessons learned). */
  nasa: string;
  /** Success only: 1..3. */
  stars: number;
  /** Success only: cause -> effect lines about the design. */
  lines: string[];
  /** Part to light up red on the model. */
  partUid: string | null;
  /** Mission time of the failure (s), for the replay marker. */
  failT: number | null;
}

export interface FailureContext {
  hangar: RocketStats;
  getDef: DefLookup;
  /** Catalog (tank suggestions). */
  parts: PartDef[];
  /** Hard mode: unlocked parts that fell off on the pad, engines without a fuel hose. */
  fell?: Array<{ uid: string; name: string }>;
  dry?: Array<{ uid: string; name: string }>;
  mission?: { name: string; crew: number; days: number };
  equipment?: { seats: number; supplyDays: number; solarW: number; batteryWh: number };
  /** Set by the mission layer when the crew ran out of supplies / power during the coast. */
  suppliesOut?: boolean;
  batteryOut?: boolean;
  moon?: { missedBy?: number; impactSpeed?: number; landingSpeed?: number };
  /** Share of the powered climb flown inside the corridor rings, 0..1. */
  corridor?: number;
  /** Mission bonus (spacewalk task, lunar landing): third star. */
  bonus?: boolean;
  /** Mission success other than Earth orbit (e.g. lunar orbit). */
  goalReached?: boolean;
}

const G = 9.80665;
const t1 = (kg: number) => `${(kg / 1000).toFixed(1)} t`;
const km = (m: number) => `${Math.round(m / 1000)} km`;
const kms = (v: number) => `${(v / 1000).toFixed(1)} km/s`;
const round50 = (v: number) => Math.max(50, Math.round(v / 50) * 50);

/** Speed still missing for a 185 km circular orbit from the state the rocket is in now (m/s, no losses). */
export function orbitShortfall(sim: FlightSim): number {
  const E = CONFIG.flight.earth;
  const r = Math.max(E.radius, Math.hypot(sim.x, sim.y));
  const rt = E.radius + 185_000;
  // speed at this height on a path that just reaches a circular 185 km orbit (vis-viva, same energy)
  const vNeed = Math.sqrt(Math.max(0, 2 * (E.mu / r - E.mu / (2 * rt))));
  return Math.max(0, vNeed - sim.orbitalSpeed);
}

/** Smallest tank addition to the last stage that buys `need` m/s over the whole rocket (rocket equation per stage). */
export function tankFix(c: FailureContext, need: number): { text: string; uid: string | null } | null {
  const st = c.hangar.stages;
  if (!st.length) return null;
  const last = st[st.length - 1];
  const engineUid = last.engineUids[0];
  const isp = (i: number): number => (st[i].wetMass > st[i].dryMass && st[i].deltaV > 0 ? st[i].deltaV / (G * Math.log(st[i].wetMass / st[i].dryMass)) : 0);
  const fuel = c.engineFuel;
  const tanks = c.parts.filter((p) => p.category === 'tank' && p.tank && (!fuel || p.tank.fuelType === fuel)).sort((a, b) => a.tank!.fuelMass - b.tank!.fuelMass);
  for (const n of [1, 2, 3]) {
    for (const tank of tanks) {
      const addFuel = tank.tank!.fuelMass * n;
      const addDry = tank.dryMass * n;
      let gain = 0;
      st.forEach((s, i) => {
        const k = isp(i);
        if (!k) return;
        const lastStage = i === st.length - 1;
        // the new tank rides on every stage; its fuel burns in the last one
        const wet = s.wetMass + addFuel + addDry;
        const dry = s.dryMass + addDry + (lastStage ? 0 : addFuel);
        gain += k * G * Math.log(wet / dry) - s.deltaV;
      });
      if (gain >= need * 1.1) {
        const count = n === 1 ? 'one' : n === 2 ? 'two' : 'three';
        return { text: `add ${count} ${tank.name}${n > 1 ? 's' : ''} to stage ${last.index} (about +${round50(gain)} m/s)`, uid: engineUid ?? null };
      }
    }
  }
  return null;
}

export interface FailureContext {
  /** Fuel type of the last stage's engine (tank suggestions match it). */
  engineFuel?: string;
}

function success(sim: FlightSim, c: FailureContext): FlightReport {
  const s = sim.stats;
  const h = c.hangar;
  const lines: string[] = [];
  const dropped = h.stages.length > 1 ? h.stages[0].dryMass - h.stages[h.stages.length - 1].wetMass : 0;
  if (h.stages.length > 1) lines.push(`${h.stages.length} stages -> dropped ${t1(Math.max(0, dropped))} of empty tanks and engines on the way -> the last engine only had to push ${t1(h.stages[h.stages.length - 1].wetMass)}.`);
  else lines.push(`One stage did it all -> it carried its empty tank the whole way: a second stage would need much less fuel.`);
  if (c.corridor !== undefined) lines.push(`${Math.round(c.corridor * 100)} % of the climb inside the rings -> gravity cost you ${Math.round(s.gravityLoss)} m/s${c.corridor >= 0.8 ? ', close to the best possible' : ' (a smoother turn saves fuel)'}.`);
  lines.push(`Peak stress ${Math.round(s.maxStress * 100)} % at Max-Q -> ${s.maxStress < 0.85 ? 'the rocket had room to spare' : 'close to breaking: ease the thrust lever earlier next time'}.`);
  const fuelLeft = sim.vehicle.list.filter((p) => p.attached).reduce((a, p) => a + p.fuel, 0);
  const cap = sim.vehicle.list.filter((p) => p.attached && p.def.tank).reduce((a, p) => a + p.def.tank!.fuelMass, 0);
  if (cap > 0) lines.push(`${Math.round((100 * fuelLeft) / cap)} % fuel left in the last stage -> ${fuelLeft / cap > 0.15 ? 'enough for a higher orbit or a heavier cabin' : 'just enough: no spare for mistakes'}.`);
  let stars = 1;
  if ((c.corridor ?? 0) >= 0.8) stars++;
  if (c.bonus ?? s.maxStress < 0.85) stars++;
  return {
    kind: 'success', ok: true, stars, lines, partUid: null, failT: null,
    title: c.goalReached ? 'MISSION COMPLETE' : 'ORBIT!',
    what: `Your rocket is circling the Earth at ${kms(sim.orbitalSpeed)}, ${km(sim.orbit.periAlt)} to ${km(sim.orbit.apoAlt)} up.`,
    why: 'It flies sideways so fast that it keeps falling around the Earth without ever hitting it.',
    fix: '',
    nasa: 'In 1962 John Glenn circled the Earth three times in Friendship 7. Today the Space Station makes a lap every 92 minutes.',
  };
}

function fail(kind: FailureKind, title: string, what: string, why: string, fix: string, nasa: string, partUid: string | null, failT: number | null): FlightReport {
  return { kind, ok: false, title, what, why, fix, nasa, stars: 0, lines: [], partUid, failT };
}

/** The verdict for a finished (or abandoned) flight. */
export function diagnose(sim: FlightSim, c: FailureContext): FlightReport {
  const s = sim.stats;
  const h = c.hangar;
  const v = sim.vehicle;
  const res = sim.result;
  const tEnd = res?.t ?? sim.met;
  const firstEngine = h.stages[0]?.engineUids[0] ?? null;
  const lastEngine = h.stages[h.stages.length - 1]?.engineUids[0] ?? null;
  const engineDef = lastEngine && v.parts[lastEngine] ? v.parts[lastEngine].def : null;
  c.engineFuel = engineDef?.engine?.fuelType;

  // ---- Moon
  if (c.moon?.impactSpeed !== undefined) {
    return fail('moonimpact', 'HIT THE MOON', `The ship reached the Moon's surface at ${Math.round(c.moon.impactSpeed)} m/s.`,
      'The Moon has no air to slow you down, so only the engine can brake. Its gravity kept speeding the ship up all the way in.',
      c.moon.landingSpeed !== undefined
        ? `Touch down slower than 3 m/s: keep the thrust lever near CRUISE for the last 200 m and let the speed fall to walking pace.`
        : 'Brake at the "BRAKE HERE" marker and hold BOOST until the path closes into a ring around the Moon.',
      'Apollo 11\'s lander Eagle touched down at about 0.5 m/s, with less than half a minute of landing fuel left.', lastEngine, tEnd);
  }
  if (c.moon?.missedBy !== undefined) {
    return fail('missmoon', 'MISSED THE MOON', `The closest the ship came to the Moon was ${Math.round(c.moon.missedBy / 1000).toLocaleString('en-US')} km.`,
      'The Moon moves about 1 km every second. The burn has to start at the right point of the orbit so that ship and Moon arrive at the same place three days later.',
      'Start the burn at the "TLI BURN WINDOW" marker on the globe, stop when the path touches the Moon, and use the small mid-course boost to stay in the target ring.',
      'Apollo crews planned four small course corrections on the way to the Moon. Apollo 11 flew so accurately that it needed only one.', lastEngine, tEnd);
  }
  // ---- crew
  if (c.suppliesOut && c.mission && c.equipment) {
    const crew = Math.max(c.mission.crew, c.equipment.seats);
    const need = crew * c.mission.days;
    const rings = Math.max(1, Math.ceil((need - c.equipment.supplyDays) / 40));
    return fail('supplies', 'OUT OF SUPPLIES', `The crew ran out of food, water and oxygen after ${Math.floor(c.equipment.supplyDays / Math.max(1, crew))} of ${c.mission.days} days.`,
      `${crew} astronauts x ${c.mission.days} days = ${need} crew-days. Each crew-day is ${CREW_DAY_KG.toFixed(1)} kg of oxygen, water and food. You carried ${c.equipment.supplyDays} crew-days.`,
      `Add ${rings === 1 ? 'one Supply Ring' : `${rings} Supply Rings`} (40 crew-days each) below the capsule, or fly fewer astronauts.`,
      'In 1970 the crew of Apollo 13 had to get by on about 0.2 litres of water each per day to make it home.', null, tEnd);
  }
  if (c.batteryOut && c.equipment) {
    return fail('battery', 'BATTERY EMPTY', `The ship lost power: radio, lights and the flight computer went dark.`,
      c.equipment.solarW > 0
        ? `The solar panels make ${c.equipment.solarW} W but the ship needs more than that, and the battery only stores ${c.equipment.batteryWh} Wh.`
        : `With no solar panel the battery (${c.equipment.batteryWh} Wh) is all there is. It drains in hours; the trip takes days.`,
      c.equipment.solarW > 0 ? 'Add one more Solar Panel.' : 'Add a Solar Panel (and keep a Battery for the time in the Earth\'s shadow).',
      'When Apollo 13 lost its power supply, the crew switched off almost everything to save the batteries for the trip home.', null, tEnd);
  }
  if (sim.inOrbit || s.reachedOrbit || c.goalReached) return success(sim, c);

  // ---- hard mode: build mistakes come first
  if (c.fell?.length) {
    const names = [...new Set(c.fell.map((f) => f.name))].slice(0, 3).join(', ');
    return fail('fell', 'A PART FELL OFF', `${c.fell.length} unlocked part${c.fell.length > 1 ? 's' : ''} dropped off on the launch pad: ${names}.`,
      'A part that is only pushed on is held by nothing. Engine vibration and the first jolt of lift-off shake it loose.',
      'In the lab every amber ring marks a loose part: hold the trigger on it and twist until it clicks three times and the ring goes away.',
      'NASA technicians paint a stripe across every tightened bolt, so an inspector can see at a glance that it is locked.', c.fell[0].uid, 0);
  }
  const deadReached = c.dry?.find((d) => v.parts[d.uid] && v.parts[d.uid].attached && !v.blocked(d.uid));
  if (deadReached || (c.dry?.length && !s.liftedOff)) {
    const d = deadReached ?? c.dry![0];
    return fail('nohose', 'ENGINE DID NOT FIRE', `${d.name} never lit: no fuel reached it.`,
      'An engine burns fuel from a tank. Without a fuel hose between them it is just dead weight.',
      `Pull a fuel hose from the port of a tank with the right fuel to the port of ${d.name} (orange ports on the model).`,
      'A leaking fuel-line connector stopped an Artemis I launch attempt in September 2022. NASA replaced the seals and launched in November.', d.uid, 0);
  }

  // ---- never left the pad
  if (res?.outcome === 'no-liftoff' || !s.liftedOff) {
    const weight = h.totalMass * G;
    const need = 1.2 * weight;
    const lift = h.liftoffThrust / G;
    const booster = c.parts.find((p) => p.id === 'engine-thumper');
    let how = `take off ${t1(Math.max(0, h.totalMass - h.liftoffThrust / (1.2 * G)))} of weight`;
    if (booster?.engine) {
      const net = booster.engine.thrustSL * 1000 - 1.2 * (booster.dryMass + (booster.tank?.fuelMass ?? 0)) * G;
      const n = Math.ceil((need - h.liftoffThrust) / Math.max(1, net));
      if (n >= 1 && n <= 4) how += `, or add ${n} ${booster.name}${n > 1 ? 's' : ''} to the first stage`;
    }
    return fail('weak', 'TOO HEAVY TO LIFT OFF', `The engines ran, but the rocket stayed on the pad.`,
      `It weighs ${t1(h.totalMass)}; the first-stage engines can only lift ${t1(lift)}. A rocket rises only when the push is bigger than its weight.`,
      `Lift-off needs about 20 % more push than weight (${Math.round(need / 1000)} kN, you have ${Math.round(h.liftoffThrust / 1000)} kN): ${how}.`,
      'NASA\'s first Mercury-Redstone test in 1960 rose just ten centimetres and settled back on the pad. Engineers fixed it and flew four weeks later.', firstEngine, 0);
  }

  const cause = res?.cause;
  const unstable = sim.events.some((e) => e.type === 'unstable') || (!h.stable && !h.gimbalAssist);
  const tBreak = sim.events.find((e) => e.type === 'breakup')?.t ?? tEnd;
  const telAt = (t: number) => {
    let best = sim.telemetry[0];
    for (const x of sim.telemetry) {
      if (x.t > t) break;
      best = x;
    }
    return best;
  };

  // ---- flipped
  if (cause === 'flip' || (unstable && (res?.outcome === 'breakup' || res?.outcome === 'crash') && s.maxAlt < 60_000)) {
    return fail('flip', 'THE ROCKET FLIPPED', `It swung sideways ${km(telAt(tBreak)?.alt ?? 0)} up and the air tore it apart.`,
      `The air pushed on the rocket in front of its balance point (margin ${h.stabilityMargin.toFixed(1)} body widths, it needs +0.5). Like an arrow flown backwards, it turned around.`,
      'Add 3 or 4 Stabilizer Fins at the very bottom of the first stage, and keep heavy things (capsule, full tanks) high. The BALANCE line on the checklist must be green.',
      'In 1959 a Juno II rocket carrying a NASA Explorer satellite tumbled seconds after lift-off when its guidance lost power, and had to be destroyed.', h.stages[0]?.engineUids[0] ?? null, tBreak);
  }
  // ---- broke apart in thick air
  if (cause === 'maxq' || cause === 'turn') {
    const at = telAt(tBreak);
    const limit = CONFIG.flight.limits.maxQ;
    const turn = cause === 'turn';
    return fail('maxq', 'BROKE APART AT MAX-Q', `The rocket broke up ${km(at?.alt ?? 0)} up at ${Math.round(at?.surfaceSpeed ?? 0)} m/s.`,
      turn
        ? `The nose pointed ${Math.round(at?.aoa ?? 0)} degrees away from the airflow while the air pressure was ${Math.round((at?.q ?? 0) / 1000)} kPa. The air hit the rocket from the side and bent it.`
        : `Air pressure grows with speed x speed. At ${Math.round((at?.throttle ?? 1) * 100)} % thrust in thick air it reached ${Math.round(s.maxQ / 1000)} kPa; this rocket takes ${Math.round(limit / 1000)} kPa.`,
      turn
        ? 'Below 30 km keep the nose marker inside the rings with small, slow wheel movements. Never pull hard while the cabin glows.'
        : `Pull the thrust lever back to CRUISE when the cabin starts to glow orange (around ${km(Math.max(6000, s.maxQAlt - 3000))}), and push it to FULL again when the glow fades.`,
      'Every Space Shuttle throttled its engines down to about two thirds for Max-Q, a minute after lift-off, then went back to full power.', c.hangar.stages[0]?.droppedUids?.[0] ?? firstEngine, tBreak);
  }

  // ---- came back down
  const fuelLeft = v.list.filter((p) => p.attached).reduce((a, p) => a + p.fuel, 0);
  if (v.hasNextStage && fuelLeft > 50) {
    const carried = v.list.filter((p) => p.attached && p.def.tank && p.fuel < 1).reduce((a, p) => a + p.def.dryMass, 0);
    const emptyEngine = h.stages[Math.max(0, s.stagesFired - 1)]?.engineUids[0] ?? firstEngine;
    return fail('deadweight', 'STAGE NOT DROPPED', `The rocket fell back with ${Math.round(fuelLeft).toLocaleString('en-US')} kg of fuel that never burned.`,
      `The empty stage (${t1(Math.max(carried, 1))} of tank and engine) stayed attached. The next engine sat behind it and could not fire: all that fuel was dead weight.`,
      'When the STAGE button glows and beeps, press it: the empty stage drops and the next engine lights.',
      'The Saturn V dropped its empty first stage 2 minutes 42 seconds after lift-off, so the next engines only had to push a much lighter rocket.', emptyEngine, tEnd);
  }
  const need = orbitShortfall(sim);
  let top = 0;
  for (const x of sim.telemetry) top = Math.max(top, x.orbitalSpeed);
  const vOrbit = Math.sqrt(CONFIG.flight.earth.mu / (CONFIG.flight.earth.radius + 185_000));
  if (s.fuelOut || fuelLeft < 50) {
    const straightUp = s.maxAlt > 120_000 && top < 0.45 * vOrbit && s.gravityLoss > 1500;
    const tank = tankFix(c, need);
    const stage = h.stages.length;
    let fix: string;
    if (straightUp) fix = `You flew too steeply: gravity ate ${Math.round(s.gravityLoss)} m/s. Keep the nose in the rings so the rocket leans over to flat by 70 km.` + (tank ? ` Or: stage ${stage} needs about ${round50(need)} m/s more: ${tank.text}.` : '');
    else if (tank) fix = `Stage ${stage} needs about ${round50(need)} m/s more: ${tank.text}.`;
    else fix = `The rocket is about ${round50(need)} m/s short. Add a stage: a small engine and tank above a separator.`;
    if (!straightUp && (c.corridor ?? 1) < 0.6) fix += ` Staying in the rings (you managed ${Math.round((c.corridor ?? 0) * 100)} %) saves fuel too.`;
    return fail('suborbital', 'OUT OF FUEL BEFORE ORBIT', `The tanks ran dry at ${kms(top)}. The rocket coasted up to ${km(s.maxAlt)} and fell back.`,
      `Being in space is not enough. To stay up, the rocket must fly sideways at ${kms(vOrbit)}: so fast that it keeps missing the Earth as it falls. It was ${kms(Math.max(0, vOrbit - top))} too slow.`,
      fix,
      'Alan Shepard\'s first American spaceflight in 1961 was like this: 15 minutes, 187 km up and back down. Orbit needs more than three times his speed.', tank?.uid ?? lastEngine, sim.events.find((e) => e.type === 'fuel-out')?.t ?? tEnd);
  }
  const hit = sim.events.find((e) => e.type === 'crash');
  return fail('crash', 'CRASHED', `The rocket came down ${hit ? `and hit the ground at ${Math.round(hit.speed)} m/s` : 'before reaching orbit'}, with fuel still in the tanks.`,
    'The engines were not pushing long enough, or not in the right direction, to reach orbit speed. Gravity pulls down 9.8 m/s every second the engines are off.',
    s.pitchStartAlt < 0
      ? 'Keep the thrust lever at FULL (except while the cabin glows) and steer the nose through the rings: up first, then east.'
      : 'Keep the thrust lever up until guidance says "Engines off", then hold BOOST at the "BOOST HERE" marker until the path closes into a ring.',
    'Apollo 6, an uncrewed Saturn V test in 1968, lost two engines and shook badly. The fixes NASA made let Apollo 8 fly astronauts to the Moon eight months later.', lastEngine, hit?.t ?? tEnd);
}
