/**
 * NASA objects shown in space and on the lab pedestals, with the facts on their info cards.
 * Every value comes from the NASA page in `source` (listed again in docs/NASA_DATA.md).
 * `null` = the fact sheet gives no such value: the card then leaves the line out (never invented).
 */
export interface NasaObject {
  id: string;
  name: string;
  /** Orbit altitude (km) as shown on the card; null for things that do not orbit Earth. */
  orbitKm: number | null;
  /** Card lines. */
  size: string | null;
  mass: string | null;
  firstLaunch: string;
  fact: string;
  source: string;
  /** Model key in core/axes.ts MODELS (GLB from NASA 3D Resources), if any. */
  model?: string;
}

export const NASA_OBJECTS: Record<string, NasaObject> = {
  iss: {
    id: 'iss',
    name: 'International Space Station',
    orbitKm: 400,
    size: '109 m across the solar arrays (356 ft)',
    mass: '419,725 kg (925,335 lb)',
    firstLaunch: 'First module: November 20, 1998',
    fact: 'It circles the Earth about every 90 minutes: 16 sunrises a day.',
    source: 'https://www.nasa.gov/international-space-station/space-station-facts-and-figures/',
    model: 'iss',
  },
  hubble: {
    id: 'hubble',
    name: 'Hubble Space Telescope',
    orbitKm: 540,
    size: '13.2 m long (43.5 ft), 2.4 m mirror',
    mass: 'about 12,200 kg (27,000 lb)',
    firstLaunch: 'April 24, 1990 (Space Shuttle Discovery)',
    fact: 'Above the air its view is so sharp it has looked back more than 13 billion years.',
    source: 'https://science.nasa.gov/mission/hubble/overview/hubble-by-the-numbers/',
    model: 'hubble',
  },
  landsat9: {
    id: 'landsat9',
    name: 'Landsat 9',
    orbitKm: 705,
    size: null,
    mass: null,
    firstLaunch: 'September 27, 2021',
    fact: 'With Landsat 8 it photographs all of Earth\'s land every 8 days.',
    source: 'https://science.nasa.gov/mission/landsat-9/',
    model: 'satellite',
  },
  orion: {
    id: 'orion',
    name: 'Orion spacecraft',
    orbitKm: null,
    size: 'Crew module 5 m wide (16.5 ft)',
    mass: null,
    firstLaunch: 'December 5, 2014 (EFT-1); Artemis I: November 16, 2022',
    fact: 'It carries 4 astronauts and can keep them alive for 21 days on its own.',
    source: 'https://www.nasa.gov/humans-in-space/orion-spacecraft/orion-fact-sheets/',
    model: 'orion',
  },
  sls: {
    id: 'sls',
    name: 'Space Launch System (Block 1)',
    orbitKm: null,
    size: '98 m tall (322 ft)',
    mass: '2.6 million kg at lift-off (5.75 million lb)',
    firstLaunch: 'November 16, 2022 (Artemis I)',
    fact: '8.8 million pounds of thrust at lift-off: 15 % more than the Saturn V.',
    source: 'https://www.nasa.gov/humans-in-space/space-launch-system/sls-fact-sheets/',
  },
  rs25: {
    id: 'rs25',
    name: 'RS-25 engine',
    orbitKm: null,
    size: null,
    mass: null,
    firstLaunch: 'April 12, 1981 (as the Space Shuttle Main Engine)',
    fact: '512,300 lb of vacuum thrust each; four of them power the SLS core stage.',
    source: 'https://www.nasa.gov/wp-content/uploads/2025/04/sls-4963-sls-rs-25-engine-fact-sheet-508.pdf',
  },
  rl10: {
    id: 'rl10',
    name: 'RL10 engine',
    orbitKm: null,
    size: null,
    mass: null,
    firstLaunch: 'November 27, 1963 (Atlas-Centaur)',
    fact: '24,750 lb of thrust burning liquid hydrogen: the engine that sends Orion to the Moon.',
    source: 'https://www.nasa.gov/wp-content/uploads/2023/09/rl10-fact-sheet-02082022-final.pdf',
  },
};

/** The lines of an info card, top to bottom. */
export function cardLines(o: NasaObject): string[] {
  const out: string[] = [];
  if (o.orbitKm !== null) out.push(`Orbit: about ${o.orbitKm} km up`);
  if (o.size) out.push(`Size: ${o.size}`);
  if (o.mass) out.push(`Mass: ${o.mass}`);
  out.push(`First launch: ${o.firstLaunch}`);
  out.push(o.fact);
  return out;
}

/** Objects flying in the space scene (orbit radius from the card altitude). `phase` = angle ahead of the pad at T-0 (rad). */
export const ORBITERS: Array<{ id: keyof typeof NASA_OBJECTS; phase: number }> = [
  { id: 'iss', phase: 0.9 },
  { id: 'hubble', phase: 2.4 },
  { id: 'landsat9', phase: 4.1 },
];
