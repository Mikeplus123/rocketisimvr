/**
 * Debrief analysis: turns the recorded flight into plain language - what
 * happened, why (in physics a teenager can follow) and one or two concrete
 * suggestions. Everything is derived from the telemetry of this flight.
 *
 * Pure TypeScript, no Three.js.
 */
import { CONFIG } from '../../config';
import type { RocketStats } from '../stats';
import type { FlightEvent, FlightSim, TelemetrySample } from './flightSim';

export interface Debrief {
  title: string;
  tone: 'good' | 'warn' | 'bad';
  /** One sentence: the result. */
  headline: string;
  what: string;
  why: string;
  tips: string[];
  facts: Array<{ label: string; value: string; tone?: 'good' | 'warn' | 'bad' }>;
}

const km = (m: number) => (m >= 99_950 ? `${Math.round(m / 1000).toLocaleString('en-US')} km` : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const ms = (v: number) => (v >= 2000 ? `${(v / 1000).toFixed(2)} km/s` : `${Math.round(v)} m/s`);
const kpa = (p: number) => `${(p / 1000).toFixed(1)} kPa`;
const pct = (f: number) => `${Math.round(f * 100)} %`;
const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function lastBefore(tel: TelemetrySample[], t: number): TelemetrySample | undefined {
  let best: TelemetrySample | undefined;
  for (const s of tel) {
    if (s.t > t) break;
    best = s;
  }
  return best ?? tel[0];
}

function eventOf(events: FlightEvent[], type: FlightEvent['type']): FlightEvent | undefined {
  return events.find((e) => e.type === type);
}

/** Lowest pitch (deg above horizon) flown while still below the given altitude on the way up. */
function minPitchBelow(tel: TelemetrySample[], alt: number): number {
  let min = 90;
  for (const s of tel) {
    if (s.alt > alt || s.vVert < 0) break;
    if (s.alt > 200) min = Math.min(min, s.pitch);
  }
  return min;
}

/** Why the rocket did not stay up: the most important reason, from the numbers of this flight. */
function shortfall(sim: FlightSim, hangar: RocketStats): { why: string; tips: string[] } {
  const s = sim.stats;
  const tel = sim.telemetry;
  const E = CONFIG.flight.earth;
  const vOrbit = Math.sqrt(E.mu / (E.radius + 200_000));
  let maxSide = 0;
  for (const t of tel) maxSide = Math.max(maxSide, t.vHorz);
  const fuelLeft = sim.vehicle.list.filter((p) => p.attached).reduce((a, p) => a + p.fuel, 0);
  const unusedStage = sim.vehicle.hasNextStage && fuelLeft > 50;
  const orbitDv = CONFIG.physics.targets.find((t) => t.id === 'orbit')?.dv ?? 9400;
  const liftoff = eventOf(sim.events, 'liftoff');
  const tips: string[] = [];
  let why: string;

  if (unusedStage) {
    why = `The rocket still had ${Math.round(fuelLeft).toLocaleString('en-US')} kg of fuel in a stage that never fired. Empty stages are dead weight - dropping them is what makes the next engine effective.`;
    tips.push('When a stage runs dry (the FUEL bar is empty and thrust drops), press SPACE to separate it and light the next engine.');
    return { why, tips };
  }
  if (s.pitchStartAlt < 0 || s.pitchStartAlt > 25_000 || (s.maxAlt > 150_000 && maxSide < 0.3 * vOrbit && minPitchBelow(tel, 40_000) > 70)) {
    why = `The rocket flew almost straight up: it reached ${km(s.maxAlt)} but only ${ms(maxSide)} of sideways speed. Being in orbit is not about height - it means moving sideways at about ${ms(vOrbit)}, so fast that you keep missing the ground as you fall. Fighting gravity on the way up cost ${ms(s.gravityLoss)} of your ${ms(s.dvUsed)}.`;
    tips.push('Start tilting east (D) at about 1 km altitude and lean over gradually: roughly 45 degrees by 20 km and nearly flat by 70 km. This curve is called a gravity turn.');
    if (hangar.totalDeltaV < orbitDv) tips.push(`This rocket has ${ms(hangar.totalDeltaV)} of delta-v; orbit needs about ${ms(orbitDv)}. Add a stage for an orbital flight.`);
    return { why, tips };
  }
  if (s.maxAlt < E.spaceAlt && minPitchBelow(tel, 10_000) < 40) {
    why = `The rocket leaned over too far while still low: it was down to ${Math.round(minPitchBelow(tel, 10_000))} degrees above the horizon below 10 km. That keeps it in thick air, where drag took ${ms(s.dragLoss)}, and gravity pulled the path back down before it could climb out.`;
    tips.push('Lean over more slowly. Stay above 60 degrees until about 10 km, then keep tilting as the air thins.');
    return { why, tips };
  }
  if (hangar.totalDeltaV < orbitDv - 400) {
    why = `The rocket simply did not carry enough: it had ${ms(hangar.totalDeltaV)} of delta-v (the total speed change its fuel can give), and reaching orbit takes about ${ms(orbitDv)} - ${ms(vOrbit)} of sideways speed plus roughly 1.5 km/s lost to gravity and air on the way up.`;
    tips.push('Add a second stage with an efficient engine, or more fuel. Dropping empty tanks (staging) is the cheapest way to gain delta-v.');
    if (liftoff && liftoff.t > 4) tips.push(`It also sat on the pad for ${Math.round(liftoff.t)} s burning fuel before it was light enough to rise - give it more thrust.`);
    return { why, tips };
  }
  if (s.gravityLoss > 1900) {
    why = `Too much of the fuel went into holding the rocket up instead of speeding it up: gravity cost ${ms(s.gravityLoss)} (a good ascent loses 1.1-1.5 km/s). Every second spent climbing steeply or slowly is paid for in fuel. Sideways speed peaked at ${ms(maxSide)} of the ${ms(vOrbit)} needed.`;
    tips.push(s.pitchStartAlt > 4000
      ? `You started tilting at ${km(s.pitchStartAlt)}. Start at about 1 km so the engines build sideways speed sooner.`
      : 'Lean over a little faster once you are above the thick air (about 30 km): nose close to the horizon by 70 km.');
    if (hangar.twr < 1.3) tips.push(`Lift-off thrust was only ${hangar.twr.toFixed(2)} times the weight, so the climb was slow. Aim for 1.3-2.`);
    return { why, tips };
  }
  if (s.steeringLoss > 900) {
    why = `The engines often pushed in a different direction than the rocket was travelling, which wasted ${ms(s.steeringLoss)}. Thrust only adds speed efficiently when the nose points along the direction of travel (the prograde marker).`;
    tips.push('Make small corrections and keep the nose close to the prograde marker; do the big tilt early and gently.');
    return { why, tips };
  }
  why = `The path went up to ${km(s.maxAlt)} but the sideways speed only reached ${ms(maxSide)}; an orbit at that height needs ${ms(vOrbit)}. Without it the path is an arc that comes back down into the air.`;
  tips.push('Once the top of your path (apoapsis) is above 150 km, cut the engines, coast to the top, then burn with the nose on the horizon until the lowest point (periapsis) is above 140 km.');
  return { why, tips };
}

export function analyzeFlight(sim: FlightSim, hangar: RocketStats): Debrief {
  const s = sim.stats;
  const L = CONFIG.flight.limits;
  const res = sim.result ?? { outcome: 'ended' as const, t: sim.met };
  const tel = sim.telemetry;
  const end = lastBefore(tel, res.t) ?? tel[tel.length - 1];
  const tips: string[] = [];
  let title = 'FLIGHT ENDED';
  let tone: Debrief['tone'] = 'warn';
  let headline = '';
  let what = '';
  let why = '';

  if (res.outcome === 'orbit' || (res.outcome === 'ended' && sim.inOrbit)) {
    const o = sim.orbit;
    title = 'ORBIT ACHIEVED';
    tone = 'good';
    headline = `Your rocket is circling the Earth: ${km(o.periAlt)} x ${km(o.apoAlt)}, one lap every ${Math.round(o.period / 60)} minutes.`;
    what = `Orbit was reached ${clock(eventOf(sim.events, 'orbit')?.t ?? res.t)} after lift-off at ${ms(sim.orbitalSpeed)}. The engines produced ${ms(s.dvUsed)} of speed change in total.`;
    why = `An orbit is a fall that never ends: at about 7.8 km/s the ground curves away as fast as you drop towards it. Of your delta-v, ${ms(s.gravityLoss)} went to fighting gravity, ${ms(s.dragLoss)} to air drag and ${ms(s.steeringLoss)} to pointing off the direction of travel - launching east gave you ${ms(CONFIG.flight.earth.rotationRate * CONFIG.flight.earth.radius)} for free.`;
    const fuelLeft = sim.vehicle.list.filter((p) => p.attached).reduce((a, p) => a + p.fuel, 0);
    if (s.gravityLoss > 1700) tips.push(`Gravity cost ${ms(s.gravityLoss)}. Tilting a little earlier would save fuel - the best ascents lose about 1.2 km/s.`);
    else if (s.steeringLoss > 700) tips.push(`Steering cost ${ms(s.steeringLoss)}. Keeping the nose closer to the prograde marker would save fuel.`);
    if (o.apoAlt - o.periAlt > 300_000) tips.push('The orbit is quite stretched. Burning forwards at the highest point lifts the lowest point; burning at the lowest point lifts the highest.');
    if (!tips.length) tips.push(`Clean ascent with ${Math.round(fuelLeft).toLocaleString('en-US')} kg of fuel to spare. Try the same mission with a smaller, cheaper rocket.`);
  } else if (res.outcome === 'no-liftoff' || !s.liftedOff) {
    title = 'NO LIFT-OFF';
    tone = 'bad';
    const weight = hangar.totalMass * CONFIG.physics.g0;
    headline = 'The engines roared, but the rocket never left the pad.';
    what = `Lift-off thrust was ${Math.round(hangar.liftoffThrust / 1000).toLocaleString('en-US')} kN while the rocket weighed ${Math.round(weight / 1000).toLocaleString('en-US')} kN - a thrust-to-weight ratio of ${hangar.twr.toFixed(2)}.`;
    why = 'A rocket only rises when its engines push up harder than gravity pulls down. Below a ratio of 1.0 it just sits there burning fuel.';
    tips.push('Add a stronger first-stage engine or strap-on boosters, or remove mass (smaller upper stage, less fuel). Aim for a ratio between 1.3 and 2.');
  } else if (res.outcome === 'breakup') {
    title = 'VEHICLE LOST';
    tone = 'bad';
    const at = `${clock(res.t)} into the flight, ${km(end.alt)} up at ${ms(end.surfaceSpeed)}`;
    if (res.cause === 'maxq') {
      headline = 'The rocket was torn apart by air pressure.';
      what = `It broke up ${at}. Dynamic pressure reached ${kpa(s.maxQ)}; this airframe is built for ${kpa(L.maxQ)}.`;
      why = 'Dynamic pressure is the force of the air you fly through: half the air density times speed squared. It peaks a minute into flight (Max-Q), when the rocket is already fast but the air is still thick.';
      tips.push('Throttle down (Ctrl) when the STRESS meter passes the half-way mark and go back to full (Shift) once it falls. The Space Shuttle dropped to about 65 % thrust around Max-Q.');
      if (hangar.twr > 2.2) tips.push(`This rocket leaves the pad with ${hangar.twr.toFixed(1)} times its weight in thrust, so it gets fast while still low. Fewer boosters or a lower throttle from the start would help.`);
    } else if (res.cause === 'turn') {
      headline = 'The rocket snapped while turning in thick air.';
      what = `It broke up ${at}. The nose was ${Math.round(end.aoa)} degrees away from the airflow while dynamic pressure was ${kpa(end.q)}.`;
      why = 'Flying even slightly sideways through fast, thick air bends a long thin rocket like a stick held out of a car window. The load grows with dynamic pressure times the angle to the airflow.';
      tips.push('Make the turn gentle and early: start at about 1 km and keep the nose within a few degrees of the prograde marker until you are above 30 km.');
      tips.push(sim.vehicle.staticMargin() < 0
        ? 'This rocket is also nose-light (BALANCE was not "Stable"), so it tries to swing further once it leaves the airflow. Fins near the bottom make it forgiving.'
        : 'Watch the STRESS meter while steering - release the key when it climbs.');
    } else if (res.cause === 'flip') {
      const margin = sim.vehicle.staticMargin();
      headline = 'The rocket swung sideways and broke up.';
      what = `It lost control ${at}: the nose drifted ${Math.round(end.aoa)} degrees off the airflow and the steering could not bring it back.`;
      why = margin < 0
        ? 'The centre of pressure (where the air pushes) was ahead of the centre of mass. Like a dart thrown backwards, the rocket wants to swap ends, and the push gets stronger the faster it flies.'
        : 'Wind and air pressure pushed the nose off course harder than the engine gimbal and fins could push back.';
      tips.push('Add fins near the bottom to move the centre of pressure back, and check the BALANCE readout in the hangar says "Stable".');
      tips.push('A steerable (gimbal) engine in the first stage helps hold a marginal rocket straight.');
    } else if (res.cause === 'heat') {
      const rising = end.vVert > -50 && !s.reachedOrbit;
      headline = 'The rocket overheated and burned up.';
      what = `It was lost ${at}. Skin temperature passed ${L.temperature} K.`;
      why = 'Air cannot get out of the way of a very fast rocket: it is squeezed and heated in front of it. Heating grows with the cube of speed, so twice as fast means eight times the heat.';
      tips.push(rising
        ? 'You built up speed while still too low. Climb above 70 km before pushing past 3 km/s - keep the nose a bit higher for longer.'
        : 'Coming back from orbital speed needs a heat shield and a blunt shape. Crew return capsules arrive in a later milestone.');
    } else {
      headline = 'The rocket fell back into the atmosphere and broke up.';
      what = `It reached ${km(s.maxAlt)}, then came down and broke apart ${at}.`;
      const sf = shortfall(sim, hangar);
      why = sf.why;
      tips.push(...sf.tips);
    }
  } else if (res.outcome === 'crash') {
    title = 'CRASH';
    tone = 'bad';
    headline = `The rocket hit the ground ${km(Math.abs(sim.downrange))} from the pad.`;
    what = `It reached ${km(s.maxAlt)} and ${ms(s.maxSurfaceSpeed)}, then came back down after ${clock(res.t)}.`;
    const sf = shortfall(sim, hangar);
    why = sf.why;
    tips.push(...sf.tips);
  } else if (res.outcome === 'landed') {
    title = 'TOUCHDOWN';
    tone = 'warn';
    headline = 'The rocket came down gently and stayed in one piece.';
    what = `Highest point ${km(s.maxAlt)}, flight time ${clock(res.t)}.`;
    why = 'A soft landing needs almost zero speed at the ground - that takes fuel, steering and timing.';
    tips.push('Try for orbit next: tilt east from 1 km and build sideways speed.');
  } else {
    title = s.reachedSpace ? 'FLIGHT ENDED - REACHED SPACE' : 'FLIGHT ENDED';
    tone = s.reachedSpace ? 'warn' : 'warn';
    headline = `You ended the flight ${clock(res.t)} after lift-off, ${km(end.alt)} up.`;
    what = `Highest point ${km(s.maxAlt)}, top speed ${ms(s.maxSurfaceSpeed)}.${s.fuelOut ? ' The rocket was out of fuel.' : ''}`;
    const sf = shortfall(sim, hangar);
    why = s.fuelOut || sim.vVert < 0 ? sf.why : 'The flight was stopped before its outcome was decided.';
    tips.push(...(s.fuelOut || sim.vVert < 0 ? sf.tips : ['To reach orbit: raise the top of your path above 150 km, coast up to it, then burn along the horizon until the lowest point is above 140 km.']));
  }

  const maxQTone = s.maxStress >= 1 ? 'bad' : s.maxStress > 0.75 ? 'warn' : 'good';
  const facts: Debrief['facts'] = [
    { label: 'Highest point', value: km(s.maxAlt) },
    { label: 'Top speed', value: ms(s.maxSpeed) },
    { label: 'Flight time', value: clock(res.t) },
    { label: 'Max-Q', value: `${kpa(s.maxQ)} at ${km(s.maxQAlt)}` },
    { label: 'Max stress', value: pct(Math.min(9.99, s.maxStress)), tone: maxQTone },
    { label: 'Max heat', value: pct(Math.min(9.99, s.maxHeat)), tone: s.maxHeat >= 1 ? 'bad' : s.maxHeat > 0.75 ? 'warn' : 'good' },
    { label: 'Max acceleration', value: `${s.maxG.toFixed(1)} g` },
    { label: 'Delta-v used / available', value: `${ms(s.dvUsed)} / ${ms(hangar.totalDeltaV)}` },
    { label: 'Lost to gravity', value: ms(s.gravityLoss), tone: s.gravityLoss > 1900 ? 'warn' : undefined },
    { label: 'Lost to air drag', value: ms(s.dragLoss) },
    { label: 'Lost to steering', value: ms(s.steeringLoss), tone: s.steeringLoss > 900 ? 'warn' : undefined },
    { label: 'Distance downrange', value: km(Math.abs(sim.downrange)) },
  ];
  return { title, tone, headline, what, why, tips: tips.slice(0, 2), facts };
}
