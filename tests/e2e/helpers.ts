import { expect, type CDPSession, type Page } from '@playwright/test';

export interface GameState {
  screen: string | null;
  skin: string;
  simState: string;
  difficulty: string;
  score: number;
  length: number;
  maxLength: number;
  survivalTime: number;
  kills: number;
  foodEaten: number;
  /** Total growth collected from food (before it is applied to the body). */
  growth: number;
  /** Growth still owed to the body. */
  pendingGrowth: number;
  boosting: boolean;
  alive: boolean;
  x: number;
  y: number;
  angle: number;
  aliveBots: number;
  botCount: number;
  foodCount: number;
  simTime: number;
  renderer: number;
  abilities: { shield: boolean; speed: number; double: number; invincible: number };
  powerups: number;
  camera: { x: number; y: number; zoom: number; left: number; top: number; right: number; bottom: number };
  input: { joystickActive: boolean; boost: boolean; keys: string[] };
  perf: { fps: number; frameMs: number; simMs: number };
}

export interface ErrorCollector {
  errors: string[];
  expectNoErrors(): void;
}

/** Track console errors and uncaught page errors for a page. */
export function trackErrors(page: Page): ErrorCollector {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return {
    errors,
    expectNoErrors() {
      expect(errors, `Unexpected browser errors:\n${errors.join('\n')}`).toEqual([]);
    },
  };
}

export async function getState(page: Page): Promise<GameState> {
  return page.evaluate(() => {
    const api = (window as unknown as { __snakeArena: { getState(): GameState } }).__snakeArena;
    return api.getState();
  });
}

export async function waitForState(
  page: Page,
  predicate: (s: GameState) => boolean,
  timeout = 8000,
): Promise<GameState> {
  const start = Date.now();
  let last = await getState(page);
  while (!predicate(last)) {
    if (Date.now() - start > timeout) {
      throw new Error(`waitForState timed out. Last state: ${JSON.stringify(last)}`);
    }
    await page.waitForTimeout(50);
    last = await getState(page);
  }
  return last;
}

export async function startGame(page: Page): Promise<void> {
  await page.locator('#btn-play').click();
  await waitForState(page, (s) => s.simState === 'running' && s.screen === null);
  await page.waitForTimeout(250);
}

/** Dispatch a real touch event through the DevTools protocol. */
export async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id })),
  });
}

/** Wait until the Phaser canvas is present and has a non-zero size. */
export async function waitForCanvas(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const c = document.querySelector('#game canvas') as HTMLCanvasElement | null;
    return Boolean(c && c.width > 0 && c.height > 0);
  });
}

export function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function rectOf(page: Page, selector: string): Promise<Rect> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`No bounding box for ${selector}`);
  return box;
}
