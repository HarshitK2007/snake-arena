# Development log — Snake Arena

Date: 2026-12-18. Environment: Windows, Bun 1.4.2, no system Node/npm. Playwright uses the preinstalled Microsoft Edge.

## Phase 0 — Environment and research

- Inspected the workspace (empty project folder) and available runtimes. Bun 1.4.2 is available inside the Freebuff app resources; used for install, scripts and tests.
- Confirmed Phaser 4.3.0 is the current Phaser 4 line and works with Vite 7 and TypeScript 5.9 (`AUTO` renderer picks WebGL: renderer type 2 in Edge).
- Chosen stack: phaser 4.3, vite 7.3, typescript 5.9, vitest 3.2, @playwright/test 1.66, @types/node 24. No other runtime dependencies.
- Architecture: config-driven simulation (`src/world`, `src/snake`, `src/ai`), Phaser scene for rendering only, DOM/CSS for all UI, WebAudio synth for sound, LocalStorage save, build-time generated service worker.

## Phase 1 — Project foundation

- Vite + TypeScript + Phaser scene, `index.html` shell, `src/main.ts`, `src/app/App.ts`, `src/config.ts`.
- Vite plugin generates `dist/sw.js` at the end of the build with a content-hash version and precache list.
- `tsc --noEmit` and `vite build` pass.

## Phase 2 — Player movement

- `Snake`: continuous forward motion, turn limited to 180°/s, boost 1.5×, trail recording with distance-based sampling (spacing 4), body points sampled along the trail, growth applied progressively.
- Scene camera follows the player with smoothing and quantised zoom.

## Phase 3 — Arena and food

- 4000 × 4000 arena with border, grid and wall rendering. `FoodManager` with pooled food, target population 900, hard cap, spawn-rate limit, large food (growth 5), death drops and boost drops.
- Food spatial hash, collection by head radius.

## Phase 4 — Collision and elimination

- Spatial hash for body circles; wall, body, self and head-on checks at 60 Hz.
- Swept head-vs-body check for other snakes so boost-speed steps cannot tunnel through a body; self-collision ignores the neck region (safe distance 34) and uses only the current head position.
- Elimination releases capped food, clears the trail, credits the killer; bots respawn with wall / player / enemy / body clearance. Player death ends the match.

## Phase 5–6 — AI

- `AIController`: perception through the simulation's `AISensor` interface (local radius queries, pooled buffers), FSM with util/cooldown hysteresis, utility scoring, personality parameters and difficulty parameters that change decision quality only.
- Steering every step: candidate headings, multi-substep predictive collision avoidance against bodies and predicted enemy heads, wall avoidance, goal-proximity lookahead; `pursuitClosest` rejects food that pure pursuit would orbit.
- States: FORAGING, EXPLORING, HUNTING, INTERCEPTING, ESCAPING, COLLECTING_DROPS, RECOVERING, WALL_AVOIDANCE.
- Tuned with `scripts/ai-metrics.ts` (seeds 101/202/303, 60 s, bots only). Final: Easy 1.33, Normal 2.0, Hard 4.33 bot kills per minute; 0 wall deaths in these runs. Aggressor hunts ~50 %, Opportunist collects the most food, Tactician survives longest.

## Phase 7 — Complete gameplay

- Boost button and Space; length cost, drop food, minimum length guard, boost stops on pause/death/menu.
- Scoring: growth collected + elimination bonus. Game-over results screen with max length, survival time, kills, best score and new-record badge. Saved via `SaveManager`.

## Phase 8 — Mobile controls

- Floating joystick on Pointer Events (touch only, starts where the finger lands, dead zone, sensitivity scaling, pointer capture), separate hold-to-boost button that ignores pointer events from the joystick finger and supports multi-touch, left-handed mirroring.
- Keyboard WASD + arrows, mouse steering (4 s idle timeout after last mouse move), Esc / P pause. Input priority: forced (tests) > joystick > keyboard > mouse.

## Phase 9 — UI and polish

- Menu with animated snake preview, difficulty selector with hints, best score, skin picker (unlock by score), settings; HUD with score, length, time, pause, minimap, boost meter; pause, game over, settings screens; toasts; WebAudio synth effects; vibration on death and player kills.

## Phase 10 — Saving and PWA

- `SaveManager`: version 1 schema, sanitising of every field, corrupt-data recovery, in-memory fallback, settings, skins, stats. Key `snake-arena-save`.
- Manifest, three generated PNG icons (pure Bun PNG encoder in `scripts/make-icons.ts`), generated service worker with skipWaiting + clients.claim, update toast on controllerchange.

## Phase 11 — Performance

- Measured with `scripts/stress-test.ts` (see docs/PERFORMANCE_REPORT.md): 12 bots ≈ 0.53 ms per step, 20 bots ≈ 0.9 ms, 20 bots with 600-unit bodies and 2200 food ≈ 0.99 ms (p95 1.65 ms); heap flat over 5 simulated minutes.
- Browser autopilot (`scripts/play-test.ts`, headless Edge): 144 fps, simulation 0.68 ms per frame.

## Phase 12 — QA

- First Vitest run: 74 passed, 10 failed. Fixes: spawn trail offset, duplicate events, self swept false positive, ESCAPING gate, food reachability, plus corrected test setups (fast-collision geometry, food population in live-bot test, think-frequency food distance, drop scatter tolerance, wall-death threshold).
- Playwright suite written (desktop 11, mobile 7 × 2 orientations, offline 1 × 2). Fixes found by browser tests: service worker `Vary: Origin` mismatch (offline reload), debug-kill events dropped, HUD test assumptions, portrait hint pill overlap.
- Final: Vitest 84/84 pass; Playwright desktop 12/12, mobile portrait 8/8, mobile landscape 7/7 pass; autopilot play test PASSED; tsc clean; production build OK.
- Screenshots of menu, gameplay, settings, pause flow, game over, left-handed and rotated layouts inspected in desktop, portrait and landscape.

## Phase 13 — GitHub deployment

- Added `.github/workflows/deploy.yml` (Bun install, typecheck, tests, build, upload `dist`, deploy to Pages). Vite `base: './'`, service worker uses relative URLs. Docs written: README, this log, TODO, QA report, performance report, known limitations.
- Deployed with the user's go-ahead: created public repository `HarshitK2007/snake-arena`, pushed `main`, enabled Pages with source "GitHub Actions". Workflow run 50281898019 finished with **success**.
- Live site verified in headless Edge at https://harshitk2007.github.io/snake-arena/:
  - index, assets and `sw.js` return 200 with relative paths.
  - Service worker scope `https://harshitk2007.github.io/snake-arena/`, versioned cache with 9 entries, WebGL renderer (type 2), menu visible.
  - Online match: 12/12 bots, 901 food. With the network cut: reload shows the menu, a match runs (12 bots), game over shows the result and LocalStorage saves best score 50, 1 match.
  - Mobile portrait emulation (390 × 844, touch): Play is tappable, joystick steering works (input active, heading 0.00), 12 bots, WebGL renderer.
  - Zero console errors and page errors in both checks.

## Blockers / not verified

- Real Android / iOS device testing.
- Firefox / Safari.
