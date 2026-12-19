import { describe, expect, it } from 'vitest';
import { createConfig, type DifficultyId, type GameConfig } from '../../src/config';
import { Simulation, type SimEvent } from '../../src/world/Simulation';
import { distance } from '../../src/core/math';

const DT = 1 / 60;

type Overrides = Parameters<typeof createConfig>[0];

function setup(overrides?: Overrides, difficulty: DifficultyId = 'normal', seed = 7) {
  const config: GameConfig = createConfig({ food: { targetPopulation: 0 }, ...overrides });
  const sim = new Simulation(config, seed);
  sim.startMatch({ difficulty, seed });
  return { sim, config };
}

/** Make a bot keep its current heading (removes AI steering noise from collision tests). */
function makeBotStraight(sim: Simulation, botId: number): void {
  const slot = sim.slots[botId - 1];
  slot.controller.update = (_dt, self) => ({ desiredAngle: self.angle, wantBoost: false });
}

function step(sim: Simulation, steps: number, collect?: SimEvent[]): void {
  for (let i = 0; i < steps; i++) {
    sim.update(DT);
    if (collect) {
      collect.push(...sim.events);
      // Events stay pending while the match is over; consume them like the scene does.
      sim.events.length = 0;
    }
  }
}

describe('Enemy count', () => {
  it('startMatch uses the requested bot count, within the allowed range', () => {
    const config = createConfig({ food: { targetPopulation: 0 } });
    const sim = new Simulation(config, 7);
    for (const [requested, expected] of [
      [6, 6],
      [24, 24],
      [1, 1],
      [99, 24],
      [0, 0],
    ] as const) {
      sim.startMatch({ difficulty: 'normal', seed: 7, botCount: requested });
      expect(sim.slots.length).toBe(expected);
      expect(sim.snakes.length).toBe(expected + 1);
    }
    // Without the option, the config value is used.
    sim.startMatch({ difficulty: 'normal', seed: 7 });
    expect(sim.slots.length).toBe(config.bots.count);
    expect(config.bots.count).toBe(12);
  });

  it('spawns 24 bots at match start and keeps playing', () => {
    const config = createConfig({ bots: { count: 24 } });
    const sim = new Simulation(config, 11);
    sim.startMatch({ difficulty: 'normal', seed: 11 });
    step(sim, 60 * 5);
    expect(sim.state).toBe('running');
    const alive = sim.slots.filter((s) => s.snake.alive).length;
    expect(alive).toBeGreaterThanOrEqual(18);
    for (const s of sim.snakes) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(config.world.width);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(config.world.height);
    }
  });
});

describe('Player, food and growth', () => {
  it('collects food on contact, adds pending growth and grows progressively', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    makeBotStraight(sim, 1);
    player.spawn(2000, 2000, 0, 40, config);
    bot.spawn(900, 900, 0, 40, config);
    const food = sim.food.spawn('normal', 2016, 2000)!;

    const events: SimEvent[] = [];
    step(sim, 1, events);
    expect(food.active).toBe(false);
    expect(events.some((e) => e.type === 'food' && e.isPlayer)).toBe(true);
    expect(player.stats.foodEaten).toBe(1);
    expect(player.stats.growthCollected).toBe(config.food.normalGrowth);
    expect(player.pendingGrowth).toBeGreaterThan(0);
    expect(player.length).toBeLessThan(41); // not an instant jump

    step(sim, 30);
    expect(player.length).toBeCloseTo(41, 1);
    expect(sim.playerScore).toBe(config.scoring.scorePerGrowth);
  });

  it('large food gives more growth than normal food', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 40, config);
    sim.food.spawn('large', 2018, 2000);
    step(sim, 1);
    expect(player.stats.growthCollected).toBe(config.food.largeGrowth);
  });
});

describe('Boost integration', () => {
  it('boosts faster, consumes length and leaves collectible drop food behind', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 80, config);
    sim.setPlayerInput(0, true);
    step(sim, 30); // 0.5 seconds
    expect(player.alive).toBe(true);
    expect(player.stats.distance).toBeCloseTo(config.snake.boostSpeed * 0.5, 0);
    expect(player.length).toBeCloseTo(80 - config.boost.consumePerSec * 0.5, 1);

    const drops = sim.food.data.filter((f) => f.kind === 'drop');
    expect(drops.length).toBe(Math.floor((0.5 + 1e-9) / config.boost.dropInterval));
    for (const d of drops) {
      expect(d.growth).toBe(config.boost.dropGrowth);
      expect(d.x).toBeLessThan(player.x); // dropped behind the snake
      expect(d.x).toBeGreaterThan(1900);
      expect(Math.abs(d.y - 2000)).toBeLessThanOrEqual(9); // small random scatter
    }
  });

  it('returns to normal speed and stops consuming when boost is released', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 80, config);
    sim.setPlayerInput(0, true);
    step(sim, 12);
    const lenAfterBoost = player.length;
    sim.setPlayerInput(0, false);
    const d0 = player.stats.distance;
    step(sim, 30);
    expect(player.boosting).toBe(false);
    expect(player.length).toBeCloseTo(lenAfterBoost, 3);
    expect(player.stats.distance - d0).toBeCloseTo(config.snake.normalSpeed * 0.5, 0);
  });

  it('boost stops automatically at the minimum length and can collect food afterwards', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 26, config);
    sim.setPlayerInput(0, true);
    step(sim, 120);
    expect(player.alive).toBe(true);
    expect(player.length).toBeGreaterThanOrEqual(config.snake.minLength);
    expect(player.boosting).toBe(false);
    sim.food.spawn('normal', player.x + 30, player.y);
    step(sim, 40);
    expect(player.stats.foodEaten).toBe(1);
  });
});

describe('Collisions and elimination', () => {
  it('eliminates the player at the arena boundary', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(60, 1000, Math.PI, 40, config);
    const events: SimEvent[] = [];
    step(sim, 60, events);
    expect(player.alive).toBe(false);
    expect(sim.state).toBe('over');
    const death = events.find((e) => e.type === 'death');
    expect(death && death.type === 'death' && death.cause).toBe('wall');
    const over = events.find((e) => e.type === 'gameover');
    expect(over).toBeDefined();
    if (over && over.type === 'gameover') {
      expect(over.result.survivalTime).toBeGreaterThan(0);
      expect(over.result.difficulty).toBe('normal');
    }
  });

  it('eliminates a snake that hits its own body', () => {
    // Turning circle circumference = 160 units; a 240-unit body wraps around it.
    const config = createConfig({ food: { targetPopulation: 0 }, bots: { count: 0 }, snake: { startLength: 240, maxTurnRateDeg: 360 } });
    const sim = new Simulation(config, 5);
    sim.startMatch({ difficulty: 'normal', seed: 5 });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 240, config);
    const events: SimEvent[] = [];
    let diedAt = -1;
    for (let i = 0; i < 400 && diedAt < 0; i++) {
      sim.setPlayerInput(player.angle + 1.5, false);
      sim.update(DT);
      events.push(...sim.events);
      if (!player.alive) diedAt = i;
    }
    expect(diedAt).toBeGreaterThan(10);
    const death = events.find((e) => e.type === 'death');
    expect(death && death.type === 'death' && death.cause).toBe('self');
    expect(sim.state).toBe('over');
  });

  it('does not eliminate a snake that starts close to its own neck (safe distance)', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 40, config);
    sim.setPlayerInput(null, false);
    step(sim, 120);
    expect(player.alive).toBe(true);
  });

  it('eliminates the player when its head hits an enemy body', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    makeBotStraight(sim, 1);
    player.spawn(2000, 2000, 0, 40, config);
    // Bot heads down (+y) at x=2100 with an 80-unit body: its trailing body
    // still crosses y=2000 at x=2100 when the player arrives, while its head
    // has moved below the player's path (no head-on collision).
    bot.spawn(2100, 1990, Math.PI / 2, 80, config);
    const events: SimEvent[] = [];
    step(sim, 60, events);
    expect(player.alive).toBe(false);
    const death = events.find((e) => e.type === 'death' && e.isPlayer);
    expect(death && death.type === 'death' && death.cause).toBe('body');
    expect(death && death.type === 'death' && death.killerId).toBe(1);
    expect(sim.state).toBe('over');
  });

  it('eliminates an enemy whose head hits the player body and credits the player', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    makeBotStraight(sim, 1);
    player.spawn(2000, 2000, 0, 100, config); // body x in [1900, 2000] at y=2000
    bot.spawn(1990, 2080, -Math.PI / 2, 40, config); // heading up toward the player's body
    const events: SimEvent[] = [];
    step(sim, 60, events);
    expect(bot.alive).toBe(false);
    expect(player.alive).toBe(true);
    const death = events.find((e) => e.type === 'death' && !e.isPlayer);
    expect(death && death.type === 'death' && death.cause).toBe('body');
    expect(death && death.type === 'death' && death.killerId).toBe(0);
    expect(player.stats.kills).toBe(1);
    expect(sim.playerScore).toBe(config.scoring.killBonus);
  });

  it('eliminates both snakes in a head-on collision', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    makeBotStraight(sim, 1);
    player.spawn(2000, 2000, 0, 40, config);
    bot.spawn(2070, 2000, Math.PI, 40, config);
    const events: SimEvent[] = [];
    step(sim, 30, events);
    expect(player.alive).toBe(false);
    expect(bot.alive).toBe(false);
    const deaths = events.filter((e) => e.type === 'death');
    expect(deaths.length).toBe(2);
    for (const d of deaths) {
      if (d.type === 'death') expect(d.cause).toBe('headon');
    }
  });

  it('detects fast head-body collisions with swept checks (no tunneling)', () => {
    // Boosting moves the player 60 units per step; a naive end-point check would
    // jump straight over the enemy body and miss the collision.
    const { sim, config } = setup({ bots: { count: 1 }, snake: { boostSpeed: 3600 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    makeBotStraight(sim, 1);
    player.spawn(2160, 2000, 0, 80, config);
    // Bot heads up (-y) at x=2245, so its vertical body (y 1960..2040) crosses
    // the player's path. The player jumps from x=2220 to x=2280 in one step:
    // the end position is 35 units past the body, so only a swept test hits it.
    bot.spawn(2245, 1960, -Math.PI / 2, 80, config);
    sim.setPlayerInput(0, true);
    const events: SimEvent[] = [];
    step(sim, 2, events);
    expect(player.stats.distance).toBeGreaterThanOrEqual(119); // travelled 120 units in 2 steps
    expect(player.alive).toBe(false);
    const death = events.find((e) => e.type === 'death' && e.isPlayer);
    expect(death && death.type === 'death' && death.cause).toBe('body');
  });

  it('releases a bounded amount of food where a snake is eliminated', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    player.spawn(500, 500, 0, 40, config);
    bot.spawn(2500, 2500, 0, 200, config);
    const events: SimEvent[] = [];
    sim.update(DT);
    events.push(...sim.events);
    sim.debugKillSnake(1);
    events.push(...sim.events);

    expect(bot.alive).toBe(false);
    expect(bot.trail.length).toBe(0);
    const drops = sim.food.data.filter((f) => f.kind === 'death');
    expect(drops.length).toBeGreaterThan(0);
    expect(drops.length).toBeLessThanOrEqual(config.food.deathDropMaxCount);
    let totalGrowth = 0;
    for (const d of drops) {
      totalGrowth += d.growth;
      expect(d.x).toBeGreaterThanOrEqual(0);
      expect(d.x).toBeLessThanOrEqual(config.world.width);
      expect(d.y).toBeGreaterThanOrEqual(0);
      expect(d.y).toBeLessThanOrEqual(config.world.height);
      expect(d.growth).toBeLessThanOrEqual(config.food.deathDropMaxGrowthPerDrop + 1e-9);
    }
    expect(totalGrowth).toBeLessThanOrEqual(200 * config.food.deathDropLengthScale + 0.01);
    const death = events.find((e) => e.type === 'death' && !e.isPlayer);
    expect(death && death.type === 'death' && death.snakeId).toBe(1);
  });

  it('dead snakes stop moving and are removed from collision checks', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    player.spawn(2000, 2000, 0, 40, config);
    bot.spawn(2400, 2000, 0, 40, config);
    sim.debugKillSnake(1);
    const x = bot.x;
    step(sim, 10);
    expect(bot.x).toBe(x);
    expect(player.alive).toBe(true);
  });
});

describe('Bot respawning', () => {
  it('respawns a dead bot after a delay at a safe location', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    const player = sim.player;
    const bot = sim.slots[0].snake;
    player.spawn(2000, 2000, 0, 40, config);
    bot.spawn(2400, 2400, 0, 60, config);
    sim.update(DT);
    sim.debugKillSnake(1);
    expect(bot.alive).toBe(false);

    // Still dead shortly before the minimum respawn delay.
    step(sim, Math.floor(config.bots.respawnMinDelay * 60) - 5);
    expect(bot.alive).toBe(false);

    const events: SimEvent[] = [];
    step(sim, 60 * 6, events);
    expect(bot.alive).toBe(true);
    expect(events.some((e) => e.type === 'spawn' && !e.isPlayer)).toBe(true);
    expect(sim.aliveBotCount).toBe(1);
    expect(bot.x).toBeGreaterThanOrEqual(config.bots.spawnWallMargin - 1);
    expect(bot.x).toBeLessThanOrEqual(config.world.width - config.bots.spawnWallMargin + 1);
    expect(bot.y).toBeGreaterThanOrEqual(config.bots.spawnWallMargin - 1);
    expect(bot.y).toBeLessThanOrEqual(config.world.height - config.bots.spawnWallMargin + 1);
    expect(distance(bot.x, bot.y, player.x, player.y)).toBeGreaterThanOrEqual(config.bots.spawnMinDistPlayer - 1);
  });

  it('never respawns a bot inside the player', () => {
    // With a tiny arena almost every random point is close to the player, so spawns must keep failing
    // rather than placing a snake on top of the player.
    const config = createConfig({
      world: { width: 900, height: 900 },
      food: { targetPopulation: 0 },
      bots: { count: 1, spawnMinDistPlayer: 2000, respawnMinDelay: 0.1, respawnMaxDelay: 0.2 },
    });
    const sim = new Simulation(config, 3);
    sim.startMatch({ difficulty: 'normal', seed: 3 });
    const bot = sim.slots[0].snake;
    bot.kill();
    sim.player.spawn(450, 450, 0, 40, config);
    step(sim, 120);
    expect(bot.alive).toBe(false);
  });
});

describe('Pause, match flow and configuration', () => {
  it('pause stops the simulation and resume continues it', () => {
    const { sim, config } = setup({ bots: { count: 2 } });
    sim.player.spawn(2000, 2000, 0, 40, config);
    step(sim, 10);
    sim.pause();
    const t = sim.time;
    const x = sim.player.x;
    step(sim, 30);
    expect(sim.time).toBe(t);
    expect(sim.player.x).toBe(x);
    sim.resume();
    step(sim, 10);
    expect(sim.time).toBeGreaterThan(t);
    expect(sim.player.x).toBeGreaterThan(x);
  });

  it('spawns exactly 12 bots by default with all three personalities', () => {
    const config = createConfig();
    const sim = new Simulation(config, 11);
    sim.startMatch({ difficulty: 'normal', seed: 11 });
    expect(sim.slots.length).toBe(12);
    expect(sim.aliveBotCount).toBe(12);
    expect(sim.snakes.length).toBe(13);
    const counts: Record<string, number> = {};
    for (const slot of sim.slots) counts[slot.personality] = (counts[slot.personality] ?? 0) + 1;
    expect(counts.aggressor).toBe(4);
    expect(counts.tactician).toBe(4);
    expect(counts.opportunist).toBe(4);
    // No spawn overlaps another snake's head.
    for (const a of sim.snakes) {
      for (const b of sim.snakes) {
        if (a.id === b.id) continue;
        expect(distance(a.x, a.y, b.x, b.y)).toBeGreaterThan(100);
      }
    }
  });

  it('randomizes personality assignment between matches', () => {
    const config = createConfig();
    const orders = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const sim = new Simulation(config, seed);
      sim.startMatch({ difficulty: 'normal', seed });
      orders.add(sim.slots.map((s) => s.personality[0]).join(''));
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it('uses the selected difficulty', () => {
    for (const d of ['easy', 'normal', 'hard'] as DifficultyId[]) {
      const { sim } = setup({ bots: { count: 1 } }, d);
      expect(sim.difficulty).toBe(d);
      expect(sim.slots[0].controller.difficulty.id).toBe(d);
    }
  });

  it('keeps the player input heading when no steering input is given', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    const player = sim.player;
    player.spawn(2000, 2000, 0, 40, config);
    sim.setPlayerInput(null, false);
    step(sim, 30);
    expect(player.angle).toBeCloseTo(0, 6);
    expect(player.y).toBeCloseTo(2000, 3);
  });

  it('restarting a match resets player stats, bots and food', () => {
    const { sim, config } = setup({ bots: { count: 3 } });
    sim.player.spawn(2000, 2000, 0, 80, config);
    sim.food.spawn('normal', 2010, 2000);
    step(sim, 30);
    expect(sim.player.stats.distance).toBeGreaterThan(0);

    sim.startMatch({ difficulty: 'easy', seed: 99 });
    expect(sim.time).toBe(0);
    expect(sim.player.stats.distance).toBe(0);
    expect(sim.player.length).toBe(config.snake.startLength);
    expect(sim.player.alive).toBe(true);
    expect(sim.aliveBotCount).toBe(3);
    expect(sim.state).toBe('running');
    expect(sim.playerScore).toBe(0);
  });

  it('supports a stress configuration with 20 bots', () => {
    const config = createConfig({ bots: { count: 20 } });
    const sim = new Simulation(config, 77);
    sim.startMatch({ difficulty: 'hard', seed: 77 });
    expect(sim.slots.length).toBe(20);
    expect(sim.aliveBotCount).toBe(20);
    // Avoid the player dying early so all bots run for the full window.
    sim.debugKillPlayer();
    sim.state = 'running';
    for (let i = 0; i < 60 * 10; i++) {
      sim.update(DT);
      if ((sim.state as string) === 'over') sim.state = 'running';
      for (const s of sim.snakes) {
        if (!s.alive) continue;
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThanOrEqual(config.world.width);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThanOrEqual(config.world.height);
        expect(Number.isFinite(s.angle)).toBe(true);
      }
    }
    expect(sim.aliveBotCount).toBeGreaterThanOrEqual(15);
    expect(sim.food.count).toBeLessThanOrEqual(config.food.hardMaxFood);
  });
});

describe('Bots in a live match', () => {
  it('move continuously, collect food and stay inside the arena', () => {
    const { sim } = setup({ food: { targetPopulation: 900 } }, 'normal', 21);
    sim.debugKillPlayer();
    sim.state = 'running';
    let botFood = 0;
    let botBoostDrops = 0;
    for (let i = 0; i < 60 * 20; i++) {
      sim.update(DT);
      if ((sim.state as string) === 'over') sim.state = 'running';
      for (const ev of sim.events) {
        if (ev.type === 'food' && !ev.isPlayer) botFood++;
        if (ev.type === 'boostDrop' && !ev.isPlayer) botBoostDrops++;
      }
    }
    expect(botFood).toBeGreaterThan(40);
    let movedBots = 0;
    for (const slot of sim.slots) {
      const s = slot.snake;
      if (s.stats.distance > 500) movedBots++;
      if (s.alive) {
        expect(s.x).toBeGreaterThan(0);
        expect(s.x).toBeLessThan(sim.arena.width);
        expect(s.y).toBeGreaterThan(0);
        expect(s.y).toBeLessThan(sim.arena.height);
      }
    }
    expect(movedBots).toBeGreaterThanOrEqual(10);
    expect(botBoostDrops).toBeGreaterThanOrEqual(0);
    expect(sim.food.count).toBeLessThanOrEqual(sim.config.food.hardMaxFood);
  });
});
