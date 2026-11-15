# Physics: how real is ROCKET LAB?

The flight simulation uses real-size bodies and real constants. The table is produced by
`npx vitest run src/sim/nasaValidation.test.ts --disableConsoleIntercept` (29 checks, all must pass in `npm test`).
"Game value" is measured in the running simulation (orbits are flown with the game's 50 Hz integrator, the
tank is really burned) or computed from the constants the simulation uses. References: `docs/NASA_DATA.md`.

| Quantity | Game value | Reference | Unit | Error % | Reference source |
|---|---|---|---|---|---|
| Earth GM | 3.9860e+14 | 3.9860e+14 | m^3/s^2 | 0.000 | Earth Fact Sheet |
| Earth mean radius | 6371.0 | 6371.0 | km | 0.000 | Earth Fact Sheet |
| Surface gravity GM/R^2 | 9.8203 | 9.8200 | m/s^2 | 0.003 | Earth Fact Sheet |
| Escape velocity at the surface | 11186.1 | 11186.0 | m/s | 0.001 | Earth Fact Sheet |
| Moon GM | 4.9049e+12 | 4.9000e+12 | m^3/s^2 | 0.099 | Moon Fact Sheet |
| Moon radius | 1737.4 | 1737.4 | km | 0.000 | Moon Fact Sheet |
| Moon surface gravity | 1.6249 | 1.6200 | m/s^2 | 0.303 | Moon Fact Sheet |
| Moon distance | 384400.0 | 384400.0 | km | 0.000 | Moon Fact Sheet |
| Moon orbit period | 27.32 | 27.32 | days | 0.000 | Moon Fact Sheet |
| Circular orbit speed at 200 km | 7788.5 | 7788.5 | m/s | 0.000 | v = sqrt(GM/r), Earth Fact Sheet GM and radius |
| Orbit period at 200 km (one lap flown at 50 Hz) | 88.35 | 88.35 | min | 0.000 | T = 2 pi sqrt(r^3/GM), Earth Fact Sheet |
| Circular orbit speed at 400 km | 7672.6 | 7672.6 | m/s | 0.000 | v = sqrt(GM/r), Earth Fact Sheet GM and radius |
| Orbit period at 400 km (one lap flown at 50 Hz) | 92.41 | 92.41 | min | 0.000 | T = 2 pi sqrt(r^3/GM), Earth Fact Sheet |
| Moon orbital speed | 1023.2 | 1022.0 | m/s | 0.113 | Moon Fact Sheet (mean orbital velocity) |
| Eastward speed on the pad (Earth rotation boost) | 464.58 | 465.10 | m/s | 0.112 | 2 pi R_eq / sidereal day, Earth Fact Sheet |
| Rocket equation: 283 s engine, 4040 kg -> 640 kg | 5113.6 | 5113.5 | m/s | 0.002 | Tsiolkovsky dv = Isp g0 ln(m0/m1), g0 = 9.80665 (not NASA: ISO standard gravity) |
| Air density at 0 km | 1.2250 | 1.2250 | kg/m^3 | 0.000 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 5 km | 0.7364 | 0.7364 | kg/m^3 | 0.000 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 10 km | 0.4135 | 0.4135 | kg/m^3 | 0.000 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 20 km | 0.0889 | 0.0889 | kg/m^3 | 0.000 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 30 km | 0.0184 | 0.0184 | kg/m^3 | 0.001 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 50 km | 1.0269e-3 | 1.0269e-3 | kg/m^3 | 0.002 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 80 km | 1.8458e-5 | 1.8458e-5 | kg/m^3 | 0.000 | U.S. Standard Atmosphere 1976, Table 1 |
| Air density at 100 km | 5.6040e-7 | 5.6040e-7 | kg/m^3 | 0.000 | U.S. Standard Atmosphere 1976, Table 1 |
| Trans-lunar coast, minimum energy, Earth gravity only (185 km to the Moon distance) | 4.9769 | 4.9775 | days | 0.014 | Hohmann half period pi sqrt(a^3/GM), Fact Sheets |
| Trans-lunar coast, fast Apollo-type path (apogee set 45 % beyond the Moon) | 66.27 | 72.99 | h | 9.205 | Apollo 11: TLI 002:50:13 to lunar orbit insertion 075:49:50 |

Notes
- **Low Earth orbit in round numbers:** 7.8 km/s and one lap in about 90 minutes; the Space Station (about
  400 km) needs 7.67 km/s and 92.4 minutes.
- **Earth rotation boost:** the game uses the mean radius (6371.0 km), the reference the equatorial radius:
  0.1 % apart. The pad starts with 464.6 m/s eastwards for free, which is why rockets launch east.
- **Rocket equation:** 283 s x 9.80665 m/s^2 x ln(4040 / 640) = 5113.5 m/s; the simulation burns the same tank
  step by step and arrives at 5113.6 m/s.
- **To the Moon in about three days:** the slowest possible path (minimum energy) takes 4.98 days. Apollo flew
  faster "free-return" paths: Apollo 11 coasted 73.0 h from trans-lunar injection to lunar orbit insertion. A
  comparable fast path in the game (apogee aimed 45 % beyond the Moon, an illustrative choice, flown with Earth +
  Moon gravity) reaches the Moon in 66.3 h. The 9 % gap is the choice of path, not the integrator: the two-body
  check above is within 0.02 %.

## Real

| What | How it is modelled |
|---|---|
| Gravity | Newtonian point masses, Earth and Moon, NASA Fact Sheet GM. Fixed 50 Hz step (RK4 while coasting, sub-stepped in time warp). |
| Earth | Real radius and rotation rate. The pad moves at 464.6 m/s eastwards. |
| Air | U.S. Standard Atmosphere 1976 up to 140 km: density (drag), pressure (engine thrust and Isp change with altitude), temperature (Mach number). |
| Engines | Thrust and Isp between sea-level and vacuum values by ambient pressure; mass flow = thrust / (Isp g0); throttle lag and spool-up. |
| Staging | Mass really leaves the vehicle; each stage follows the rocket equation (checked against the lab numbers in `flight.test.ts`). |
| Aerodynamics | Dynamic pressure q = 1/2 rho v^2, drag with a transonic rise, centre of pressure against centre of mass (stability), break-up above the Max-Q / q-alpha limits. |
| Heating | Sutton-Graves style stagnation heating with radiative cooling. |
| Orbits | Classical elements from the state vector; periapsis must stay above 140 km for a stable orbit. |
| Moon | Real mass, radius, distance and period; a transfer needs the right burn point (phase angle) and takes days. |
| Crew supplies | NASA BVAD rates: 5.785 kg per astronaut per day. |

## Simplified for playability (and why)

| Simplification | Why |
|---|---|
| Flight in one plane (2-D): no inclination, no plane changes. | A child can steer with one wheel; everything about staging, gravity turn and orbit energy stays true. |
| The Moon's orbit is a circle in the flight plane (real: eccentricity 0.0549, inclined 5.1 degrees). | No launch-window calendar and no plane change; the phase-angle window stays. |
| No Sun gravity, no oblate Earth (J2), no solar pressure. | Invisible within one play session (minutes to days). |
| The Earth picture is turned so that the pad is at Kennedy Space Center, but the planet spins about the flight plane's normal instead of its real pole. | Keeps the 2-D plane and still shows the real coast and oceans below. |
| Time warp (up to 50,000x far from Earth and the Moon). | A three-day coast in about two minutes. |
| Guidance holds the nose on the path above 45 km; the BOOST button always burns prograde. | Controls stay "wheel, lever, two buttons"; the burn itself is real thrust and real fuel. |
| Engines can be re-lit with BOOST after the coast even where a real engine of that type could not restart. | Lets every design finish its orbit; the fuel still has to be there. |
| Parts are rigid and reliable: no slosh, no bending, no engine failures (Hard mode adds loose parts and missing fuel hoses instead). | Failures should come from the player's design, not from dice. |
| Structural, thermal and drag constants are engineering-style game values. | Tuned so that Max-Q and re-entry matter for a small rocket; see NASA_DATA.md "not NASA data". |
| Part statistics are game balance values, not real hardware. | A 20-part toy rocket must be able to reach a real orbit. |
| Crew: supplies are counted per day with no recycling; power is a simple panel / battery budget. | One number a child can check: crew x days. |
