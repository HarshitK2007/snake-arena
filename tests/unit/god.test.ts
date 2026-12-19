import { describe, expect, it } from 'vitest';
import { createConfig, SNAKE_PALETTES } from '../../src/config';
import { Snake } from '../../src/snake/Snake';
import { Simulation } from '../../src/world/Simulation';

const DT = 1 / 60;
const god = SNAKE_PALETTES.find((p) => p.id === 'modi')!;
const normal = SNAKE_PALETTES[0];

function start(botCount = 1) {
  const config = createConfig();
  const sim = new Simulation(config, 11);
  sim.startMatch({ difficulty: 'normal', seed: 11, playerPalette: god, botCount });
  return { config, sim };
}

describe('God snake', () => {
  it('uses the god code and is marked as a god palette', () => {
    expect(god.unlockName).toBe('godmodi');
    expect(god.god).toBe(true);
    expect(god.face).toBe('./faces/modi.png');
    expect(SNAKE_PALETTES.filter((p) => p.god)).toHaveLength(1);
    expect(normal.god).toBeUndefined();
  });

  it('moves faster than a normal snake', () => {
    const config = createConfig();
    const g = new Snake(1, 'God', false, god, null, 40);
    const n = new Snake(2, 'Bot', false, normal, null, 40);
    g.spawn(1000, 1000, 0, 40, config);
    n.spawn(1000, 1000, 0, 40, config);
    g.advance(DT, config, false);
    n.advance(DT, config, false);
    expect(g.currentSpeed(config)).toBeCloseTo(config.snake.normalSpeed * config.snake.godSpeedMultiplier, 5);
    expect(g.currentSpeed(config)).toBeGreaterThan(n.currentSpeed(config));
    expect(g.x - 1000).toBeGreaterThan(n.x - 1000);
    // Boosted god snake is still faster than a boosted normal snake.
    expect(g.currentSpeed(config) * (config.snake.boostSpeed / config.snake.normalSpeed)).toBeGreaterThan(
      config.snake.boostSpeed,
    );
  });

  it('cannot die on the arena wall and stays inside the arena', () => {
    const { sim } = start(0);
    const p = sim.player;
    p.spawn(60, 1500, Math.PI, 40, sim.config);
    p.inputAngle = Math.PI;
    for (let i = 0; i < 60; i++) sim.update(DT);
    expect(p.alive).toBe(true);
    expect(sim.state).toBe('running');
    expect(p.x).toBeGreaterThanOrEqual(p.collisionRadius);
  });

  it('wins a head-on clash and the other snake dies', () => {
    const { sim } = start(1);
    const bot = sim.slots[0].snake;
    const p = sim.player;
    p.spawn(1500, 1500, 0, 40, sim.config);
    p.inputAngle = 0;
    bot.spawn(1500, 1500, 0, 40, sim.config);
    sim.update(DT);
    expect(p.alive).toBe(true);
    expect(bot.alive).toBe(false);
    expect(p.stats.kills).toBe(1);
    const death = sim.events.find((e) => e.type === 'death' && e.snakeId === bot.id);
    expect(death).toBeDefined();
    if (death && death.type === 'death') expect(death.killerId).toBe(0);
  });

  it('cuts another snake and that snake dies', () => {
    const { sim } = start(1);
    const bot = sim.slots[0].snake;
    bot.spawn(1500, 1500, 0, 60, sim.config);
    const p = sim.player;
    // Beside the bot's body (away from its head), heading across it.
    p.spawn(1470, 1504, 0, 40, sim.config);
    p.inputAngle = 0;
    sim.update(DT);
    expect(p.alive).toBe(true);
    expect(bot.alive).toBe(false);
    expect(p.stats.kills).toBe(1);
  });

  it('always gets 2x growth from food', () => {
    const { config, sim } = start(0);
    sim.food.clear();
    const p = sim.player;
    p.spawn(1500, 1500, 0, 40, config);
    p.inputAngle = 0;
    const step = config.snake.normalSpeed * config.snake.godSpeedMultiplier * DT;
    sim.food.spawn('normal', 1500 + step, 1500);
    sim.update(DT);
    expect(p.stats.foodEaten).toBe(1);
    expect(p.stats.growthCollected).toBeCloseTo(
      config.food.normalGrowth * config.abilities.doubleFoodMultiplier,
      5,
    );

    // Compare with a normal snake eating the same food.
    const normalConfig = createConfig();
    const simNormal = new Simulation(normalConfig, 11);
    simNormal.startMatch({ difficulty: 'normal', seed: 11, playerPalette: normal, botCount: 0 });
    simNormal.food.clear();
    const np = simNormal.player;
    np.spawn(1500, 1500, 0, 40, normalConfig);
    np.inputAngle = 0;
    simNormal.food.spawn('normal', 1500 + normalConfig.snake.normalSpeed * DT, 1500);
    simNormal.update(DT);
    expect(np.stats.growthCollected).toBeCloseTo(normalConfig.food.normalGrowth, 5);
  });
});
