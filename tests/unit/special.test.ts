import { describe, expect, it } from 'vitest';
import { createConfig, SNAKE_PALETTES } from '../../src/config';
import { Snake } from '../../src/snake/Snake';
import { Simulation } from '../../src/world/Simulation';

const DT = 1 / 60;
const palette = (id: string) => SNAKE_PALETTES.find((p) => p.id === id)!;
const normal = SNAKE_PALETTES[0];

function quietConfig() {
  // No random food refill during these focused tests.
  return createConfig({ food: { respawnPerSecond: 0 } });
}

describe('Dhruv snake', () => {
  it('uses code dhruv, has a skeleton body, moves slightly faster and has a normal body size', () => {
    const d = palette('dhruv');
    expect(d.unlockName).toBe('dhruv');
    expect(d.face).toBe('./faces/dhruv.png');
    expect(d.skeleton).toBe(true);
    expect(d.fat).toBeFalsy();
    const config = createConfig();
    const dhruv = new Snake(1, 'Dhruv', false, d, null, 40);
    const other = new Snake(2, 'Other', false, normal, null, 40);
    dhruv.spawn(1000, 1000, 0, 40, config);
    other.spawn(1000, 1000, 0, 40, config);
    dhruv.advance(DT, config, false);
    other.advance(DT, config, false);
    expect(dhruv.currentSpeed(config)).toBeGreaterThan(other.currentSpeed(config));
    expect(dhruv.currentSpeed(config)).toBeLessThan(config.snake.boostSpeed);
    expect(dhruv.x - 1000).toBeGreaterThan(other.x - 1000);
    expect(dhruv.radius).toBeCloseTo(other.radius, 5);
  });

  it('food works about half the time; failed food gives no growth and no score', () => {
    const config = quietConfig();
    const sim = new Simulation(config, 21);
    sim.startMatch({ difficulty: 'normal', seed: 21, playerPalette: palette('dhruv'), botCount: 0 });
    sim.food.clear();
    const p = sim.player;
    p.spawn(1500, 1500, 0, 40, config);
    p.inputAngle = 0;
    const attempts = 200;
    for (let i = 0; i < attempts; i++) {
      const step = p.currentSpeed(config) * DT;
      sim.food.spawn('normal', p.x + Math.cos(p.angle) * step, p.y + Math.sin(p.angle) * step);
      sim.update(DT);
      expect(sim.food.count).toBe(0); // eaten every time, worked or not
    }
    const growth = p.stats.growthCollected;
    const successes = growth / config.food.normalGrowth;
    expect(Number.isInteger(successes)).toBe(true);
    expect(successes).toBeGreaterThan(60);
    expect(successes).toBeLessThan(140);
    expect(p.stats.foodEaten).toBe(successes);
  });
});

describe('Jiya snake', () => {
  it('shoots food ahead at intervals and the shot lands as normal food without hurting snakes', () => {
    const config = quietConfig();
    const sim = new Simulation(config, 31);
    sim.startMatch({ difficulty: 'normal', seed: 31, playerPalette: palette('jiya'), botCount: 1 });
    sim.food.clear();
    const p = sim.player;
    p.spawn(1500, 1500, 0, 40, config);
    p.inputAngle = 0;
    const bot = sim.slots[0].snake;
    bot.spawn(1620, 1500, 0, 40, config);

    // First shot leaves the head after the short start delay.
    for (let i = 0; i < 45; i++) sim.update(DT);
    expect(sim.foodShots.length).toBe(1);
    const shot = sim.foodShots[0];
    expect(shot.x).toBeGreaterThan(1510);

    // Let the shot pass through the bot's body and land ahead.
    for (let i = 0; i < 40; i++) sim.update(DT);
    expect(sim.foodShots.length).toBe(0);
    expect(bot.alive).toBe(true);
    expect(p.alive).toBe(true);
    expect(sim.food.count).toBeGreaterThanOrEqual(1);
    const landed = sim.food.data.find((f) => f.x > 1650);
    expect(landed).toBeDefined();
    expect(landed!.kind).toBe('normal');
  });
});

describe('Garima snake', () => {
  it('is fat and slow and turns all enemies rainbow coloured', () => {
    const g = palette('garima');
    expect(g.fat).toBe(true);
    expect(g.speedFactor).toBeLessThan(1);
    expect(g.rainbowEnemies).toBe(true);
    const config = createConfig();
    const garima = new Snake(1, 'Garima', false, g, null, 40);
    const other = new Snake(2, 'Other', false, normal, null, 40);
    garima.spawn(1000, 1000, 0, 40, config);
    other.spawn(1000, 1000, 0, 40, config);
    garima.advance(DT, config, false);
    other.advance(DT, config, false);
    expect(garima.radius).toBeCloseTo(other.radius * config.snake.fatRadiusMultiplier, 5);
    expect(garima.collisionRadius).toBeGreaterThan(other.collisionRadius);
    expect(garima.currentSpeed(config)).toBeLessThan(other.currentSpeed(config));
    expect(garima.x - 1000).toBeLessThan(other.x - 1000);
    expect(normal.rainbowEnemies).toBeFalsy();
  });
});

describe('Harshit snake', () => {
  it('uses code harshit, is fat and slow with a slightly thick rear and 2x food', () => {
    const h = palette('harshit');
    expect(h.unlockName).toBe('harshit');
    expect(h.face).toBe('./faces/harshit.png');
    expect(h.fat).toBe(true);
    expect(h.thiccAss).toBe(true);
    expect(h.speedFactor).toBeLessThan(1);
    expect(h.foodMultiplier).toBe(2);

    const config = quietConfig();
    const sim = new Simulation(config, 41);
    sim.startMatch({ difficulty: 'normal', seed: 41, playerPalette: h, botCount: 0 });
    sim.food.clear();
    const p = sim.player;
    p.spawn(1500, 1500, 0, 40, config);
    p.inputAngle = 0;
    const step = p.currentSpeed(config) * DT;
    sim.food.spawn('normal', p.x + Math.cos(p.angle) * step, p.y + Math.sin(p.angle) * step);
    sim.update(DT);
    const oneFood = config.food.normalGrowth;
    expect(p.stats.growthCollected).toBeCloseTo(oneFood * 2, 5);

    // The 2x Food ability does not stack to 4x.
    p.grantAbility('double', config);
    const step2 = p.currentSpeed(config) * DT;
    sim.food.spawn('normal', p.x + Math.cos(p.angle) * step2, p.y + Math.sin(p.angle) * step2);
    sim.update(DT);
    expect(p.stats.growthCollected).toBeCloseTo(oneFood * 4, 5); // 2 foods, each 2x

    // Fat and slow compared with a normal snake.
    const n = new Snake(2, 'Other', false, normal, null, 40);
    const hSnake = new Snake(1, 'Harshit', false, h, null, 40);
    hSnake.spawn(1000, 1000, 0, 40, config);
    n.spawn(1000, 1000, 0, 40, config);
    expect(hSnake.radius).toBeCloseTo(n.radius * config.snake.fatRadiusMultiplier, 5);
    expect(hSnake.currentSpeed(config)).toBeLessThan(n.currentSpeed(config));
  });
});
