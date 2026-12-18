import { describe, expect, it } from 'vitest';
import { createConfig } from '../../src/config';
import { Rng } from '../../src/core/rng';
import { Arena } from '../../src/world/Arena';
import { FoodManager, type Food } from '../../src/world/FoodManager';

function makeFood(overrides = createConfig()) {
  const config = overrides;
  const arena = new Arena(config.world.width, config.world.height);
  const rng = new Rng(123);
  return { config, arena, rng, fm: new FoodManager(config, arena, rng) };
}

describe('FoodManager', () => {
  it('spawns food inside the arena boundaries', () => {
    const { fm, arena, rng } = makeFood();
    for (let i = 0; i < 500; i++) {
      const f = fm.spawn('normal', rng.range(-500, arena.width + 500), rng.range(-500, arena.height + 500));
      expect(f).not.toBeNull();
      expect(f!.x).toBeGreaterThanOrEqual(0);
      expect(f!.x).toBeLessThanOrEqual(arena.width);
      expect(f!.y).toBeGreaterThanOrEqual(0);
      expect(f!.y).toBeLessThanOrEqual(arena.height);
    }
  });

  it('uses the configured growth values for each food type', () => {
    const { fm, config } = makeFood();
    const normal = fm.spawn('normal', 500, 500)!;
    const large = fm.spawn('large', 600, 600)!;
    const drop = fm.spawn('drop', 700, 700)!;
    expect(normal.growth).toBe(config.food.normalGrowth);
    expect(large.growth).toBe(config.food.largeGrowth);
    expect(drop.growth).toBe(config.boost.dropGrowth);
  });

  it('enforces the hard cap on food count', () => {
    const config = createConfig({ food: { hardMaxFood: 50, targetPopulation: 30 } });
    const { fm } = makeFood(config);
    let spawned = 0;
    for (let i = 0; i < 200; i++) if (fm.spawn('normal', 100 + i, 100 + i)) spawned++;
    expect(spawned).toBe(50);
    expect(fm.count).toBe(50);
    expect(fm.spawn('normal', 10, 10)).toBeNull();
  });

  it('queries nearby food with the spatial hash and no duplicates', () => {
    const { fm } = makeFood();
    fm.spawn('normal', 1000, 1000);
    fm.spawn('normal', 1010, 1000);
    fm.spawn('normal', 3000, 3000);
    const out: Food[] = [];
    fm.queryNear(1000, 1000, 60, out);
    expect(out.length).toBe(2);
    expect(new Set(out.map((f) => f.id)).size).toBe(out.length);
    fm.queryNear(3000, 3000, 60, out);
    expect(out.length).toBe(1);
  });

  it('removes food and removes it from spatial queries', () => {
    const { fm } = makeFood();
    const f = fm.spawn('normal', 1000, 1000)!;
    const out: Food[] = [];
    fm.remove(f);
    fm.queryNear(1000, 1000, 50, out);
    expect(out.length).toBe(0);
    expect(fm.count).toBe(0);
    expect(f.active).toBe(false);
  });

  it('reuses pooled food objects instead of allocating without bound', () => {
    const { fm } = makeFood();
    const first = fm.spawn('normal', 100, 100)!;
    fm.remove(first);
    const second = fm.spawn('normal', 200, 200)!;
    expect(second).toBe(first);
    expect(second.active).toBe(true);
  });

  it('fills the arena up to the target population', () => {
    const config = createConfig({ food: { targetPopulation: 120, respawnPerSecond: 5000 } });
    const { fm } = makeFood(config);
    fm.fillInitial(() => true);
    expect(fm.count).toBe(120);
  });

  it('refills gradually and never exceeds the target population', () => {
    const config = createConfig({ food: { targetPopulation: 100, respawnPerSecond: 10 } });
    const { fm } = makeFood(config);
    for (let i = 0; i < 20; i++) fm.refill(1 / 60, () => true);
    expect(fm.count).toBeGreaterThan(0);
    expect(fm.count).toBeLessThanOrEqual(10);
    for (let i = 0; i < 60 * 20; i++) fm.refill(1 / 60, () => true);
    expect(fm.count).toBe(100);
  });

  it('does not spawn food inside snake bodies', () => {
    const config = createConfig({ food: { targetPopulation: 50 } });
    const { fm } = makeFood(config);
    let rejected = 0;
    fm.fillInitial((x, y) => {
      const blocked = x > 1000 && x < 3000 && y > 1000 && y < 3000;
      if (blocked) rejected++;
      return !blocked;
    });
    expect(fm.count).toBe(50);
    expect(rejected).toBeGreaterThan(0);
    for (const f of fm.data) {
      const blocked = f.x > 1000 && f.x < 3000 && f.y > 1000 && f.y < 3000;
      expect(blocked).toBe(false);
    }
  });

  it('clears everything for a new match', () => {
    const { fm } = makeFood();
    fm.fillInitial(() => true);
    expect(fm.count).toBeGreaterThan(0);
    fm.clear();
    expect(fm.count).toBe(0);
    const out: Food[] = [];
    fm.queryNear(1000, 1000, 4000, out);
    expect(out.length).toBe(0);
  });
});
