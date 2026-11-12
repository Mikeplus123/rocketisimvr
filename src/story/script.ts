/**
 * Every radio call and thought, by key. Dr. Elena Ruiz is the last engineer of
 * the launch facility; she is trapped across the river and guides the player
 * by radio. Calls are played once (the key is remembered in the save).
 */
import type { RadioLine } from './radio';

const R = (text: string, dur?: number): RadioLine => ({ who: 'ruiz', text, dur });
const S = (text: string, dur?: number): RadioLine => ({ who: 'self', text, dur });
const PA = (text: string, dur?: number): RadioLine => ({ who: 'pa', text, dur });

export const SCRIPT: Record<string, RadioLine[]> = {
  // ------------------------------------------------------------- Act 0: field
  wake: [
    S('...where... The car. The road. Everything is dark.'),
    S('The sky is burning green.'),
  ],
  radioFound: [
    R('...anyone on this channel? This is Dr. Elena Ruiz, Kennedy Ridge launch facility. Please, anyone.'),
    R('You hear me? Thank God. Listen carefully, we don\'t have long.'),
    R('That sky is a solar storm. Bigger than Carrington in 1859. The grid is gone everywhere. Satellites are dead. No phones, no internet.'),
    R('In 1989 a storm a fraction of this size blacked out all of Québec in ninety seconds. This one took the whole planet.'),
    R('And a second wave is coming. Stronger. It hits in a few hours, and after that there is nothing left to restart.'),
    R('One thing can still wake the network: the Artemis base near the lunar south pole. It is shielded. It can send the restart signal.'),
    R('But someone has to fly there. I\'m trapped on the other side of the river. The facility lights you see - that is us. It\'s you now.'),
    R('There should be a keycard in the car you woke up next to. The gate needs it. Take the flashlight too.'),
  ],
  flashlightFound: [S('A flashlight. F to switch it on. The battery won\'t last forever.')],
  keycardFound: [
    S('A facility keycard. "K. RIDGE - ALL AREAS".'),
    R('Got the card? Good. Follow the road to the lights. Stay away from the fallen lines - they can still be live.'),
  ],
  noKeycard: [S('The gate reader blinks red. I need a keycard.')],
  powerLines: [R('Careful near those power lines. Long cables pick up storm currents. They can spark any second.')],
  gateOpen: [R('You\'re in. Head for the big building - the Vehicle Assembly Building. Power Room is on the right side.')],
  batteryLow: [S('The flashlight is dimming. I need batteries.')],

  // ---------------------------------------------------------- facility
  facilityEnter: [
    R('It\'s dark in there, I know. The generator in the Power Room still has a little diesel. Get it running.'),
    R('Then the breaker panel. You won\'t have power for everything - choose what you need.'),
  ],
  generatorOn: [R('I hear it! That old diesel. Watch the fuel - red cans are scattered around the facility.')],
  generatorDry: [R('The generator is running dry. Find fuel cans, carry them to the generator.')],
  firstPower: [
    R('Lights. Good. Now listen: we have parts, but they are spread across the facility.'),
    R('Warehouse: kerosene tanks and heavy engines. Propulsion Lab: hydrogen hardware - light and efficient, but the lab eats power. Storage Bunker: solid boosters, separators, fins, nose cones.'),
    R('Big parts go on the rail carts to the assembly floor. Small ones you carry by hand.'),
  ],
  overload: [
    PA('Main breaker open. Main breaker open.'),
    R('You overloaded it. Switch something off and reset the main breaker at the panel.'),
  ],
  surge: [R('That was a surge from the storm. The breakers tripped. Go reset them.')],
  surgeFlicker: [R('...ground currents are getting worse...')],
  damagedPart: [R('That one is damaged. You can fly it - but a cracked tank leaks and a hurt engine runs hot. The workbench can patch it, if you have time and power.')],
  heavyPart: [S('Too heavy to carry. It needs a cart - or the crane.')],
  cartSent: [R('Cart\'s moving. It will roll to the assembly floor.')],
  cartNoPower: [S('The cart doesn\'t move. Its circuit has no power.')],
  doorNoPower: [S('The door motor is dead. That circuit isn\'t powered.')],
  repairNoPower: [S('The workbench is dark. No power on that circuit.')],

  // --------------------------------------------------------- storm timer
  'warn-1200': [R('Twenty minutes to the second wave. You need to be in the air before it hits.')],
  'warn-600': [PA('Warning. Geomagnetic alert level G5. Ten minutes.'), R('Ten minutes! Whatever you have, it needs to fly soon.')],
  'warn-300': [PA('Five minutes.'), R('Five minutes. Get to the pad.')],
  'warn-120': [PA('Two minutes.')],
  'warn-60': [PA('One minute.'), R('Please... go.')],

  // ---------------------------------------------------------- building
  craneIntro: [R('The crane booth is by the mount. Sit down, lift the big parts from the delivery bays and lower them onto the stack. Slowly - the load swings.')],
  craneNoPower: [S('The crane controls are dead. The Assembly Crane circuit needs power.')],
  cockpitIntro: [R('The capsule needs a cockpit: pilot seat, control wheel, throttle, main switch panel. The rest is optional. Every screen costs battery.')],
  launchReady: [R('That rocket might actually fly. Climb into the capsule when you are ready. Launch Systems must be powered.')],
  // advisor (the stats board), spoken by Dr. Ruiz
  'adv-low-twr': [R('Your engines can\'t lift that weight. Find a stronger engine, add boosters - or drop a tank.')],
  'adv-unstable': [R('It will tumble. The drag is ahead of the mass. Fins near the bottom - the bunker had some.')],
  'adv-no-computer': [R('It needs a flight computer. There was a basic one on the VAB floor and a better one in the lab.')],
  'adv-engine-no-fuel': [R('That engine has no matching fuel in its stage. Kerosene with kerosene, hydrogen with hydrogen.')],
  'adv-tank-no-engine': [R('A tank with no engine of its fuel type in the same stage is dead weight.')],
  'adv-orbit-ok': [R('On paper that reaches orbit. Paper is not the sky, but it is a start.')],
};

/** Advisor tips from the stats board, said by Dr. Ruiz (by advisor tone). */
export function ruizAdvice(text: string): RadioLine[] {
  return [R(text)];
}
