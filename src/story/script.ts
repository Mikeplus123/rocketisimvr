/**
 * Every radio call and thought, by key (docs/STORY.md is the bible).
 *
 * Rules: a line is at most ~15 words, a call is one or two lines, and there
 * is no exposition - science and directions are in the found notes. Dr. Ruiz
 * sits at a remote tracking station: she cannot see the player and only knows
 * what facility telemetry shows once power is back, so her lines react to
 * events and never describe a place.
 *
 * META gives the queue behaviour of a call: `pri` 2 = event (plays next, not
 * rate limited), 1 = normal, 0 = chatter; `ttl` = seconds it may wait before
 * it is dropped; `loc` = only valid while the story is in that location;
 * `open` = audible before the player carries the radio (the car's radio).
 */
import type { RadioLine } from './radio';

const R = (text: string, dur?: number): RadioLine => ({ who: 'ruiz', text, dur });
const S = (text: string, dur?: number): RadioLine => ({ who: 'self', text, dur });
const PA = (text: string, dur?: number): RadioLine => ({ who: 'pa', text, dur });

export interface CallMeta {
  pri?: 0 | 1 | 2;
  ttl?: number;
  loc?: 'field' | 'facility' | 'flight';
  open?: boolean;
}

export const SCRIPT: Record<string, RadioLine[]> = {
  // ------------------------------------------------------------- opening
  wake: [S('...ears ringing. The car. I went off the road.')],
  carSmoke: [S('Smoke. I have to get out of here.')],
  doorJam: [S("The door's jammed. Shove it.")],
  doorOpen: [S('Out. Go.')],
  poleFall: [S('The whole line is coming down!')],
  firstContact: [R('...Kennedy Ridge, Tracking Station Nine. Is anyone on this channel? Anyone?')],
  radioFound: [
    R("You're there? Thank God. Elena Ruiz, Station Nine. I'm forty kilometres out."),
    R('That is a site radio. If you are launch crew, get to the facility. Please.'),
  ],
  fireGrows: [S('The fire is spreading. Whatever I need from the car - now.')],
  gloveboxOpen: [S('My badge. Still in the glovebox.')],
  flashlightFound: [S('My flashlight. F switches it.')],
  keycardFound: [S('Launch engineer, all areas. Tonight that had better still open doors.')],
  needFromCar: [S("I'm not leaving without the radio and my badge.")],
  carTry: [S('Dead. Even the dashboard is only flickering.')],
  walk1: [R("I can't see you. Just keep talking to me by walking. Follow the road.")],
  transformer: [R('I felt that one through the line. Another substation gone.')],
  satelliteFall: [S('That was a satellite.')],
  lightsOut: [R('I just lost the last site feeds. The facility is dark now.')],
  powerLines: [S('Those lines can still be live. Stay clear.')],
  noKeycard: [S('The reader wants a badge. Mine is in the car.')],
  readerDead: [S('Red light, then nothing. No power for the gate motor.')],
  crankHint: [R('Gates there have a hand crank on the post. I remember cursing it.')],
  gateOpen: [S("It's open. Up to the entrance.")],
  batteryLow: [S('The flashlight is dimming. I need batteries.')],
  reveal: [S('The assembly hall. The tower. Everything I need is down there.')],

  // ---------------------------------------------------------- facility
  facilityEnter: [R("Inside? I have nothing on my screens. Find the generator - the Power Room.")],
  generatorOn: [R("Generator's online - I'm seeing it on telemetry!")],
  generatorDry: [R('Generator fuel reads zero. It needs diesel.')],
  firstPower: [
    R('Breaker board is live on my screen. Hall lights are drawing power.'),
    R('You cannot run everything at once. Check the floor plan by the status board.'),
  ],
  overload: [
    PA('Main breaker open. Main breaker open.'),
    R('Overload - the main breaker tripped. Drop a circuit, then reset it.'),
  ],
  surge: [R('Storm surge. Every breaker just opened on my board. Reset the main.')],
  surgeFlicker: [R('Ground currents spiking. Your bus voltage is all over the place.')],
  damagedPart: [S('This one took damage. The workbench could patch it.')],
  heavyPart: [S('Too heavy to carry. It needs a cart - or the crane.')],
  cartSent: [R('Cart motor is drawing current. Something is rolling to the hall.')],
  cartNoPower: [S("The cart doesn't move. Its circuit has no power.")],
  doorNoPower: [S("The door motor is dead. That circuit isn't powered.")],
  repairNoPower: [S('The workbench is dark. No power on that circuit.')],

  // --------------------------------------------------------- storm timer
  'warn-1200': [R('Twenty minutes to the second wave. You have to be flying before it.')],
  'warn-600': [PA('Warning. Geomagnetic alert G5. Ten minutes.'), R('Ten minutes. Whatever you have built has to fly.')],
  'warn-300': [PA('Five minutes.'), R('Five minutes. Get to the capsule.')],
  'warn-120': [PA('Two minutes.')],
  'warn-60': [PA('One minute.'), R('Please. Go.')],

  // ---------------------------------------------------------- building
  craneIntro: [R('Crane bus is live. Lift slowly - the load swings.')],
  craneNoPower: [S('The crane controls are dead. That circuit needs power.')],
  cockpitIntro: [R('The capsule shows no cockpit hardware at all. It needs four modules to fly.')],
  launchReady: [R('The stack reads flight ready on my board. Launch systems need power.')],
  moduleFound: [S('A cockpit module. It goes into the mock-up at the workstation.')],
  moduleInstalled: [R('New module on the capsule bus. I see it.')],
  cockpitReady: [R('Seat, yoke, throttle, switch panel - all four report in. It can fly.')],
  needCapsule: [R('I see no capsule on that stack. You have to ride it.')],
  needModules: [R('The capsule still reports missing cockpit modules.')],
  needLaunchPower: [R('Launch systems are unpowered on my board. Free a circuit for them.')],
  needReady: [R('The vehicle board still shows red. Fix those first.')],
  launchGo: [R('This is it. Follow the checklist on your knee.')],
  // boarding (pad cameras and the elevator are on the launch circuit)
  padArrive: [R('Pad cameras have you. Tower elevator, then the access arm.')],
  padTop: [R('Elevator reads top level. The hatch is across the arm.')],
  // flight (the capsule bus sends telemetry)
  cockpitIn: [R("Capsule bus is talking to me. I have your telemetry. Take the checklist in order.")],
  armed: [R('Engines armed. Throttle up, ignition at T minus three.')],
  noPumps: [R('No ignition - fuel pumps read off. Pumps first.')],
  lowThrottle: [R('Throttle reads almost closed. Push it up!')],
  liftoff: [R('Lift-off! Hold it straight, then lean east, gently.')],
  pitchOver: [R('Start the gravity turn. Small steps on the yoke.')],
  maxQ: [R('Max-Q coming. Ease the throttle to two thirds.')],
  maxQPast: [R('Through Max-Q. Full throttle.')],
  staging: [R('Stage reads empty. Guard up, and stage.')],
  sepStuck: [R('Separation failed. Pull the manual separation handle!')],
  sepManual: [R('Manual separation confirmed. It is gone.')],
  engineLost: [R('Lost an engine to heat. Keep going on what is left.')],
  overheat: [R('Engine temperature climbing. Throttle below seventy percent.')],
  leak: [R('Propellant dropping too fast - a leak. Burn it before it is gone.')],
  flightSurge: [R('Surge on the capsule bus. Breaker reset, switch eight.')],
  lowBattery: [R('Capsule battery is low. Switch off screens you do not need.')],
  space: [R('You are in space. Now sideways speed. Nose near the horizon.')],
  orbitReached: [R('Periapsis above one forty. That is orbit. The wave cannot reach you.')],
  // act 2: trans-lunar injection (the how-to is the TLI note and the navigation screen)
  act2: [
    R('Next: the Moon. The relay answers inside forty thousand kilometres.'),
    R('One long prograde burn. The navigation screen shows where you meet it.'),
  ],
  tliOnTarget: [R('Your track meets the Moon. Cut the engine. Now we coast.')],
  belts: [R('Radiation climbing - the Van Allen belts. Do not linger.')],
  doseHigh: [R('Your dose is high. Get out of the belts.')],
  nearMoon: [R('Range closing. Get ready to transmit.')],
  transmit: [R('Artemis acknowledges! Restart signal is going out now.')],
  noFuelSuborbital: [R('Tanks dry and you are falling back. I am sorry.')],
  end1: [R('The signal is through. Artemis is repeating it on every channel.')],
  end2: [R('Grid controllers are waking up. Region by region.')],
  end3: [R('I see city lights on the night side. You did it.')],
  end4: [R('A lot to rebuild. I will keep the radio on.')],

  // advisor (the vehicle board), spoken by Dr. Ruiz - she reads the same board remotely
  'adv-low-twr': [R('The board says it cannot lift its own weight. More thrust, or less tank.')],
  'adv-unstable': [R('The board says it will tumble. Fins, low on the stack.')],
  'adv-no-computer': [R('No flight computer on the stack. It needs one.')],
  'adv-engine-no-fuel': [R('An engine has no matching fuel in its stage.')],
  'adv-tank-no-engine': [R('A tank with no engine for its fuel is dead weight.')],
  'adv-orbit-ok': [R('On paper that reaches orbit. Paper is a start.')],
};

export const META: Record<string, CallMeta> = {
  wake: { pri: 2, loc: 'field' },
  carSmoke: { pri: 2, loc: 'field', ttl: 8 },
  doorJam: { pri: 2, loc: 'field', ttl: 6 },
  doorOpen: { pri: 2, loc: 'field', ttl: 4 },
  poleFall: { pri: 2, loc: 'field', ttl: 4 },
  firstContact: { pri: 2, loc: 'field', open: true, ttl: 30 },
  radioFound: { pri: 2, loc: 'field' },
  fireGrows: { pri: 1, loc: 'field', ttl: 8 },
  gloveboxOpen: { pri: 2, loc: 'field', ttl: 8 },
  needFromCar: { pri: 2, loc: 'field', ttl: 5 },
  walk1: { pri: 0, loc: 'field', ttl: 20 },
  transformer: { pri: 1, loc: 'field', ttl: 10 },
  satelliteFall: { pri: 2, loc: 'field', ttl: 6 },
  lightsOut: { pri: 1, loc: 'field', ttl: 12 },
  powerLines: { pri: 1, loc: 'field', ttl: 6 },
  noKeycard: { pri: 2, loc: 'field', ttl: 5 },
  readerDead: { pri: 2, loc: 'field', ttl: 6 },
  crankHint: { pri: 1, loc: 'field', ttl: 25 },
  gateOpen: { pri: 2, loc: 'field', ttl: 6 },
  facilityEnter: { pri: 1, loc: 'facility', ttl: 40 },
  reveal: { pri: 2, loc: 'facility', ttl: 10 },
  generatorOn: { pri: 2, loc: 'facility' },
  generatorDry: { pri: 2, loc: 'facility' },
  firstPower: { pri: 1, loc: 'facility', ttl: 40 },
  overload: { pri: 2, loc: 'facility', ttl: 15 },
  surge: { pri: 2, loc: 'facility', ttl: 15 },
  surgeFlicker: { pri: 0, loc: 'facility', ttl: 8 },
  cartSent: { pri: 0, loc: 'facility', ttl: 10 },
  craneIntro: { pri: 0, loc: 'facility', ttl: 20 },
  cockpitIntro: { pri: 0, loc: 'facility', ttl: 30 },
  moduleInstalled: { pri: 0, loc: 'facility', ttl: 10 },
  cockpitReady: { pri: 1, loc: 'facility', ttl: 20 },
  launchReady: { pri: 1, loc: 'facility', ttl: 30 },
  needCapsule: { pri: 2, loc: 'facility', ttl: 8 },
  needModules: { pri: 2, loc: 'facility', ttl: 8 },
  needLaunchPower: { pri: 2, loc: 'facility', ttl: 8 },
  needReady: { pri: 2, loc: 'facility', ttl: 8 },
  'warn-1200': { pri: 2, ttl: 20 },
  'warn-600': { pri: 2, ttl: 20 },
  'warn-300': { pri: 2, ttl: 15 },
  'warn-120': { pri: 2, ttl: 10 },
  'warn-60': { pri: 2, ttl: 10 },
  // flight: everything is an event tied to the moment
  launchGo: { pri: 1, ttl: 15 },
  padArrive: { pri: 1, loc: 'flight', ttl: 20 },
  padTop: { pri: 1, loc: 'flight', ttl: 10 },
  cockpitIn: { pri: 1, loc: 'flight', ttl: 20 },
  armed: { pri: 2, loc: 'flight', ttl: 8 },
  noPumps: { pri: 2, loc: 'flight', ttl: 8 },
  lowThrottle: { pri: 2, loc: 'flight', ttl: 6 },
  liftoff: { pri: 2, loc: 'flight', ttl: 6 },
  pitchOver: { pri: 2, loc: 'flight', ttl: 8 },
  maxQ: { pri: 2, loc: 'flight', ttl: 6 },
  maxQPast: { pri: 2, loc: 'flight', ttl: 6 },
  staging: { pri: 2, loc: 'flight', ttl: 8 },
  sepStuck: { pri: 2, loc: 'flight', ttl: 10 },
  sepManual: { pri: 2, loc: 'flight', ttl: 6 },
  engineLost: { pri: 2, loc: 'flight', ttl: 8 },
  overheat: { pri: 2, loc: 'flight', ttl: 8 },
  leak: { pri: 2, loc: 'flight', ttl: 10 },
  flightSurge: { pri: 2, loc: 'flight', ttl: 10 },
  lowBattery: { pri: 1, loc: 'flight', ttl: 15 },
  space: { pri: 2, loc: 'flight', ttl: 10 },
  orbitReached: { pri: 2, loc: 'flight', ttl: 15 },
  act2: { pri: 1, loc: 'flight', ttl: 60 },
  tliOnTarget: { pri: 2, loc: 'flight', ttl: 10 },
  belts: { pri: 1, loc: 'flight', ttl: 20 },
  doseHigh: { pri: 2, loc: 'flight', ttl: 15 },
  nearMoon: { pri: 1, loc: 'flight', ttl: 20 },
  transmit: { pri: 2, loc: 'flight', ttl: 30 },
  noFuelSuborbital: { pri: 2, loc: 'flight', ttl: 15 },
  end1: { pri: 2, ttl: 60 },
  end2: { pri: 2, ttl: 60 },
  end3: { pri: 2, ttl: 60 },
  end4: { pri: 2, ttl: 60 },
};

/** Dev check: no scripted line may be longer than 15 words. */
export function scriptWordCheck(): string[] {
  const bad: string[] = [];
  for (const [key, lines] of Object.entries(SCRIPT)) {
    for (const l of lines) if (l.text.split(/\s+/).filter((w) => /\w/.test(w)).length > 15) bad.push(`${key}: ${l.text}`);
  }
  return bad;
}
