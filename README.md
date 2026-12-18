# Snake Arena

A single-player, mobile-first snake survival arcade game. Grow, boost, outsmart **12 AI snakes** and survive in a 4000 × 4000 arena. Runs fully in the browser, works offline as an installable PWA, and keeps all data on the device.

Built with **Phaser 4**, **TypeScript**, **Vite**, **Vitest** and **Playwright**.

---

## Play

- **Touch (phones and tablets):** touch and drag anywhere on the play field to steer with the floating joystick. Hold the **BOOST** button with a second finger to speed up.
- **Desktop:** `W A S D` or arrow keys, or move the mouse to steer. Hold `Space` to boost. `Esc` or `P` to pause.

Boost is 1.5× faster but burns length over time and leaves small food drops behind. You cannot boost below the minimum length. Kill rivals by making their heads hit your body, then collect the food they drop.

## Features

- 12 autonomous AI opponents with three personalities (**Aggressor**, **Tactician**, **Opportunist**) and three difficulty levels (**Easy**, **Normal**, **Hard**).
- Fixed 60 Hz simulation, spatial hash broad phase, object pooling, swept collision checks for fast movement.
- Smooth trail-based snake bodies, progressive growth with soft and hard length limits.
- Virtual joystick (floating, adjustable sensitivity, left-handed layout), multi-touch boost button, portrait and landscape layouts.
- Main menu, HUD, minimap (nearby enemies only), pause, game-over screen with new-record badge, settings.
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
bun run test            # Vitest: unit, integration and headless AI tests (84 tests)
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

- `snake`: speeds (160 / 240), turn rate (180°/s), start / min length (40 / 20), soft / hard length limits (420 / 600), growth curve, trail spacing, collision radius.
- `boost`: length cost and drop interval.
- `food`: target population (900), hard cap, spawn rate, growth values, death and boost drops.
- `bots`: count (12), respawn delays, spawn clearance distances.
- `ai`: perception radius, think intervals, difficulty and personality parameters.
- `camera`, `sim`, `scoring`, `arena`, `render`: view size, 60 Hz step, score weights, arena size, quality tiers.
- `DIFFICULTY` and `PERSONALITIES`: decision-quality parameters only. Bots use exactly the same physics as the player.

## Offline and PWA

The production build generates `dist/sw.js` with a precache list of the hashed build files and a cache name derived from their content hash. Navigations are served from the cached app shell; other same-origin requests are served cache-first from the versioned cache. When a new worker activates, the app shows a **Reload** toast instead of mixing old and new files.

After the first online load completes (look for the service worker installing), the game can be reloaded, played and saved with no network. A very first visit with no network cannot work because nothing is cached yet.

## Deploy to GitHub Pages

The workflow at `.github/workflows/deploy.yml` typechecks, runs the test suite, builds the site and deploys `dist/` with GitHub Pages. Vite uses `base: './'` and the service worker uses relative paths, so the game works under a project URL such as `https://<user>.github.io/<repo>/`.

1. Create a GitHub repository (for example `snake-arena`) and push this project to the `main` branch.
2. In the repository: **Settings → Pages → Source: GitHub Actions**.
3. Push to `main` (or run the workflow manually). The site URL is shown in the workflow run.

No secrets are needed.

## Documentation

- [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) — implementation phases, bugs found and fixed, test results.
- [TODO.md](TODO.md) — completion status and remaining work.
- [docs/QA_REPORT.md](docs/QA_REPORT.md) — test summary and acceptance checklist.
- [docs/PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md) — measurements and bottlenecks.
- [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) — known limitations and deviations.
