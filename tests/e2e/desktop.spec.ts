import { expect, test } from '@playwright/test';
import { getState, startGame, trackErrors, waitForCanvas, waitForState } from './helpers';

test.describe('Desktop', () => {
  test('startup: main menu renders, WebGL is active and there are no console errors', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await expect(page.locator('#screen-menu')).toBeVisible();
    await expect(page.locator('.title')).toContainText('SNAKE');
    await expect(page.locator('#btn-play')).toBeVisible();
    await expect(page.locator('#menu-best')).toHaveText('0');
    await expect(page.locator('.snake-preview .seg.head')).toBeVisible();
    await expect(page.locator('.diff-btn.selected')).toHaveText('Normal');
    // Boost button and HUD stay hidden outside gameplay.
    await expect(page.locator('#btn-boost')).toBeHidden();
    await expect(page.locator('#hud')).toBeHidden();

    const state = await getState(page);
    expect(state.renderer).toBe(2); // Phaser.WEBGL
    const canvas = await page.locator('#game canvas').boundingBox();
    expect(canvas!.width).toBeGreaterThan(1000);
    await page.screenshot({ path: 'test-results/shots/desktop-menu.png' });
    err.expectNoErrors();
  });

  test('difficulty selection is saved and restored after reload', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('.diff-btn[data-difficulty="hard"]').click();
    await expect(page.locator('.diff-btn[data-difficulty="hard"]')).toHaveClass(/selected/);
    await expect(page.locator('#difficulty-hint')).toContainText('aggressive');
    await page.reload();
    await waitForCanvas(page);
    await expect(page.locator('.diff-btn[data-difficulty="hard"]')).toHaveClass(/selected/);
    await startGame(page);
    expect((await getState(page)).difficulty).toBe('hard');
    err.expectNoErrors();
  });

  test('starting a game creates the arena, player, 12 bots and food', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    const s = await getState(page);
    expect(s.alive).toBe(true);
    expect(s.botCount).toBe(12);
    expect(s.aliveBots).toBe(12);
    expect(s.foodCount).toBeGreaterThan(500);
    expect(s.length).toBeGreaterThanOrEqual(40);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('#btn-boost')).toBeVisible();
    await expect(page.locator('#minimap')).toBeVisible();
    // The HUD starts at 0 and tracks live values (food may be eaten right away).
    const hudScore = await page.locator('#hud-score').textContent();
    expect(Number(hudScore)).toBeGreaterThanOrEqual(0);
    expect(Number(await page.locator('#hud-length').textContent())).toBeGreaterThanOrEqual(40);
    expect(await page.locator('#hud-time').textContent()).toMatch(/^\d+:\d\d$/);
    await page.waitForTimeout(1200);
    // The snake keeps moving on its own.
    const s2 = await getState(page);
    expect(s2.simTime).toBeGreaterThan(s.simTime + 0.5);
    expect(Math.hypot(s2.x - s.x, s2.y - s.y)).toBeGreaterThan(50);
    await page.screenshot({ path: 'test-results/shots/desktop-gameplay.png' });
    err.expectNoErrors();
  });

  test('WASD steering turns the snake in the pressed direction', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);

    // W = up (-PI/2)
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1100);
    await page.keyboard.up('KeyW');
    let s = await getState(page);
    expect(Math.abs(Math.atan2(Math.sin(s.angle + Math.PI / 2), Math.cos(s.angle + Math.PI / 2)))).toBeLessThan(0.35);

    // D = right (0)
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(1100);
    await page.keyboard.up('KeyD');
    s = await getState(page);
    expect(Math.abs(s.angle)).toBeLessThan(0.35);

    // S = down (+PI/2)
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(1200);
    await page.keyboard.up('KeyS');
    s = await getState(page);
    expect(Math.abs(Math.atan2(Math.sin(s.angle - Math.PI / 2), Math.cos(s.angle - Math.PI / 2)))).toBeLessThan(0.4);

    // A = left (PI)
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(1400);
    await page.keyboard.up('KeyA');
    s = await getState(page);
    expect(Math.abs(Math.abs(s.angle) - Math.PI)).toBeLessThan(0.45);
    err.expectNoErrors();
  });

  test('arrow keys also steer', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(1100);
    await page.keyboard.up('ArrowUp');
    const s = await getState(page);
    expect(Math.abs(s.angle + Math.PI / 2)).toBeLessThan(0.35);
    err.expectNoErrors();
  });

  test('Space boosts, consumes length, drops food and releases cleanly', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    const before = await getState(page);
    await page.keyboard.down('Space');
    await page.waitForTimeout(700);
    const during = await getState(page);
    expect(during.input.boost).toBe(true);
    expect(during.boosting).toBe(true);
    // Length consumed = body length + pending growth lost, minus growth from food.
    const consumed = before.length + before.pendingGrowth - (during.length + during.pendingGrowth) + (during.growth - before.growth);
    expect(consumed).toBeGreaterThan(2); // 0.7 s of boost consumes about 4.2
    // Boost indicator reflects remaining boost.
    const transform = await page.locator('#boost-fill').evaluate((el) => (el as HTMLElement).style.transform);
    expect(transform).toContain('scaleX');
    await page.keyboard.up('Space');
    await page.waitForTimeout(250);
    const after = await getState(page);
    expect(after.input.boost).toBe(false);
    expect(after.boosting).toBe(false);
    // Length no longer drains after release (food may add growth, so allow an increase).
    expect(after.length).toBeGreaterThan(during.length - 0.5);
    err.expectNoErrors();
  });

  test('mouse steering follows the cursor', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    // Start in the middle of the arena so the camera keeps the player at the
    // screen centre (near a wall the camera shifts and the aim point moves).
    await page.evaluate(() => {
      const api = (window as unknown as {
        __snakeArena: {
          sim: { player: { x: number; y: number; angle: number } };
          clearPlayerInput(): void;
          grantAbility(kind: string): void;
        };
      }).__snakeArena;
      api.sim.player.x = 1500;
      api.sim.player.y = 1500;
      api.sim.player.angle = 0;
      api.clearPlayerInput();
      // Stay alive (random bots could hit the player during the test).
      api.grantAbility('invincible');
    });
    await page.waitForTimeout(450);
    await page.mouse.move(1100, 360);
    await page.mouse.move(1120, 360);
    await page.waitForTimeout(1200);
    let s = await getState(page);
    expect(Math.abs(s.angle)).toBeLessThan(0.35);
    await page.mouse.move(640, 60);
    await page.mouse.move(640, 50);
    await page.waitForTimeout(1300);
    s = await getState(page);
    expect(Math.abs(s.angle + Math.PI / 2)).toBeLessThan(0.4);
    err.expectNoErrors();
  });

  test('pause freezes the simulation; resume and the pause button work', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#screen-pause')).toBeVisible();
    expect((await getState(page)).simState).toBe('paused');
    const frozen = await getState(page);
    await page.waitForTimeout(500);
    const still = await getState(page);
    expect(still.simTime).toBe(frozen.simTime);
    expect(still.x).toBe(frozen.x);

    await page.locator('#btn-resume').click();
    await expect(page.locator('#screen-pause')).toBeHidden();
    await page.waitForTimeout(400);
    const resumed = await getState(page);
    expect(resumed.simState).toBe('running');
    expect(resumed.simTime).toBeGreaterThan(frozen.simTime + 0.2);

    await page.locator('#btn-pause').click();
    await expect(page.locator('#screen-pause')).toBeVisible();
    await page.locator('#btn-pause-menu').click();
    await expect(page.locator('#screen-menu')).toBeVisible();
    expect((await getState(page)).screen).toBe('menu');
    err.expectNoErrors();
  });

  test('game over screen shows results, saves the record and supports play again', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    // Play for a moment, then give the run some score so a new record is possible
    // and end the match.
    await page.waitForTimeout(1200);
    const killed = await page.evaluate(() => {
      const api = (window as unknown as {
        __snakeArena: {
          sim: { player: { stats: { growthCollected: number; kills: number } }; playerScore: number };
          killPlayer(): void;
        };
      }).__snakeArena;
      api.sim.player.stats.growthCollected = 60;
      api.sim.player.stats.kills = 2;
      const score = api.sim.playerScore;
      api.killPlayer();
      return { score };
    });
    const beforeKill = { score: killed.score };
    expect(beforeKill.score).toBeGreaterThanOrEqual(200);
    await expect(page.locator('#screen-gameover')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#go-score')).toHaveText(String(beforeKill.score));
    await expect(page.locator('#go-kills')).toHaveText('2');
    await expect(page.locator('#go-length')).not.toHaveText('0');
    await expect(page.locator('#go-time')).not.toHaveText('0:00');
    await expect(page.locator('#go-newbest')).toBeVisible();
    expect(Number(await page.locator('#go-best').textContent())).toBeGreaterThanOrEqual(beforeKill.score);
    await page.screenshot({ path: 'test-results/shots/desktop-gameover.png' });

    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
    expect(saved.bestScore).toBeGreaterThanOrEqual(beforeKill.score);
    expect(saved.totalMatches).toBe(1);
    expect(saved.totalKills).toBe(2);
    expect(saved.longestSnake).toBeGreaterThanOrEqual(40);

    // Play again starts a clean match.
    await page.locator('#btn-again').click();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    const fresh = await getState(page);
    // A clean match: the score is far below the old run (food at spawn may add a little).
    expect(fresh.score).toBeLessThan(beforeKill.score);
    expect(fresh.score).toBeLessThan(50);
    expect(fresh.kills).toBe(0);
    expect(fresh.survivalTime).toBeLessThan(2);
    expect(fresh.alive).toBe(true);

    // Menu shows the saved best score.
    await page.keyboard.press('Escape');
    await page.locator('#btn-pause-menu').click();
    await expect(page.locator('#menu-best')).toHaveText(String(saved.bestScore));
    err.expectNoErrors();
  });

  test('settings persist between sessions and apply immediately', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-settings').click();
    await expect(page.locator('#screen-settings')).toBeVisible();
    await page.locator('#set-sound').uncheck();
    await page.locator('#set-vibration').uncheck();
    await page.locator('#set-minimap').uncheck();
    await page.locator('#set-lefthanded').check();
    await page.locator('#set-sensitivity').fill('1.4');
    await page.locator('.seg-btn[data-quality="low"]').click();
    await page.screenshot({ path: 'test-results/shots/desktop-settings.png' });
    await page.locator('#btn-settings-back').click();
    await expect(page.locator('#screen-menu')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/left-handed/);

    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
    expect(saved.settings).toMatchObject({
      soundOn: false,
      vibrationOn: false,
      showMinimap: false,
      leftHanded: true,
      visualQuality: 'low',
    });
    expect(saved.settings.sensitivity).toBeCloseTo(1.4, 5);

    await page.reload();
    await waitForCanvas(page);
    await expect(page.locator('body')).toHaveClass(/left-handed/);
    await startGame(page);
    await expect(page.locator('#minimap-wrap')).toBeHidden();
    const boost = await page.locator('#btn-boost').boundingBox();
    expect(boost!.x).toBeLessThan(640); // moved to the left side
    err.expectNoErrors();
  });

  test('reset progress clears records and unlocked snakes after a confirm step', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.evaluate(() => {
      localStorage.setItem(
        'snake-arena-save',
        JSON.stringify({
          version: 1,
          bestScore: 9000,
          longestSnake: 300,
          longestTime: 200,
          totalMatches: 5,
          totalKills: 9,
          difficulty: 'hard',
          enemyCount: 18,
          settings: { soundOn: false, vibrationOn: true, sensitivity: 1, leftHanded: false, visualQuality: 'high', showMinimap: true },
          selectedSkin: 'modi',
          unlockedSkins: ['lime', 'azure', 'amber', 'coral', 'violet', 'ember', 'suhana', 'garima', 'jiya', 'modi', 'dhruv', 'harshit'],
        }),
      );
    });
    await page.reload();
    await waitForCanvas(page);
    await expect(page.locator('#menu-best')).toHaveText('9000');
    await expect(page.locator('.skin-btn[data-skin="modi"]')).toHaveCount(1);

    await page.locator('#btn-settings').click();
    await expect(page.locator('#screen-settings')).toBeVisible();
    // The first tap asks for confirmation. Cancel keeps everything.
    await expect(page.locator('#reset-confirm')).toBeHidden();
    await page.locator('#btn-reset-progress').click();
    await expect(page.locator('#reset-confirm')).toBeVisible();
    await expect(page.locator('#reset-confirm')).toContainText('best score');
    await page.screenshot({ path: 'test-results/shots/desktop-reset-confirm.png' });
    await page.locator('#btn-reset-cancel').click();
    await expect(page.locator('#reset-confirm')).toBeHidden();
    let saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
    expect(saved.bestScore).toBe(9000);
    expect(saved.unlockedSkins).toContain('modi');

    // Confirm resets records, unlocked snakes and the selected snake.
    await page.locator('#btn-reset-progress').click();
    await page.locator('#btn-reset-confirm').click();
    await expect(page.locator('#reset-confirm')).toBeHidden();
    await expect(page.locator('#toast')).toContainText('Progress reset.');
    saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
    expect(saved.bestScore).toBe(0);
    expect(saved.longestSnake).toBe(0);
    expect(saved.longestTime).toBe(0);
    expect(saved.totalMatches).toBe(0);
    expect(saved.totalKills).toBe(0);
    expect(saved.unlockedSkins).toEqual(['lime', 'azure', 'amber']);
    expect(saved.selectedSkin).toBe('lime');
    // Settings and menu choices stay.
    expect(saved.settings.soundOn).toBe(false);
    expect(saved.difficulty).toBe('hard');
    expect(saved.enemyCount).toBe(18);

    await page.locator('#btn-settings-back').click();
    await expect(page.locator('#screen-menu')).toBeVisible();
    await expect(page.locator('#menu-best')).toHaveText('0');
    await expect(page.locator('.skin-btn[data-skin="suhana"]')).toHaveCount(0);
    await expect(page.locator('.skin-btn[data-skin="modi"]')).toHaveCount(0);
    await expect(page.locator('.skin-btn[data-skin="violet"]')).toHaveClass(/locked/);
    await expect(page.locator('.skin-btn[data-skin="secret"]')).toHaveCount(1);
    await expect(page.locator('#enemy-count')).toHaveText('18');
    // The reset is saved across a reload.
    await page.reload();
    await waitForCanvas(page);
    await expect(page.locator('#menu-best')).toHaveText('0');
    await expect(page.locator('.skin-btn[data-skin="secret"]')).toHaveCount(1);
    err.expectNoErrors();
  });

  test('desktop keyboard input does not scroll the page', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    await page.keyboard.down('Space');
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(400);
    await page.keyboard.up('Space');
    await page.keyboard.up('KeyS');
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    expect(scroll).toEqual({ x: 0, y: 0 });
    err.expectNoErrors();
  });

  test('abilities: HUD chips, speed boost, shield breaks once, invincible survives the wall', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    const start = await getState(page);
    expect(start.powerups).toBeGreaterThanOrEqual(3); // pickups on the map at match start
    for (const id of ['#ab-speed', '#ab-double', '#ab-shield', '#ab-invincible']) {
      await expect(page.locator(id)).toBeHidden();
    }

    // Grant all abilities through the debug hook (same code path as pickup collection).
    await page.evaluate(() => {
      const api = (window as unknown as { __snakeArena: { grantAbility(k: string): void } }).__snakeArena;
      for (const k of ['speed', 'double', 'shield', 'invincible']) api.grantAbility(k);
    });
    await page.waitForTimeout(250);
    const s = await getState(page);
    expect(s.abilities.speed).toBeGreaterThan(5);
    expect(s.abilities.double).toBeGreaterThan(9);
    expect(s.abilities.invincible).toBeGreaterThan(4);
    expect(s.abilities.shield).toBe(true);
    await expect(page.locator('#ab-speed')).toBeVisible();
    await expect(page.locator('#ab-speed-text')).toContainText('Speed');
    await expect(page.locator('#ab-double-text')).toContainText('2× Food');
    await expect(page.locator('#ab-shield')).toBeVisible();
    await expect(page.locator('#ab-invincible')).toBeVisible();
    await page.screenshot({ path: 'test-results/shots/desktop-abilities.png' });

    // Speed ability: covers clearly more than normal speed over 0.5 s (normal = 100 units).
    const before = await getState(page);
    await page.waitForTimeout(500);
    const after = await getState(page);
    const moved = Math.hypot(after.x - before.x, after.y - before.y);
    expect(moved).toBeGreaterThan(125);

    // Wait for invincibility to end while steering toward the arena centre
    // (so the snake is in the open field and not at a wall when it ends),
    // then drive into the left wall on purpose.
    for (let i = 0; i < 60; i++) {
      const st = await page.evaluate(() => {
        const api = (window as unknown as {
          __snakeArena: {
            sim: { player: { x: number; y: number; invincibleTimer: number }; arena: { width: number; height: number } };
            setPlayerInput(a: number, b: boolean): void;
          };
        }).__snakeArena;
        const p = api.sim.player;
        const toCenter = Math.atan2(api.sim.arena.height / 2 - p.y, api.sim.arena.width / 2 - p.x);
        api.setPlayerInput(toCenter, false);
        return { invincible: p.invincibleTimer };
      });
      if (st.invincible <= 0) break;
      await page.waitForTimeout(120);
    }
    await page.evaluate(() => {
      const api = (window as unknown as {
        __snakeArena: { sim: { player: { x: number; y: number; angle: number } }; setPlayerInput(a: number, b: boolean): void };
      }).__snakeArena;
      api.sim.player.x = 40;
      api.sim.player.y = 1500;
      api.sim.player.angle = Math.PI;
      api.setPlayerInput(Math.PI, false);
    });
    // The shield absorbs the wall hit: still alive, shield gone, grace time running.
    const broke = await waitForState(page, (st) => st.abilities.shield === false, 4000);
    expect(broke.alive).toBe(true);
    expect(broke.abilities.invincible).toBeGreaterThan(0);
    await expect(page.locator('#ab-shield')).toBeHidden();
    // The next wall hit, after the grace time, is lethal.
    await expect(page.locator('#screen-gameover')).toBeVisible({ timeout: 4000 });
    err.expectNoErrors();
  });

  test('enemy counter changes the bot count, stops at the limits and is saved', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await expect(page.locator('#enemy-count')).toHaveText('12');
    await page.locator('#enemy-plus').click();
    await page.locator('#enemy-plus').click();
    await expect(page.locator('#enemy-count')).toHaveText('14');
    await page.screenshot({ path: 'test-results/shots/desktop-menu-enemies.png' });

    // The value is saved and the match starts with that many bots.
    await page.reload();
    await waitForCanvas(page);
    await expect(page.locator('#enemy-count')).toHaveText('14');
    await page.locator('#btn-play').click();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    const s = await getState(page);
    expect(s.botCount).toBe(14);
    expect(s.aliveBots).toBeGreaterThanOrEqual(12); // a few may die in the first frames

    // Back to the menu: the counter keeps its value and the − button works.
    await page.keyboard.press('Escape');
    await page.locator('#btn-pause-menu').click();
    await expect(page.locator('#screen-menu')).toBeVisible();
    await page.locator('#enemy-minus').click();
    await expect(page.locator('#enemy-count')).toHaveText('13');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}').enemyCount)).toBe(13);

    // Limits: + stops at 24, − stops at 4 (disabled buttons ignore clicks).
    await page.evaluate(() => {
      const plus = document.getElementById('enemy-plus') as HTMLButtonElement;
      for (let i = 0; i < 20; i++) plus.click();
    });
    await expect(page.locator('#enemy-count')).toHaveText('24');
    await expect(page.locator('#enemy-plus')).toBeDisabled();
    await page.evaluate(() => {
      const minus = document.getElementById('enemy-minus') as HTMLButtonElement;
      for (let i = 0; i < 30; i++) minus.click();
    });
    await expect(page.locator('#enemy-count')).toHaveText('4');
    await expect(page.locator('#enemy-minus')).toBeDisabled();
    await expect(page.locator('#enemy-plus')).toBeEnabled();
    err.expectNoErrors();
  });

  test('leaderboard shows the top 5, the player as You and coloured NPCs', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await startGame(page);
    // The fullscreen button is for handheld (touch) devices only.
    await expect(page.locator('#btn-fullscreen')).toBeHidden();
    const rows = page.locator('#leaderboard li');
    await expect(rows).toHaveCount(5);
    await page.waitForTimeout(250);
    const info = await rows.evaluateAll((els) =>
      els.map((el) => ({
        name: (el.querySelector('.lb-name') as HTMLElement).textContent ?? '',
        nameColor: getComputedStyle(el.querySelector('.lb-name') as HTMLElement).color,
        dotColor: getComputedStyle(el.querySelector('.lb-dot') as HTMLElement).backgroundColor,
        len: Number((el.querySelector('.lb-len') as HTMLElement).textContent),
      })),
    );
    // Sorted by length (longest first); every row has a snake colour and a length.
    for (let i = 0; i < info.length; i++) {
      expect(info[i].len).toBeGreaterThan(0);
      expect(info[i].dotColor).toMatch(/^rgb\(/);
      expect(info[i].nameColor).toMatch(/^rgb\(/);
      if (i > 0) expect(info[i - 1].len).toBeGreaterThanOrEqual(info[i].len);
    }
    // See-through box in the top-right corner.
    const box = await page.locator('#leaderboard').evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const parts = cs.backgroundColor.match(/rgba?\(([^)]+)\)/)?.[1].split(',') ?? [];
      return { alpha: parts.length > 3 ? Number(parts[3]) : 1, right: r.right, top: r.top };
    });
    expect(box.alpha).toBeGreaterThan(0.1);
    expect(box.alpha).toBeLessThan(0.6);
    expect(box.right).toBeGreaterThan(1280 - 40);
    expect(box.top).toBeLessThan(280);

    // With most bots gone the player is in the top 5 and shown as "You".
    await page.evaluate(() => {
      const api = (window as unknown as { __snakeArena: { killSnake(id: number): void } }).__snakeArena;
      for (let id = 1; id <= 8; id++) api.killSnake(id);
    });
    await expect(page.locator('#leaderboard li.you')).toHaveCount(1, { timeout: 1500 });
    await expect(page.locator('#leaderboard li.you .lb-name')).toHaveText('You');
    await page.screenshot({ path: 'test-results/shots/desktop-leaderboard.png' });
    err.expectNoErrors();
  });

  test('one hidden snake unlocks the right face by code, animates, and shows that name on the leaderboard', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    // Exactly one hidden snake button: no face, no name, just a question mark.
    await expect(page.locator('.skin-btn.special')).toHaveCount(1);
    const mystery = page.locator('.skin-btn[data-skin="secret"]');
    await expect(mystery).toHaveCount(1);
    await expect(mystery.locator('img')).toHaveCount(0);
    await expect(mystery.locator('.mystery-mark')).toHaveText('?');
    await expect(mystery).toHaveAttribute('title', 'Secret snake');
    await expect(page.locator('.skin-btn[data-skin="suhana"]')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/shots/desktop-menu-hidden-snake.png' });

    // The code box gives no hint about any snake name.
    await mystery.click();
    await expect(page.locator('#unlock-modal')).toBeVisible();
    await expect(page.locator('#unlock-title')).toHaveText('Secret snake');
    await expect(page.locator('#unlock-hint')).toHaveText('Type the code here.');
    await expect(page.locator('#unlock-input')).toHaveAttribute('placeholder', 'Type code');
    await expect(page.locator('#unlock-input')).toBeFocused();
    await expect(page.locator('#unlock-mystery')).toBeVisible();
    await expect(page.locator('#unlock-face')).toBeHidden();
    const modalText = (await page.locator('#unlock-card').innerText()).toLowerCase();
    for (const name of ['suhana', 'garima', 'jiya', 'modi', 'godmodi', 'dhruv', 'harshit']) expect(modalText).not.toContain(name);
    await page.screenshot({ path: 'test-results/shots/desktop-unlock-code-dialog.png' });

    // Wrong code: error message, no unlock, still hidden.
    await page.locator('#unlock-input').fill('Suhanaa');
    await page.locator('#unlock-submit').click();
    await expect(page.locator('#unlock-error')).toHaveText('Wrong code. Try again.');
    await expect(page.locator('#unlock-error')).toBeVisible();
    await expect(page.locator('#unlock-modal')).toBeVisible();
    const beforeUnlock = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}').unlockedSkins ?? []);
    expect(beforeUnlock).not.toContain('suhana');

    // Right code in any case (outer spaces ignored): reveal Suhana, animate, select.
    await page.locator('#unlock-input').fill('  SUHANA ');
    await page.locator('#unlock-submit').click();
    await expect(page.locator('#unlock-modal')).toHaveClass(/unlocked/);
    await expect(page.locator('#unlock-title')).toHaveText('Suhana unlocked!');
    await expect(page.locator('#unlock-face')).toBeVisible();
    await expect(page.locator('#unlock-face')).toHaveAttribute('src', /suhana/);
    await expect(page.locator('#unlock-mystery')).toBeHidden();
    await expect(page.locator('.unlock-fx span')).toHaveCount(30);
    await page.screenshot({ path: 'test-results/shots/desktop-unlock-animation.png' });
    await expect(page.locator('#unlock-modal')).toBeHidden({ timeout: 5000 });
    await expect(page.locator('.skin-btn[data-skin="suhana"]')).not.toHaveClass(/locked/);
    await expect(page.locator('.skin-btn[data-skin="suhana"]')).toHaveClass(/selected/);
    // Still only one hidden snake left for the others.
    await expect(page.locator('.skin-btn.special')).toHaveCount(2);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
    expect(saved.unlockedSkins).toContain('suhana');
    expect(saved.selectedSkin).toBe('suhana');

    // The same code box unlocks the other snakes with their codes.
    for (const [id, code] of [['garima', 'garima'], ['jiya', 'Jiya'], ['modi', '  GODMODI '], ['dhruv', ' DHRUV '], ['harshit', 'Harshit']] as const) {
      await page.locator('.skin-btn[data-skin="secret"]').click();
      await expect(page.locator('#unlock-title')).toHaveText('Secret snake');
      await expect(page.locator('#unlock-face')).toBeHidden();
      await expect(page.locator('#unlock-input')).toBeFocused();
      await page.locator('#unlock-input').fill(code);
      await page.locator('#unlock-submit').click();
      await expect(page.locator('#unlock-modal')).toHaveClass(/unlocked/);
      await expect(page.locator('#unlock-title')).toHaveText(`${id[0].toUpperCase()}${id.slice(1)} unlocked!`);
      await expect(page.locator('#unlock-modal')).toBeHidden({ timeout: 5000 });
      await expect(page.locator(`.skin-btn[data-skin="${id}"]`)).not.toHaveClass(/locked/);
    }
    // All six face snakes are now visible; no hidden snake button remains.
    await expect(page.locator('.skin-btn[data-skin="modi"] img')).toHaveAttribute('src', /modi/);
    await expect(page.locator('.skin-btn[data-skin="dhruv"] img')).toHaveAttribute('src', /dhruv/);
    await expect(page.locator('.skin-btn[data-skin="harshit"] img')).toHaveAttribute('src', /harshit/);
    await expect(page.locator('.skin-btn[data-skin="secret"]')).toHaveCount(0);
    await expect(page.locator('.skin-btn.special')).toHaveCount(6);
    await page.locator('.skin-btn[data-skin="suhana"]').click();
    await expect(page.locator('.skin-btn[data-skin="suhana"]')).toHaveClass(/selected/);
    await page.screenshot({ path: 'test-results/shots/desktop-menu-special-skins.png' });

    // Start with the Suhana snake: the leaderboard shows "Suhana" instead of "You".
    await startGame(page);
    expect((await getState(page)).skin).toBe('suhana');
    await page.waitForTimeout(600);
    await page.screenshot({ path: 'test-results/shots/desktop-suhana-snake.png' });
    await page.evaluate(() => {
      const api = (window as unknown as { __snakeArena: { killSnake(id: number): void } }).__snakeArena;
      for (let id = 1; id <= 8; id++) api.killSnake(id);
    });
    await expect(page.locator('#leaderboard li.you .lb-name')).toHaveText('Suhana', { timeout: 1500 });
    await page.screenshot({ path: 'test-results/shots/desktop-suhana-leaderboard.png' });

    // Start with the god snake: leaderboard shows "Modi".
    await page.evaluate(() => {
      (window as unknown as { __snakeArena: { toMenu(): void } }).__snakeArena.toMenu();
    });
    await expect(page.locator('#screen-menu')).toBeVisible();
    await page.locator('.skin-btn[data-skin="modi"]').click();
    await expect(page.locator('.skin-btn[data-skin="modi"]')).toHaveClass(/selected/);
    await page.screenshot({ path: 'test-results/shots/desktop-menu-special-skins.png' });
    await startGame(page);
    expect((await getState(page)).skin).toBe('modi');
    await page.waitForTimeout(600);
    await page.screenshot({ path: 'test-results/shots/desktop-modi-snake.png' });
    await page.evaluate(() => {
      const api = (window as unknown as { __snakeArena: { killSnake(id: number): void } }).__snakeArena;
      for (let id = 1; id <= 8; id++) api.killSnake(id);
    });
    await expect(page.locator('#leaderboard li.you .lb-name')).toHaveText('Modi', { timeout: 1500 });

    // Start the other special snakes and take a screenshot of each look.
    for (const [id, shot, wait] of [
      ['jiya', 'jiya-food-shot', 1000],
      ['garima', 'garima-rainbow', 650],
      ['dhruv', 'dhruv-skeleton', 650],
      ['harshit', 'harshit-fat', 650],
    ] as const) {
      await page.evaluate(() => {
        (window as unknown as { __snakeArena: { toMenu(): void } }).__snakeArena.toMenu();
      });
      await expect(page.locator('#screen-menu')).toBeVisible();
      await page.locator(`.skin-btn[data-skin="${id}"]`).click();
      await startGame(page);
      expect((await getState(page)).skin).toBe(id);
      if (id === 'jiya') {
        // Catch Jiya's food shot while it is in flight.
        await page.waitForFunction(
          () => (window as unknown as { __snakeArena: { sim: { foodShots: unknown[] } } }).__snakeArena.sim.foodShots.length > 0,
          undefined,
          { timeout: 4000 },
        );
        await page.waitForTimeout(220); // let the shot travel ahead of the head
      } else if (id === 'garima') {
        // Put a bot next to Garima so the rainbow enemy body is clearly visible.
        await page.evaluate(() => {
          const api = (window as unknown as {
            __snakeArena: { sim: { config: unknown; player: { x: number; y: number }; slots: { snake: { spawn(x: number, y: number, a: number, len: number, cfg: unknown): void } }[] } };
          }).__snakeArena;
          const p = api.sim.player;
          api.sim.slots[0]?.snake.spawn(p.x + 165, p.y + 30, Math.PI, 90, api.sim.config);
        });
        await page.waitForTimeout(160);
      } else {
        await page.waitForTimeout(wait);
      }
      await page.screenshot({ path: `test-results/shots/desktop-${shot}.png` });
    }
    err.expectNoErrors();
  });
});
