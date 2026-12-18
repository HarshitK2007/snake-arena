import { expect, test } from '@playwright/test';
import { getState, startGame, trackErrors, waitForCanvas } from './helpers';

/**
 * Offline PWA test against the production build: the service worker must
 * install, precache the app shell, and serve the game with the network cut.
 */
test.describe('Offline PWA', () => {
  test('service worker installs, caches assets, and the game plays offline', async ({ page, context }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);

    // Wait for the service worker to activate and control the page.
    const swInfo = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
          setTimeout(resolve, 4000);
        });
      }
      const names = await caches.keys();
      const details: Record<string, number> = {};
      for (const n of names) {
        const cache = await caches.open(n);
        details[n] = (await cache.keys()).length;
      }
      return { scope: reg.scope, controller: Boolean(navigator.serviceWorker.controller), names, details };
    });
    const cacheName = swInfo.names.find((n) => n.startsWith('snake-arena-'));
    expect(cacheName, `cache names: ${swInfo.names.join(', ')}`).toBeTruthy();
    expect(swInfo.details[cacheName!]).toBeGreaterThanOrEqual(6);
    if (!swInfo.controller) {
      // clients.claim() runs on activation; reload once so the page is controlled.
      await page.reload();
      await waitForCanvas(page);
    }
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    // Manifest and icons are reachable.
    const manifest = await page.evaluate(async () => {
      const res = await fetch('./manifest.webmanifest');
      return res.ok ? res.json() : null;
    });
    expect(manifest?.name).toBe('Snake Arena');
    const icon = await page.evaluate(async () => (await fetch('./icons/icon-192.png')).status);
    expect(icon).toBe(200);

    // Change a setting online so persistence can be checked offline.
    await page.locator('#btn-settings').scrollIntoViewIfNeeded();
    await page.locator('#btn-settings').click();
    await page.locator('#set-sound').uncheck();
    await page.locator('#btn-settings-back').click();
    await expect(page.locator('#screen-menu')).toBeVisible();

    // Go offline from here on.
    await context.setOffline(true);
    try {
      // Reload with no network: the app shell must come from the cache.
      await page.reload({ waitUntil: 'load' });
      await waitForCanvas(page);
      await expect(page.locator('#screen-menu')).toBeVisible();
      const menuState = await getState(page);
      expect(menuState.renderer).toBe(2);
      expect(await page.locator('.diff-btn.selected').textContent()).toBe('Normal');

      // Start and play a match offline.
      await startGame(page);
      await page.evaluate(() => {
        const api = (window as unknown as { __snakeArena: { setPlayerInput(a: number, b: boolean): void } }).__snakeArena;
        api.setPlayerInput(0.3, true);
      });
      await page.waitForTimeout(1500);
      const playing = await getState(page);
      expect(playing.simState).toBe('running');
      expect(playing.alive).toBe(true);
      expect(playing.botCount).toBe(12);
      expect(playing.foodCount).toBeGreaterThan(300);
      expect(playing.simTime).toBeGreaterThan(0.8);
      await page.evaluate(() => (window as unknown as { __snakeArena: { clearPlayerInput(): void } }).__snakeArena.clearPlayerInput());

      // Finish the match: score is saved locally.
      await page.evaluate(() => {
        const api = (window as unknown as { __snakeArena: { sim: { player: { stats: { growthCollected: number; kills: number } } }; killPlayer(): void } }).__snakeArena;
        api.sim.player.stats.growthCollected = 30;
        api.sim.player.stats.kills = 1;
        api.killPlayer();
      });
      await expect(page.locator('#screen-gameover')).toBeVisible({ timeout: 5000 });
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('snake-arena-save') || '{}'));
      expect(saved.totalMatches).toBe(1);
      expect(saved.bestScore).toBeGreaterThanOrEqual(60);
      expect(saved.settings.soundOn).toBe(false);

      // Reload offline again: score and settings persist.
      await page.locator('#btn-go-menu').click();
      await page.reload({ waitUntil: 'load' });
      await waitForCanvas(page);
      await expect(page.locator('#screen-menu')).toBeVisible();
      await expect(page.locator('#menu-best')).toHaveText(String(saved.bestScore));
      await page.locator('#btn-settings').scrollIntoViewIfNeeded();
      await page.locator('#btn-settings').click();
      await expect(page.locator('#set-sound')).not.toBeChecked();
      await page.locator('#btn-settings-back').click();
      // Fresh offline navigation also works.
      await page.goto('/');
      await waitForCanvas(page);
      await expect(page.locator('#screen-menu')).toBeVisible();
      expect((await getState(page)).screen).toBe('menu');
    } finally {
      await context.setOffline(false);
    }
    err.expectNoErrors();
  });
});
