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
