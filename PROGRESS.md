# RocketSim – progress

First-person rocket-building game (Three.js + TypeScript, Vite). Milestone 1 = hangar,
shop, delivery, hands-on assembly, live rocket stats. This file tracks what works,
what is broken and what is next. Updated after every fix.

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

## Milestone 2A – launch and flight (IN PROGRESS)

Work happens on the branch `milestone-2a-flight` (branched from `master`).

Plan (one commit per phase; tick when committed):
- [x] **A. Flight physics** – `src/sim/flight/` (pure TS): `atmosphere.ts` (USSA
  1976), `orbit.ts` (elements, predicted path), `vehicle.ts` (parts, fuel pools,
  staging, mass / aero properties from the rocket tree), `flightSim.ts` (50 Hz
  fixed step, RK4 gravity, thrust, drag + body lift, rotation with gimbal / fins /
  RCS, staging + debris, failures, heating, events, telemetry, coasting time warp),
  `autopilot.ts` (debug gravity turn), `analysis.ts` (debrief text).
  `flight.test.ts` (21 tests): atmosphere table, vacuum climb vs hand calc (< 1 %),
  circular orbit over 3 laps (< 1 m drift) and at 4x / 50x / 1000x warp, rocket
  equation vs hangar delta-v (1, 2 and 3 burn phases, < 0.5 %), TWR < 1 stays on the
  pad, breakup when turned hard at Max-Q, autopilot to orbit with the sample rocket
  and with tier 1 parts only. **No part rebalance was needed**: the sample rocket
  reaches a 171 x 151 km orbit using 8.9 km/s; a thumper + 2x spark tier 1 rocket
  also makes orbit. `scripts/flight-probe.test.ts` prints flight logs
  (`npx vitest run --config scripts/probe.config.ts --disable-console-intercept`).
- [ ] **B. Launch flow** – LAUNCH console in the hangar, hangar doors, rollout
  cinematic, flight scene (pad, tower, flame trench), countdown, mode switching.
- [ ] **C. Flight visuals** – Earth + sky shader (floating origin, log depth),
  plumes, smoke, vapor cone, staging debris, cameras, camera shake.
- [ ] **D. Controls + HUD** – throttle / pitch / stage, assists, HUD panels, attitude
  indicator, orbit diagram, callouts, learning cards, time warp, pause menu.
- [ ] **E. Map view, sound, debrief** – map (M), flight audio, debrief screen.
- [ ] **F. Verification** – Playwright flight screenshots, FPS check, fixes, summary.

Design notes for whoever resumes this:
- The sim integrates in an inertial 2D frame around Earth's centre (x, y in the
  equatorial plane) and exposes polar values (radius, angle). Pad on the equator.
- Rendering uses a rocket-centred local frame: X = east, Y = up, Z = south.
- The hangar rocket is never modified by a flight: the flight works on a copy of
  the tree, so "Back to hangar" simply shows the rocket again.

## Known issues / backlog (bigger items, not done)
- **Launch / flight / missions** – milestone 1 builds rockets only; the stats and
  staging are computed but nothing flies yet.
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
