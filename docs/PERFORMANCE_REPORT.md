# Performance report

Last updated: 2026-12-18. All numbers below were measured on the development PC
(Windows, Bun 1.4.2) with headless Microsoft Edge and headless simulation runs.
They are not guaranteed on other hardware.

## Simulation (headless, `bun run scripts/stress-test.ts`)

Measured with the current config (3000 × 3000 arena, 1200 food, 4–6 ability pickups):

| Scenario | Step avg | Step p95 | Worst single step | Notes |
|---|---:|---:|---:|---|
| 12 bots, default food, 180 s | 0.39 ms | 0.71 ms | 12.0 ms | 24 deaths, food ~1200, heap 5.2 MB |
| 20 bots, default food, 120 s | 0.62 ms | 1.13 ms | 5.3 ms | 40 deaths |
| 20 bots, 600-unit bodies, 2200 food, 120 s | 1.18 ms | 2.09 ms | 7.2 ms | 103 deaths (stress), heap 5.6 MB |
| Endurance: 20 bots, 5 simulated minutes | 1.10–1.28 ms | — | — | 107 deaths, heap flat at ~2.2 MB every minute |

Budget per step at 60 Hz is 16.6 ms. The default 12-bot game uses about 2–3 % of the step budget; the 20-bot long-body stress case peaks above the budget only on isolated single steps. The cause of those isolated spikes was not profiled.

Earlier figures before the arena / speed / food / ability change (4000 arena, 900 food): 12 bots 0.53 ms avg (p95 0.84, worst 9.4), 20 bots 0.91 ms (p95 1.41), long-body stress 0.99 ms (p95 1.65), endurance 0.54–0.91 ms with flat heap 1.9 MB. The new numbers are similar or slightly higher in the stress cases because the arena is denser (more collisions per second).

## Browser (headless Edge, production build, `bun run scripts/play-test.ts`)

40-second autopilot run on Normal, 1280 × 720, WebGL renderer:

- FPS average 139, mostly 144 (headless Edge runs unthrottled); lowest sample 29 during startup.
- Simulation time per frame: average 0.89 ms, max 6.61 ms.
- HUD, minimap, joystick, boost, pause and ability chips were active during the run.
- Pause froze `simTime` exactly; a live viewport rotation to 390 × 844 and back kept the run.
- Two matches, one player death in 40 s, best score 161; scores, restarts and the saved result were correct; zero console errors.

## Performance design

- Fixed 60 Hz timestep with a capped accumulator (`maxFrameTime`, `maxUpdatesPerFrame`); no catch-up spiral after backgrounding.
- Spatial hash (`src/core/SpatialHash.ts`) for food, body circles and AI queries; 80-unit cells, rebuilt incrementally each step.
- Object pooling: food is a fixed-capacity pool, particles use a pre-allocated ring buffer, query buffers are reused.
- Snake bodies are sampled from a bounded trail (only the trail needed for the current length is kept; spacing 4 units).
- Rendering draws the world with Phaser Graphics objects in one pass per frame; camera zoom is quantised and particles are capped (scaled by visual quality setting).
- PerfMonitor samples FPS, frame time, simulation time, active snakes, food and particles for development (`window.__snakeArena.perf`); no on-screen debug overlay is shown in production.

## Not measured

- Real phone GPU/CPU frame rates.
- Long browser sessions beyond 40 s (long-session stability was measured in headless simulation for 5 simulated minutes).
- Memory usage in the browser tab (heap figures above are from the simulation process).
