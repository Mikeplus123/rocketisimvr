/**
 * NASA reference values used by the game and by the validation tests
 * (`nasaValidation.test.ts`, table in docs/PHYSICS.md). Every number here is copied
 * from the cited NASA source; nothing is estimated. Full list with uses: docs/NASA_DATA.md.
 */

/** NASA Planetary Fact Sheet - Earth (NSSDCA, D. R. Williams, updated 15 Nov 2024).
 *  https://nssdc.gsfc.nasa.gov/planetary/factsheet/earthfact.html */
export const NASA_EARTH = {
  /** kg */
  mass: 5.9722e24,
  /** Volumetric mean radius (m). */
  radius: 6_371_000,
  /** Equatorial radius (m). */
  equatorialRadius: 6_378_137,
  /** GM (m^3/s^2): 0.39860e6 km^3/s^2. */
  mu: 0.3986e15,
  /** Surface gravity, mean (m/s^2). */
  gravity: 9.82,
  /** Escape velocity (m/s). */
  escapeVelocity: 11_186,
  /** Sidereal rotation period (s): 23.9345 h. */
  siderealDay: 23.9345 * 3600,
};

/** NASA Planetary Fact Sheet - Moon (NSSDCA).
 *  https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html */
export const NASA_MOON = {
  /** kg */
  mass: 0.07346e24,
  /** Volumetric mean radius (m). */
  radius: 1_737_400,
  /** GM (m^3/s^2): 0.00490e6 km^3/s^2. */
  mu: 0.0049e15,
  /** Surface gravity (m/s^2). */
  gravity: 1.62,
  /** Escape velocity (m/s). */
  escapeVelocity: 2380,
  /** Semi-major axis of the orbit round the Earth (m). */
  distance: 384_400_000,
  /** Revolution (sidereal) period (s): 27.3217 days. */
  period: 27.3217 * 86400,
  /** Mean orbital velocity (m/s). */
  orbitalVelocity: 1022,
  /** Left out of the game (circular orbit in the flight plane): eccentricity, inclination to the ecliptic (deg). */
  eccentricity: 0.0549,
  inclination: 5.145,
};

/** U.S. Standard Atmosphere, 1976 (NOAA / NASA / USAF, NASA-TM-X-74335), Table 1: density (kg/m^3) by geometric altitude (m).
 *  https://ntrs.nasa.gov/citations/19770009539 */
export const USSA76_DENSITY: Array<[number, number]> = [
  [0, 1.225],
  [5_000, 0.73643],
  [10_000, 0.41351],
  [20_000, 0.08891],
  [30_000, 0.01841],
  [50_000, 1.0269e-3],
  [80_000, 1.8458e-5],
  [100_000, 5.604e-7],
];

/** Life Support Baseline Values and Assumptions Document, NASA/TP-2015-218570 Rev2 (Feb 2022).
 *  https://ntrs.nasa.gov/citations/20210024855 - per crew member per day (kg/CM-d). */
export const NASA_BVAD = {
  /** Table 3-31: oxygen consumed. */
  oxygen: 0.895,
  /** Table 3-31: carbon dioxide load. */
  carbonDioxide: 1.085,
  /** Table 4-20, International Space Station: drinking water 2.00 + food rehydration 0.50. */
  potableWater: 2.5,
  /** Section 3.3.3 / Table 4-47: ISS average food supply planning value, including packaging. */
  food: 2.39,
};
/** Consumables carried for one crew-day (kg): oxygen + potable water + packaged food. No recycling assumed. */
export const CREW_DAY_KG = NASA_BVAD.oxygen + NASA_BVAD.potableWater + NASA_BVAD.food;

/** Real engines the game engines are modelled on (NASA fact sheets; pounds-force as published, 1 lbf = 4.448222 N). */
export const NASA_ENGINES = {
  /** F-1 (Saturn V first stage). "Waking a Giant: Bringing the Saturn F-1 Engine Back to Life", NASA MSFC,
   *  https://ntrs.nasa.gov/citations/20140011656 */
  f1: { thrustSeaLevelLbf: 1_522_000, thrustVacuumLbf: 1_748_200 },
  /** RS-25 (Space Shuttle main engine, SLS core stage). https://www.nasa.gov/reference/space-launch-system-rs-25-core-stage-engine/ */
  rs25: { thrustVacuumLbf: 512_300 },
  /** RL10 (SLS Interim Cryogenic Propulsion Stage). https://www.nasa.gov/reference/space-launch-system-rl10-engine/ */
  rl10: { thrustVacuumLbf: 24_750 },
  /** SLS five-segment solid rocket booster. https://www.nasa.gov/reference/sls-space-launch-system-solid-rocket-booster/ */
  slsBooster: { thrustLbf: 3_600_000, burnSeconds: 126 },
  /** NSTAR ion engine (Deep Space 1, Dawn). https://science.nasa.gov/mission/dawn/technology/ion-propulsion/
   *  and https://www.grc.nasa.gov/WWW/ion/past/90s/nstar.htm */
  nstar: { thrustN: 0.091, ispSeconds: 3100 },
};

/** Standard gravity used to define specific impulse (m/s^2). NOT a NASA value: CGPM 1901 / ISO 80000-3. */
export const STANDARD_G0 = 9.80665;

/** Apollo 11 timeline (NASA, Apollo 11 Mission Report MSC-00171 / Apollo by the Numbers SP-2000-4029):
 *  trans-lunar injection cut-off 002:50:13 GET, lunar orbit insertion ignition 075:49:50 GET.
 *  https://www.nasa.gov/history/afj/ap11fj/ and https://history.nasa.gov/SP-4029/Apollo_11i_Timeline.htm */
export const APOLLO11 = {
  /** Hours from the end of the TLI burn to the start of the lunar orbit insertion burn. */
  coastHours: 75 + 49 / 60 + 50 / 3600 - (2 + 50 / 60 + 13 / 3600),
  /** Parking orbit altitude before TLI (m): about 100 nautical miles. */
  parkingAlt: 185_000,
};
