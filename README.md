# Snake Arena

A single-player, mobile-first snake survival arcade game. Grow, boost, grab ability pickups, outsmart **12 AI snakes** and survive in a 3000 × 3000 arena. Runs fully in the browser, works offline as an installable PWA, and keeps all data on the device.

**Play online:** https://harshitk2007.github.io/snake-arena/

Built with **Phaser 4**, **TypeScript**, **Vite**, **Vitest** and **Playwright**.

---

## Play

- **Touch (phones and tablets):** touch and drag anywhere on the play field to steer with the floating joystick. Hold the **BOOST** button with a second finger to speed up.
- **Desktop:** `W A S D` or arrow keys, or move the mouse to steer. Hold `Space` to boost. `Esc` or `P` to pause.

Base speed is 200 units/s and a snake can turn 340° per second, so turns are quick. Boost is 1.5× faster but burns length over time and leaves small food drops behind. You cannot boost below the minimum length. Kill rivals by making their heads hit your body, then collect the food they drop.

### Enemy counter

The **Enemies** counter in the main menu sets how many AI snakes play in the match. Use **−** and **+** to change it from 4 to 24 (default 12). The value is saved on the device and is used for the next match.

### Abilities

Glowing ability pickups appear on the map. Touch one to get its ability at once (the AI snakes can collect and use them too):

- **Speed** (yellow bolt): move 1.6× faster for 6 seconds, for free (no length cost, stacks with boost).
- **2× Food** (orange dots): every food gives twice the growth and score for 10 seconds.
- **Shield** (blue diamond): blocks the next deadly hit (wall, body or head-on). It breaks on that touch and gives 0.7 seconds to get away.
- **Invincible** (purple triangle): for 5 seconds you pass through all snakes and cannot die at the walls (the snake is clamped inside the arena and drawn as a ghost).

Active abilities are shown as chips with a countdown under the HUD. Uncollected pickups move to a new spot after 30 seconds.

## Features

- Autonomous AI opponents (12 by default) with three personalities (**Aggressor**, **Tactician**, **Opportunist**) and three difficulty levels (**Easy**, **Normal**, **Hard**). A menu counter sets the enemy count from 4 to 24 and saves it.
- Fixed 60 Hz simulation, spatial hash broad phase, object pooling, swept collision checks for fast movement.
- Smooth trail-based snake bodies, progressive growth with soft and hard length limits.
- Smart camera: the player stays in the middle of the screen in the open field. Near the arena wall the camera stops following and shifts so the whole boundary is visible, with a dark red danger band outside the wall.
- Four ability pickups (Speed, 2× Food, Shield, Invincible) with timers, shield break, ghost rendering and HUD countdown chips. Bots use pickups too.
- Virtual joystick (floating, adjustable sensitivity, left-handed layout), multi-touch boost button, portrait and landscape layouts.
- Main menu, HUD, minimap (nearby enemies only), pause, game-over screen with new-record badge, settings.
- **Reset progress** in Settings: clears your best score, records and all unlocked snakes (the secret snakes lock again and the selected snake goes back to Lime). It asks for a confirm tap first. Settings, difficulty and enemy count stay the same.
- Transparent top-5 leaderboard in the top-right corner: the five longest living snakes, longest first. Your row says **You**; other snakes show their own colour and name.
- **Fullscreen button** in the HUD on handheld (touch) devices, next to Pause, where the browser supports fullscreen. Tap it to enter fullscreen, tap again to exit.
- **Six secret face snakes** (Suhana, Garima, Jiya, Modi, Dhruv, Harshit): the picker shows only one hidden snake button with a `?` and no hint. Tap it and type a code in the box; the code picks which snake unlocks (`suhana`, `garima`, `jiya`, `godmodi`, `dhruv` or `harshit`; case does not matter). A wrong code shows an error. A right code reveals the face and name with a short animation and selects the snake; then one hidden snake remains for the others. Each snake has a colour gradient taken from its photo and its face as the head. With one of these snakes the leaderboard shows that name instead of **You**. Special traits:
  - **Modi** (code `godmodi`): the god snake. It cannot die, always gets 2× food and moves faster than other snakes. When it cuts or meets another snake, the other snake dies.
  - **Dhruv** (code `dhruv`): his body is a skeleton (bone spine with ribs). He moves slightly faster, and food only works half the time (failed food gives nothing).
  - **Jiya** (code `jiya`): she shoots food ahead from her head every 1.6 s. The shot does no damage to any snake and lands as normal food.
  - **Garima** (code `garima`): all enemy snakes turn rainbow coloured. She is fat (wider body and hit area) and slower.
  - **Harshit** (code `harshit`): he is fat and slower, his food gives 2× growth (the 2× Food pickup does not stack to 4×), and his tail end is a little thicker.
  - **Suhana** (code `suhana`): a normal face snake.
- Local WebAudio sound effects (no audio files) and optional vibration.
- Versioned, validated LocalStorage save with corruption recovery and an in-memory fallback.
- PWA: web manifest, icons, generated service worker with a content-hash cache version and a safe update prompt.

## Quick start

Requires [Bun](https://bun.sh) 1.4+ (Node 20+ also works with npm equivalents).

```bash
bun install
bun run dev        # development server on http://127.0.0.1:5173
bun run build      # typecheck + production build into dist/ (also generates dist/sw.js)
bun run preview    # serve the production build on http://127.0.0.1:4173
```

## Tests and tools

```bash
bun run test            # Vitest: unit, integration and headless AI tests (104 tests)
bun run test:e2e        # Playwright: desktop, mobile portrait, mobile landscape, offline PWA
bun run scripts/ai-metrics.ts normal 60 3   # AI behaviour metrics (difficulty, seconds, seeds)
bun run scripts/stress-test.ts              # 12/20-opponent stress and 5-minute endurance run
bun run scripts/play-test.ts                # autopilot plays a real match in Edge (needs `bun run preview`)
bun run icons                               # regenerate PWA icons
```

Playwright uses the locally installed **Microsoft Edge** (`channel: 'msedge'`), so no browser download is needed. End-to-end tests run against the production build (`vite preview`).

## Project structure

```
index.html                 app shell: HUD, joystick, boost button, screens
public/                    manifest.webmanifest, PWA icons
src/
  config.ts                every gameplay value (speeds, lengths, food, AI, camera...)
  main.ts                  entry point
  app/App.ts               app wiring, lifecycle, debug API
  game/ArenaScene.ts       Phaser scene: fixed-step loop, rendering, particles, camera
  snake/Snake.ts           movement, turning, boost, growth, trail sampling
  world/Simulation.ts      match lifecycle, collisions, elimination, respawns
  world/Arena.ts           arena bounds and safe-spawn helpers
  world/FoodManager.ts     food pooling, spawning, spatial hash
  world/PowerupManager.ts  ability pickup pooling, spawning, lifetime and spacing
  ai/AIController.ts       perception, FSM + utility decisions, predictive steering
  ai/aiSimulation.ts       headless match runner and metrics
  input/InputManager.ts    joystick, boost button, keyboard, mouse
  ui/UIManager.ts          menu, HUD, screens, settings bindings
  render/MinimapRenderer.ts
  storage/SaveManager.ts   versioned LocalStorage save
  audio/AudioManager.ts    WebAudio synthesizer
  perf/PerfMonitor.ts      FPS / frame / sim-time sampling
  pwa/registerSw.ts        service worker registration and update prompt
  core/                    math, seeded RNG, spatial hash
tests/
  unit/                    snake, food, save
  integration/             simulation rules
  ai/                      AI behaviour and headless validation
  e2e/                     Playwright specs (desktop, mobile, offline)
scripts/                   AI metrics, stress test, play test, icon generator
```

## Configuration

All gameplay numbers live in `src/config.ts` and are passed through `createConfig(overrides)`:

- `snake`: speeds (200 / 300), turn rate (340°/s), start / min length (40 / 20), soft / hard length limits (420 / 600), growth curve, trail spacing, collision radius.
- `boost`: length cost and drop interval.
- `food`: target population (1200), hard cap, spawn rate, growth values, death and boost drops.
- `abilities`: pickup kinds, multipliers, durations, shield grace time, pickup radius, count on the map (6 max, 4 at start), respawn interval and lifetime, spawn weights.
- `bots`: count (12; the menu counter overrides it for one match with 4–24), respawn delays, spawn clearance distances.
- `ai`: perception radius, think intervals, difficulty and personality parameters.
- `camera`, `sim`, `scoring`, `arena`, `render`: view size, 60 Hz step, score weights, arena size (3000 × 3000), quality tiers.
- `DIFFICULTY` and `PERSONALITIES`: decision-quality parameters only. Bots use exactly the same physics as the player.

## Offline and PWA

The production build generates `dist/sw.js` with a precache list of the hashed build files and a cache name derived from their content hash. Navigations are served from the cached app shell; other same-origin requests are served cache-first from the versioned cache. When a new worker activates, the app shows a **Reload** toast instead of mixing old and new files.

After the first online load completes (look for the service worker installing), the game can be reloaded, played and saved with no network. A very first visit with no network cannot work because nothing is cached yet.

## Deploy to GitHub Pages

The workflow at `.github/workflows/deploy.yml` typechecks, runs the test suite, builds the site and deploys `dist/` with GitHub Pages. Vite uses `base: './'` and the service worker uses relative paths, so the game works under a project URL.

The site is deployed from `HarshitK2007/snake-arena` to **https://harshitk2007.github.io/snake-arena/** (Pages source: GitHub Actions). Every push to `main` rebuilds and redeploys it. No secrets are needed.

## Documentation

- [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) — implementation phases, bugs found and fixed, test results.
- [TODO.md](TODO.md) — completion status and remaining work.
- [docs/QA_REPORT.md](docs/QA_REPORT.md) — test summary and acceptance checklist.
- [docs/PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md) — measurements and bottlenecks.
- [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) — known limitations and deviations.
