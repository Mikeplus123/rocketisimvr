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

## In progress / next
- Fix 2 – held part feel, placement priority, ghost hysteresis, drop physics
- Fix 3 – elevator click controls
- Fix 4 – elevator platform collision for player and parts
- Fix 5 – audit the rest, screenshots

## Known issues / backlog
(filled in during fix 5)
