import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { boxesOverlap, getState, rectOf, touch, trackErrors, waitForCanvas, waitForState } from './helpers';

interface Pt {
  x: number;
  y: number;
  id: number;
}

async function newTouch(page: Page): Promise<CDPSession> {
  return page.context().newCDPSession(page);
}

/** A point on the open play field that is not covered by a control or HUD. */
async function freePoint(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const size = page.viewportSize()!;
  const x = Math.round(size.width * fx);
  const y = Math.round(size.height * fy);
  const tag = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    return el ? `${el.tagName}#${el.id}.${el.className}` : 'none';
  }, [x, y]);
  expect(tag, `point (${x},${y}) should be on the open play field, got ${tag}`).toMatch(/^(CANVAS#|DIV#app)/);
  return { x, y };
}

test.describe('Mobile touch and layout', () => {
  test('menu fits the viewport and Play is tappable', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await expect(page.locator('#screen-menu')).toBeVisible();
    await expect(page.locator('#btn-play')).toBeInViewport();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const size = page.viewportSize()!;
    const play = await rectOf(page, '#btn-play');
    expect(play.x).toBeGreaterThanOrEqual(0);
    expect(play.x + play.width).toBeLessThanOrEqual(size.width);
    await page.screenshot({ path: `test-results/shots/${test.info().project.name}-menu.png` });
    err.expectNoErrors();
  });

  test('HUD, minimap, pause and boost do not overlap and stay in the viewport', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-play').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    await page.waitForTimeout(300);
    await expect(page.locator('#btn-boost')).toBeVisible();
    await expect(page.locator('#minimap')).toBeVisible();
    await expect(page.locator('#btn-pause')).toBeVisible();
    await expect(page.locator('#hud')).toBeVisible();
    expect(await page.evaluate(() => document.body.classList.contains('playing'))).toBe(true);

    const size = page.viewportSize()!;
    const boost = await rectOf(page, '#btn-boost');
    const minimap = await rectOf(page, '#minimap-wrap');
    const pause = await rectOf(page, '#btn-pause');
    const stats = await rectOf(page, '.hud-stats');
    for (const [name, r] of Object.entries({ boost, minimap, pause, stats })) {
      expect(r.x, `${name} left edge`).toBeGreaterThanOrEqual(0);
      expect(r.y, `${name} top edge`).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width, `${name} right edge`).toBeLessThanOrEqual(size.width + 1);
      expect(r.y + r.height, `${name} bottom edge`).toBeLessThanOrEqual(size.height + 1);
    }
    expect(boxesOverlap(boost, minimap)).toBe(false);
    expect(boxesOverlap(boost, pause)).toBe(false);
    expect(boxesOverlap(minimap, pause)).toBe(false);
    expect(boxesOverlap(minimap, stats)).toBe(false);
    // Boost button is in the lower right for the default (right-handed) layout.
    expect(boost.x + boost.width / 2).toBeGreaterThan(size.width / 2);
    expect(boost.y + boost.height / 2).toBeGreaterThan(size.height / 2);
    await page.screenshot({ path: `test-results/shots/${test.info().project.name}-gameplay.png` });
    err.expectNoErrors();
  });

  test('floating joystick steers, follows the finger and releases cleanly', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-play').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    await page.waitForTimeout(200);
    const cdp = await newTouch(page);
    const p = await freePoint(page, 0.28, 0.62);
    const start: Pt = { ...p, id: 1 };

    await touch(cdp, 'touchStart', [start]);
    await expect(page.locator('#joystick-base')).toHaveClass(/visible/);
    await expect(page.locator('#joystick-knob')).toHaveClass(/visible/);
    const base = await rectOf(page, '#joystick-knob');
    expect(Math.hypot(base.x + base.width / 2 - p.x, base.y + base.height / 2 - p.y)).toBeLessThan(3);

    // Drag right -> heading 0.
    await touch(cdp, 'touchMove', [{ x: p.x + 68, y: p.y, id: 1 }]);
    await page.waitForTimeout(120);
    let s = await getState(page);
    expect(s.input.joystickActive).toBe(true);
    await page.waitForTimeout(1100);
    s = await getState(page);
    expect(Math.abs(s.angle)).toBeLessThan(0.35);

    // Drag up -> heading -PI/2.
    await touch(cdp, 'touchMove', [{ x: p.x, y: p.y - 68, id: 1 }]);
    await page.waitForTimeout(1200);
    s = await getState(page);
    expect(Math.abs(s.angle + Math.PI / 2)).toBeLessThan(0.4);

    // Small drag inside the dead zone keeps the current heading.
    const before = s.angle;
    await touch(cdp, 'touchMove', [{ x: p.x + 3, y: p.y + 2, id: 1 }]);
    await page.waitForTimeout(300);
    s = await getState(page);
    expect(Math.abs(s.angle - before)).toBeLessThan(0.25);

    // Release.
    await touch(cdp, 'touchEnd', []);
    await page.waitForTimeout(120);
    await expect(page.locator('#joystick-base')).not.toHaveClass(/visible/);
    s = await getState(page);
    expect(s.input.joystickActive).toBe(false);

    // The page itself never scrolled.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    err.expectNoErrors();
  });

  test('multi-touch: steer with one finger while holding the boost button with another', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-play').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    await page.waitForTimeout(200);
    const cdp = await newTouch(page);
    const p = await freePoint(page, 0.28, 0.62);
    const boostBox = await rectOf(page, '#btn-boost');
    const bp: Pt = { x: boostBox.x + boostBox.width / 2, y: boostBox.y + boostBox.height / 2, id: 2 };

    // Finger 1: joystick, dragged to the right.
    await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
    await touch(cdp, 'touchMove', [{ x: p.x + 66, y: p.y, id: 1 }]);
    await page.waitForTimeout(300);

    // Finger 2: press and hold BOOST.
    await touch(cdp, 'touchStart', [{ x: bp.x, y: bp.y, id: 2 }, { x: p.x + 66, y: p.y, id: 1 }]);
    await page.waitForTimeout(150);
    let s = await getState(page);
    expect(s.input.boost).toBe(true);
    expect(s.boosting).toBe(true);
    expect(s.input.joystickActive).toBe(true);
    await expect(page.locator('#btn-boost')).toHaveClass(/active/);
    const lenStart = s.length;
    await page.waitForTimeout(800);
    s = await getState(page);
    expect(s.length).toBeLessThan(lenStart - 1);
    expect(s.boosting).toBe(true);
    // Steering still works while boosting.
    await touch(cdp, 'touchMove', [{ x: p.x + 66, y: p.y, id: 1 }, { x: bp.x, y: bp.y, id: 2 }]);
    await page.waitForTimeout(700);
    s = await getState(page);
    expect(s.boosting).toBe(true);
    expect(Math.abs(s.angle)).toBeLessThan(0.4);

    // Release finger 2: boost stops, joystick keeps steering.
    await touch(cdp, 'touchEnd', [{ x: bp.x, y: bp.y, id: 2 }]);
    await page.waitForTimeout(200);
    s = await getState(page);
    expect(s.input.boost).toBe(false);
    expect(s.boosting).toBe(false);
    expect(s.input.joystickActive).toBe(true);
    await expect(page.locator('#btn-boost')).not.toHaveClass(/active/);

    // Release finger 1.
    await touch(cdp, 'touchEnd', [{ x: p.x + 66, y: p.y, id: 1 }]);
    await page.waitForTimeout(150);
    s = await getState(page);
    expect(s.input.joystickActive).toBe(false);
    err.expectNoErrors();
  });

  test('rotation during a match keeps the run and the layout', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-play').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    await page.waitForTimeout(300);
    const before = await getState(page);
    const size = page.viewportSize()!;
    const rotated = size.width < size.height ? { width: size.height, height: size.width } : { width: 390, height: 844 };
    await page.setViewportSize(rotated);
    await page.waitForTimeout(600);
    const after = await getState(page);
    expect(after.simState).toBe('running');
    expect(after.screen).toBe(null);
    expect(after.alive).toBe(true);
    expect(after.simTime).toBeGreaterThan(before.simTime + 0.2);

    // Canvas matches the new viewport.
    const canvas = await rectOf(page, '#game canvas');
    expect(Math.abs(canvas.width - rotated.width)).toBeLessThan(3);
    expect(Math.abs(canvas.height - rotated.height)).toBeLessThan(3);
    await expect(page.locator('#btn-boost')).toBeVisible();
    await expect(page.locator('#minimap')).toBeVisible();
    const boost = await rectOf(page, '#btn-boost');
    const minimap = await rectOf(page, '#minimap-wrap');
    const pause = await rectOf(page, '#btn-pause');
    expect(boost.x + boost.width).toBeLessThanOrEqual(rotated.width + 1);
    expect(boost.y + boost.height).toBeLessThanOrEqual(rotated.height + 1);
    expect(boxesOverlap(boost, minimap)).toBe(false);
    expect(boxesOverlap(boost, pause)).toBe(false);
    // Still steerable after rotation.
    const cdp = await newTouch(page);
    const p = await freePoint(page, 0.3, 0.6);
    await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 3 }]);
    await touch(cdp, 'touchMove', [{ x: p.x + 60, y: p.y, id: 3 }]);
    await page.waitForTimeout(500);
    expect((await getState(page)).input.joystickActive).toBe(true);
    await touch(cdp, 'touchEnd', []);
    await page.screenshot({ path: `test-results/shots/${test.info().project.name}-rotated.png` });
    err.expectNoErrors();
  });

  test('left-handed layout moves boost and HUD to the left side', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-settings').scrollIntoViewIfNeeded();
    await page.locator('#btn-settings').tap();
    await expect(page.locator('#screen-settings')).toBeVisible();
    await page.locator('#set-lefthanded').tap();
    await page.locator('#btn-settings-back').tap();
    await expect(page.locator('#screen-menu')).toBeVisible();
    expect(await page.evaluate(() => document.body.classList.contains('left-handed'))).toBe(true);
    await page.locator('#btn-play').scrollIntoViewIfNeeded();
    await page.locator('#btn-play').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    await page.waitForTimeout(300);
    const size = page.viewportSize()!;
    const boost = await rectOf(page, '#btn-boost');
    expect(boost.x + boost.width / 2).toBeLessThan(size.width / 2);
    const stats = await rectOf(page, '.hud-stats');
    expect(stats.x + stats.width / 2).toBeGreaterThan(size.width / 2);
    // Steering area is now on the right side.
    const cdp = await newTouch(page);
    const p = await freePoint(page, 0.72, 0.62);
    await touch(cdp, 'touchStart', [{ x: p.x, y: p.y, id: 1 }]);
    await touch(cdp, 'touchMove', [{ x: p.x, y: p.y - 66, id: 1 }]);
    await page.waitForTimeout(900);
    expect((await getState(page)).input.joystickActive).toBe(true);
    await touch(cdp, 'touchEnd', []);
    await page.screenshot({ path: `test-results/shots/${test.info().project.name}-lefthanded.png` });
    err.expectNoErrors();
  });

  test('pause, resume, game over and play again work with touch', async ({ page }) => {
    const err = trackErrors(page);
    await page.goto('/');
    await waitForCanvas(page);
    await page.locator('#btn-play').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    await page.waitForTimeout(250);
    await page.locator('#btn-pause').tap();
    await expect(page.locator('#screen-pause')).toBeVisible();
    const frozen = await getState(page);
    await page.waitForTimeout(350);
    expect((await getState(page)).simTime).toBe(frozen.simTime);
    await page.locator('#btn-resume').tap();
    await expect(page.locator('#screen-pause')).toBeHidden();
    await page.waitForTimeout(300);
    expect((await getState(page)).simState).toBe('running');

    await page.evaluate(() => (window as unknown as { __snakeArena: { killPlayer(): void } }).__snakeArena.killPlayer());
    await expect(page.locator('#screen-gameover')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#btn-again')).toBeInViewport();
    await page.screenshot({ path: `test-results/shots/${test.info().project.name}-gameover.png` });
    await page.locator('#btn-again').tap();
    await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
    expect((await getState(page)).alive).toBe(true);
    err.expectNoErrors();
  });
});
