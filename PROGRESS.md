# ROCKET LAB – progress (VR-first rocket building + spaceflight, NASA Space Apps 2026)

Working branch: `milestone-2a-flight` (the repo has no `main`; this is the main line).
Story mode ("Last Light") is archived: branch `archive/story-mode`, tag `story-mode-final`
(old notes: `git show story-mode-final:PROGRESS.md`, plan `PLAN.md`, bible `docs/STORY.md`).

## How to verify
- `npm run build` (tsc + vite), `npm test` (sim / flight physics; only when sim code changes)
- `GPU=1 node scripts/shot.mjs scripts/scenes/lab.mjs` – scripted lab build + screenshot (needs a build)
- `?debug` exposes `window.__game` (start, sample, launch, flight*, pose, step, fps); F3 = FPS / draw calls

## Phases
- [x] **Phase 0 – archive story mode.** Removed from the build: `src/facility`, `src/field`, `src/story`,
  story UI / css, crane, power, hangar world (`world/world.ts`, `hangar.ts`, `lightRig.ts`), old hands-on
  hangar chain (`assembly`, `partLifecycle`, `delivery`, `shopUI`), story kit models and story test scenes.
  Kept: parts, rocket tree, snapping, sim, flight, audio (`core/audio`, `core/storyAudio`), player controller,
  inventory, hologram + sell effects, kit. `game.ts` rewritten: menu -> Mission Lab -> flight (external camera
  for now; the cockpit code in `flight/cockpit.ts` is kept for phase 7). Menu: Play (Continue / Easy / Hard),
  Settings, Enter VR. Easy = difficulty id `normal`, Hard = `hard`; one save slot `rocketsim.lab.v2`.
  Not updated: `scripts/check.mjs`, `screenshots.mjs`, `flight-*.mjs` still use the old hangar debug API.
- [x] **Phase 1 – VR foundation.** `src/xr/hands.ts` = input-agnostic `Hand` (ray, grip pose, grabDown / grabUp /
  press / twist / menu, `tick()` / `thump()` haptics); desktop = one hand on the camera (E grab / release, click press,
  hold R + mouse or wheel = twist, Tab = menu). `src/xr/xr.ts` = session, rig (camera + controllers,
  `XRControllerModelFactory`), grip = grab, trigger = press, pinch = grab with hand tracking, laser, hand label
  (canvas), smooth walk / teleport arc, snap turn, seated mode (`xr.sit`), comfort vignette + fade quad on the head.
  In VR: no composer, pixel ratio 1, foveation 1, shadow maps frozen (`RenderSystem.setXR`). Loop runs on
  `renderer.setAnimationLoop`. Settings: VR resolution scale, movement, vignette, snap turn. Not tested on a headset.

## Testing VR
- **Desktop, no headset:** install Meta's *Immersive Web Emulator* (Chrome / Edge extension), `npm run dev`,
  open `http://localhost:5173`, DevTools -> "WebXR" tab, pick Quest 3, press **Enter VR** in the menu; move the
  headset / controllers in the emulator panel (grip = squeeze, trigger = select, thumbsticks).
- **Quest on the same Wi-Fi:** `npm run dev:vr` (HTTPS with a self-signed certificate, listens on the LAN), open
  `https://<pc-ip>:5173` in the Quest browser, accept the certificate warning, press Enter VR.
- **Public HTTPS link:** `npm run build`, then `npx vercel deploy dist --prod` or `npx netlify deploy --dir=dist --prod`
  (static site, `base: './'`, no server code). Any HTTPS host works.
- [x] **Phase 2 – Mission Lab hangar.** `src/lab/room.ts` `buildRoom()`: bright compact room (14 x 11 m), hologram
  build table, two-tier shelves on 3 walls (one InstancedMesh, 66 part slots), refund pad + lever post, money-counter
  header over the window, checklist easel, guide stand, mission-card stand, launch console, tall window into the
  hall with the full-size rocket on a crawler + hangar doors. 3 fixed lights (hemi, static-shadow key, table glow),
  emissive ceiling / hall strips, everything static merged by material. Shot `screenshots/L1-mission-lab.png`:
  100 draw calls with a 3-part rocket (parts are merged in phase 3). Interim: shelves open the old part list.
- [x] **Phase 3 – building by hand.** `src/lab/missionLab.ts` rewritten around `Hand`s: pedestal button -> part
  materialises (scan ring) on the shelf; grab (grip / E; laser-grab from a distance in VR), ghost preview + light
  haptic when the snap target changes, release = attach (clunk + strong haptic), grab an attached part = take it
  off (its children drop onto the table). VR snaps by proximity (`nearPart`), desktop by the centre-dot ray; both
  feed the unchanged `findSnap`. Table model + hall rocket are merged by material on every change (parts are
  picked analytically as cylinders). Wrist menu (`lab/panel.ts`; X on the left controller / Tab): symmetry 1-4x,
  undo (JSON snapshots), ghost toggle, checklist summary. EASY: attach = done, suggested-rocket ghost on the table.
  HARD: parts attach LOOSE (amber ring) - hold trigger + twist the wrist (desktop: R + mouse / wheel) for ratchet
  clicks until locked; fuel hoses from a tank port to each liquid engine port (curve, fuel type checked);
  `flightTree()` drops unlocked parts and swaps hose-less engines for a zero-thrust variant (`deadEngine`), sim untouched.
  Scripted test `scripts/scenes/lab.mjs`: 111 draw calls / 237k tris with a 20-part rocket and the wrist menu open.
- [x] **Phase 4 – physical shop + refund.** `src/lab/shop.ts`: no shop UI. Every part has a shelf pedestal with a
  label card (name, price, short description, EASY icon bars Push / Weight / Fuel / Efficiency or HARD real numbers,
  "NASA:" real-world line) - all cards are one 4096 x 2044 atlas and one mesh. Green pedestal button (one
  InstancedMesh): press -> part scans in on the shelf, buy sound, the wall MISSION BUDGET counter ticks down; too
  expensive -> the button flashes red + buzz. Refund pad: parts get a green (100 %) or yellow (was attached, 80 %)
  glow disc; pull the lever (press, or grab it in VR) -> existing hologram dissolve (`sellFx.dissolvePart`), counter
  ticks up. Budgets in `CONFIG.economy.budget`: EASY 80,000, HARD 26,000. Symmetry copies are bought automatically.
  Test: buy 26,000 -> 24,400, refund -> 26,000. Shelf wall view: 54 draw calls / 91k tris.
- [x] **Phase 5 – guides, checklist, missions, equipment.** New parts (`parts/builders/extras.ts`, `PartDef.utility`):
  Solar Panel, Battery, Small Antenna, Big Dish, Magnetometer, Earth Camera, Radiation Detector (side-mounted) and a
  stackable Supply Ring (40 crew-days); each has mass, cost and a real-mission note. `lab/missions.ts`: First Orbit,
  Space Station Crew, Moon Trip (stretch) + `checklist()` = RANGE, LIFT-OFF, BALANCE, CREW SUPPLIES, POWER,
  COMMUNICATIONS, BUDGET (green / yellow / red, one sentence of advice). `lab/boards.ts`: live paper checklist on
  the easel with hand-drawn marks, three mission cards on the stand (press to choose; sets the ghost rocket), and
  eight illustrated guide sheets (one canvas atlas, curled paper; grab to hold up, desktop E; let go = back on the desk).
  Shot: guide 6 held up with the checklist behind, 71 draw calls.
- [x] **Phase 6 – crew modules.** New buyable parts with `PartDef.crew` (`parts/builders/crew.ts` shells): Crew
  Capsule 2-seat (M) and 4-seat (L), Command Deck (2 seats), Habitat (+20 crew-days), Cupola, Airlock, Mini Science
  Lab; the old capsule = 1 seat. Crew size = seats; CREW SUPPLIES on the checklist uses seats x mission days against
  Supply Rings / built-in supplies (supplies are parts, so they add mass without touching the sim).
  `crew/interior.ts` generates the inside from the stacked crew modules (nose first, rooms joined by hatches,
  walkable `WalkWorld`): seats, dashboard, bunks, lockers, cupola dome, suit rack + outer hatch, lab bench + plant,
  handrails (`rails`, for zero-g later), LED strips. `crew/vbatch.ts` merges everything into vertex-coloured batches:
  the whole interior is 3 draw calls + 3 per astronaut (`crew/figure.ts`: padded seat with harness / headrest, suited
  figures with idle head turns and a reaching arm). Lab sign "LOOK INSIDE" (or `__game.inside()`) = walk-through
  preview; Tab / X returns. `scripts/scenes/crew.mjs`: 6 rooms, 4 seats, 24 draw calls / 14k tris (shot C1).

## Session 2 (VR fixes, then phases B-H)
- [x] **Phase A - VR fixed.** Root causes of the Quest playtest: (1) pointer lock dropped while the headset's
  permission dialog was up -> the game silently paused behind an invisible DOM menu (now ignored while
  `xr.entering / presenting`, no pointer lock or keyboard / mouse in XR: `Input.suspended`); (2) the rig was recentred
  from a stale desktop camera pose (now from `frame.getViewerPose`, held for 0.5 s while tracking settles) -> start at
  the lab entrance (`LAB_SPAWN` 0, 4.5) facing the table. `xr/xr.ts` rewritten: PlayerRig group, input from
  `session.inputSources` every frame (`mapGamepad`: axes 2/3, buttons 0 / 1 / 4 / 5, + select / squeeze events), own
  ray / grip pose groups from the XR frame, lasers, head-relative smooth walk / teleport, snap turn, colliders on the
  head, real head height (crouch / lean work), seated option (+0.4 m), recenter. `xr/vrMenu.ts`: in-world menu
  (opens on session start and on B / Y: Continue / New Easy / New Hard / Settings / Recenter / Exit VR, laser +
  trigger) and wrist debug panel (hold X 1 s: FPS, draws, last 15 errors / warnings). XR: no composer, no shadows,
  foveation 1, framebuffer scale 0.8 default. `node scripts/xr-check.mjs` (IWER emulated Quest 2): 15 / 15 checks pass
  (menu click, walk, snap turn, crouch, debug panel, B menu, exit); lab = ~67 draw calls and ~100k triangles per eye.
  `npx vitest run src/xr` tests the mapping.

- [x] **Phase B - part sizes.** Shelf previews are normalised from the real bounding box (largest side 0.3 m,
  centred, standing on the board); a blue tray in front of every preview is where the bought part appears. A carried
  part is always 0.25 m on its largest side (fins and tanks alike), upright, just in front of the fist / centre dot;
  near a valid node it eases to the true 1:20 size next to the ghost, snaps at true scale, and dropped parts return
  to 1:20. Shot L1 (shelves, trays, a held fin at 2.6x its model size).

- [x] **Phase C - cockpit.** `flight/deck.ts` (`Deck`) replaces the old story cockpit; every flight is flown from
  it (`game.launch` passes the cockpit host). Cabin built with `VBatch` in seat space and mounted in the top crew
  module so the big front window looks along the nose; the flight camera rides in the player rig inside the cabin
  (VR: `xr.sit`, desktop: mouse look). Physical controls for hands / centre dot: control wheel (grab + tilt, both
  hands average; desktop drag or A / D), thrust lever with LOW / CRUISE / FULL detents (grab + drag, clicks; Shift /
  Ctrl), five toggles with lamps (1-5), IGNITION under a flip-up guard (G, then Space), STAGE (Space), BOOST (hold,
  B), SEAT RELEASE handle; fists can poke switches and buttons in VR; haptics + sounds. Displays: mission clock,
  radio subtitle strip on the sill, hologram globe (path + target ring). Crew figures in the other seats. Cabin
  glows by itself (no extra lights; `stress` tints it for phase E). `scripts/scenes/deck.mjs`: switches -> guard ->
  ignition -> lift-off at 110 m after 6 s; shot D1.

- [x] **Phase D - launch cutscene + walk.** LAUNCH = a 25 s no-text cutscene in the pad frame (existing pad /
  crawler / tower models): hangar doors slide open, the crawler at night, floodlights come on one after the other
  (clunks), a slow pass up the venting rocket, the wide shot with tower and stars; rumble, wind and a soft synth
  swell (`audio.swell`). Desktop: slow camera moves; VR: five fixed viewpoints (head tracked, no camera motion),
  every cut is a fade. Hold Space / a trigger 0.8 s to skip. Then the walk (`flight/boarding.ts`, rewritten, also
  the VR `WalkWorld`; the rig is parented to the pad): 44 m of road with running floor arrows, guide posts and a
  pulsing marker, elevator cage with a physical UP button, the access arm in the wind, yellow hatch handle, blue
  seat handle -> seated, hatch thud. The flight camera now rides in the player rig for the whole flight
  (`rigTo` pad / cabin / scene). `scripts/scenes/walk.mjs` passes every step; shot W1.
  Deviation: the walk starts on the pad road, not at the hangar doors (the hangar is 900 m away).

## Session 3 (new phase numbers 1-8)
- [x] **S3 Phase 1 - VR fixes.** Settings in VR: hold Y 0.6 s or tap the cyan watch on the left wrist with the other hand -> floating settings page (movement, snap turn, vignette, seated, recenter; saved); B / Y tap = game menu (now on release). Build table = fixed world object (`TABLE` r 0.6, top 0.9 m; nothing in the code moved or scaled it before either - it was just 2.2 m wide).
  Turntable rim (grab + move round, `lab.spin`) and lift lever post (`lab.lift`, sinks the model into the table well so the top node comes to hand height); snap: ghost only within 12 cm (`SNAP_R`), magnet pull + ramping haptics, release = click + particle burst + model pulse + strong haptic.
  `GPU=1 node scripts/xr-build.mjs` (IWER Quest 2): 27 / 27 checks - walk to table, watch / hold-Y settings, 9-part 3-stage build by controller, lever, turntable 60 deg, laser distance grab; 94 draw calls per eye. Shot X2.
- [x] **S3 Phase 2 - NASA data, validation, heritage.** `src/sim/nasaData.ts` (Earth / Moon Fact Sheets, USSA 1976, BVAD Rev2 crew rates, engine fact sheets, Apollo 11 timeline; every number checked against the source) + `docs/NASA_DATA.md` (name, use, URL, non-NASA values marked) + `docs/PHYSICS.md` (29-row table game vs reference, real vs simplified).
  `src/sim/nasaValidation.test.ts`: orbit speed / period flown at 200 and 400 km, escape velocity, gravity, rocket equation, rotation boost, 8 air densities, Hohmann and Apollo-type lunar coast; `npm test` = 97 passing. Crew rates corrected to BVAD (0.9 kg O2, 2.5 kg water, 2.4 kg food).
  Earth = NASA Blue Marble (day) + Black Marble 2016 (night lights), 2K in `public/nasa/`, baked into the existing cube maps with the pad at Kennedy (procedural fallback offline; clouds stay procedural). All 40 part cards carry 1-2 sentences of NASA history (3 lines on the card). Shot N1.
- [x] **S3 Phase 3 - countdown + flight to orbit.** Seated T-60 count with ordered switches (next one pulses, out of order = buzz), automatic HOLD at T-10, guard + IGNITION armed from T-10, crew brace (`Figure.update(time, brace)`), monitor = one 256 px target at 10 fps only while looked at: tower -> CHASE (new feed) -> tail -> separation.
  No HUD: corridor rings from the autopilot's gravity turn flown ahead on a copy (`computeIdeal`), gold when within 4 deg; stress glow; fuel tubes; STAGE glow + beep; guidance takes the nose above 45 km, cuts the engines at apoapsis 180 km, coast fast-forwards 4x.
  BOOST HERE now lights half a burn before the top (`Autopilot.insertLead`), the burn holds the horizon (`insertAngle`), BOOST locks on after 2.5 s (press again to stop) and switches off when periapsis > 150 km. `scripts/scenes/flight.mjs`: hold, ignition, 95 % in corridor, orbit 156 x 142 km at T+5:20. Shot E1.

## Session 4 (phases 1-6: interaction, audio, flight rebuild, space, zero-g, missions) - verified by tsc / vitest / vite build only
- [x] **S4 Phase 1 - interaction core + Rapier.** `phys/physics.ts` (Rapier, fixed 60 Hz), `interact/motion.ts` (5-frame throw average x1.2, velocity drive), `interact/aim.ts` (3 deg cone, 5 deg hysteresis, 10 cm near grab), `interact/controls.ts` (Button / Switch / Lever / Guard / Stick + `ControlSet`, shared lab + cockpit), `building/snapRules.ts` (5 cm + 25 deg, 0.15 s magnet, 8 cm pull-off), `core/axes.ts` (`prepareModel`), `core/inputLock.ts`, `core/layoutTable.ts` + `lab/labLayout.ts` (stand at the near table edge, r 0.28, lift lever in reach).
  Lab: loose parts = dynamic cylinders (stack, throw, collide), table / shelves / floor fixed, attached parts = colliders of a kinematic assembly body; 6DoF hold with grab offset, two-hand carry for big parts, pull-to-detach, tip pokes on all press buttons, short fading laser, aim outline + tick. Desktop: hold left click = carry / drag, wheel / Q / E turn, right click throw.
  Not done: parts keep 1:20 size in the hand (old comfort scaling removed for physics); loose part tilt is not saved (upright after reload). `src/interact/interact.test.ts` 20 passing.

- [x] **S4 Phase 2 - audio engine.** `src/audio/`: `registry.ts` (every sound ID: file, bus, mode oneshot / loop / fit, volume, positional, pitchRandom, maxInstances, syncPoint; `EVENTS` table), `dsp.ts` (silence trim, 0.3 s equal-power crossfade loop, fit plan, sync-point scheduling, engine lowpass / pitch), `engine.ts` (buses sfx / voice / ambient / music under master, 24 voices, voice ducks the engine chain, HRTF panners, THREE.AudioListener following the view camera), `index.ts` (`installAudio`).
  Game code calls `audio.play(id)` / `audio.event(name)` / `audio.setFlight(throttle, density, q)`; unlock on first click / key / Enter VR; 4 new bus sliders in Settings (saved).
  No sound files yet: every slot falls back to the old synth sound or silence; list + sources in `docs/ASSETS_TODO.md`. `src/audio/dsp.test.ts` 10 passing.

- [x] **S4 Phase 3 - flight rebuild.** `src/flight2/`: `fsm.ts` (ONE state machine PRELAUNCH..COMPLETE | FAILED, `Countdown` with ordered switches + HOLD at T-10, failure detection: weak, flipped, breakup, crashed, fuel, stage, supplies, power, missed_moon), `guidance.ts` (gravity-turn target, gusts scaled by q, easy / normal assist, warp steps), `director.ts` (one what + why line, tied to a gauge), `cockpitLayout.ts` (ONE table, tested), `cockpitModel.ts` (capsule interior: lathe wall with seams, window bezel + thick glass, 2 contoured seats, wrap-around console, switches / guarded buttons / T-handle throttle / stick with boot; 6 materials, merged, ~25 draw calls, hemisphere + key light), `screens.ts` (1024x512 flight screen with Q needle, fuel bars, orbit map + BOOST HERE; glass display on the window; strip; objectives), `cockpit.ts` (logic).
  `FlightMode` now delegates countdown + flight to `Cockpit` (old `deck.ts` no longer built into the flight; file kept); the cockpit is pass 2 (`RenderSystem.second`: depth cleared, same camera); VR camera never moved (cabin shakes, 3 mm max); `inputLock` during rollout cutscene / ending / fades. Sim got `disturb` (gust accel) and `stressLimit`.
  Debrief = the existing lab board (`sim/flight/failure.ts` + `lab/debrief.ts`: what / why / fix from the rocket, RETRY / FIX IN LAB / CHOOSE MISSION pokeable, stars on success). Desktop keys: Shift / Ctrl throttle, A / D or arrows pitch, 1-3 switches, Space = guard then IGNITION / STAGE. UNVERIFIED by eye: stick sign (forward = lean east, derived from `LocalFrame`: seat up = capsule -X = west) and marker up / down on the glass. `src/flight2/flight2.test.ts` 21 passing.

- [x] **S4 Phase 4 - space visuals + NASA objects.** `src/space/spaceScene.ts` = render pass 1 while in the capsule: kilometres, ship at the origin (float64 subtract first, `relKm`), own camera (near 0.1 km, far 2.5e6 km, under a 1/1000 rig so VR stereo stays true), inertial axes; pass 2 = cockpit after `clearDepth` (`RenderSystem.second` / `secondCamera`).
  Earth 128 segments with Blue Marble + Black Marble (4K desktop / 2K Quest, city lights masked to the night side by sun direction), fresnel shell at 1.015 R, sky blue -> black with altitude, star sphere (points fallback), Sun light + glare, Moon; ISS 400 km / Hubble 540 km / Landsat 9 705 km as dot + label, crossfading to the model within 5 km (`space/models.ts`: GLB through `prepareModel`, procedural stand-ins).
  Info cards after 0.3 s aim (cockpit window and 3 new lab pedestals: ISS, Orion, Hubble) from `space/nasaObjects.ts`; sources in `docs/NASA_DATA.md` (values NOT re-checked online this session), files to download in `docs/ASSETS_TODO.md`. `src/space/space.test.ts` 10 passing.

- [x] **S4 Phase 5 - zero-g cabin + spacewalk.** `src/zerog/`: `floatBody.ts` (grab-and-pull body, momentum on release, soft bounds, Verlet tether 20 segments / 15 m, gas pack 40 puffs, wrist-twist counter, aim-at-Earth test), `cabinLayout.ts` (ONE table: rails in / out, cupola, suit, DEPRESS, HATCH, work panel + bolt; hatch tunnel clamp), `zerog.ts` (scene + logic). Hull (`flight2/hull.ts`, `cockpitModel.ts`): wall split with a cupola well + round window, aft bulkhead with a hatch opening, outer skin + aft deck for the spacewalk.
  In ORBIT pull SEAT RELEASE -> float (the CABIN moves by -body.pos, the VR camera is never moved; no body rotation; dust motes); 4 loose Rapier bodies at gravity 0 (food, wobbling water blob, plant, camera) grab / throw / soft bounce / vent drift; airlock: grab SUIT -> DEPRESS lever (3 s hiss, lamp red / amber / green) -> HATCH handle -> out; outside: exterior rails, tether, trigger = gas puff (ring of 12 lights on the left wrist), bolt (3 clockwise wrist twists), photo (camera aimed at Earth + trigger). Back in = hatch shuts; float to the seat for 1 s = strapped in -> COMPLETE with the bonus star (bolt + photo).
  Desktop: WASD + Space / Ctrl float, hold click = take, right click = throw / photo, wheel / Q / E = twist the bolt. Not verified by eye: lever / door orientations, rail standoff directions. `src/zerog/zerog.test.ts` 10 passing.

- [x] **S4 Phase 6 - missions.** `flight2/moon.ts` (3-day TLI plan + phase angle, wait for the window, lunar capture test inside the Moon's sphere of influence, supplies / battery drain), `flight2/objectives.ts` (one list per mission, ticked from the state machine; shown on the cockpit panel and on a new lab mission board above the card stand), `core/progress.ts` (To the Moon unlocks after First Orbit).
  Cockpit Moon logic (`Cockpit.moonStep`): TLI WINDOW marker + countdown on the map, live "CLOSEST TO MOON" from `sim.predictMoon` while burning, coast with supplies / battery bars, STAGE prompt, one mid-course correction (target ring on the prograde / retrograde marker, direction found by a trial 1 m/s), BRAKE HERE at closest approach with Moon-relative markers, capture -> LUNAR_ORBIT -> COMPLETE; warp 1 / 10 / 100 / 1000 / 5000 never runs past the window or the brake burn. Guided build: two hologram arrows (next part of the suggested rocket, node on the stand) on Easy.
  `src/flight2/moon.test.ts` 9 passing; whole suite 184 passing; `vite build` clean. NOT flown end to end by a script or by eye this session (no browser allowed).

- [x] **Capsule UX fix.** Red placeholder ball gone from the cabin. `interact/zones.ts`: hit zones 3x the visual size (min 6 cm), capped at half the gap to the nearest neighbour minus 0.5 cm (never overlap); one locked target per hand; touch / trigger (switches, guards) vs grip (levers, stick); switch = 1.5 cm up-flick (only the pulsing next one, ON only) or touch / ray + trigger, instant snap, 0.3 s cooldown, arrow over the next switch; guard + button = lift, then a second press.
  Throttle: relative drive, 12 cm hand travel for full range, deadzone, stays put; stick: full at 15 deg or 6 cm, 2 deg deadzone, smoothed, recentres; grabs hold until grip is let go; seated thumbsticks always on (left = throttle, right = steering), said on the strip at countdown start in VR.
  Camera monitor: feed rendered with `renderer.xr.enabled` off and the render target restored (it was showing the XR head view); shots built from the rocket pose only (`flight/feedPose.ts`, FOV 50, always aimed at the rocket). Tests: cockpit zones reachable 0.30-0.75 m and never overlapping, feed aim within 1 deg; 217 passing. Not tried in a headset.

## Testing on a Quest (exact steps)
1. PC: `npm run build`, then `npx vite preview --host --port 4173` and `cloudflared tunnel --url http://localhost:4173`
   (any HTTPS tunnel; or `npm run dev:vr` + `https://<pc-ip>:5173` on the same Wi-Fi and accept the certificate).
2. Quest Browser: open the https URL, press **Enter VR** on the title page (or Play first, then Esc menu -> Enter VR).
3. The ROCKET LAB panel floats in front of you: point a controller, pull the trigger on *Play / Continue*.
4. Left stick walks (head-relative), right stick snap-turns, grip grabs, trigger presses, X = build menu,
   B / Y = game menu (Settings, Recenter, Exit VR). Hold X one second for the debug panel on the left wrist and
   read FPS / errors there if something is wrong.
5. Without a headset: `node scripts/xr-check.mjs` (add `GPU=1` for the real GPU) or the Immersive Web Emulator extension.

## Session 4 result (read this first)
All six phases are in. Nothing was looked at in a browser or headset in session 4 (rule of the session): only
`npx tsc --noEmit`, `npx vitest run` (184 tests) and `npx vite build`. Expect a tuning pass on a real device.

NEXT:
1. Play it once on desktop and once on a Quest; fix what the eye finds (list under Known issues).
2. Download the files in `docs/ASSETS_TODO.md` (sounds, 4K Earth, star map, Moon map, NASA GLB models).
3. Re-check the info-card numbers against the NASA pages (`docs/NASA_DATA.md`, session 4 table).

## Controls
**VR (Quest 2 / 3)**
- Lab: left stick walk / teleport, right stick snap turn, grip = grab (near: 10 cm round the hand, far: short ray with a
  3 deg cone), part follows the hand in 6DoF, let go = drop / throw, second grip on a big part = two-hand carry,
  bring a part within 5 cm and 25 deg of a node = ghost + magnet, let go = snap; grip an attached part and pull 8 cm =
  take off; poke buy buttons / launch lever with the controller tip (or ray + trigger); grab the turntable rim / lift lever;
  X = build menu, Y / watch = settings, B = game menu.
- Cockpit: flick POWER, FUEL, ARM with a fingertip (left to right), lift the red guard and poke IGNITION, grab the
  T-handle throttle (left) and the stick (right: forward = lean east / nose down in the window), guard + STAGE when it
  flashes, WARP lever while coasting, pull SEAT RELEASE in orbit. Aim at a satellite for 0.3 s = info card.
- Zero-g: grip a rail or a wall and pull, let go to drift; grip things to carry / throw; grab the SUIT, pull DEPRESS,
  turn HATCH; outside: rails, trigger = gas puff (ring on the left wrist), grip the bolt and twist the wrist clockwise
  3 times, hold the camera and pull the trigger at Earth; float back in, float to the seat to strap in.

**Desktop**
- Lab: WASD + mouse, hold left click = carry / drag (click = poke), wheel / Q / E = turn the carried part, right click =
  throw, Tab = build menu, Esc = pause, F3 = FPS.
- Cockpit: mouse look, click = poke a switch / button / guard, hold click + drag = throttle, stick, warp, seat release.
  Keys: 1 2 3 = switches, Space = guard then IGNITION (later guard then STAGE), Shift / Ctrl = throttle, Z / X = full /
  cut, A / D or arrows = pitch west / east, warp keys as before.
- Zero-g: WASD + Space / Ctrl = float, hold click = take, right click = throw (or photo with the camera), click the
  suit, drag the levers, hold click on the bolt + wheel / Q / E.

## Missions
| Mission | Time | Objectives (tick live on the cockpit panel, shown on the lab mission board) |
|---|---|---|
| 1 **First Orbit** (required first) | about 8 min | guided build (arrows) -> roll out -> switches POWER, FUEL, ARM -> guard + IGNITION -> lift off on the diamond -> coast to the top -> orbit (periapsis > 150 km). Bonus star: spacewalk (bolt + photo). |
| 2 **To the Moon** | about 10 min | orbit -> TLI burn in the window until the path reaches the Moon -> coast (supplies + battery, drop the empty stage, one mid-course correction through the ring) -> BRAKE HERE -> path closed round the Moon = COMPLETE. No landing. |
| (Space Station Crew, from session 3) | - | orbit with 2 crew for 3 days: flies with the First Orbit objectives. |

Failures end at the lab DEBRIEF BOARD (what / why / fix from your rocket, RETRY / FIX IN LAB / CHOOSE MISSION).

## NASA resources used (details + URLs: `docs/NASA_DATA.md`)
Earth and Moon Fact Sheets (NSSDCA), U.S. Standard Atmosphere 1976, Life Support BVAD Rev2, Apollo by the Numbers,
engine sheets (F-1, RS-25, RL10, SLS booster, NSTAR), Blue Marble + Black Marble (SVS 5477 / Earth Observatory),
Deep Star Maps 2020 (SVS 4851), CGI Moon Kit (SVS 4720), NASA 3D Resources (ISS, Hubble, Orion, Landsat),
ISS Facts and Figures, Hubble by the Numbers, Landsat 9, Orion / SLS / RS-25 / RL10 fact sheets.

## Assets to download
`docs/ASSETS_TODO.md`: 26 sound slots + optional Flight Director voice lines (`public/audio`), 4K Earth day / night,
star map, Moon map (`public/nasa`), 4 GLB models (`public/models`). Everything has a fallback; nothing blocks.

## Known issues (session 4: nothing below was seen running)
- Stick / marker direction, lever and hatch door orientations, guard hinge, rail standoffs and the cupola well were
  derived on paper. First thing to check in the cockpit: pushing the stick forward must move the nose toward the
  bottom of the window (lean east). If it is reversed, flip the sign of `cmd` in `Cockpit.flightStep`.
- The space scene replaces the old exterior view only while seated in the capsule; the rollout cutscene, the walk and
  the monitor feed still use the old flight scene (its own Earth). A visible difference between the two is possible.
- Two full scene renders per frame in the capsule (space + cockpit) plus the old scene for the monitor feed at 10 fps:
  measure draw calls / frame time on a Quest (F3). Old flight scene updates still run in the background.
- Lab: parts keep their 1:20 size in the hand; tilt of loose parts is not saved; small parts (fins) use a thin cylinder
  collider; the snap test uses the part's tilt only for stack nodes (side-mounted parts must also be held upright).
- Desktop snap needs the part carried to within 5 cm of the node (same rule as VR): walk close to the stand.
- Moon mission tuning (window width 45 s, flyby band 100 - 8000 km, brake cue 420 s before closest approach, easy-mode
  prograde hold) is untested in play; lunar orbit is judged with a two-body test inside the Moon's sphere of influence.
- Zero-g: loose things stay inside the cabin box (they cannot be taken outside except in the hand); the suit has no
  helmet overlay; desktop has no rail grabbing (thrust keys only).
- Old files no longer used by the flight but still in the repo: `src/flight/deck.ts` (only `CABIN_LAYER` / `DeckHost`
  are imported), `src/building/loosePhysics.ts`. `scripts/*.mjs` test scenes target the old APIs.
- The renderer still uses a logarithmic depth buffer (custom shaders go through `patchLogDepth`).
- Info-card numbers were not re-checked online in session 4 (see `docs/NASA_DATA.md`).
