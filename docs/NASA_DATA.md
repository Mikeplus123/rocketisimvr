# NASA data used in ROCKET LAB

Every number below was copied from the cited NASA source (checked November 2026). Reference values live in
`src/sim/nasaData.ts`; `npx vitest run src/sim/nasaValidation.test.ts` compares the simulation with them
(table in `docs/PHYSICS.md`). Values that are **not** NASA data are listed at the end.

## Data sets

| NASA resource | What the game uses it for | Where | URL |
|---|---|---|---|
| **Planetary Fact Sheet - Earth** (NSSDCA, updated 15 Nov 2024) | Earth mass 5.9722e24 kg, mean radius 6371.0 km, GM 0.39860e6 km^3/s^2, surface gravity 9.820 m/s^2, escape velocity 11.186 km/s, sidereal day 23.9345 h: gravity, orbit speed, Earth-rotation boost | `CONFIG.flight.earth`, `NASA_EARTH` | https://nssdc.gsfc.nasa.gov/planetary/factsheet/earthfact.html |
| **Planetary Fact Sheet - Moon** (NSSDCA) | Moon mass 0.07346e24 kg, radius 1737.4 km, GM 0.00490e6 km^3/s^2, gravity 1.62 m/s^2, distance 384,400 km, sidereal period 27.3217 d, orbital speed 1.022 km/s: Moon gravity, Moon orbit, lunar missions | `CONFIG.flight.moon`, `NASA_MOON` | https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html |
| **U.S. Standard Atmosphere, 1976** (NOAA / NASA / USAF, NASA-TM-X-74335) | Air density, pressure, temperature and speed of sound from 0 to 140 km: drag, Max-Q, heating, engine thrust at altitude | `src/sim/flight/atmosphere.ts`, `USSA76_DENSITY` | https://ntrs.nasa.gov/citations/19770009539 |
| **Life Support Baseline Values and Assumptions Document** (NASA/TP-2015-218570 Rev2, Feb 2022) | Per crew member per day: oxygen 0.895 kg (Table 3-31), potable water 2.50 kg = 2.00 drinking + 0.50 food rehydration (Table 4-20, ISS), packaged food 2.39 kg (ISS planning value, sec. 3.3.3). 5.785 kg per crew-day: crew supplies check, Supply Ring card, "What the crew needs" guide | `NASA_BVAD`, `CREW_DAY_KG`, `lab/missions.ts`, `lab/boards.ts` | https://ntrs.nasa.gov/citations/20210024855 |
| **Blue Marble Next Generation**, topography + bathymetry, December 2004 (NASA Earth Observatory, R. Stockli) | Day side of the Earth in flight, on the map and globe. Resized from 5400x2700 to 2048x1024: `public/nasa/earth_day_2k.jpg` | `src/flight/earth.ts` (`BAKE_SURFACE_NASA`) | https://visibleearth.nasa.gov/collection/1484/blue-marble (file: https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/december/world.topo.bathy.200412.3x5400x2700.jpg) |
| **Black Marble 2016** (NASA Earth Observatory, Suomi NPP VIIRS) | City lights on the night side. Resized from 3600x1800 to 2048x1024: `public/nasa/earth_night_2k.jpg` | `src/flight/earth.ts` (`BAKE_CLOUDS_NASA`, green channel) | https://earthobservatory.nasa.gov/features/NightLights (file: https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_01deg.jpg) |
| **Apollo 11 timeline** (Apollo by the Numbers, NASA SP-2000-4029) | Trans-lunar injection 002:50:13, lunar orbit insertion 075:49:50 (73.0 h coast): "about three days to the Moon" | `APOLLO11`, PHYSICS.md | https://history.nasa.gov/SP-4029/Apollo_11i_Timeline.htm |

## Engine fact sheets (what the game engines are modelled on)

The game engines are **fictional parts sized for a 1.2 - 3.7 m toy rocket**; their thrust and Isp are game values
(see below). Their class and the heritage text on the cards come from these NASA sheets (`NASA_ENGINES`):

| Real engine | NASA figures | Game part of that class | URL |
|---|---|---|---|
| F-1 (Saturn V first stage) | 1,522,000 lbf at sea level, 1,748,200 lbf in vacuum; five per rocket | "Hammer" kerosene engine | https://ntrs.nasa.gov/citations/20140011656 |
| RS-25 (Space Shuttle, SLS core) | 512,300 lbf vacuum thrust at 109 % | "Frost" hydrogen engine | https://www.nasa.gov/reference/space-launch-system-rs-25-core-stage-engine/ |
| RL10 (Centaur, SLS upper stage) | 24,750 lbf | "Frost" hydrogen engine | https://www.nasa.gov/reference/space-launch-system-rl10-engine/ |
| SLS solid rocket booster | 3.6 million lbf each, 126 s, 177 ft long | "Thumper" solid booster | https://www.nasa.gov/reference/sls-space-launch-system-solid-rocket-booster/ |
| NSTAR ion engine (Deep Space 1, Dawn) | 91 mN maximum thrust, Isp up to 3100 s | "Whisper" ion engine (Isp 3000 s) | https://science.nasa.gov/mission/dawn/technology/ion-propulsion/ , https://www.grc.nasa.gov/WWW/ion/past/90s/nstar.htm |

## Part heritage (label cards, `realWorld` in `src/parts/catalog.ts`)

One or two sentences of NASA history per part. Sources by topic:

| Topic (parts) | NASA source |
|---|---|
| Saturn V, F-1, stages, Instrument Unit, interstage, fins, adapter (kerosene tanks, Hammer, separators, adapters, fin, basic computer) | https://www.nasa.gov/history/saturn-v/ , https://history.nasa.gov/SP-4206/sp4206.htm , https://history.nasa.gov/SP-4029/Apollo_11i_Timeline.htm |
| Mercury-Atlas, Friendship 7 (small tank, Spark, 1-seat capsule) | https://www.nasa.gov/mission/mercury-atlas-6/ |
| Gemini (2-seat capsule) | https://www.nasa.gov/gemini/ |
| Orion: Avcoat heat shield, 11 parachutes (4-seat capsule) | https://www.nasa.gov/humans-in-space/orion-spacecraft/ , https://www.nasa.gov/reference/orion-spacecraft/ |
| Space Shuttle: boosters, external tank foam, five computers, flight deck (Thumper, radial separator, nose M, hydrogen tank M, advanced computer, Command Deck) | https://www.nasa.gov/space-shuttle/ |
| SLS: core stage hydrogen tank, boosters, stage adapter, RS-25, RL10 (hydrogen tanks, Frost, Thumper, adapter M-L) | https://www.nasa.gov/reference/space-launch-system/ |
| NSTAR on Deep Space 1 and Dawn (Whisper) | https://science.nasa.gov/mission/dawn/technology/ion-propulsion/ |
| ISS solar arrays, batteries, Cupola, Quest airlock, Destiny (Solar Panel, Battery, Cupola, Airlock, Science Lab) | https://www.nasa.gov/international-space-station/ , https://www.nasa.gov/reference/international-space-station/ |
| Skylab (Habitat) | https://www.nasa.gov/skylab/ |
| TDRS relay satellites (Small Antenna) | https://www.nasa.gov/mission/tracking-and-data-relay-satellites/ |
| Deep Space Network and Voyager (Big Dish) | https://www.nasa.gov/communicating-with-missions/dsn/ , https://science.nasa.gov/mission/voyager/ |
| Parker Solar Probe and MAVEN magnetometers (Magnetometer) | https://science.nasa.gov/mission/parker-solar-probe/ , https://science.nasa.gov/mission/maven/ |
| RAD on Curiosity (Radiation Detector) | https://science.nasa.gov/mission/msl-curiosity/science-instruments/ |
| EPIC on DSCOVR (Earth Camera) | https://epic.gsfc.nasa.gov/ |
| Explorer 1 (Small Satellite) | https://www.jpl.nasa.gov/missions/explorer-1/ |
| James Webb Space Telescope launch (Fairing) | https://science.nasa.gov/mission/webb/ |
| Sounding rockets at Wallops (Nose Cone S) | https://www.nasa.gov/soundingrockets/ |
| Crew consumables (Supply Ring) | BVAD, see above |

## Values that are NOT NASA data

- **All part statistics** (mass, thrust, Isp, fuel load, cost, strength): game balance values, chosen so that a
  small rocket needs real staging to reach a real orbit. The fictional engines sit in realistic ranges for their
  propellant (kerosene Isp 283-320 s, hydrogen 455 s vacuum, solid 240-262 s) but are not any real engine.
- **"Whisper" ion engine thrust** (1 N): about ten times a real NSTAR, so that its burn is visible in a play session.
- **Supply Ring** (420 kg for 40 crew-days): 40 x 5.785 kg = 231 kg of consumables from the BVAD numbers;
  the other 189 kg (tanks, racks, structure) is a game value.
- **Standard gravity** g0 = 9.80665 m/s^2 for specific impulse: international standard (CGPM 1901), not NASA.
  The lab's rocket-equation display rounds it to 9.81.
- **Clouds, wind profile (18 m/s jet-stream bump), stars, sun colour, launch-site ground**: procedural.
- **Structural limits** (Max-Q 95 kPa, q-alpha 9000 Pa rad, skin 1250 K, landing 6 m/s), drag coefficients and
  heating constants: engineering-style game values, not from a NASA document.
- **Budgets and prices**: invented.
- **Orbit target** (periapsis above 140 km) and the 70 km "space" call-out: game rules. (NASA awards astronaut
  wings at 50 miles = 80 km; the Karman line is 100 km.)

## Session 4: space scene, NASA objects and info cards (`src/space/`)

Card values are in `src/space/nasaObjects.ts`. **They were typed in from the fact sheets below without a live
re-check in this session (no network use allowed): verify each line against its URL before the submission.**
A value the sheet does not give is left off the card (`null`), never invented.

| Object | Card values | NASA source |
|---|---|---|
| International Space Station | orbit about 400 km; 109 m (356 ft) solar array wingspan; mass 419,725 kg (925,335 lb); first module November 20, 1998; a lap about every 90 minutes, 16 orbits a day | https://www.nasa.gov/international-space-station/space-station-facts-and-figures/ |
| Hubble Space Telescope | orbit about 540 km; 13.2 m (43.5 ft) long, 2.4 m mirror; about 12,200 kg (27,000 lb); launched April 24, 1990 | https://science.nasa.gov/mission/hubble/overview/hubble-by-the-numbers/ |
| Landsat 9 | orbit 705 km; launched September 27, 2021; with Landsat 8 images all land every 8 days (size / mass not on the card) | https://science.nasa.gov/mission/landsat-9/ |
| Orion | crew module 5 m (16.5 ft) wide; 4 crew, 21 days; EFT-1 December 5, 2014, Artemis I November 16, 2022 | https://www.nasa.gov/humans-in-space/orion-spacecraft/orion-fact-sheets/ |
| SLS Block 1 | 98 m (322 ft) tall; 5.75 million lb at lift-off; 8.8 million lb thrust (15 % more than Saturn V); first launch November 16, 2022 | https://www.nasa.gov/humans-in-space/space-launch-system/sls-fact-sheets/ |
| RS-25 | 512,300 lb vacuum thrust; four on the SLS core stage; first flight April 12, 1981 (STS-1) | https://www.nasa.gov/wp-content/uploads/2025/04/sls-4963-sls-rs-25-engine-fact-sheet-508.pdf |
| RL10 | 24,750 lb thrust, liquid hydrogen; first flight November 27, 1963 | https://www.nasa.gov/wp-content/uploads/2023/09/rl10-fact-sheet-02082022-final.pdf |

| NASA resource | Use | URL |
|---|---|---|
| Blue Marble / Black Marble (already listed above) | Earth day and night side in the new space scene (`src/space/spaceScene.ts`) | https://svs.gsfc.nasa.gov/5477/ |
| Deep Star Maps 2020 (NASA SVS) | star sphere (`public/nasa/starmap_*.jpg`, optional) | https://svs.gsfc.nasa.gov/4851/ |
| CGI Moon Kit (NASA SVS) | Moon colour map (`public/nasa/moon_2k.jpg`, optional) | https://svs.gsfc.nasa.gov/4720/ |
| NASA 3D Resources | ISS, Hubble, Orion, Landsat 9 models (`public/models/*.glb`, optional; procedural stand-ins otherwise) | https://science.nasa.gov/3d-resources/ |
| Earth / Moon Fact Sheets (already listed) | orbit speed and period of the satellites (from Earth GM), Moon radius, distance and GM | see top table |

**Not NASA data (game values):** satellite start phases, all satellites placed in the game's flight plane (real
inclinations: ISS 51.6 deg, Hubble 28.5 deg, Landsat 9 98.2 deg), sky colour fade (exponential, 8.5 km scale height),
the stand-in model shapes, the launch-site coordinates used to turn the globe (28.573 N, 80.649 W: LC-39).
