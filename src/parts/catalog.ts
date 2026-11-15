/**
 * Part catalog: pure data. Adding a part = adding an entry here (and optionally
 * a mesh builder with the same id in parts/builders).
 *
 * Real-scale values: Isp ~250 s solid, ~290/320 s kerosene, ~370/450 s hydrogen,
 * ~3000 s ion. Tank dry mass is 8-12 % of fuel mass.
 */
import type { NodeDef, PartDef, SizeClass } from './types';

const R: Record<SizeClass, number> = { S: 0.625, M: 1.25, L: 1.875 };

/** Top + bottom stack nodes for a part of the given size and height. */
function stack(size: SizeClass, height: number, sizeTop: SizeClass = size): NodeDef[] {
  return [
    { id: 'top', side: 'top', size: sizeTop, y: height / 2 },
    { id: 'bottom', side: 'bottom', size, y: -height / 2 },
  ];
}

const PARTS: PartDef[] = [
  // ------------------------------------------------------------------ TANKS
  {
    id: 'tank-kero-s', name: 'Kerosene Tank S', category: 'tank', tier: 1, cost: 500,
    dryMass: 320, size: 'S', height: 3.0, radius: R.S, nodes: stack('S', 3.0),
    radialAttach: { offset: R.S + 0.04 },
    radialHost: { radius: R.S, halfHeight: 1.5 }, drag: 1,
    tank: { fuelType: 'kerosene', fuelMass: 3400 },
    description: 'Small kerosene + liquid oxygen tank. Light, cheap and easy to lift.',
    realWorld: "Kerosene (RP-1) and liquid oxygen fuelled the Atlas rocket that put John Glenn, the first American to orbit Earth, into space in 1962.",
  },
  {
    id: 'tank-kero-m', name: 'Kerosene Tank M', category: 'tank', tier: 1, cost: 1900,
    dryMass: 1900, size: 'M', height: 5.0, radius: R.M, nodes: stack('M', 5.0),
    radialHost: { radius: R.M, halfHeight: 2.5 }, drag: 1,
    tank: { fuelType: 'kerosene', fuelMass: 22500 },
    description: 'Medium kerosene tank. Dense fuel keeps the rocket compact.',
    realWorld: "The first stage of the Saturn V Moon rocket carried about 770,000 litres of kerosene and burned it all in two and a half minutes.",
  },
  {
    id: 'tank-kero-l', name: 'Kerosene Tank L', category: 'tank', tier: 2, cost: 5200,
    dryMass: 6600, size: 'L', height: 8.0, radius: R.L, nodes: stack('L', 8.0),
    radialHost: { radius: R.L, halfHeight: 4.0 }, drag: 1,
    tank: { fuelType: 'kerosene', fuelMass: 82000 },
    description: 'Large kerosene tank for heavy first stages. Needs a lot of thrust to leave the pad.',
    realWorld: "Five F-1 engines emptied the Saturn V first-stage tanks at about 13 tonnes of propellant every second.",
  },
  {
    id: 'tank-hydro-m', name: 'Hydrogen Tank M', category: 'tank', tier: 2, cost: 3200,
    dryMass: 1100, size: 'M', height: 6.5, radius: R.M, nodes: stack('M', 6.5),
    radialHost: { radius: R.M, halfHeight: 3.25 }, drag: 1,
    tank: { fuelType: 'hydrogen', fuelMass: 10000 },
    description: 'Liquid hydrogen is very efficient but very fluffy: a big, foam-insulated tank holds little mass.',
    realWorld: "The orange colour is spray-on foam that keeps the hydrogen cold, just like on the Space Shuttle external tank and the SLS core stage.",
  },
  {
    id: 'tank-hydro-l', name: 'Hydrogen Tank L', category: 'tank', tier: 3, cost: 7800,
    dryMass: 3400, size: 'L', height: 9.0, radius: R.L, nodes: stack('L', 9.0),
    radialHost: { radius: R.L, halfHeight: 4.5 }, drag: 1,
    tank: { fuelType: 'hydrogen', fuelMass: 32000 },
    description: 'Large hydrogen tank. Superb for upper stages that need lots of range.',
    realWorld: "Liquid hydrogen must stay colder than -253 C. The core stage of NASA's SLS Moon rocket holds about two million litres of it.",
  },

  // ---------------------------------------------------------------- ENGINES
  {
    id: 'engine-spark', name: '"Spark" Kerosene Engine', category: 'engine', tier: 1, cost: 1600,
    dryMass: 220, size: 'S', height: 1.5, radius: R.S, nodes: stack('S', 1.5), drag: 1,
    engine: {
      thrustSL: 125, thrustVac: 140, ispSL: 283, ispVac: 320, fuelType: 'kerosene',
      throttleable: true, gimbal: true, restartable: true, reliability: 0.97,
    },
    description: 'Small, steerable kerosene engine. Great for light rockets and upper stages.',
    realWorld: "The Atlas rocket that flew NASA's Mercury astronauts used two small swivelling 'vernier' kerosene engines like this to fine-tune its aim.",
  },
  {
    id: 'engine-hammer', name: '"Hammer" Kerosene Engine', category: 'engine', tier: 2, cost: 7500,
    dryMass: 1100, size: 'M', height: 2.6, radius: R.M, nodes: stack('M', 2.6), drag: 1,
    engine: {
      thrustSL: 1150, thrustVac: 1260, ispSL: 292, ispVac: 314, fuelType: 'kerosene',
      throttleable: true, gimbal: true, restartable: false, reliability: 0.95,
    },
    description: 'High-thrust first-stage engine. Lifts heavy stacks but drinks fuel fast.',
    realWorld: "NASA's F-1 is the most powerful single-chamber rocket engine ever flown. Five of them, 1.5 million pounds of thrust each, lifted the Saturn V.",
  },
  {
    id: 'engine-frost', name: '"Frost" Hydrogen Engine', category: 'engine', tier: 2, cost: 9800,
    dryMass: 480, size: 'M', height: 3.2, radius: R.M, nodes: stack('M', 3.2), drag: 1,
    engine: {
      thrustSL: 120, thrustVac: 190, ispSL: 330, ispVac: 455, fuelType: 'hydrogen',
      throttleable: true, gimbal: true, restartable: true, reliability: 0.96,
    },
    description: 'Upper-stage hydrogen engine with a huge vacuum nozzle. Low thrust, superb efficiency.',
    realWorld: "Hydrogen engines power NASA's upper stages: the RL10 has flown since 1963, and four RS-25s (the Space Shuttle's engines) push the SLS Moon rocket.",
  },
  {
    id: 'engine-thumper', name: '"Thumper" Solid Booster', category: 'engine', tier: 1, cost: 2400,
    dryMass: 1900, size: 'S', height: 9.0, radius: R.S,
    nodes: [{ id: 'top', side: 'top', size: 'S', y: 4.5 }],
    radialAttach: { offset: R.S + 0.04 },
    radialHost: { radius: R.S, halfHeight: 4.5 }, drag: 1.05,
    engine: {
      thrustSL: 620, thrustVac: 680, ispSL: 240, ispVac: 262, fuelType: 'solid',
      throttleable: false, gimbal: false, restartable: false, reliability: 0.99,
    },
    tank: { fuelType: 'solid', fuelMass: 16500 },
    description: 'Cheap, powerful and simple. Once lit it burns until empty - no throttle, no steering.',
    realWorld: "The Space Shuttle rode on two solid boosters. The SLS boosters are even bigger: 3.6 million pounds of thrust each, for 126 seconds.",
  },
  {
    id: 'engine-whisper', name: '"Whisper" Ion Engine', category: 'engine', tier: 3, cost: 14000,
    dryMass: 180, size: 'S', height: 0.9, radius: R.S,
    nodes: [{ id: 'top', side: 'top', size: 'S', y: 0.45 }], drag: 1,
    engine: {
      thrustSL: 0, thrustVac: 0.001, ispSL: 0, ispVac: 3000, fuelType: 'xenon',
      throttleable: true, gimbal: false, restartable: true, reliability: 0.995,
    },
    tank: { fuelType: 'xenon', fuelMass: 300 },
    description: 'Space only. A push as gentle as a sheet of paper, but it can keep pushing for months.',
    realWorld: "NASA's NSTAR ion engine flew first on Deep Space 1 in 1998, then took Dawn to Vesta and Ceres. Its push is tiny: 91 millinewtons, like the weight of a sheet of paper.",
  },

  // -------------------------------------------------------------- STRUCTURE
  {
    id: 'sep-stack-s', name: 'Stack Separator S', category: 'structure', tier: 1, cost: 300,
    dryMass: 40, size: 'S', height: 0.3, radius: R.S, nodes: stack('S', 0.3), flippable: true, drag: 1,
    structure: { strength: 60, separator: 'stack' },
    description: 'Splits the rocket in two so an empty stage can fall away.',
    realWorld: "Saturn V stages were cut apart by explosive charges, and small rockets pushed the empty stage back so it could not bump the next one.",
  },
  {
    id: 'sep-stack-m', name: 'Stack Separator M', category: 'structure', tier: 2, cost: 550,
    dryMass: 110, size: 'M', height: 0.35, radius: R.M, nodes: stack('M', 0.35), flippable: true, drag: 1,
    structure: { strength: 220, separator: 'stack' },
    description: 'Medium separator ring. Dropping dead weight is the secret of reaching orbit.',
    realWorld: "On Apollo 11 the empty first stage dropped away 2 minutes 42 seconds after lift-off, about 67 km up.",
  },
  {
    id: 'sep-radial', name: 'Radial Separator', category: 'structure', tier: 2, cost: 350,
    dryMass: 35, size: 'radial', height: 0.7, radius: 0.22, nodes: [],
    radialAttach: { offset: 0 },
    radialHost: { radius: 0.24, halfHeight: 0.35, single: true }, drag: 1.1,
    structure: { strength: 90, separator: 'radial' },
    description: 'Mount it on the side of a tank, then hang a booster on it. Drops the booster when it is empty.',
    realWorld: "The Space Shuttle dropped its two solid boosters about two minutes after lift-off. They parachuted into the sea and were used again.",
  },
  {
    id: 'adapter-s-m', name: 'Size Adapter S-M', category: 'structure', tier: 1, cost: 250,
    dryMass: 90, size: 'M', height: 1.2, radius: R.M, nodes: stack('M', 1.2, 'S'), flippable: true, drag: 0.9,
    structure: { strength: 120, adapter: { bottom: 'M', top: 'S' } },
    description: 'Cone that joins small and medium parts. Flips automatically to fit.',
    realWorld: "On the Saturn V, the cone-shaped adapter above the third stage hid the Lunar Module inside, with its legs folded.",
  },
  {
    id: 'adapter-m-l', name: 'Size Adapter M-L', category: 'structure', tier: 2, cost: 450,
    dryMass: 260, size: 'L', height: 1.5, radius: R.L, nodes: stack('L', 1.5, 'M'), flippable: true, drag: 0.9,
    structure: { strength: 320, adapter: { bottom: 'L', top: 'M' } },
    description: 'Cone that joins medium and large parts. Flips automatically to fit.',
    realWorld: "NASA's SLS uses a cone-shaped adapter to join its 8.4 m wide core stage to the narrower upper stage.",
  },
  {
    id: 'interstage-m', name: 'Reinforced Interstage', category: 'structure', tier: 2, cost: 700,
    dryMass: 380, size: 'M', height: 2.2, radius: R.M, nodes: stack('M', 2.2), flippable: true,
    radialHost: { radius: R.M, halfHeight: 1.1 }, drag: 1,
    structure: { strength: 600 },
    description: 'Strong carbon-fibre section for heavy stacks. Adds stiffness and a place to mount fins or thrusters.',
    realWorld: "The Saturn V dropped the big ring between its first two stages 30 seconds after staging, to save weight.",
  },

  // ---------------------------------------------------------------- CONTROL
  {
    id: 'fin', name: 'Stabilizer Fin', category: 'control', tier: 1, cost: 120,
    dryMass: 28, size: 'radial', height: 1.9, radius: 0.7, nodes: [],
    radialAttach: { offset: 0 }, drag: 1.02,
    control: { authority: 0.4, atmosphere: true, vacuum: false, finArea: 2.0 },
    description: 'Keeps the rocket pointing forwards, like feathers on an arrow. Mount low, in sets of 3 or 4.',
    realWorld: "The Saturn V had four fins at its base to help keep the giant rocket steady. Most of its steering came from swivelling the engines.",
  },
  {
    id: 'rcs', name: 'RCS Thruster Block', category: 'control', tier: 2, cost: 380,
    dryMass: 22, size: 'radial', height: 0.42, radius: 0.22, nodes: [],
    radialAttach: { offset: 0 }, drag: 1.01,
    control: { authority: 0.25, atmosphere: false, vacuum: true },
    description: 'Small gas jets that turn the rocket in space, where fins have no air to push on.',
    realWorld: "The Apollo Service Module had 16 small thrusters in four 'quads' to turn and to dock on the way to the Moon.",
  },

  // -------------------------------------------------------------------- TOP
  {
    id: 'nose-s', name: 'Nose Cone S', category: 'top', tier: 1, cost: 150,
    dryMass: 45, size: 'S', height: 1.6, radius: R.S,
    nodes: [{ id: 'bottom', side: 'bottom', size: 'S', y: -0.8 }], drag: 0.25,
    description: 'Pointed cap that slices through the air. Flat tops waste a lot of fuel to drag.',
    realWorld: "NASA still launches pointed sounding rockets like this from Wallops Island, Virginia. They carry experiments to the edge of space for a few minutes.",
  },
  {
    id: 'nose-m', name: 'Nose Cone M', category: 'top', tier: 2, cost: 320,
    dryMass: 160, size: 'M', height: 2.8, radius: R.M,
    nodes: [{ id: 'bottom', side: 'bottom', size: 'M', y: -1.4 }], drag: 0.25,
    description: 'Aerodynamic cap for medium stacks.',
    realWorld: "The pointed tops of the Space Shuttle's boosters held the parachutes that lowered them into the ocean.",
  },
  {
    id: 'fairing-m', name: 'Payload Fairing M', category: 'top', tier: 2, cost: 900,
    dryMass: 420, size: 'M', height: 5.2, radius: R.M,
    nodes: [
      { id: 'bottom', side: 'bottom', size: 'M', y: -2.6 },
      { id: 'inner', side: 'top', size: 'S', y: -2.45, accepts: ['payload'] },
    ],
    drag: 0.3,
    description: 'Hollow shell that protects a satellite on the way up. Attach the payload inside it.',
    realWorld: "A fairing protects its cargo from wind and heat, then splits and falls away. In 2021 one carried NASA's James Webb Space Telescope, folded up inside.",
  },

  {
    id: 'capsule', name: 'Crew Capsule', category: 'top', tier: 1, cost: 4000,
    dryMass: 1300, size: 'M', height: 3.0, radius: R.M,
    nodes: [{ id: 'bottom', side: 'bottom', size: 'M', y: -1.5 }], drag: 0.4,
    brain: { level: 1, assists: ['Hold heading'] },
    crew: { seats: 1, interior: 'capsule' },
    utility: { supplyDays: 2 },
    description: 'A one-seat crew capsule with its own flight computer and two days of supplies.',
    realWorld: "Mercury capsules carried one astronaut each. In 1962 John Glenn circled the Earth three times in his capsule, Friendship 7.",
  },

  // ---------------------------------------------------------------- PAYLOAD
  {
    id: 'sat-small', name: 'Small Satellite', category: 'payload', tier: 1, cost: 800,
    dryMass: 180, size: 'S', height: 1.5, radius: 0.55,
    nodes: [{ id: 'bottom', side: 'bottom', size: 'S', y: -0.75 }], drag: 1.6,
    payload: { missionTag: 'satellite' },
    description: 'A compact science satellite with solar panels and a dish. Every kilogram up here costs fuel below.',
    realWorld: "Explorer 1, the first American satellite (1958), weighed just 14 kg and discovered the Van Allen radiation belts around the Earth.",
  },

  // ------------------------------------------------------------------ BRAIN
  {
    id: 'computer-basic', name: 'Basic Flight Computer', category: 'brain', tier: 1, cost: 600,
    dryMass: 55, size: 'S', height: 0.4, radius: R.S, nodes: stack('S', 0.4), drag: 1,
    brain: { level: 1, assists: ['Hold heading'] },
    description: 'The brain of the rocket. Required for launch.',
    realWorld: "The Saturn V was steered by a ring of electronics called the Instrument Unit, built by IBM, that sat on top of the third stage.",
  },
  {
    id: 'computer-advanced', name: 'Advanced Flight Computer', category: 'brain', tier: 2, cost: 2400,
    dryMass: 140, size: 'M', height: 0.55, radius: R.M, nodes: stack('M', 0.55), drag: 1,
    brain: { level: 2, assists: ['Hold heading', 'Gravity-turn guide', 'Orbit insertion'] },
    description: 'Faster avionics that will unlock piloting assists in flight.',
    realWorld: "The Space Shuttle flew with five computers: four checked each other's answers and the fifth stood by as a backup.",
  },
  // ------------------------------------------------------- MISSION EQUIPMENT
  {
    id: 'solar-panel', name: 'Solar Panel', category: 'payload', tier: 1, cost: 900,
    dryMass: 35, size: 'radial', height: 0.7, radius: 0.3, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { solarW: 300 },
    description: 'Turns sunlight into electricity for the whole trip.',
    realWorld: "The Space Station has eight solar wings, each about 34 m long. Together they make 84 to 120 kilowatts: enough for more than 40 homes.",
  },
  {
    id: 'battery', name: 'Battery', category: 'payload', tier: 1, cost: 400,
    dryMass: 60, size: 'radial', height: 0.5, radius: 0.25, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { batteryWh: 2000 },
    description: 'Stores power for the dark side of every orbit.',
    realWorld: "The Space Station spends about a third of every 90-minute orbit in Earth's shadow and runs on batteries until the Sun comes back.",
  },
  {
    id: 'antenna-small', name: 'Small Antenna', category: 'payload', tier: 1, cost: 300,
    dryMass: 8, size: 'radial', height: 0.8, radius: 0.2, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { comms: 'near' },
    description: 'A small radio to talk to Earth from low orbit.',
    realWorld: "Astronauts in Earth orbit talk to Mission Control through NASA's TDRS relay satellites. The first one was launched from the Space Shuttle in 1983.",
  },
  {
    id: 'dish-big', name: 'Big Dish', category: 'payload', tier: 1, cost: 2200,
    dryMass: 90, size: 'radial', height: 1.6, radius: 0.5, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { comms: 'far' },
    description: 'A big dish to stay in touch far from Earth. Needed for Moon trips.',
    realWorld: "NASA's Deep Space Network has 70 m dishes in California, Spain and Australia. They still hear Voyager 1, more than 24 billion km away.",
  },
  {
    id: 'magnetometer', name: 'Magnetometer', category: 'payload', tier: 1, cost: 600,
    dryMass: 6, size: 'radial', height: 1.2, radius: 0.2, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { science: 'magnetic field' },
    description: 'Measures the invisible magnetic field that shields Earth.',
    realWorld: "Parker Solar Probe measures the Sun's magnetic field up close, and the magnetometers on MAVEN helped show how the solar wind stripped away the air of Mars.",
  },
  {
    id: 'earth-camera', name: 'Earth Camera', category: 'payload', tier: 1, cost: 1200,
    dryMass: 25, size: 'radial', height: 0.4, radius: 0.25, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { science: 'Earth photos' },
    description: 'Photographs clouds, storms and city lights from above.',
    realWorld: "NASA's EPIC camera on the DSCOVR spacecraft photographs the whole sunlit side of Earth every day from 1.5 million km away.",
  },
  {
    id: 'rad-detector', name: 'Radiation Detector', category: 'payload', tier: 1, cost: 700,
    dryMass: 5, size: 'radial', height: 0.3, radius: 0.2, nodes: [], radialAttach: { offset: 0 }, drag: 1.01,
    utility: { science: 'radiation' },
    description: 'Counts fast particles from the Sun to keep the crew safe.',
    realWorld: "The RAD instrument on the Curiosity rover measured radiation all the way to Mars and on its surface, to learn how to protect astronauts.",
  },
  {
    id: 'supply-ring', name: 'Supply Ring', category: 'structure', tier: 1, cost: 600,
    dryMass: 420, size: 'M', height: 0.8, radius: R.M, nodes: stack('M', 0.8), drag: 1,
    structure: { strength: 600 },
    utility: { supplyDays: 40 },
    description: 'Food, water and oxygen for the crew: 40 crew-days in one ring.',
    realWorld: "NASA plans for each astronaut, every day: about 0.9 kg of oxygen, 2.5 kg of drinking water and 2.4 kg of packaged food.",
  },
  // ----------------------------------------------------------- CREW MODULES
  {
    id: 'capsule-2', name: 'Crew Capsule (2 seats)', category: 'top', tier: 2, cost: 7000,
    dryMass: 2400, size: 'M', height: 3.2, radius: R.M,
    nodes: [{ id: 'bottom', side: 'bottom', size: 'M', y: -1.6 }], drag: 0.4,
    brain: { level: 1, assists: ['Hold heading'] },
    crew: { seats: 2, interior: 'capsule' },
    utility: { supplyDays: 4 },
    description: 'Two seats side by side, a flight computer and four crew-days of supplies.',
    realWorld: "Gemini carried two astronauts on ten flights in 1965-66 to practise spacewalks and the docking needed to reach the Moon.",
  },
  {
    id: 'capsule-4', name: 'Crew Capsule (4 seats)', category: 'top', tier: 3, cost: 12000,
    dryMass: 5200, size: 'L', height: 3.6, radius: R.L,
    nodes: [{ id: 'bottom', side: 'bottom', size: 'L', y: -1.8 }], drag: 0.4,
    brain: { level: 2, assists: ['Hold heading', 'Hold prograde'] },
    crew: { seats: 4, interior: 'capsule' },
    utility: { supplyDays: 8 },
    description: 'A big four-seat capsule in two rows. Heavy: it needs a strong rocket.',
    realWorld: "Orion carries four astronauts. Its Avcoat heat shield survives almost 2,800 C, and 11 parachutes slow it from about 520 km/h to 30 km/h for splashdown.",
  },
  {
    id: 'command-deck', name: 'Command Deck', category: 'structure', tier: 2, cost: 5000,
    dryMass: 1800, size: 'M', height: 2.4, radius: R.M, nodes: stack('M', 2.4), drag: 1,
    structure: { strength: 600 },
    crew: { seats: 2, interior: 'deck' },
    description: 'Two extra seats behind a wide window, with their own control desk.',
    realWorld: "On the Space Shuttle's flight deck the commander and pilot sat in front of about 2,000 switches and displays.",
  },
  {
    id: 'habitat', name: 'Habitat', category: 'structure', tier: 2, cost: 4500,
    dryMass: 2200, size: 'M', height: 3.0, radius: R.M, nodes: stack('M', 3.0), drag: 1,
    structure: { strength: 600 },
    crew: { seats: 0, interior: 'habitat' },
    utility: { supplyDays: 20 },
    description: 'Bunks and storage lockers: room to sleep and 20 crew-days of supplies.',
    realWorld: "Skylab, NASA's first space station (1973), was built inside an empty Saturn V third stage. Three crews lived in it, the last for 84 days.",
  },
  {
    id: 'cupola', name: 'Cupola', category: 'structure', tier: 2, cost: 3500,
    dryMass: 900, size: 'M', height: 1.6, radius: R.M, nodes: stack('M', 1.6), drag: 1,
    structure: { strength: 500 },
    crew: { seats: 0, interior: 'cupola' },
    description: 'A dome of big windows for watching the Earth go by.',
    realWorld: "The Cupola on the Space Station has seven windows. The round one in the middle is 80 cm wide: the largest window ever flown in space.",
  },
  {
    id: 'airlock', name: 'Airlock', category: 'structure', tier: 2, cost: 3000,
    dryMass: 1100, size: 'M', height: 2.2, radius: R.M, nodes: stack('M', 2.2), drag: 1,
    structure: { strength: 600 },
    crew: { seats: 0, interior: 'airlock' },
    description: 'A small room with a suit rack and an outer hatch for spacewalks.',
    realWorld: "The Quest airlock joined the Space Station in 2001. Astronauts put on their suits there and breathe pure oxygen before a spacewalk.",
  },
  {
    id: 'science-lab', name: 'Mini Science Lab', category: 'structure', tier: 2, cost: 4000,
    dryMass: 1500, size: 'M', height: 2.4, radius: R.M, nodes: stack('M', 2.4), drag: 1,
    structure: { strength: 600 },
    crew: { seats: 0, interior: 'lab' },
    utility: { science: 'experiments' },
    description: 'A workbench with a plant and experiments that only work in weightlessness.',
    realWorld: "NASA's Destiny laboratory arrived at the Space Station in 2001 and has hosted thousands of experiments since.",
  },
];

export const CATALOG: Record<string, PartDef> = Object.fromEntries(PARTS.map((p) => [p.id, p]));
export const PART_LIST: PartDef[] = PARTS;

export function getDef(id: string): PartDef {
  const def = CATALOG[id];
  if (!def) throw new Error(`Unknown part: ${id}`);
  return def;
}

/** Variant of an engine that cannot fire (Hard mode: no fuel hose plugged in). */
export function deadEngine(id: string): string {
  const key = `${id}#dry`;
  if (!CATALOG[key]) {
    const def = getDef(id);
    CATALOG[key] = { ...def, id: key, engine: def.engine ? { ...def.engine, thrustSL: 0, thrustVac: 0 } : undefined };
  }
  return key;
}
