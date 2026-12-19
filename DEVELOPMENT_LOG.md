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

## Phase 14 — Sharper turns, smaller arena, faster speed, more food, abilities

- Request: sharper turns, smaller arena, abilities, faster speed, 2× food, shield (breaks after one touch), invincible.
- `src/config.ts`: arena 4000 → 3000 (grid 150), normal / boost speed 160 / 240 → 200 / 300, max turn rate 180 → 340°/s, food target 900 → 1200 (hard cap 1800). Camera zoom and minimap radius adjusted for the smaller arena.
- Abilities as map pickups that activate on touch (no extra button; works the same on phone and desktop): `speed` (1.6× for 6 s, free), `double` (2× food growth and score for 10 s), `shield` (absorbs one deadly touch, breaks, 0.7 s grace), `invincible` (5 s: passes through snakes, clamped inside walls, ghost look). New `PowerupManager` (pooled, max 6 on map, 4 at start, 260-unit spacing, 30 s lifetime then relocates). Bots score pickups in the AI utility layer and steer to them.
- Head-on check moved before the body check so a symmetric clash kills both snakes instead of crediting one as a body hit.
- HUD countdown chips (`#ab-speed`, `#ab-double`, `#ab-shield`, `#ab-invincible`), toasts on collect and shield break, particles and rings, sound and vibration hooks. Debug API `grantAbility(kind)`.
- New `tests/integration/abilities.test.ts` (17 tests: config values, pickup placement/collection/cap/spacing/lifetime, bots collect pickups, speed, 2× food, shield on wall/body/head-on, invincible pass-through and wall clamp and expiry, AI pickup seeking and shield preference). Existing tests updated for the new config.
- Bugs fixed while testing: duplicate `debugGoal` getter in `AIController`; test geometry assumptions (time to wall at the new speed, growth decay before assertion, bot head-on order); 2x food test drove into the wall during the 10 s wait; autopilot `scripts/play-test.ts` reworked (clearance scoring with predicted enemy heads, invincibility only during the rotation window, pause check waits for a running match) because the old script died before the rotation/pause checks in the denser arena.
- Results: `tsc --noEmit` clean; Vitest **101/101** pass (6 files); Playwright **28/28** pass (desktop 13 incl. new abilities spec, portrait 8, landscape 7); `stress-test.ts` pass (12 bots 0.39 ms avg, 20 bots 0.62 ms, 20 bots long bodies 1.18 ms avg, heap flat); `play-test.ts` PASSED (40 s, 2 matches, 1 death, score 161, 139 fps avg, 0 errors); AI metrics (60 s, seeds 101/202/303): Easy 2.0, Normal 6.33, Hard 4.33 bot kills/min, 0 wall deaths, personality differences kept. Head-on deaths now count both snakes, so bot deaths per match are higher than before (4.7 / 9.0 / 6.3).
- Screenshots of the ability HUD chips, pickups on the map, ghost rendering and mobile portrait gameplay inspected.

## Phase 15 — Enemy counter

- Request: a counter to increase the enemy count.
- Main menu has an **Enemies** row with **−** / **+** buttons and a value from 4 to 24 (default 12). Buttons disable at the limits. The value is saved in LocalStorage (`enemyCount`, old saves get 12) and is read when a match starts.
- `Simulation.startMatch` takes an optional `botCount` (clamped to 24 by the simulation); `App.startMatch` passes the saved value. `config.ts` exports `ENEMY_COUNT_MIN`, `ENEMY_COUNT_MAX`, `ENEMY_COUNT_DEFAULT`.
- Tests: save unit test for clamping and defaults, integration tests for the `botCount` option and a 24-bot match start (5 s, no errors), desktop Playwright test (default 12, + to 14, saved across reload, match starts with 14 bots, − back to the menu, limits 24 and 4 with disabled buttons). Menu screenshots inspected on desktop, portrait and landscape; the counter sits next to the difficulty hint in landscape.
- Results: `tsc` clean; Vitest **104/104** pass; Playwright **29/29** pass (desktop 14, portrait 8, landscape 7).

## Phase 16 — Boundary camera

- Request: on handheld the boundary is hard to see. Keep the player in the middle always, but near the boundary the camera must move so the boundary is fully visible.
- `ArenaScene`: the follow target is clamped to the arena with a margin so the view never stops short of a wall — when the player comes within `halfView - margin` of a wall, the camera stops following and shifts. `margin = min(0.2 * halfMinView, 140)` world units (about 10 % of the smaller screen side, max 140), so the red wall line sits inside the screen with a strip of space outside it. Camera bounds are expanded by the same maximum so Phaser does not undo the margin. Culling rect and mouse steering view centre now use the applied (clamped) camera position.
- World outside the arena is filled with a dark red band (`0x2a0d13`) so the boundary is easy to tell from the play field.
- Camera follow smoothing raised from 8 to 12 (the player lags about 17 world units at normal speed instead of 25).
- Debug state has a new `camera` field (`x, y, zoom, left, top, right, bottom`).
- New Playwright test on portrait and landscape: player in the screen middle at the arena centre; at the left wall and top wall the view shows at least 10 units outside the wall (max 140), the wall is on screen with the snake inside it, and the player is no longer in the middle. Screenshots inspected on both orientations.
- Fixed a flaky abilities e2e test (snake could hit a wall in the frame when invincibility ended): the test now steers to the arena centre while it waits.
- Results: `tsc` clean; Vitest 104/104; Playwright **31/31** pass (desktop 14, portrait 9, landscape 8).

## Phase 17 — Leaderboard and fullscreen

- Request: a transparent leaderboard in the top-right corner (top 5, "You" for the player, colours for the NPCs) and a fullscreen mode for handheld.
- Leaderboard: `<ol id="leaderboard">` under the boost meter in the HUD right column (mirrored to the left side in left-handed layout). `ArenaScene.topLeaders()` takes the five longest living snakes (longest first, ties keep spawn order so the player is first among equal lengths) and passes them in `HudState.leaders`; `UIManager.updateLeaderboard` rebuilds the rows only when the data changes. Each row: colour dot and name in the snake's body colour, length at the right; the player's row shows **You** with a green tint. Background alpha 0.32 (see-through). Compact sizes in the short landscape layout.
- Fullscreen: `<button id="btn-fullscreen">` in a `.hud-buttons` row left of Pause. Shown only when the device has a coarse pointer (touch screen) and `document.fullscreenEnabled`; hidden on desktop. Toggles `document.documentElement.requestFullscreen({ navigationUI: 'hide' })` / `document.exitFullscreen()`; icon and label switch on `fullscreenchange`.
- Tests: desktop Playwright test (button hidden on desktop, 5 rows, sorted by length, every row has a snake colour, alpha between 0.1 and 0.6, box at the top right, after 8 bots are removed the player row shows "You"); mobile portrait and landscape tests (leaderboard inside the viewport and clear of boost, minimap, pause, stats and fullscreen buttons, in the right half above the boost button; fullscreen button enters fullscreen with the exit icon and leaves again). One test bug fixed: `/on/` matched "icon-btn", now checks the class list.
- Results: `tsc` clean; Vitest 104/104; Playwright **34/34** pass (desktop 15, portrait 10, landscape 9). Screenshots of gameplay with the leaderboard (desktop, portrait, landscape, left-handed) and the fullscreen button inspected.

## Phase 18 — Special face snakes

- Request: three special snakes from three photos (Suhana, Garima, Jiya). Each is free to unlock but asks for a name; it unlocks only with the matching name (case does not matter). The body uses a colour gradient from the photo, the head uses the cropped face, unlocking plays an animation, and the leaderboard shows that name instead of "You".
- Faces: the three photos were cropped around the face and saved as 160 × 160 round PNGs with a coloured ring in `public/faces/` (`suhana.png`, `garima.png`, `jiya.png`). The originals stay out of the build.
- `src/config.ts`: `Palette` gets optional `gradient`, `face` and `unlockName`; `SNAKE_PALETTES` gets three new entries (Suhana amber/caramel, Garima peach/brown, Jiya tan/foliage green).
- `SaveManager`: special skins start locked and are never unlocked by score (`unlockScore` loop skips them). New `unlockSpecialSkin(id, name)` compares the trimmed name in lower case, saves and selects the skin on success. Old saves stay valid.
- Menu: locked special skins open a name dialog (`#unlock-modal`) with the face, an input field and Unlock / Cancel. A wrong name shows an error and shakes the card. A right name glows the card, spins the face and throws 30 gradient confetti pieces for 1.5 s, then closes and shows a toast. Special buttons show the face picture in the colour picker.
- Game: `ArenaScene` draws gradient bodies for special skins (colour per body segment from head to tail), loads the face photo on demand (no startup delay) and draws it as the head (no drawn eyes). The leaderboard uses the gradient for the dot and the skin name ("Suhana", "Garima", "Jiya") for the player row instead of "You".
- Tests: unit test for the name check (wrong names, case, spaces, no score unlock, saved selection); desktop Playwright test (3 locked face skins, wrong name rejected with error, "  SUHANA " unlocks with animation and selects, Garima and Jiya unlock too, leaderboard row shows "Suhana"). Three older flaky e2e checks stabilised: mouse steering starts the snake in the arena centre (a near-wall spawn made the boundary camera move the aim point); the play-again score check allows food eaten right at spawn; the boost release check no longer fails when food adds growth.
- Fixed a startup slowdown: loading the face photos through the Phaser loader at scene create delayed the first frames and broke timing-based tests; photos now load on demand with `textures.addImage`.
- Results: `tsc` clean; Vitest **105/105** pass; Playwright **35/35** pass (desktop 16, portrait 10, landscape 9). Screenshots of the menu with face skins, the unlock animation, the Suhana snake in play and the leaderboard with "Suhana" inspected. Not tried on a real phone.

## Phase 19 — One hidden snake unlocked by code

- Request: show only one hidden snake with no face and no name hint. Ask for a code instead of a snake name. The code decides which snake unlocks. After one unlock, one hidden snake stays until all three are unlocked.
- Menu: `UIManager.renderSkins` skips locked special skins and adds one mystery button (dashed gold circle with `?`, `data-skin="secret"`, title "Secret snake") while any of the three is still locked. Unlocked face snakes stay in the picker as normal selected-able skins.
- Code dialog: title "Secret snake", hint "Type the code here.", input placeholder "Type code", error "Wrong code. Try again.". No snake name appears anywhere before the unlock. `App` tries the code against each locked special snake (`SaveManager.unlockSpecialSkin`); the matching one is saved and selected. On success the dialog shows the face and "<Name> unlocked!", hides the input form, glows, spins the face and throws 30 confetti pieces for 1.5 s, then closes. The next locked snake then stands behind the single mystery button.
- Tests: desktop Playwright test rewritten (one `?` button with no image and no name, dialog text has no snake names, wrong code rejected, `  SUHANA ` unlocks Suhana with reveal and animation, one mystery button stays, Garima and Jiya unlock via the same box, no mystery button after all three, leaderboard row shows "Suhana"). The unlock animation screenshot and hidden-button/dialog screenshots were inspected.
- Also stabilised more flaky e2e checks: desktop mouse steering and mobile multi-touch now make the player invincible for the short test (random bots could end the run mid-test, the page snapshot showed the Eliminated screen); boost length checks on desktop and mobile now subtract food growth using `growth` and `pendingGrowth` in the debug state instead of assuming no food is eaten.
- Results: `tsc` clean; Vitest **105/105** pass; Playwright **35/35** pass (desktop 16, portrait 10, landscape 9). Not tried on a real phone.

## Phase 20 — God snake

- Request: add a god snake from a new photo. It never dies, always gets 2× food, moves faster than other snakes, and any snake it cuts or hits dies. Its code is `godmodi`.
- Face: the new photo was cropped around the face and saved as a 160 × 160 round PNG with a saffron ring in `public/faces/modi.png`. The original stays out of the build.
- `src/config.ts`: `Palette` gets optional `god`; new palette `modi` (name "Modi", saffron/cream/green gradient, face `./faces/modi.png`, `unlockName: 'godmodi'`, `god: true`). `SnakeConfig` gets `godSpeedMultiplier` (default 1.35).
- `Snake`: `isGod` getter; god speed multiplier applies to normal and boost speed in `currentSpeed`, `speed` and `advance`.
- `Simulation`: the god snake cannot die in `tryMarkDeath` (wall, own body, other bodies, head-on); it is clamped inside the arena wall; `collectFood` always applies the 2× food multiplier; in head-on clashes the other snake dies with the god snake as killer; in head vs body checks the god snake cuts through and the touched snake dies (the god snake keeps checking other bodies). Other snakes that hit the god snake's body die as before and credit the god snake.
- `ArenaScene`: a gold ring circles the god snake's head.
- Tests: new `tests/unit/god.test.ts` (palette and code, faster speed, wall survival, head-on win, body cut kill with credit, 2× food growth vs normal snake); `tests/unit/save.test.ts` checks `modi` stays locked for high scores and opens only with `godmodi` (not `modi`); desktop Playwright unlock test extended (dialog has no hint about `modi` or `godmodi`, all four face snakes unlock with their codes, `  GODMODI ` unlocks Modi with his face and name, leaderboard row reads "Modi").
- Results: `tsc` clean; Vitest **111/111** pass; Playwright **35/35** pass (desktop 16, portrait 10, landscape 9); build includes `faces/modi.png` in `dist/sw.js` (13 precached entries). Not tried on a real phone.

## Phase 21 — Reset progress

- Request: add an option to reset progress: clear all unlocked snakes and set the best score to 0.
- `SaveManager.resetProgress()`: builds fresh default data (best score, longest snake, longest time, total matches, total kills = 0; unlocked snakes back to Lime, Azure, Amber; selected skin = Lime) but keeps settings, difficulty and enemy count, then saves.
- Settings screen: new red `Reset progress` button (`#btn-reset-progress`). A first tap opens a confirm box (`#reset-confirm`) with a warning and Cancel / Reset buttons; Cancel closes it and changes nothing. Reset calls `App.onResetProgress` (saves, applies settings, refreshes the menu view, plays a sound), closes the box and shows a "Progress reset." toast. The confirm box closes when Settings opens.
- Tests: unit test for `resetProgress` (records, unlocks and selection cleared; settings, difficulty and enemy count kept; saved to storage); desktop Playwright test (seeded save with score 9000 and all skins, Cancel keeps it, confirm clears it with the toast, menu shows best 0, secret snakes hidden again behind the one `?` button, Violet locked again, Lime selected, enemy count and settings kept, reset stays after reload).
- Results: `tsc` clean; Vitest **112/112** pass; Playwright **36/36** pass (desktop 17, portrait 10, landscape 9). Screenshot of the confirm box inspected. Not tried on a real phone.

## Phase 22 — Dhruv, Jiya, Garima and Harshit special traits

- Request: (1) use the first photo for a new Dhruv snake: skeleton body, slightly faster, food works with 50-50 chance; (2) Jiya produces food herself and shoots it ahead, food does no damage; (3) Garima makes all enemy snakes rainbow coloured, and Garima is fat and slow too; (4) add Harshit from the second photo: fat, 2× food, slow, slightly thick rear. Codes: `dhruv`, `harshit`.
- Faces: `public/faces/dhruv.png` and `public/faces/harshit.png` (160×160 round crops with halo and ring; bone-beige ring for Dhruv, blue ring for Harshit).
- `src/config.ts`: `Palette` gets optional `skeleton`, `speedFactor`, `fat`, `thiccAss`, `foodChance`, `foodMultiplier`, `foodShot`, `rainbowEnemies`. `SnakeConfig` gets `fatRadiusMultiplier` (1.5), `foodShotInterval` (1.6), `foodShotSpeed` (460), `foodShotRange` (280). Garima gets `fat`, `speedFactor: 0.8`, `rainbowEnemies`; Jiya gets `foodShot`; new palettes `dhruv` (skeleton, `speedFactor: 1.15`, `foodChance: 0.5`, code `dhruv`) and `harshit` (fat, thiccAss, `speedFactor: 0.8`, `foodMultiplier: 2`, code `harshit`).
- `src/snake/Snake.ts`: `radius` (and so collision radius) is multiplied by `fatRadiusMultiplier` for fat snakes; `applySpeed` now also applies `palette.speedFactor` (god and Speed ability stack as before).
- `src/world/Simulation.ts`: Dhruv's food chance rolls the shared RNG after the food is removed; failed food gives no growth, no score and no `foodEaten`; food multiplier is the max of palette multiplier (Harshit 2) and 2× Food ability / god 2×, so no 4×. Jiya's `FoodShot` list: after a 0.7 s start delay then every `foodShotInterval`, a shot spawns ahead of her head, moves at `foodShotSpeed`, passes through snakes (no collision or damage) and lands as normal food after `foodShotRange` or at the wall. Shots reset on new match and stop.
- `src/game/ArenaScene.ts`: food shots drawn as a bright pellet with a short trail in `foodGfx`. Enemies are drawn with a moving rainbow gradient when the player's palette has `rainbowEnemies`. Dhruv's body is drawn as a bone spine line with cross ribs and knob ends. Harshit's tail gets a smooth wider radius over the last 35% of the body (up to 1.55×, visual only). `drawSnakes` now receives `timeMs`.
- Tests: new `tests/unit/special.test.ts` (5 tests: Dhruv code/look/speed/size and 50-50 food over 200 attempts, Jiya shot flight/no damage/landing as food, Garima fat/slow/rainbow flag, Harshit code/look/2× food/ability no stack/fat slow). `tests/unit/save.test.ts` checks Dhruv/Harshit locked at start, unlocked by score never, and only with their own codes. Desktop unlock test now covers six specials, checks the Dhruv and Harshit face images and adds screenshots for Jiya, Garima, Dhruv and Harshit matches.
- Docs: `README.md`, `docs/QA_REPORT.md`, `docs/KNOWN_LIMITATIONS.md`.
- Results: `tsc` clean; Vitest **117/117** pass (8 files); Playwright **36/36** pass (desktop 17, portrait 10, landscape 9); desktop unlock spec re-run after screenshot timing tweak passes. Screenshots inspected: Garima rainbow enemies, Dhruv skeleton body, Harshit fat body with thick tail, Jiya food shot, both new face crops. Not tried on a real phone.

## Blockers / not verified

- Real Android / iOS device testing.
- Firefox / Safari.
