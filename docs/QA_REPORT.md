# QA report

Last updated: 2026-12-18. Every result below comes from an actual run in this
workspace. Nothing is copied from an expected result.

## Automated test results

| Suite | Command | Result |
|---|---|---|
| Typecheck | `bun x tsc --noEmit` | pass, 0 errors |
| Unit + integration + AI (Vitest) | `bun run test` | **5 files, 84 tests, all pass** |
| Browser: desktop (Playwright, Edge) | `bun x playwright test --project=desktop` | **12 passed** (11 desktop specs + offline PWA) |
| Browser: mobile portrait 390 × 844 | `bun x playwright test --project=mobile-portrait` | **8 passed** (7 touch/layout specs + offline PWA) |
| Browser: mobile landscape 844 × 390 | `bun x playwright test --project=mobile-landscape` | **7 passed** |
| Production build | `bun run build` | pass; `dist/sw.js` generated with 9 precached entries |
| Stress / endurance | `bun run scripts/stress-test.ts` | pass; numbers in [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md) |
| Autopilot play test | `bun run scripts/play-test.ts` | PASSED (40 s, 2 matches, 1 death, score 54, no console errors) |
| AI metrics | `bun run scripts/ai-metrics.ts <easy\|normal\|hard> 60 3` | see below |

All browser tests run against the production build (`vite preview`) in Microsoft Edge, headless.

## What the tests cover

**Unit (`tests/unit`)**
- Snake: continuous movement, turn-rate limit (no instant 180° turns), joystick release keeps heading, unstable zero input, trail sampling spacing, initial body length behind the spawn point, growth curve, soft/hard length limits, boost speed 1.5×, boost consumes length and stops at minimum length, boost drop food.
- Food: spawn inside arena, not inside bodies, population cap, pooling reuse, collection and growth values, death drops capped, boost drops.
- Save: defaults, versioned format, validation and clamping of bad values, corruption recovery, storage-unavailable fallback, match record stats, skin unlocking, settings persistence.

**Integration (`tests/integration/simulation.test.ts`)**
- Player collects food, grows progressively, boosts faster and leaves drops.
- Wall, enemy-body, self-body and head-on collisions; swept check catches a boost-speed head that jumps over a body in one step.
- Self-collision ignores the safe neck region; head-on eliminates both.
- Elimination credits the killer, releases capped food, stops the snake; bots respawn with clearance from player, enemies and walls; player death ends the match with a result.
- 12 bots in play: they move, collect food and stay in bounds; pause freezes the simulation; restart resets the match.

**AI (`tests/ai/ai.test.ts`)**
- Perception is finite; nearby food, enemies and open space drive decisions.
- State transitions: FORAGING, EXPLORING, HUNTING/INTERCEPTING, ESCAPING, COLLECTING_DROPS, RECOVERING, WALL_AVOIDANCE; hysteresis prevents rapid switching.
- Interception aims ahead of the target; threat detection ignores harmless snakes; no self-kill in a simple circle; boost is paid for and stops at minimum length.
- Difficulty changes think rate and accuracy, not speed or turn rate.
- Headless validation (`runHeadlessBatch`): deterministic for a seed; bots forage, fight and mostly survive; personality behaviours differ; difficulty ordering holds; wall crashes are rare.

**Browser (Playwright)**
- Desktop: menu render and WebGL renderer, difficulty selection saved across reload, match start (12 bots, 600+ food, live HUD), WASD steering in all four directions, arrow keys, Space boost consuming length with boost meter, mouse steering, Esc pause freezing `simTime`, resume, pause-button to main menu, game over results, new-best badge, saved record, play again, settings persistence and immediate effects (sound/vibration/minimap/left-handed/sensitivity/quality), no page scroll, no console errors.
- Mobile portrait and landscape: menu fits viewport, Play tappable, HUD/minimap/pause/boost inside viewport and not overlapping, floating joystick follows the touch and steers (dead zone keeps heading), release hides it, multi-touch (finger 1 steers while finger 2 holds BOOST, length decreases, releasing BOOST stops boost while steering continues), rotation during play keeps the run and layout, left-handed layout mirrors controls, touch pause/resume/game over/play again, no page scroll.
- Offline PWA (desktop and portrait): service worker activates and controls the page, versioned cache holds ≥ 6 of the 9 precached entries, manifest and icon reachable, with the network cut: reload shows the menu, a match runs and plays, the result and settings are saved to LocalStorage, a further offline reload shows the best score and the saved setting, and a fresh offline navigation opens the menu.

## Bugs found and fixed during development

1. Spawn trail was one spacing short (tail at 1956 instead of 1960) — `trailAcc` now starts at one spacing and trail points are offset correctly.
2. Duplicate death events collected after the match ended — events are consumed once (and tests consume them like the scene).
3. Self-collision falsely triggered on a boost-speed swept step (own trail along the step segment) — self checks now test only the current head position beyond the safe neck distance.
4. Bots briefly dodged a collision course without entering ESCAPING — ESCAPING now switches immediately on a real collision course.
5. Bots ignored food farther than ~200 units (pursuit pre-check) — the orbit check now applies only to near food (< 190 units).
6. Offline reload failed under `vite preview` because responses carry `Vary: Origin` while module-script requests send `Origin` — service worker cache lookups use `ignoreVary: true`.
7. Events queued by a debug kill between steps were dropped — non-running updates keep pending events and the scene consumes them every frame.
8. Portrait hint pill overlapped the boost button — moved above the bottom controls in portrait.

## AI metrics (60 s, seeds 101/202/303, bots only)

| Difficulty | Bot deaths per match | Kills per minute | Wall deaths | Food per minute | Aggressor hunt % | Tactician hunt % | Opportunist hunt % |
|---|---:|---:|---:|---:|---:|---:|---:|
| Easy | 1.33 | 1.33 | 0 | 627 | 41 % | 10 % | 1 % |
| Normal | 2.00 | 2.00 | 0 | 529 | 50 % | 27 % | 11 % |
| Hard | 4.33 | 4.33 | 0 | 526 | 54 % | 23 % | 27 % |

Personality differences on Normal: Aggressor hunts 50 % of the time and boosts about 8 times per life; Opportunist spends 71 % of its time on food and collects the most food per minute (61); Tactician stays alive longest and balances hunting and positioning. Hard produces more eliminations than Normal without changing speed, turn rate or length rules.

## Acceptance checklist (verified in this workspace)

Gameplay: snake control, body following, food, growth, boost, boost length cost, drops, wall / enemy / self collision, head-on, elimination, restart — verified by unit, integration and browser tests.

AI: exactly 12 bots at start in browser tests; three personalities; Easy / Normal / Hard; food seeking, avoidance, interception, wall avoidance, boost; same physics as the player — verified by AI tests, headless metrics and browser state checks.

Mobile: joystick, boost, multi-touch, portrait, landscape, left-handed, no overlap, no page scroll — verified in Chromium device emulation (not on real phones).

Interface: menu, settings, pause, resume, game over, scores, minimap — verified in browser tests.

Performance: fixed timestep, spatial hash, pooling, stress (20 bots), endurance (5 simulated minutes), autopilot play run — verified; no memory growth observed in the simulation process.

Offline: manifest, service worker, cache, offline reload and play, persistent settings and score — verified in the production build (desktop and portrait emulation).

Release: tests pass, production build passes, GitHub Pages workflow and docs present.

## Deployment verification

- Repository: https://github.com/HarshitK2007/snake-arena (public, branch `main`), Pages source = GitHub Actions.
- Workflow run 50281898019 ("Deploy Snake Arena to GitHub Pages"): **success** (build job including typecheck, 84 Vitest tests and production build, then deploy job).
- Live URL: https://harshitk2007.github.io/snake-arena/ — checked in headless Edge after deployment:
  - index, assets and `sw.js` return HTTP 200; all asset URLs are relative (`./assets/...`).
  - Service worker scope `https://harshitk2007.github.io/snake-arena/`, cache `snake-arena-7e6b80fe723e` with 9 entries.
  - Menu visible, renderer type 2 (WebGL); online match started with 12/12 bots and 901 food.
  - Network cut: reload shows the menu, offline match ran (12 bots), game over appeared and LocalStorage saved best score 50 with 1 match.
  - Mobile portrait emulation (390 × 844, touch): Play tapped, joystick steer active, heading 0.00, 12 bots, renderer type 2.
  - 0 console errors, 0 page errors.
