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
