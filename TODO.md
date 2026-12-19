# TODO — Snake Arena

Status as of 2026-12-18. `[x]` = done and verified in this workspace. `[ ]` = not done or not verified.

## Core game

- [x] Phaser 4 + TypeScript + Vite project, `base: './'` build
- [x] 3000 × 3000 arena with grid and visible walls (reduced from 4000 on request)
- [x] Player movement: fixed 60 Hz step, 200 / 300 speed, 340°/s turn limit (sharp turns)
- [x] Trail-based body following, progressive growth, soft 420 / hard 600 limits
- [x] Food: normal, large, death drops, boost drops; population 1200 with hard cap; pooling (2× food on request)
- [x] Ability pickups on the map: Speed (1.6× for 6 s), 2× Food (10 s), Shield (breaks after one touch, 0.7 s grace), Invincible (5 s, ghost, passes bodies, wall clamp); HUD countdown chips; bots use them
- [x] Collisions: wall, enemy body, own body (safe neck distance), head-on; swept check for fast heads
- [x] Elimination, killer credit, capped drops, bot respawn with clearance
- [x] Boost: 1.5× speed, length cost, drops, minimum length guard
- [x] Score, match result, restart, return to menu

## AI

- [x] Enemy counter in the menu: 4 to 24 bots (default 12), saved on the device, used at match start
- [x] Camera: player centred in the open field; near a wall the camera shifts so the boundary and a dark red band outside it are fully visible
- [x] Transparent top-5 leaderboard in the top-right corner (player = You, NPCs in their own colours)
- [x] Fullscreen button in the HUD on handheld (touch) devices
- [x] 12 bots at match start by default
- [x] Personalities: Aggressor, Tactician, Opportunist (shuffled each match)
- [x] Difficulty Easy / Normal / Hard from the main menu (decision quality only, same physics)
- [x] FSM + utility + hysteresis, predictive avoidance, interception, escape, wall avoidance
- [x] Finite local perception through spatial queries
- [x] Headless AI metrics and automated validation

## Controls and UI

- [x] Floating virtual joystick (sensitivity, dead zone, left-handed)
- [x] Separate hold-to-boost button, multi-touch with joystick
- [x] Portrait and landscape layouts, rotation mid-match
- [x] Desktop: WASD / arrows, mouse steering, Space boost, Esc pause
- [x] Main menu with snake preview, difficulty, best score, skins, settings
- [x] HUD: score, length, time, pause, minimap (nearby enemies), boost meter
- [x] Pause menu, game-over screen (score, max length, survival time, eliminations, personal best, new best badge)
- [x] Settings: sound, vibration, minimap, left-handed, sensitivity, visual quality
- [x] Audio effects and optional vibration
- [x] PWA icons

## Saving and PWA

- [x] Versioned, validated LocalStorage save with corruption recovery and memory fallback
- [x] Manifest, icons, service worker with versioned cache and update toast
- [x] Offline play verified on the production build (desktop and portrait emulation)
- [x] Offline persistence of score and settings verified

## Quality

- [x] Vitest: 105/105 pass (unit, integration including abilities and enemy count, AI)
- [x] Playwright: desktop 16/16, portrait 10/10, landscape 9/9 pass
- [x] Stress: 20 bots, long bodies, dense food; endurance 5 simulated minutes
- [x] Autopilot browser play test passed
- [x] Production build passes, tsc clean
- [x] README, DEVELOPMENT_LOG, QA report, performance report, known limitations

## Remaining

- [x] Push repository to GitHub and deploy the Pages workflow; verify the live URL (https://harshitk2007.github.io/snake-arena/, workflow run 50281898019 succeeded, live online/offline/mobile checks passed)
- [ ] Test on real Android and iOS devices (multi-touch, rotation, backgrounding, audio unlock)
- [ ] Test in Firefox and Safari
- [ ] Optional: music track and music toggle (currently no music)
- [ ] Optional: confirm Canvas fallback rendering behaviour (Phaser `AUTO` currently resolves to WebGL in tests)
