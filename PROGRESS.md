# RocketSim / LAST LIGHT – progress

## STORY PIVOT ("Last Light") – status (read this first)

The game is being pivoted into a story-driven survival / horror rocket game. The full plan
(phases, reused / changed / new / cut) is in **PLAN.md**. Work happens on the branch
`milestone-2a-flight`, one commit per phase. Sandbox mode = the old free-build hangar.

| Phase | Status |
|---|---|
| 1 Structure: menu, modes, story state, save slots, radio, storm timer | DONE |
| 1.5 Movement feel: bob, tilt, stamina, footsteps | DONE |
| 2 Act 0: the field | DONE |
| 3 Facility, power, scavenging | DONE |
| 4 Crane building | DONE |
| 5 Cockpit + first-person flight | DONE (core) |
| 6 Acts + endings | next |

### Session "perf / collision / mission lab" – checklist
- [x] Phase 1 – lag: rig was already a fixed pool; real causes were the flashlight moving between scenes (light count change -> every shader recompiled; now a dark stand-in stays behind, `Flashlight.reserve`), never-compiled hidden zones (now `compileAsync` of main + field scene behind a LOADING screen, `Game.warmup`) and per-frame shadow passes (hall directional + rig keys now refresh every 6-10 frames, skipped while the hall key is dark). Wall pop-in fixed: room / wing shells live outside the culled zone groups (always drawn and shadowing), merged by material (`world/merge.ts mergeStatic`); hallway kit pieces are one wing-wide instancer.
  Draw calls (`scripts/scenes/perf.mjs`, incl. shadow passes) before -> after: VAB floor 501 -> 131, lobby 470 -> 103, hallway 536 -> 141, lab 621 -> 211, control room 755 -> 784 on a shadow-refresh frame (1 in 10). Shader programs compiled while walking between rooms: 5 -> 1.
- [x] Phase 2 – collision: capsule radius 0.42 -> 0.3 m (`CONFIG.player.radius`, field too), `stepUp` 0.3 m (low solids are stood on via `World.groundAt`, not walked around), hinged wing doors 1.1 -> 1.2 m clear; after resolving, a capsule still inside a collider is moved to the nearest free spot along the shortest axis (`World.constrain`). Wing doors save / restore as `wdoor:<id>` flags (`scripts/scenes/doors.mjs` OK).
  Layout lint `Q='debug&nomerge' GPU=1 node scripts/shot.mjs scripts/scenes/lint.mjs` (prop AABB overlaps > 5 cm, collider overlaps, floating props via down-rays): run 1 -> 1 floating (lab gantry posts 20 cm inside the beam corners, moved), run 2 -> 0 / 0. Wing route + entrance walks pass with the new capsule.

- [x] Phase 3 – Mission Lab: Sandbox now loads ONLY `lab/missionLab.ts` (own scene, no field / story rooms / story scripts): hologram build table, 7 part bins (E -> part list, unlimited), review wall screen, launch console (straight to flight), 14 m window into the 64 m wide assembly hall with the full-size rocket on the mount. The 1:20 table model uses the normal `findSnap` rules (ray origin moved to 8 model-m before the rocket so the 22 m reach works at scale), the hall rocket mirrors the tree, stats are real scale. Main menu = Story / Mission Lab (Sandbox) / Settings (Controls moved under Settings).
  Budget (`GPU=1 node scripts/shot.mjs scripts/scenes/lab.mjs`, 3-part rocket): 89 draw calls incl. shadows, 3 lights (hemi, 1 static-shadow key refreshed only on rebuild, table glow), emissive ceiling / hall strips; shot L1. Test builds capsule + tank + engine through aim-and-click and launches.

**Known issues (this session)**
- One shader program still compiles on the first room change (an unnamed standard material, probably a runtime-added pickup / viewmodel); room shells now always draw (+~40 calls) in exchange for no pop-in.
- Shadow maps of the hall key and the rig keys refresh every 6-10 frames: a swinging door's shadow steps at ~5 Hz; the crane forces every frame. Control room on a refresh frame still peaks at ~785 calls.
- Layout lint sees kit props one by one but GeoBatch-merged furniture only per material, so overlaps inside one batch are not checked; wall-mounted things are excluded by a 0.3 m wall rule.
- Step-up (0.3 m) uses box colliders only; round obstacles (loose parts) are still walked around.
- Mission Lab: no part rotation / flip UI beyond the wheel for radial parts, no undo, no staging editor, picking a part closes the list (re-open the bin for the next type); placing more copies of the held part works with repeated clicks. The old sandbox hangar code (terminal, shop, economy, crane) still loads with the main scene though Sandbox never shows it. Not checked in VR / on Quest. The lab was verified by the scripted build + one frame, not played by hand.
- Flight return in Sandbox goes back to the lab spawn; pause menu still says "Return to hangar".


### Session "playtest fixes" – checklist
Previous "overhaul" phases: nothing of it is in the repo or in this file (no viewmodels, no 4-slot
inventory, no CameraRig) - treated as NOT done and rebuilt here where this session needs it.
- [x] Phase 1 – lighting. three r187 = physical units. Why it leaked: walls were single planes (never in a shadow map),
  room lights were unshadowed point lights and ONE hemisphere light brightened every room at once. Now: `world/slab.ts`
  thick wall boxes everywhere (VAB walls cast up to 14 m), `facility/zones.ts` = every room is a zone with ambient, tint and
  practical lights, `world/lightRig.ts` = fixed pool (2 shadowed key spots + 6 floor-aimed accents) given only to the player's
  zone and zones behind an open doorway; ambient follows the player's zone. `story/flashlight.ts`: 1200 cd, 25 deg, decay 2,
  shadow 0.1-35 m, near-field dimming (`FLASH.eMax`), warm bounce light from an analytic beam probe (`World.beam`, `FieldWorld.beam`).
  Field albedos raised (asphalt mid-dark grey), fill lowered. New hero car `kit/car.ts` (hollow shell, full interior).
  Verified: `GPU=1 node scripts/shot.mjs scripts/scenes/lighting.mjs` -> L1 dark lab, L2 lit lab behind a wall, L3 car interior, L4 lab powered.
- [x] Phase 2 – movement. All bob / sway / roll / tilt / pitch-dip / turn-lean code deleted from `player/controller.ts`;
  `player/cameraRig.ts` is the only writer of the camera transform (roll asserted 0 in `?debug`). Walk 3.2, sprint 5.5 m/s,
  0.35 s to speed, 0.25 s to stop, slower reversals (`CONFIG.player.accelTime / decelTime / turnFactor`, `CONFIG.player.rig`).
  Footsteps are fired by the rig at the foot contact. Measured (`scripts/scenes/feel.mjs`, rig recorder, 4 s each):
  walk 0.0113 m peak-to-peak, sprint 0.0228 m, max |roll| 0, stop 0.25 s. New: `player/inventory.ts` (4 slots, 1-4 / wheel,
  E pick up, Q drop), `player/viewmodel.ts` (overlay pass in `core/renderer.ts`, spring sway), `ui/inventoryHud.ts`
  (icon + 4 dots, fades after 2 s), `kit/items.ts` (flashlight, radio, keycard, fuel can models). Cans / modules now go
  into slots instead of "hands".
- [x] Phase 3 – hero models (no `public/assets/models` exist, so all procedural). `kit/benches.ts` repair workbench (worn
  wood top, pegboard shadow board with tools, vise, clamp lamp = real light on the Workbench circuit, power strip, stains),
  `kit/cockpitKit.ts` eight detailed modules + capsule mock-up workstation with labelled sockets and a checklist screen,
  install animation in `facilityStory.ts` (slide / rotate in, clunk, four ratchet bolts, label turns green, "n/4 REQUIRED"),
  `kit/car.ts` sedan (phase 1), `kit/items.ts` keycard (white, orange stripe, photo, red lanyard, glint when the beam hits).
  Moved: workbench -> west wall z=2 with a clear pad, workstation -> east wall (27.6, 12.4), pipe rack off the bunker rail,
  crate stacks off the pads. `scripts/scenes/heroes.mjs` shoots them and prints collider overlaps (only the crane booth's own chain).
- [x] Phase 4 – story. `docs/STORY.md` = bible (player = off-duty launch engineer, the keycard is their badge; Dr. Ruiz is at
  remote Tracking Station 9 and only knows telemetry once power is back). `story/script.ts`: every line rewritten (<= 15 words,
  1-2 lines per call, reacts to sensors; the "across the river" lines are gone), `META` per call (priority, ttl, location).
  `story/radio.ts`: priority queue, a line always finishes, Ruiz at most every 22 s except events, stale / wrong-place calls
  are dropped (`radio.dropped` lists them). Exposition moved into notes (`directive`, `partsMap`, `cockpitKit`).
  Opening = `field/opening.ts`: heartbeat + ringing + eyelid blink in the car, smoke then fire, hold-E door shoves x3 with camera
  kicks, pole falls across the road, first contact from the car radio, badge in the glovebox, transformer flash, satellite
  impact, lights out section by section, dead reader + hand crank at the gate. All gated by flags (continue works).
  Test: `GPU=1 node scripts/shot.mjs scripts/scenes/opening.mjs` plays every beat and prints the flags.
- [x] Phase 5 – facility. `facility/wing.ts`: vestibule -> lobby (reception, emblem posters, dead screens) -> corridor A ->
  locker room -> offices (whiteboard launch plan) -> server room (blinking racks) -> break room -> service hallway (branches:
  maintenance corridor to the Power Room, side door of the Lab) -> stairwell -> control room with a 10 m window over the VAB
  (reveal: aurora flare + stinger + one thought line, once) -> steel stair down to the VAB floor. West: personnel door, link
  corridor and stubs to the Warehouse and Bunker. Every space is a zone with thick walls and its own lights; hinged doors are
  culling / light portals and swing shut behind you; hallways are dressed with instanced kit modules. Wayfinding: yellow floor
  line to the control room, blue to power, white to the lab / west rooms, signs over every door. Outside: checkpoint barriers
  and the staff entrance in the field scene at matching coordinates, so entering is a seamless hand-over (no fade, no teleport).
  Tests: `scripts/scenes/entrance.mjs` (gate -> vestibule on foot), `scripts/scenes/wing.mjs` (walks vestibule -> VAB floor
  through every door; ROUTE OK) + shots W1 lobby, W2 hallway, W3 reveal.

**State of the previous overhaul.** Its phases were never in this repo (no commits, no code). This session built the parts it
needed: CameraRig, viewmodels, 4-slot inventory (phase 2), hero models (phase 3). Anything else that overhaul planned and that
is not listed above is still NOT done.

**Known issues (this session)**
- The control-room reveal is moody, not spectacular: only the lower hall catches the aurora flare; the upper hall and roof stay
  black. A second light through the clerestory windows (a 3rd shadow slot) would sell it better.
- Wing zones are not saved as such: a save made inside the wing reloads at the right pose, but doors load closed.
- The light rig has 2 shadowed key slots; in a big open space with several lit rooms visible, far rooms lose their key light
  (by design, nearest first). The VAB itself has no rig key light (it uses the directional key).
- Flashlight eye adaptation (`FLASH.eMax`) is a compromise: very close surfaces are still hot, far ones fine. Tune by feel.
- Hallway emergency pools use narrow cones; a spot whose cone crosses a doorway can still light the floor just past it.
- The car interior screenshot (L3) is taken from the debug seat; the airbags are deliberately large and bright under the beam.
- The opening was verified by the scripted run (`scenes/opening.mjs`) and key frames, not played by hand with a mouse.
  The radio line "walk1" can be dropped as stale if the player sprints off (by design of the queue).
- Cockpit module viewmodel scale is fit-to-0.3 m; the seat looks toy-like in the hand.
- `scripts/check.mjs`, `flight-check.mjs` and the sandbox screenshot suite were not re-run this session (sandbox walk speed
  and camera feel changed with the new controller).
- Bundle is now ~1.4 MB in one chunk.

### Session "kit / launch / cockpit" – checklist
- [x] Part 1 – one model kit: style guide, material library, trim sheet, kit models, `?gallery`
- [x] Part 2 – launch sequence: rollout cutscene, boarding, countdown, ignition, ascent, plume
- [x] Part 3 – cockpit: camera feeds fixed, rebuilt capsule interior, three displays, screen shader

**Part 1 (done).** `docs/STYLE.md` = the rules. `src/world/materials.ts` = THE material library
(`LIB()`, ~15 base materials + grime / trim variants, one trim-sheet canvas, `conformModel()` for
future .glb files); `worldMaterial()` and the part `materials()` are now aliases into it, so the
hangar, facility, field, pad and rocket parts share one palette. `box()` in `parts/geo.ts` bevels
every box (>= 15 cm) everywhere. `src/kit/`: `kit.ts` (Kit builder, `trimBox`), `props.ts` (24
facility + 7 field models), `gallery.ts` (`/?gallery`; shot: `Q=gallery GPU=1 node scripts/shot.mjs
scripts/scenes/gallery.mjs`). `flight/padSite.ts` rebuilt with the kit: fixed tower north of the
rocket (elevator, levels), crew arm, umbilicals, clamps, deluge, trench now runs EAST, VAB with doors.
In game so far: pad site, field cars. Not yet placed in rooms: the other kit props (they are in the
gallery; existing rooms got the palette + bevels only). No `public/assets` textures / .glb exist yet.

**Part 2 (done).** Story flights launch at NIGHT (`setSunNight`, `FlightScene.setNight`): aurora dome
added over the Earth shader, 2 floodlight spots, fires on the dark land. `FlightMode` states are now
`rollout -> boarding (story) -> countdown -> flying`. Rollout = 3 shots in the flight scene (VAB doors +
low at the tracks, wide with the tower, push-in; Space skips; also used in Sandbox, the old hangar
shot is gone). `flight/boarding.ts` = first-person walk: tower elevator (E), crew access arm, hatch (E),
fade + thud, then the cockpit checklist. `padSequence()` drives access arm (T-10..T-6), deluge spray
(T-5), clamps + umbilicals at T-0. Plume = 3 shells (core / body / glow), the shared pad light takes the
fuel colour and tints nearby smoke (`ParticleSystem.glow*`), gone above 2 km. Story pre-launch now
advances pad particles (vents, ignition smoke were frozen before). Debug: `__game.launch(true)` skips
rollout + walk, `flightBoard()`, `flightShot([x,y,z],[tx,ty,tz],fov)`, `flight().boarding.debug('lift'|'hatch')`.
Shot: `GPU=1 node scripts/shot.mjs scripts/scenes/launch.mjs`. Flight physics untouched.

**Part 3 (done).** Why the monitor was dead / dark: the feed camera was placed with `len * 0.5`
(layout y is not centred), the target was tagged sRGB although three renders linear into targets, the
Earth / sky shader was only set up for the main camera, and story pre-launch never advanced particles.
Now `flight/feeds.ts` (`CameraFeeds`): TAIL, ENGINE, INTERSTAGE, PAD, FORWARD at real mount points,
512 px half-float targets, ~14 fps round-robin over the visible feeds only, rendered before the main
render through `FlightScene.renderFeed()` (re-points the Earth shader per camera); label + mission
clock overlay, NO SIGNAL for the pad camera far away. Cabin = layer 1, feed cameras see layer 0 only.
Dev: F9 (in `?debug`) or `__game.feedFull(i|null)` shows a feed full screen.
`flight/screens.ts` = display shader (scanlines, chromatic aberration, noise, glass, surge glitches;
a surge now tears the picture for ~1 s before the breaker trips). `cockpit.ts` cabin rebuilt with the
kit: wide 3-pane window, dashboard with CAMERAS (buttons below it, V cycles incl. quad view), FLIGHT
and MISSION MAP (ascent profile + phase bar; whole-Earth / lunar pages later), switch console with
backlit labels and 3D levers / buttons / stage guard on small springs, LED strips, seat edges.
Shot: `GPU=1 node scripts/shot.mjs scripts/scenes/cockpit-feeds.mjs`.

**Known issues / left after this session**
- Changed after the last screenshot and NOT looked at again: dashboard moved back so it no longer
  covers the top of the displays, dimmer cabin (`cabinWhite` / `cabinGray`), smoke lighting at night.
  FLIGHT / MISSION MAP page layouts have only been seen half-hidden. Check all three shots first.
- Kit props (lockers, desks, consoles, generator...) exist in the gallery but are not placed in the
  facility rooms yet; fence / gate / guard booth / poles in the field are still the old meshes
  (they did get the palette and bevels). No downloaded textures / .glb in the repo (`conformModel` unused).
- Rollout: a rocket taller than ~38 m clips the VAB door header; the crawler drives through the pad
  pedestals; the walk has no collision with the tower legs. Boarding and rollout were checked by state
  log + one frame only, not played by hand. `flight-check.mjs` / `flight-shots.mjs` were not re-run
  (rollout timing and the Sandbox rollout shots changed; flight physics did not).
- Cabin walls are lit through the hull by the pad floodlights (no spot shadows) - compensated with
  darker cabin materials. The aurora dome shows faint banding near the horizon.
- Story launch is now at night: scripted "coast to the night side" shots in `scenes/cockpit.mjs` start
  in darkness. The story retry now goes back into the cockpit (was an external-camera flight).

### Phase 1 (done)
- Main menu: **Story** (Continue / New Normal / New Hard) and **Sandbox** (Continue / New),
  Settings (+ Head bob intensity), Controls. Title "LAST LIGHT".
- Two save slots (`core/save.ts`): `rocketsim.save.v1` (sandbox) and `rocketsim.story.v1`.
  Old Normal/Hard saves load as sandbox.
- `GameState.story` (`core/state.ts` `StoryState`): act, location, flags, flashlight battery,
  batteries, notes, taken pickups, storm timer, cockpit modules, power save, pose.
- `CONFIG.story`: storm timer 40 / 30 min, warnings, generator fuel, fuel cans, damage
  chance, surge interval, malfunction rate, flashlight life (all per difficulty).
- No money in Story: credits hidden, the parts terminal opens a read-only **Salvage Log**
  (condition + stats), the wall board shows salvage instead of cost.
- `story/radio.ts` subtitle queue with generated squelch + static (`core/storyAudio.ts`:
  wind, buzz, radio, breathing, generator, crane motor, alarm, breaker pop, groans, sparks,
  footsteps per surface, stingers...). `story/script.ts` = every radio line by key,
  `story/notes.ts` = science notes, `story/storyDirector.ts` = timer, warnings, calls,
  notes, endings. `ui/storyUI.ts` + `ui/story.css` = timer, objective, stamina line, note
  reader, fade, ending screen.
- Storm timer runs only while playing (pauses in menus); warnings at 20/10/5/2/1 min with
  alarms; at zero -> "THE SECOND WAVE" bad ending (retry / menu).
- Interim (until phase 2): a new story starts in the hangar with the radio already found.
- Dev screenshots: `GPU=1 node scripts/shot.mjs scripts/scenes/<scene>.mjs`.

---


First-person rocket-building game (Three.js + TypeScript, Vite). Milestone 1 = hangar,
shop, delivery, hands-on assembly, live rocket stats. Milestone 2A = launch and flight
(see the section below). This file tracks what works, what is broken and what is next.

## How to verify
- `npm run build` – type-check + production build
- `npm test` – unit tests (sim / stats, physics, elevator motion)
- `node scripts/check.mjs` – browser behaviour checks via the debug API (needs a build)
- `node scripts/screenshots.mjs [filter]` – visual smoke test into `screenshots/`
- In game: `?debug` URL flag exposes `window.__game`; **F3** shows FPS + the part audit
  (parts in state vs. parts in the scene; turns red on any mismatch).

## Done
- [x] Milestone 1 foundation (sim, catalog, hangar, player, parts, shop, assembly, UI) – commit 66101f0
- [x] Visual tuning left uncommitted by the previous session – committed as-is
- [x] **Fix 1 – selling left a phantom part.** `economy.sell` deleted the item from the
  state but nothing removed the mesh. Now:
  - `src/building/partLifecycle.ts` is the single owner of every part transition
    (install / buy / deliver / sell / pick up / drop / attach / detach / debug spawn).
    The shop, assembly, delivery and debug API all go through it.
  - `Delivery` is visual only and cancellable (selling a part mid-crate works).
  - Tweens return cancel handles; `PartViews.setAnim` tracks the animation driving each
    part so a new transition cancels a stale one.
  - Sell effect (`sellFx.ts`): blueprint-blue hologram wireframe wrap, slight shrink,
    upward dissolve front + particles (~0.6 s), Web Audio whoosh. Effects of parts sold
    while the shop is open play when the shop closes. All effect GPU resources are
    disposed (part geometry/materials are shared per part type and intentionally kept).
  - `audit()` cross-checks state, registry and scene graph; shown in the F3 overlay and
    run every second in `?debug` runs (logs `[part audit]` errors).

- [x] **Fix 2 – held part feel and placement control.**
  - Held part: fixed camera-space spot (bounding-box centred; bigger parts further
    away and further right so the crosshair stays clear), exact critically damped
    spring (no overshoot at any frame rate), heavier parts lag more, tiny lean only.
  - Pulled closer when a wall / the rocket / a crate is in the way; low surfaces
    (mount, lift deck) lift it instead; never inside the camera.
  - Side parts (fins, RCS...) are carried pointing away from the player.
  - Snapping: when the crosshair hits the rocket, the node nearest the HIT POINT
    wins (ray distance only when looking past the rocket). Hysteresis: the current
    node gets a head start and a wider radius; radial angle/height steps are sticky.
    Parts that can stack or side-mount stack only when aimed near the node.
  - Ghost: blueprint blue when valid, red at the would-be spot with the reason when not.
  - Scroll = 15 deg radial steps with a soft tick; Shift+scroll = 3 deg fine steps.
  - E drops the part with its momentum: `loosePhysics.ts` (gravity, damped bounce,
    friction, stands upright again) colliding with floor, mount, props, tower, lift
    deck + rails, the rocket and other loose parts (cylinders / boxes; parts stack).
  - Attach anim 0.25 s with small overshoot, clunk + small shake at the overshoot
    peak; detach: latch "release" sound, small shake and a scale pop. Everything that
    hung on a detached part now falls off physically instead of teleporting.

- [x] **Fix 3 – elevator controls.** UP / DOWN hologram buttons on a dark console.
  Crosshair on a button: outline strokes glow white and the label under the crosshair
  says what a click does ("Click — Move up", "Click — Stop", "Click — Reverse, move
  down"). Left click toggles continuous travel; the other button reverses. Motion is
  `liftMotion.ts` (unit tested): velocity on a critically damped spring with capped
  acceleration = ease in/out, smooth braking into the end stops. Active button is
  green and pulses. Clicking a control takes priority over attaching a held part
  (works while holding). Hologram height marker: tick gauge on the tower, a level
  line from the tower to the rocket axis at deck height and a live "12.4 m" readout.
  Motor hum (pitch follows speed) and a soft brake clunk on stopping.

- [x] **Fix 4 – lift platform collision.**
  - Player is carried by the deck's exact height change each frame (world updates
    before the player), so riding has zero lag / jitter at any speed (checked: 0.0 m
    error over full-speed runs up and down).
  - Loose parts resting on the deck (or on a part on the deck) are carried the same
    way; the held part moves with the deck too. Root cause of parts falling through:
    the held part lagged ~0.7 m behind a moving lift, so a dropped part started below
    the deck surface; parts sunk up to 0.45 m into a surface are now pushed up onto it.
  - Guardrails (back, tower side, front + gate that closes while raised, console)
    are colliders for parts and the player; the rocket side is open with a 15 cm toe
    board that stops parts sliding off (the player steps over it when parked). While
    raised, the player is kept on the deck (cannot walk off the open edge).
  - The deck slab pushes aside parts it comes down onto; the player cannot walk into
    the underside of a raised deck.

- [x] **Fix 5 – audit + small fixes.**
  - Controls hint and the Controls menu still described "hold E" for the lift and
    lacked drop / wheel / Shift+wheel - updated.
  - Save/Continue with the lift raised: the lift loads parked (the player spawns on
    the floor and there is no call button at the base, so a raised lift would be
    unreachable) and parts that were on its deck come down with it instead of being
    left floating / dropped. A part held while saving is stored where it is (was:
    2 m in front of the player at floor level, even when standing on the lift).
  - A detach "pop" cancelled by a quick re-attach could leave the part scaled 5 %.
  - Removed dead `elevator.accel` config and a redundant ternary in the wall display.
  - Crosshair raycast used last frame's matrices (parts / lift moved since the last
    render could be missed - visible in stepped runs, a 1-frame aim lag in play).
  - Blue ghosts / node markers were additive and vanished against white tanks; they
    now use a tinted-glass mode (normal blending, minimum opacity).
  - `scripts/check.mjs` (browser behaviour checks) and `scripts/shot.mjs` (ad-hoc
    scenario screenshots); `__game.step()` / `timeScale()` make runs deterministic.
  - `scripts/screenshots.mjs` now also captures 13 (sell mid-dissolve), 14a/14b (lift
    console hover / moving) and 15 (part on the raised lift).

## Milestone 2A – launch and flight (DONE, branch `milestone-2a-flight`)

Work is on the branch `milestone-2a-flight` (branched from `master`, not merged).

### How to verify
- `npm run build`, `npm test` (61 tests: 21 flight physics, 4 launch check + the old ones)
- `node scripts/flight-check.mjs` – 34 behaviour checks of a whole flight through the
  player's input actions (`SOFT=1` for software GL). Needs a build.
- `GPU=1 node scripts/flight-shots.mjs` – flies the sample rocket to orbit on the debug
  autopilot and saves `screenshots/20..41-*.png` (console, rollout, countdown, lift-off,
  Mach 1 vapor cone, Max-Q, staging, curvature, orbit, map, debriefs). Without `GPU=1`
  it uses software GL (very slow).
- `node scripts/flight-perf.mjs [low|medium|high]` – frame times on the real GPU.
- `npx vitest run --config scripts/probe.config.ts --disable-console-intercept` – flight
  logs of sample rockets (balance probe).
- Debug API (`?debug`): `__game.sample('orbital'|'small'|'heavy')`, `launch(skipRollout)`,
  `flightLiftoff()`, `flightAutopilot(true)`, `flightCam(mode, yaw, pitch, dist)`,
  `flightWarp(n)`, `flightMap(on)`, `flightOrbit(alt)`, `flightState()`, `flightEnd()`,
  `flightExit()`. In a debug run **P** toggles the autopilot.

### What was built
- [x] **A. Flight physics** – `src/sim/flight/` (pure TS): `atmosphere.ts` (USSA 1976),
  `orbit.ts` (elements, predicted path), `vehicle.ts` (parts, fuel pools per stage,
  staging, mass / aero properties from the rocket tree), `flightSim.ts` (50 Hz fixed
  step, RK4 gravity, thrust, drag + body lift, rotation with gimbal / fins / RCS /
  flight-computer thrusters, staging + debris bodies, failures, heating, events,
  telemetry, coasting time warp), `autopilot.ts` (debug gravity turn), `analysis.ts`
  (debrief text from telemetry), `../launchCheck.ts` (what blocks a launch).
  **No part rebalance was needed**: the sample rocket reaches a ~170 x 190 km orbit
  using 8.9 km/s; a thumper + 2x spark rocket (tier 1 parts only) also makes orbit.
- [x] **B. Launch flow** – LAUNCH console hologram in the hangar (`world/launchConsole.ts`;
  red = blocking, yellow = allowed warnings), sliding hangar doors (28 m gap while
  building, fully open for the rollout), rollout cinematic (hangar shot, crawlerway
  time-lapse, arrival; Space skips), T-10 countdown with callouts, ignition at T-3,
  swing arms retract, release at T-0. TWR < 1: the rocket sits on the pad roaring,
  the advisor explains and offers to end the flight.
- [x] **C. Flight visuals** – `src/flight/`: `frame.ts` (floating origin: rocket-centred
  local frame, all conversions in doubles), `earth.ts` (analytic real-size Earth + ray
  marched atmosphere in one shader, exact from 2 m to orbit; surface and clouds baked
  on the GPU into cube maps; blue sky -> black, stars, thin blue rim, curvature, night
  side with city lights), `padSite.ts` (pad, flame trench, mobile platform + tower,
  crawler, masts, tanks, hangar), `plume.ts` (per-fuel plumes that widen with falling
  pressure, shock diamonds, vapor cone), `particles.ts` (smoke trail, pad steam, tank
  vents, separation puffs, re-entry glow, explosions), `flightScene.ts`, `cameras.ts`
  (chase / onboard / ground tracking, shake from thrust and dynamic pressure).
  The renderer now uses a **logarithmic depth buffer**; hand-written shaders are
  patched with `core/logdepth.ts`.
- [x] **D. Controls + HUD** – `flightMode.ts` (state machine and controls),
  `flightHud.ts` (throttle, altitude, speed, fuel per stage, stress, heat, attitude
  dial with prograde marker and guidance arc, orbit diagram, clock), `callouts.ts`
  (mission-control callouts + 15 first-time learning cards with NASA examples; setting
  "Learning cards in flight"), pause menu for flight (restart / end / return to hangar).
- [x] **E. Map, sound, debrief** – `mapView.ts` (M: Earth, edge of the atmosphere,
  predicted path, apoapsis / periapsis, dropped stages; works with time warp), flight
  sounds in `core/audio.ts` (roar that thins out with the air, crackle near the pad,
  cabin rumble, wind, separation bang, creaks, warning tones), `debriefUI.ts` (result,
  altitude + speed graphs with event markers, key numbers, what / why / next time).
- [x] **F. Verification** – all of the above scripts pass; screenshots reviewed and
  tuned. Frame time in flight on an Intel UHD iGPU at 1280x720, medium quality:
  7-12 ms (82-143 FPS unthrottled), the same range as the hangar. The measurement
  varies a lot with machine load, so re-measure before drawing conclusions.

### Controls (flight)
Shift / Ctrl throttle (smooth), Z full, X cut, A / D tilt west / east, Space stage
(1.3 s lock against double presses; also skips the rollout), T prograde hold (Advanced
computer), M map, C camera, mouse + wheel orbit / zoom the chase camera, [ ] time warp,
Enter end flight (when offered: in orbit, out of fuel, no lift-off), Esc pause menu.

### Design notes for whoever continues
- The sim integrates in an inertial 2D frame around Earth's centre (x, y in the
  equatorial plane) and exposes polar values. Pad on the equator; east = +angle.
- Rendering uses a rocket-centred local frame: X = east, Y = up, Z = south.
- The hangar rocket is never modified by a flight: the flight works on a copy of the
  tree, so "Back to hangar" simply shows the rocket again. Flights are free in every
  difficulty for now.
- `FlightMode` is created on the first launch (it bakes the Earth textures).
- Tunables: `CONFIG.flight` (limits, heat, drag, wind, warp levels, gimbal, torques).
  Max-Q limit is 95 kPa, q x angle limit 9 kPa*rad, skin limit 1250 K.
- A liquid engine that cannot restart dies when the throttle reaches 0 (X); Ctrl stops
  at 10 % while such an engine burns.

### Known issues / not done in 2A
- **Dropped stages keep no thrust**: a booster released while still burning goes dark.
- **No separate interstage ring**: the separator leaves with the lower stage.
- **Predicted path ignores air drag** (pure two-body conic), like the HUD orbit diagram.
- **Winds / asymmetric thrust**: only a fixed jet-stream bump; losing one of two
  boosters early does not yaw the rocket (the sim is 2D in the pitch plane).
- **RCS propellant is unlimited**; the flight computer has small built-in thrusters so
  a rocket without RCS can still turn in space.
- **Landing** is only "touch down slower than 6 m/s"; no legs, parachutes or heat shield.
- **Ground near the pad is flat-shaded** by the Earth shader (no terrain mesh, no
  shadows on it outside the concrete apron); clouds are a thin shell, not volumes.
- **The rollout's hangar shot** slides the mount itself; there is no crawler indoors.
- Headless Chrome paces frames oddly with vsync on, so `__game.fps()` in the screenshot
  script under-reports; use `flight-perf.mjs`.
- Bundle is now one ~1.07 MB chunk.

### What milestone 2B (missions + campaign) needs
- A mission definition (goal: altitude / orbit / payload in orbit, budget, allowed
  tiers, reward) and a check of the goal against `FlightSim` (`stats`, `orbit`,
  `inOrbit`, payload still attached) - the debrief already has the hook
  (`analyzeFlight`), it only needs "goal reached / missed" on top.
- Economy: launch fee, refunds, spare money carried over (`CONFIG.economy.hard`),
  retry cost outside Sandbox, part reliability in Hard.
- Unlocking tiers by progress; a mission board in the hangar next to the consoles.
- Payload handling in flight: fairing jettison, satellite deployment as a stage.
- Crew return: heat shield and parachute parts (heating model is already there).
- Optional: manual staging editor (`RocketTree.stageOverrides`), save a flight log.

## Known issues / backlog from milestone 1 (bigger items, not done)
- **Missions / campaign** – milestone 2B (see "What milestone 2B needs" above).
- **Manual staging editor** – `RocketNode.stage` is reserved; staging is automatic.
- **Hard mode extras** – test-stand cost, launch fees and part reliability are in the
  config/catalog but unused (flagged "later milestone").
- **Spare money carried to the next mission** – needs the mission flow.
- **Physics is deliberately simple** – parts are upright cylinders: they never tip
  over or lie on their side, do not rotate from impacts, cannot rest on top of the
  rocket (pushed aside instead), and the player cannot push loose parts.
- **Bundle size** – one 900 kB chunk (three + postprocessing); could be code-split.
- **Software-GL screenshots are slow** (~20-60 s per shot under SwiftShader).
- Gamepad / XR input: the action-based input layer is ready, no implementation.
