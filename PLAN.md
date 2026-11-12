# PLAN – "Carrington Night" pivot (story-driven survival / horror rocket game)

RocketSim (Three.js + TypeScript, Vite) becomes a story game: a solar storm far bigger than
1859's Carrington Event has killed the grid; the player wakes in a field at dusk, reaches a
dark NASA launch facility, restores power, scavenges parts, builds a rocket with a crane and
flies it from a cockpit to the Moon to transmit a restart signal. **Sandbox** keeps the old
free-build hangar (all parts, full power, no story).

Rules for every phase: the game stays runnable, `npm run build` + `npm test` pass, one commit
per phase, `PROGRESS.md` updated so another session can continue.

## Architecture decisions

| Topic | Decision |
|---|---|
| Modes | `GameState.difficulty` stays `'sandbox' \| 'normal' \| 'hard'`; normal/hard = Story. Story data lives in `GameState.story` (act, flags, power, notes, timer, found parts). Two save slots: sandbox (`rocketsim.save.v1`) and story (`rocketsim.story.v1`). |
| Story tunables | `CONFIG.story` (timer, fuel, damage odds, surge rates, malfunctions per difficulty), `CONFIG.power`, `CONFIG.player.feel` (bob / tilt / stamina / footsteps). |
| Scenes | The facility = the existing hangar scene (`RenderSystem.scene`), extended with side rooms. The field (Act 0) is a **separate `THREE.Scene`** drawn with the same camera via `RenderSystem.setView`. The flight keeps its own scene. |
| Walking | `PlayerController` talks to a small `WalkWorld` interface (`groundAt`, `constrain`, `liftDy`, `surfaceAt`, `onMetalLift`), implemented by the hangar `World` and the `FieldWorld`. Facility collision = union of walkable rectangles (hangar, rooms, doorways) + box colliders. |
| Darkness | Story lighting preset: very dim hemisphere, key light only when the VAB-lights circuit is powered, emissive emergency strips + bloom, a few non-shadow point lights. The flashlight is a shadow-casting `SpotLight` that follows the camera (the only shadow caster in the dark). Dense dark fog. |
| Story text | Radio = subtitle queue with generated static + beeps (`story/radio.ts`). Notes = DOM reader overlay; texts in `story/notes.ts`. |
| Power | Pure TS model `story/power.ts` (generator, fuel, battery, circuits, breakers, surges) – unit tested. Physical breaker panel + generator + status board in the world. |
| Scavenging | Story parts are spawned as loose parts at fixed spots in the rooms (`story/scavenge.ts` table). `ItemState.damage` (0..1) + kind (`leak` / `thrust`). Workbench repairs. Heavy parts (tanks, engines, boosters) cannot be carried: cart on rails to the VAB delivery pads, then the crane. |
| Crane | Reuse the hangar `Crane` (bridge + trolley + hook), player-driven velocities, pendulum swing of the load, grab/release; the existing snapping finds the node nearest the hanging part and shows the ghost. Booth with a hook-camera monitor (low-res render target, ~15 fps). |
| Cockpit | New crew capsule part + cockpit modules (story items, not rocket parts). In flight the player sits in a cabin mesh at the onboard camera; trapezoid windows look at the real flight scene. Monitors are canvas textures / one low-res render target. No autopilot in Story (debug only). |
| Moon | Added to `FlightSim` (circular orbit in the equatorial plane, real mass / distance), Earth + Moon gravity in the fixed-step integrator, larger warp levels in coast. |

## Reused / changed / new / cut

**Reused as-is**: part catalog + meshes, rocket tree, snapping + ghost, stats + launch check,
flight physics, atmosphere / orbit / analysis, Earth shader, plumes, particles, debrief,
held-part spring, loose physics, elevator, audio engine core, logarithmic depth, F3 overlay.

**Changed**: main menu (Story / Sandbox / Settings / Controls), save (two slots + story
state), player controller (distance-driven bob, tilt, stamina, footsteps, seated state),
hangar (doorways to side rooms, story darkness, power-dependent lights), parts terminal
(Shop in Sandbox, Salvage Log in Story), wall stats board (flickers on emergency power,
advisor speaks as Dr. Ruiz), flight presentation (cockpit, manual flight, malfunctions),
Earth look (muted, dark night side, fire glows, auroras), debrief (story endings + retry).

**New**: field scene (Act 0), flashlight + battery, radio + subtitles, notes, keycard gate,
facility rooms, power system, storm timer, scavenging + damage + workbench, cart rails,
crane control booth + hook camera, cockpit modules + workstation, cockpit interior +
checklist, in-flight malfunctions, acts 1-2 (+3 stretch), Moon physics, endings.

**Cut / hidden in Story**: credits, shop purchases, selling, crate delivery from the
terminal (kept in Sandbox), the autopilot (debug only), chase camera / floating flight HUD
(Sandbox flights keep them).

## Phases (in order)

1. **Structure** – menu (Story Normal/Hard, Sandbox, Settings, Controls), story state +
   save slot, difficulty config, credits/shop hidden in Story, Salvage Log stub, radio +
   subtitle system, storm timer (pauses in menus).
1.5 **Movement feel** – distance-driven bob with shaped sine, strafe roll, pitch dip,
   sprint lean, smoothed FOV, stamina + bottom line UI, surface footsteps + breathing,
   seated / lift rules, held part follows bob damped, Settings "Head bob intensity".
2. **Act 0: the field** – separate scene, aurora sky shader, fog, dead car, power lines with
   sparks, road + abandoned cars, satellite fragment + note, facility lights in the distance,
   flashlight / radio / keycard pickups, battery pickups, keycard gate + fade.
3. **Facility, power, scavenging** – rooms (Warehouse, Propulsion Lab, Storage Bunker, Power
   Room), darkness + flashlight, generator / fuel cans / battery bank / breaker panel,
   overload trip, storm surges, power status board, scavenged + damaged parts, workbench
   repair, cart rails, Salvage Log, notes, storm timer warnings + bad ending.
4. **Crane** – booth + seat, crane control with swing, grab/release, ghost + snap from the
   hanging load, hook camera monitor, crane power use, small parts still by hand, advisor
   as Dr. Ruiz, act requirements checklist.
5. **Cockpit + flight** – capsule part, cockpit modules + workstation, cabin interior with
   windows, switches / wheel / throttle / guarded stage, checklist with consequences,
   monitors, manual flight, malfunctions, COAST warp switch, dark-Earth look.
6. **Acts + endings** – Act 1 orbit, Act 2 TLI with Moon physics + Van Allen radiation timer,
   (Act 3 landing stretch), good ending (city lights return), bad endings + retry from
   checkpoint, epilogue facts.

Verification at the end: build + tests (incl. Earth-Moon test), debug autopilot checks of two
scavenge-only designs, Playwright screenshots of the listed scenes, frame times in F3.
