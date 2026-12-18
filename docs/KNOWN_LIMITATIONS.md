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
- **Minimap shows only nearby enemies** (within the minimap radar radius), not the whole arena.
- **Human player vs AI difficulty** is tuned by bot-vs-bot metrics. Subjective difficulty for human players was not play-tested by a person; the autopilot play test only shows that a simple food-seeking script survives tens of seconds on Normal.
- **No online leaderboard, accounts, multiplayer or cloud saves** — by design (local only).
- **PWA install prompt** is not custom-built; installation uses the browser's own install UI. The first-ever load needs a network connection.
- **Service worker update** shows a "Reload" toast; the update is not applied silently mid-match (intentional).

## Known deviation from the brief

- The brief asks for a Phaser WebGL renderer with a fallback and Canvas fallback "if feasible". The world is drawn with Phaser Graphics objects inside a Phaser scene (camera, zoom, culling via camera bounds, particles drawn in the same Graphics pass). No separate Canvas renderer was written.

## Rare AI behaviours observed

- Occasional bot mistakes (wall or body crashes) still happen, mostly when a bot boosts near a wall or when many snakes crowd a food drop. The 60 s difficulty metric runs (seeds 101, 202, 303) recorded 0 wall deaths. In the AI regression batch (seeds 5–8, 60 s) wall deaths stayed a minority of bot deaths (at most 2 in the batch, under 30% of deaths).
- Bots do not plan multi-step traps like a human; interception is a predictive single-turn attack with a risk check.
