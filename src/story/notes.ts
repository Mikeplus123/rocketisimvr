/**
 * Found notes and logs. Each one adds a bit of story and teaches real science
 * in two or three sentences. The texts are shown in the note reader.
 */

export interface Note {
  id: string;
  title: string;
  /** Where it was found / who wrote it (flavour). */
  source: string;
  text: string;
}

export const NOTES: Record<string, Note> = {
  directive: {
    id: 'directive', title: 'Site emergency directive 7', source: 'Folded page on the passenger seat',
    text: 'If a G5 storm takes the grid down, the shielded Artemis relay base at the lunar south pole can broadcast the restart signal for the grid controllers - but only when a vehicle passes within 40,000 km of the Moon and asks for it. ' +
      'Kennedy Ridge keeps flight hardware for exactly one such launch. Storms come in waves: after the first, expect a stronger second within the hour. Any certified launch engineer may assemble and fly.',
  },
  partsMap: {
    id: 'partsMap', title: 'Where the flight hardware is', source: 'Floor plan taped up beside the power status board',
    text: 'WAREHOUSE (west): kerosene tanks and the heavy kerosene engines. PROPULSION LAB (east): hydrogen tanks and the efficient hydrogen engine - light, but the lab draws a lot of power. STORAGE BUNKER (west): solid boosters, separators, fins, nose cones. ' +
      'Heavy parts ride the rail carts to the assembly floor and are stacked with the crane; small parts are carried by hand. Each area is its own breaker - the generator cannot feed them all at once.',
  },
  cockpitKit: {
    id: 'cockpitKit', title: 'Capsule fit-out checklist', source: 'Laminated card on the cockpit workstation',
    text: 'A capsule cannot fly without four modules: pilot seat, control yoke, throttle lever unit and main switch panel. Fit them into the mock-up; the capsule takes them over from there. ' +
      'Camera, fuel and navigation monitors and the guidance computer are optional: each one tells the pilot more and drains the capsule battery faster. Real spacecraft are power-budgeted the same way.',
  },
  carrington: {
    id: 'carrington', title: 'Emergency broadcast transcript', source: 'Printed slip on the car seat',
    text: 'In 1859 the Carrington Event set telegraph lines sparking and painted auroras over the Caribbean. ' +
      'In March 1989 a far smaller storm collapsed the Hydro-Québec grid in about 90 seconds and left six million people without power for nine hours. ' +
      'Tonight\'s storm is many times stronger than both.',
  },
  satellite: {
    id: 'satellite', title: 'Why the satellites fell', source: 'Tag on the satellite fragment',
    text: 'A solar storm floods orbit with energetic particles that flip bits and burn out electronics. ' +
      'It also heats and swells the upper atmosphere, so low satellites suddenly feel much more drag: in February 2022 a minor storm brought down about 40 new Starlink satellites. ' +
      'This one was not minor.',
  },
  aurora: {
    id: 'aurora', title: 'Field notebook, page torn out', source: 'Under a wiper of the abandoned van',
    text: 'Auroras normally stay near the poles. In a strong geomagnetic storm the auroral oval spreads toward the equator - in May 2024 people saw them from Florida and Mexico. ' +
      'Green light comes from oxygen about 100-250 km up; the deep red from oxygen even higher.',
  },
  gic: {
    id: 'gic', title: 'Grid operator memo', source: 'Clipboard by the gate',
    text: 'A storm makes Earth\'s magnetic field shake. A changing magnetic field drives electric currents through anything long and metal: power lines, pipelines, rails. ' +
      'These geomagnetically induced currents overheat the big transformers until the protection trips - one region after another.',
  },
  window: {
    id: 'window', title: 'Launch window - mission rules', source: 'Laminated card, VAB entrance',
    text: 'A rocket to the Moon cannot leave at any time: it must launch when the pad rotates under the right plane, so the trajectory meets the Moon days later. ' +
      'Artemis I had windows of about two hours. Tonight our window also closes when the second storm wave arrives.',
  },
  powerBudget: {
    id: 'powerBudget', title: 'Power Room operating notes', source: 'Taped to the breaker panel',
    text: 'Generator output is limited. Every circuit has a load in kW - switch on more than the generator plus battery can give and the main breaker trips. ' +
      'Spacecraft live the same way: Apollo 13 powered down to the energy of a few light bulbs to make it home.',
  },
  generator: {
    id: 'generator', title: 'Maintenance tag - Diesel Gen 2', source: 'On the generator housing',
    text: 'Tank feeds about 20 L per 3 minutes at full load. Refuel from the red cans (20 L each). ' +
      'Diesel engines have no electronics to fry: that is why this old unit still runs when everything else is dead.',
  },
  vanAllen: {
    id: 'vanAllen', title: 'Radiation safety briefing', source: 'Propulsion Lab notice board',
    text: 'Earth\'s magnetic field traps charged particles in two belts, discovered by James Van Allen with Explorer 1 in 1958. ' +
      'Apollo crews crossed them in a few hours on paths that avoided the densest regions - the dose depends on how long you stay, so cross fast.',
  },
  hydrogen: {
    id: 'hydrogen', title: 'Lab sheet - LH2 handling', source: 'Propulsion Lab bench',
    text: 'Liquid hydrogen is the most efficient chemical rocket fuel, but it is so light that a huge tank holds little mass. ' +
      'It boils at -253 C, so the tanks wear thick orange foam. Great for upper stages, too weak to lift a heavy rocket off the pad alone.',
  },
  solid: {
    id: 'solid', title: 'Bunker inventory note', source: 'Storage Bunker crate',
    text: 'Solid boosters are simple and powerful, but once lit they burn until empty: no throttle, no shutdown. ' +
      'The Space Shuttle\'s two boosters gave most of its thrust at lift-off and dropped away after about two minutes.',
  },
  gravityTurn: {
    id: 'gravityTurn', title: 'Flight crew card - ascent', source: 'Cockpit workstation',
    text: 'Go straight up to clear the thick air, then tip over gradually toward the east and let gravity bend your path. ' +
      'Orbit is not about height - it is going sideways fast enough (about 7.8 km/s) that you keep falling around the Earth.',
  },
  maxQ: {
    id: 'maxQ', title: 'Flight crew card - Max-Q', source: 'Cockpit workstation',
    text: 'About a minute after lift-off the rocket is fast but the air is still thick: aerodynamic pressure peaks (Max-Q). ' +
      'The Shuttle throttled down to about two thirds here. Ease off, then throttle back up once you are through.',
  },
  southPole: {
    id: 'southPole', title: 'Artemis Base - fact sheet', source: 'VAB office',
    text: 'Near the lunar south pole some crater floors have not seen sunlight for billions of years. ' +
      'Colder than -230 C, they trap water ice; in 2009 NASA\'s LCROSS impactor confirmed water in Cabeus crater. Water means drinking water, oxygen and rocket fuel.',
  },
  artemis: {
    id: 'artemis', title: 'Artemis program summary', source: 'Poster, VAB corridor',
    text: 'Artemis is NASA\'s program to return people to the Moon: Artemis I flew an uncrewed Orion around the Moon in 2022, Artemis II carries a crew around it. ' +
      'The aim is a lasting presence near the south pole. Tonight, its shielded base is the last radio on the sky that still works.',
  },
  tli: {
    id: 'tli', title: 'Trajectory memo - TLI', source: 'Guidance computer printout',
    text: 'Trans-lunar injection: from a low parking orbit, one burn raises the far side of your orbit out to the Moon\'s distance. ' +
      'Apollo\'s burn added about 3.1 km/s. Timing matters - burn when the Moon will be waiting where your new orbit reaches.',
  },
  lastShift: {
    id: 'lastShift', title: 'Shift log, 19:42', source: 'Power Room desk',
    text: 'Everything went dark at once. Phones, radios, the cars in the lot. The generator started on the third try. ' +
      'Elena says the Artemis base is shielded and can wake the network. Nobody here knows how to fly. We are going to find people.',
  },
  workbench: {
    id: 'workbench', title: 'Repair procedure', source: 'Workbench',
    text: 'Damaged parts can fly - a cracked tank leaks propellant, a damaged engine loses thrust and runs hot. ' +
      'Hold E at the bench with a part on the repair pad to patch it. Repairs take time and power.',
  },
};

export const NOTE_LIST = Object.values(NOTES);
