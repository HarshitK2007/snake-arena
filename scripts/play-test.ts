/**
 * Browser "play" test: an autopilot plays a real match in Edge against the
 * production build, pausing, resuming, rotating the viewport, checking
 * performance samples and the saved result. Run: bun run scripts/play-test.ts
 * (expects `bun run preview` on http://127.0.0.1:4173).
 */
import { chromium } from '@playwright/test';

const URL = 'http://127.0.0.1:4173/';
const DURATION_MS = 40_000;

interface Sample {
  fps: number;
  frameMs: number;
  simMs: number;
  worstFrameMs?: number;
}

interface Decision {
  dead: boolean;
  paused?: boolean;
  score?: number;
  len?: number;
  boosting?: boolean;
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await context.newPage();
const errors: string[] = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

await page.goto(URL);
await page.waitForFunction(() => Boolean(document.querySelector('#game canvas')));
await page.locator('#btn-play').click();
await page.waitForFunction(() => (window as unknown as { __snakeArena: { getState(): { simState: string } } }).__snakeArena.getState().simState === 'running');

const t0 = Date.now();
let deaths = 0;
let restarts = 0;
let matches = 1;
let bestScore = 0;
let maxLength = 0;
let boostSamples = 0;
let pausedOk = false;
let rotateOk = false;
let lastPerf: Sample | null = null;
const fpsList: number[] = [];
const simMsList: number[] = [];
let lastSampleAt = 0;

const decideFn = () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const api = (window as any).__snakeArena;
  const sim = api.sim;
  const p = sim.player;
  const st = api.getState();
  if (st.simState === 'over' || !p.alive) return { dead: true } as Decision;
  if (st.simState !== 'running') return { dead: false, paused: true } as Decision;
  const W = sim.arena.width;
  const H = sim.arena.height;
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const ahead = (angle: number, dist: number, radius: number) => {
    const ax = p.x + Math.cos(angle) * dist;
    const ay = p.y + Math.sin(angle) * dist;
    if (ax < radius + 30 || ax > W - radius - 30 || ay < radius + 30 || ay > H - radius - 30) return false;
    const circles = sim.queryCircles(ax, ay, radius, []);
    for (const c of circles) {
      if (c.snakeId === p.id && c.distFromHead <= 34) continue;
      if (c.snakeId === p.id && c.distFromHead < 120) continue;
      return false;
    }
    // Enemy heads: check now and where they will be in 0.35 s / 0.7 s.
    const snakes = sim.querySnakes(ax, ay, radius + 240, []);
    for (const s of snakes) {
      if (s.id === p.id) continue;
      for (const t of [0, 0.35, 0.7]) {
        const hx = s.x + Math.cos(s.angle) * s.speed * t;
        const hy = s.y + Math.sin(s.angle) * s.speed * t;
        if (Math.hypot(hx - ax, hy - ay) < radius + s.radius + 26) return false;
      }
    }
    return true;
  };
  // Pick a food target that is ahead-ish and safe to approach.
  const foods = sim.queryFood(p.x, p.y, 480, []);
  let target: number | null = null;
  let bestScore = 1e9;
  for (const f of foods) {
    const d = Math.hypot(f.x - p.x, f.y - p.y);
    if (d < 6) continue;
    if (f.x < 130 || f.x > W - 130 || f.y < 130 || f.y > H - 130) continue;
    const a = Math.atan2(f.y - p.y, f.x - p.x);
    const diff = Math.abs(wrap(a - p.angle));
    const score = d + diff * 190;
    if (score < bestScore) {
      bestScore = score;
      target = a;
    }
  }
  // Centre pull near walls.
  const nearWall = p.x < 240 || p.x > W - 240 || p.y < 240 || p.y > H - 240;
  const goalAngle: number = target !== null ? target : nearWall ? Math.atan2(H / 2 - p.y, W / 2 - p.x) : p.angle;
  // How far the snake can drive along a heading before something is in the way.
  const clearance = (angle: number): number => {
    for (let d = 40; d <= 340; d += 20) if (!ahead(angle, d, 34)) return d;
    return 360;
  };
  // Try headings around the goal, from straight to a hard turn to either side.
  // Pick the one with the most free road; small turns win ties.
  const offsets = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2];
  let chosen = wrap(goalAngle + Math.PI); // last resort: reverse
  let bestValue = -Infinity;
  for (const off of offsets) {
    const a = wrap(goalAngle + off);
    const value = clearance(a) - Math.abs(off) * 8;
    if (value > bestValue) {
      bestValue = value;
      chosen = a;
    }
  }
  const steer: number = chosen;
  const straight = target !== null && Math.abs(wrap(steer - (target as number))) < 0.25;
  let wantBoost = false;
  if (straight && p.length > 46 && bestScore > 200 && ahead(steer, 160, 44) && ahead(steer, 300, 40)) {
    wantBoost = true;
  }
  api.setPlayerInput(steer, wantBoost);
  return { dead: false, score: st.score, len: st.length, boosting: st.boosting } as Decision;
};

while (Date.now() - t0 < DURATION_MS) {
  const elapsed = Date.now() - t0;
  // Pause / resume check at 12 s.
  if (!pausedOk && elapsed > 12_000) {
    const cur = await page.evaluate(() => (window as any).__snakeArena.getState());
    if (cur.simState !== 'running') continue; // dead: restart first, check next tick
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    const s1 = await page.evaluate(() => (window as any).__snakeArena.getState());
    const tA = s1.simTime;
    await page.waitForTimeout(450);
    const s2 = await page.evaluate(() => (window as any).__snakeArena.getState());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    const s3 = await page.evaluate(() => (window as any).__snakeArena.getState());
    pausedOk = s1.simState === 'paused' && s1.simTime === s2.simTime && s3.simState === 'running';
    console.log(`pause/resume check: ${pausedOk ? 'OK' : 'FAILED'} (${s1.simState}, ${s2.simTime} vs ${tA}, ${s3.simState})`);
    continue;
  }
  // Rotate during the run at 22 s: desktop -> portrait -> back. The autopilot
  // cannot steer for ~2.5 s while the viewport changes, so give the player
  // invincibility and steer toward the arena center first.
  if (pausedOk && !rotateOk && elapsed > 22_000) {
    await page.evaluate(() => {
      const api = (window as any).__snakeArena;
      const sim = api.sim;
      const p = sim.player;
      const toC = Math.atan2(sim.arena.height / 2 - p.y, sim.arena.width / 2 - p.x);
      api.setPlayerInput(toC, false);
      api.grantAbility('invincible');
    });
    const before = await page.evaluate(() => (window as any).__snakeArena.getState());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1600);
    const mid = await page.evaluate(() => (window as any).__snakeArena.getState());
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(800);
    const after = await page.evaluate(() => (window as any).__snakeArena.getState());
    rotateOk = mid.simState === 'running' && after.simState === 'running' && after.simTime > before.simTime;
    console.log(`rotate check: ${rotateOk ? 'OK' : 'FAILED'} (t ${before.simTime.toFixed(1)} -> ${mid.simTime.toFixed(1)} -> ${after.simTime.toFixed(1)}), alive ${mid.alive}/${after.alive}`);
    continue;
  }
  const d: Decision = await page.evaluate(decideFn);
  if (d.dead) {
    deaths++;
    await page.waitForTimeout(900);
    const over = await page.locator('#screen-gameover').isVisible();
    if (over) {
      const score = Number(await page.locator('#go-score').textContent());
      bestScore = Math.max(bestScore, score);
      await page.locator('#btn-again').click();
      restarts++;
      matches++;
      await page.waitForFunction(() => (window as any).__snakeArena.getState().simState === 'running');
    } else {
      await page.waitForTimeout(600);
    }
    continue;
  }
  if (d.paused) continue;
  if (d.len) maxLength = Math.max(maxLength, d.len);
  if (d.boosting) boostSamples++;
  if (Date.now() - lastSampleAt > 1000) {
    lastSampleAt = Date.now();
    const s = await page.evaluate(() => (window as any).__snakeArena.getState());
    lastPerf = s.perf as Sample;
    if (lastPerf && lastPerf.fps > 0) {
      fpsList.push(lastPerf.fps);
      simMsList.push(lastPerf.simMs);
    }
    const hudScore = await page.locator('#hud-score').textContent().catch(() => '?');
    console.log(
      `t=${((Date.now() - t0) / 1000).toFixed(0)}s fps=${lastPerf?.fps.toFixed(0)} frame=${lastPerf?.frameMs.toFixed(1)}ms sim=${lastPerf?.simMs.toFixed(2)}ms score=${d.score} hud=${hudScore} len=${Math.round(d.len ?? 0)} aliveBots=${s.aliveBots} food=${s.foodCount}`,
    );
  }
  await page.waitForTimeout(45);
}

// Finish the final match and verify the result is saved.
const finalState = await page.evaluate(() => (window as any).__snakeArena.getState());
await page.evaluate(() => (window as any).__snakeArena.killPlayer());
await page.waitForTimeout(1100);
const overVisible = await page.locator('#screen-gameover').isVisible();
const finalScore = overVisible ? Number(await page.locator('#go-score').textContent()) : -1;
bestScore = Math.max(bestScore, finalScore);
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
await page.screenshot({ path: 'C:/Users/SPARK/AppData/Local/Temp/sa-play-end.png' });

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fpsAvg = avg(fpsList);
const fpsMin = fpsList.length ? Math.min(...fpsList) : 0;
const simMax = simMsList.length ? Math.max(...simMsList) : 0;
console.log('--- play test summary ---');
console.log(`matches ${matches}, player deaths ${deaths}, restarts ${restarts}, best score ${bestScore}, max length ${Math.round(maxLength)}, boost frames ${boostSamples}`);
console.log(`final match: score ${finalScore}, game over screen ${overVisible}, saved bestScore ${saved.bestScore}, totalMatches ${saved.totalMatches}`);
console.log(`perf: fps avg ${fpsAvg.toFixed(1)}, min ${fpsMin.toFixed(0)}; sim ms avg ${avg(simMsList).toFixed(3)}, max ${simMax.toFixed(2)}`);
console.log(`pausedOk=${pausedOk} rotateOk=${rotateOk} errors=${errors.length}`);
if (errors.length) console.log(errors.join('\n'));
if (errors.length > 0 || !overVisible || !pausedOk || !rotateOk || deaths > 3 || finalState.foodCount < 300) {
  console.log('PLAY TEST: FAILED');
  process.exitCode = 1;
} else {
  console.log('PLAY TEST: PASSED');
}
await browser.close();
