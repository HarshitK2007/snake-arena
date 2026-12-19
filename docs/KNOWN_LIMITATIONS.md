# Known limitations

Last updated: 2026-12-18

## Testing limits

- **No real-device testing.** All mobile checks used Chromium (Microsoft Edge) device emulation in Playwright: 390 × 844 portrait and 844 × 390 landscape, touch events sent through the DevTools protocol (including two-finger multi-touch). Real Android and iOS hardware was not available, so real touch hardware, iOS Safari quirks, notch/safe-area behaviour and backgrounding on real phones are **not verified**.
- **Headless browser only.** Performance numbers come from headless Edge on the development PC and from headless simulation runs. Frame rates on low-end phones are estimated from simulation cost, not measured on devices.
- **No browser matrix.** Firefox and Safari were not tested. The game uses standard Pointer Events, WebAudio and Service Worker APIs.
- **Live site is verified only in headless Edge.** https://harshitk2007.github.io/snake-arena/ was checked after deployment (service worker, cache, online match, offline reload and play, save, mobile portrait emulation, zero console errors). It was not opened on a real phone, and PWA installation ("Add to Home Screen") was not tested on a device.

## Feature limits

- **No music.** The spec lists a music toggle "if music exists". The game has synthesized sound effects only (food, boost, elimination, game over, UI, unlock) and a sound-effects toggle.
- **Sound needs a user gesture.** Browsers block audio until the first tap or key press. The AudioContext is created on the first gesture.
- **Vibration** uses `navigator.vibrate`, which is not supported on iOS Safari; the setting is kept but has no effect there.
- **Canvas fallback.** Phaser is configured with `AUTO`, so WebGL is normally used (verified: renderer type 2). A Canvas fallback depends on Phaser and was not exercised in tests.
- **Minimap shows only nearby enemies** (within the minimap radar radius), not the whole arena. Ability pickups are not shown on the minimap; they are visible on the map itself and move to a new spot after 30 s.
- **Fullscreen** uses the browser Fullscreen API. The button appears only on touch devices (`pointer: coarse`) where the API is available. iPhones (iOS Safari) do not offer element fullscreen, so the button is hidden there; installed PWAs on Android usually run full-screen already. Fullscreen was tested in emulated touch mode in headless Edge, not on a real phone.
- **Leaderboard** lists only the five longest living snakes; the player is not shown when outside the top five. Dead snakes are not listed. Ties keep spawn order (the player is first among equal lengths).
- **No ability button.** Abilities activate only by touching a pickup on the map (on request, to keep the mobile controls simple). A pickup that is not collected is not lost — it moves to a new spot after 30 s.
- **Camera near walls.** The player is centred only in the open field. When the player is within about one half-screen of a wall, the camera stops following exactly so the boundary stays fully visible; the player then moves off the middle of the screen (up to the strip of space outside the wall). On tall portrait screens this applies vertically for roughly the top and bottom quarter of the arena. When hugging the top wall the snake can pass under the HUD panels in the top corners.
- **Human player vs AI difficulty** is tuned by bot-vs-bot metrics. Subjective difficulty for human players was not play-tested by a person; the autopilot play test only shows that a simple food-seeking script survives tens of seconds on Normal.
- **No online leaderboard, accounts, multiplayer or cloud saves** — by design (local only).
- **PWA install prompt** is not custom-built; installation uses the browser's own install UI. The first-ever load needs a network connection.
- **Service worker update** shows a "Reload" toast; the update is not applied silently mid-match (intentional).
- **Secret face snakes** (Suhana, Garima, Jiya, Modi, Dhruv, Harshit) are local only: the code check runs in the browser and the save file can be edited by hand. Only one hidden `?` snake is shown at a time; after an unlock the next one appears behind the same button. The codes are `suhana`, `garima`, `jiya`, `godmodi`, `dhruv` and `harshit` (the dialog gives no hint). The face photos are small round crops (160 × 160), so the face is simple in play, and the head photo does not turn with the snake (it stays upright). On short landscape menus the extra face buttons wrap onto a second row.
- **Special snake traits**: these apply only when that snake is the player. Dhruv is 1.15× normal speed; his food works with 50% chance (failed food is eaten but gives no growth or score). Jiya's food shots travel about 280 units ahead, pass through snakes with no damage, and land as normal food that any snake can eat. Garima is 0.8× speed with 1.5× body and hit radius; her rainbow look changes enemies' colour only (not their traits or the minimap or leaderboard dots). Harshit is 0.8× speed with 1.5× body and hit radius, 2× food growth, and a wider tail look (the thick tail has no extra hit area). Fat body radius also makes a bigger collision target.
- **God snake** (`modi`, code `godmodi`): it cannot die, so a match with it has no game-over screen; use Pause → Main menu to stop. It always gets 2× food (the 2× Food pickup does not stack to 4×) and its speed is 1.35× the normal speed (plus the Speed pickup on top). In head-on clashes only the other snake dies; when it cuts another snake, that snake dies. Its code is local only, like the other secret snakes.

## Known deviation from the brief

- The brief asks for a Phaser WebGL renderer with a fallback and Canvas fallback "if feasible". The world is drawn with Phaser Graphics objects inside a Phaser scene (camera, zoom, culling via camera bounds, particles drawn in the same Graphics pass). No separate Canvas renderer was written.

## Rare AI behaviours observed

- Occasional bot mistakes (wall or body crashes) still happen, mostly when a bot boosts near a wall or when many snakes crowd a food drop. The 60 s difficulty metric runs (seeds 101, 202, 303) recorded 0 wall deaths. In the AI regression batch (seeds 5–8, 60 s) wall deaths stayed a minority of bot deaths (under 30% of deaths).
- Bots do not plan multi-step traps like a human; interception is a predictive single-turn attack with a risk check.
- In the smaller, faster arena head-on crashes are now the second most common bot death (both snakes die in a symmetric clash, so each crash counts twice). Over 6 seeds Normal and Hard are close in kills per minute (4.83 vs 5.00); over 3 seeds Normal was higher (6.33 vs 4.33).
- Bots treat an ability they already hold as much less valuable, but will still pick it up when nothing better is nearby. An invincible pickup while already invincible only resets the timer.
