# QA report

Last updated: 2026-12-18. Every result below comes from an actual run in this
workspace. Nothing is copied from an expected result.

## Automated test results

| Suite | Command | Result |
|---|---|---|
| Typecheck | `bun x tsc --noEmit` | pass, 0 errors |
| Unit + integration + AI (Vitest) | `bun run test` | **6 files, 105 tests, all pass** |
| Browser: desktop (Playwright, Edge) | `bun x playwright test --project=desktop` | **17 passed** (16 desktop specs incl. abilities, enemy counter, leaderboard, reset progress and special face snakes + offline PWA) |
| Browser: mobile portrait 390 × 844 | `bun x playwright test --project=mobile-portrait` | **10 passed** (9 touch/layout specs incl. boundary camera and fullscreen + offline PWA) |
| Browser: mobile landscape 844 × 390 | `bun x playwright test --project=mobile-landscape` | **9 passed** |
| Production build | `bun run build` | pass; `dist/sw.js` generated with 12 precached entries (includes the three face photos) |
| Stress / endurance | `bun run scripts/stress-test.ts` | pass; numbers in [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md) |
| Autopilot play test | `bun run scripts/play-test.ts` | PASSED (40 s, 2 matches, 1 death, score 161, no console errors) |
| AI metrics | `bun run scripts/ai-metrics.ts <easy\|normal\|hard> 60 3` | see below |

All browser tests run against the production build (`vite preview`) in Microsoft Edge, headless.

## What the tests cover

**Unit (`tests/unit`)**
- Snake: continuous movement, turn-rate limit (no instant 180° turns), joystick release keeps heading, unstable zero input, trail sampling spacing, initial body length behind the spawn point, growth curve, soft/hard length limits, boost speed 1.5×, boost consumes length and stops at minimum length, boost drop food.
- Food: spawn inside arena, not inside bodies, population cap, pooling reuse, collection and growth values, death drops capped, boost drops.
- Save: defaults, versioned format, validation and clamping of bad values, corruption recovery, storage-unavailable fallback, match record stats, skin unlocking, settings persistence, enemy count (default 12, clamped to 4..24, saved, bad stored values repaired). Special face skins: start locked, never unlocked by score, unlock only with the right name (wrong name, empty name and normal skin id fail; case and outer spaces ignored), the unlocked skin is selected and stays saved.

**Abilities (`tests/integration/abilities.test.ts`)**
- Config: 3000 arena, 200 / 300 speed, 340°/s turn, 1200 food target.
- Pickups: placed inside the arena away from bodies at match start; collected on touch with an event; count capped and kept apart; uncollected pickup relocates after its lifetime; bots collect pickups with the same rules.
- Speed: both normal and boost speed multiplied by 1.6, no length cost, expires; timers pause with the game.
- 2× Food: growth and score doubled, expires back to normal.
- Shield: breaks on the first lethal touch (wall, enemy body, head-on), grace time, no death and no death event; shield protects in a head-on clash while the other snake dies.
- Invincible: passes through bodies, is clamped at walls without dying, survives self body overlap, expires and then a wall hit kills again; an enemy charging into an invincible player dies.
- AI: steers toward a nearby pickup instead of ignoring it; prefers food over a shield pickup when it already holds a shield.

**Integration (`tests/integration/simulation.test.ts`)**
- Player collects food, grows progressively, boosts faster and leaves drops.
- Wall, enemy-body, self-body and head-on collisions; swept check catches a boost-speed head that jumps over a body in one step.
- Self-collision ignores the safe neck region; head-on eliminates both.
- Elimination credits the killer, releases capped food, stops the snake; bots respawn with clearance from player, enemies and walls; player death ends the match with a result.
- 12 bots in play: they move, collect food and stay in bounds; pause freezes the simulation; restart resets the match.
- Enemy count: `startMatch({ botCount })` builds that many bots (clamped to 24), the config count is the default; a 24-bot match spawns bots and keeps running in bounds.

**AI (`tests/ai/ai.test.ts`)**
- Perception is finite; nearby food, enemies and open space drive decisions.
- State transitions: FORAGING, EXPLORING, HUNTING/INTERCEPTING, ESCAPING, COLLECTING_DROPS, RECOVERING, WALL_AVOIDANCE; hysteresis prevents rapid switching.
- Interception aims ahead of the target; threat detection ignores harmless snakes; no self-kill in a simple circle; boost is paid for and stops at minimum length.
- Difficulty changes think rate and accuracy, not speed or turn rate.
- Headless validation (`runHeadlessBatch`): deterministic for a seed; bots forage, fight and mostly survive; personality behaviours differ; difficulty ordering holds; wall crashes are rare.

**Browser (Playwright)**
- Desktop: menu render and WebGL renderer, enemy counter (default 12, + to 14, saved across reload, match starts with 14 bots, − works from the pause menu, stops at 24 and 4 with disabled buttons), difficulty selection saved across reload, match start (12 bots, 600+ food, 3+ pickups, live HUD), WASD steering in all four directions, arrow keys, Space boost consuming length with boost meter, mouse steering, Esc pause freezing `simTime`, resume, pause-button to main menu, game over results, new-best badge, saved record, play again, settings persistence and immediate effects (sound/vibration/minimap/left-handed/sensitivity/quality), no page scroll, no console errors, abilities (chips hidden at start, all four chips shown with countdowns when granted, faster distance with Speed, shield breaks once at the wall with grace time, second wall hit after grace is lethal, invincible keeps the snake alive at the wall).
- Mobile portrait and landscape: boundary camera (player at screen middle in the open field; at the left wall and the top wall the camera shifts so the view shows 10–140 world units outside the wall, the wall and a strip outside it are on screen, the snake stays inside the wall and off the screen middle), menu fits viewport, Play tappable, HUD/minimap/pause/boost inside viewport and not overlapping, floating joystick follows the touch and steers (dead zone keeps heading), release hides it, multi-touch (finger 1 steers while finger 2 holds BOOST, length decreases, releasing BOOST stops boost while steering continues), rotation during play keeps the run and layout, left-handed layout mirrors controls, touch pause/resume/game over/play again, no page scroll.
- Leaderboard (desktop, and inside the mobile layout test): 5 rows sorted by length, each row has a snake colour dot and coloured name, the box is see-through (alpha 0.1–0.6) in the top-right area; when 8 bots are removed the player row appears as **You**. Mobile: the leaderboard is inside the viewport and does not overlap the boost button, minimap, pause, fullscreen button or stats.
- Secret face snakes (desktop): only one hidden snake button exists (no image, `?` mark, title "Secret snake") and no face snake buttons; the code dialog has no snake name in its text, shows a `?` (no face), hint "Type the code here.", placeholder "Type code"; a wrong code shows "Wrong code. Try again." and does not unlock; `  SUHANA ` unlocks Suhana (face revealed, "Suhana unlocked!", 30 confetti pieces), closes the dialog, marks the face button unlocked and selects Suhana (saved in LocalStorage); one hidden snake button stays; the same dialog unlocks Garima, Jiya, Modi, Dhruv and Harshit with their codes (`  GODMODI ` shows Modi's face and "Modi unlocked!", ` DHRUV ` and `Harshit` show their faces); then no hidden button remains and six face snakes are shown; a match with Suhana shows the Suhana snake in play and the leaderboard player row reads **Suhana** (not "You"); a match with Modi shows the god snake in play and the leaderboard row reads **Modi**.
- New special snake looks (desktop screenshots): Jiya's food shot flies ahead of her head; with Garima a nearby enemy snake is drawn as a rainbow body while Garima is fat; Dhruv shows a bone spine with ribs instead of a round body; Harshit shows a fat blue body with a slightly thicker tail.
- Special snake traits (unit tests, `tests/unit/special.test.ts`): Dhruv's palette is `skeleton`, faster than normal (but below boost speed), normal radius, and over 200 foods about half work (failed food is eaten, gives no growth and is not counted as eaten); Jiya fires a food shot after the start delay, it passes through a bot's body with no death, lands as a normal food item; Garima is flagged fat and `rainbowEnemies`, has 1.5× radius and collision radius and is slower than normal; Harshit has the `harshit` code, is fat and slower with 1.5× radius, gets 2× growth from food and stays 2× with the 2× Food ability (no 4×).
- God snake (unit tests): the palette is marked `god` and its code is `godmodi`; its normal and boost speed are higher than a normal snake; it survives driving into the arena wall and stays inside; in a head-on clash it lives and the other snake dies with the god snake credited for the kill; when it cuts another snake's body that snake dies and the god snake lives; food gives 2× the normal growth (a normal snake gets 1×).
- Fullscreen (portrait and landscape): the fullscreen button is visible on touch devices and hidden on desktop; tapping enters fullscreen (exit icon and label), tapping again exits.
- Reset progress (desktop, unit test): the Settings screen has a Reset progress button that first opens a confirm box; Cancel keeps the save; Reset clears best score, longest snake, longest time, total matches, total kills and unlocked snakes (back to Lime, Azure, Amber, Lime selected), hides all six secret snakes behind the one `?` button, locks the score skins again, shows a "Progress reset." toast, keeps settings, difficulty and enemy count, and stays reset after a reload.
- Offline PWA (desktop and portrait): service worker activates and controls the page, versioned cache holds ≥ 6 of the 12 precached entries, manifest and icon reachable, with the network cut: reload shows the menu, a match runs and plays, the result and settings are saved to LocalStorage, a further offline reload shows the best score and the saved setting, and a fresh offline navigation opens the menu.

## Bugs found and fixed during development

1. Spawn trail was one spacing short (tail at 1956 instead of 1960) — `trailAcc` now starts at one spacing and trail points are offset correctly.
2. Duplicate death events collected after the match ended — events are consumed once (and tests consume them like the scene).
3. Self-collision falsely triggered on a boost-speed swept step (own trail along the step segment) — self checks now test only the current head position beyond the safe neck distance.
4. Bots briefly dodged a collision course without entering ESCAPING — ESCAPING now switches immediately on a real collision course.
5. Bots ignored food farther than ~200 units (pursuit pre-check) — the orbit check now applies only to near food (< 190 units).
6. Offline reload failed under `vite preview` because responses carry `Vary: Origin` while module-script requests send `Origin` — service worker cache lookups use `ignoreVary: true`.
7. Events queued by a debug kill between steps were dropped — non-running updates keep pending events and the scene consumes them every frame.
8. Portrait hint pill overlapped the boost button — moved above the bottom controls in portrait.
9. Head-on check ran after the body check, so a symmetric clash killed one snake as a body hit — head-on now runs first and kills both.
10. Duplicate `debugGoal` getter in `AIController` (typecheck error) — removed the extra one.
11. Play-test autopilot used short look-ahead (150 units) and died before the pause/rotation checks at the new speed — steering now scores candidate headings by free road with predicted enemy heads; rotation window uses invincibility; pause check waits for a running match.
12. Flaky abilities e2e test: the snake could hit a wall in the frame when invincibility ended — the test now steers to the arena centre while it waits for invincibility to end.
13. Loading the face photos in the Phaser preload/loader delayed the first gameplay frames (timing-based tests failed) — photos now load on demand with the browser image loader and `textures.addImage`, so the scene starts with no extra delay.
14. Flaky mouse steering e2e test: a spawn near a wall made the boundary camera shift, so the player was not at the cursor aim centre; random bots could also end the run mid-test (the failure snapshot showed the Eliminated screen) — the test now starts the snake in the arena centre and makes it invincible for the short test.
15. Two older tight assertions flaked when random food sat at the spawn point: after "Play again" the fresh score could be 2 instead of 0, and after releasing boost the length could grow by food — the tests now check that the score is far below the old run, and that boost ends on release.
16. Boost length checks (desktop Space test, mobile multi-touch test) assumed no food was eaten during the boost — both now compute length consumed from body length, pending growth and collected growth, and the multi-touch test makes the player invincible for the short test so a random bot or wall cannot end the run.

## AI metrics (3000 arena, 200 / 300 speed, pickups on, 60 s, seeds 101/202/303, bots only)

Head-on deaths now count both snakes (both die in a symmetric clash), so death counts are higher than before this change.

| Difficulty | Bot deaths per match (wall / body / head-on) | Kills per minute | Wall deaths | Food per minute | Aggressor hunt % | Tactician hunt % | Opportunist hunt % |
|---|---:|---:|---:|---:|---:|---:|---:|
| Easy | 4.67 (0 / 4 / 10) | 2.00 | 0 | 1300 | 33 % | 7 % | 0 % |
| Normal | 9.00 (0 / 17 / 10) | 6.33 | 0 | 1162 | 49 % | 35 % | 6 % |
| Hard | 6.33 (0 / 12 / 7) | 4.33 | 0 | 1147 | 48 % | 33 % | 30 % |

Note: with 3 seeds Normal records more kills than Hard (6.33 vs 4.33; over 6 seeds Normal 4.83, Hard 5.00 — close). Personality differences hold at every difficulty: Aggressor hunts about half of the time, Opportunist spends most time on food and collects the most, Tactician has the longest life. No bot hits a wall in these runs.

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
- Workflow run 50281898019 ("Deploy Snake Arena to GitHub Pages"): **success** (build job including typecheck, 84 Vitest tests and production build, then deploy job). Later runs: see below.
- Live URL: https://harshitk2007.github.io/snake-arena/ — checked in headless Edge after deployment:
  - index, assets and `sw.js` return HTTP 200; all asset URLs are relative (`./assets/...`).
  - Service worker scope `https://harshitk2007.github.io/snake-arena/`, cache `snake-arena-7e6b80fe723e` with 9 entries.
  - Menu visible, renderer type 2 (WebGL); online match started with 12/12 bots and 901 food.
  - Network cut: reload shows the menu, offline match ran (12 bots), game over appeared and LocalStorage saved best score 50 with 1 match.
  - Mobile portrait emulation (390 × 844, touch): Play tapped, joystick steer active, heading 0.00, 12 bots, renderer type 2.
  - 0 console errors, 0 page errors.
