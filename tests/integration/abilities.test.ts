import { describe, expect, it } from 'vitest';
import { createConfig, type AbilityKind, type DifficultyId, type GameConfig } from '../../src/config';
import { AIController } from '../../src/ai/AIController';
import { DIFFICULTY, PERSONALITIES, SNAKE_PALETTES } from '../../src/config';
import type { AISensor, SensedCircle, SensedFood, SensedPowerup, SensedSnake } from '../../src/ai/types';
import { Snake } from '../../src/snake/Snake';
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

function makeBotStraight(sim: Simulation, botId: number): void {
  const slot = sim.slots[botId - 1];
  slot.controller.update = (_dt, self) => ({ desiredAngle: self.angle, wantBoost: false });
}

function step(sim: Simulation, steps: number, collect?: SimEvent[]): void {
  for (let i = 0; i < steps; i++) {
    sim.update(DT);
    if (collect) {
      collect.push(...sim.events);
      sim.events.length = 0;
    }
  }
}

/** Clear the map of pickups so a test can place its own. */
function clearPickups(sim: Simulation): void {
  for (const p of sim.powerups.data.slice()) sim.powerups.remove(p);
}

describe('Config: sharper turns, faster speed, smaller arena, more food', () => {
  it('uses the new arena, speed, turn rate and food values', () => {
    const c = createConfig();
    expect(c.world.width).toBe(3000);
    expect(c.world.height).toBe(3000);
    expect(c.snake.normalSpeed).toBe(200);
    expect(c.snake.boostSpeed).toBe(300);
    expect(c.snake.maxTurnRateDeg).toBe(340);
    expect(c.food.targetPopulation).toBe(1200);
  });

  it('a full-turn takes about half a second at the sharp turn rate', () => {
    const config = createConfig();
    const s = new Snake(1, 'T', false, SNAKE_PALETTES[0], null, 40);
    s.spawn(1500, 1500, 0, 40, config);
    s.inputAngle = Math.PI;
    let steps = 0;
    while (Math.abs(s.angle) < Math.PI - 0.01 && steps < 120) {
      s.advance(DT, config, false);
      steps++;
    }
    // 180 degrees at 340 deg/s = 0.53 s = ~32 steps (was 60 steps at 180 deg/s).
    expect(steps).toBeGreaterThan(25);
    expect(steps).toBeLessThan(40);
  });
});

describe('Ability pickups', () => {
  it('places pickups at match start inside the arena and away from bodies', () => {
    const { sim, config } = setup({ bots: { count: 12 } });
    expect(sim.powerups.count).toBe(config.abilities.initialCount);
    for (const p of sim.powerups.data) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(config.world.width);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(config.world.height);
      expect(sim['isSpawnFreeOfBodies'](p.x, p.y, p.radius + 20)).toBe(true);
    }
  });

  it('player collects a pickup, gets the ability and an event fires', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    sim.player.spawn(1500, 1500, 0, 40, config);
    sim.powerups.spawn('speed', 1560, 1500); // straight ahead
    const events: SimEvent[] = [];
    step(sim, 30, events);
    expect(sim.player.hasSpeed).toBe(true);
    expect(sim.player.speedTimer).toBeGreaterThan(config.abilities.speedDuration - 0.6);
    expect(sim.powerups.count).toBe(0);
    const ev = events.find((e) => e.type === 'powerup');
    expect(ev && ev.type === 'powerup' && ev.kind).toBe('speed');
    expect(ev && ev.type === 'powerup' && ev.isPlayer).toBe(true);
  });

  it('keeps the pickup count capped and keeps pickups apart', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    for (let i = 0; i < 20; i++) sim.powerups.spawnRandom(() => true);
    expect(sim.powerups.count).toBe(config.abilities.maxOnMap);
    // New random pickups are refused once the cap is reached.
    expect(sim.powerups.spawnRandom(() => true)).toBeNull();
    for (let i = 0; i < sim.powerups.data.length; i++) {
      for (let j = i + 1; j < sim.powerups.data.length; j++) {
        const a = sim.powerups.data[i];
        const b = sim.powerups.data[j];
        expect(distance(a.x, a.y, b.x, b.y)).toBeGreaterThan(200);
      }
    }
  });

  it('relocates an uncollected pickup after its lifetime', () => {
    const { sim, config } = setup({ bots: { count: 0 }, abilities: { pickupLifetime: 2, respawnInterval: 100 } });
    clearPickups(sim);
    const p = sim.powerups.spawn('shield', 650, 500);
    const idBefore = p.id;
    sim.player.spawn(700, 1500, 0, 40, config); // drives along y=1500, away from the pickup
    step(sim, 60 * 3);
    const stillThere = sim.powerups.data.some((q) => q.id === idBefore);
    expect(stillThere).toBe(false);
    expect(sim.powerups.count).toBe(1);
  });

  it('bots collect pickups too (same rules as the player)', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    clearPickups(sim);
    makeBotStraight(sim, 1);
    const bot = sim.slots[0].snake;
    sim.player.spawn(400, 400, 0, 40, config);
    bot.spawn(1500, 1500, 0, 40, config);
    const pickup = sim.powerups.spawn('double', 1520, 1500);
    step(sim, 20);
    expect(pickup.active).toBe(false);
    expect(bot.hasDoubleFood).toBe(true);
    expect(sim.player.hasDoubleFood).toBe(false);
  });
});

describe('Speed ability', () => {
  it('moves faster (both normal and boost) while active and then expires', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    const player = sim.player;
    player.spawn(400, 1500, 0, 200, config); // room to travel the whole test
    sim.setPlayerInput(0, false);
    step(sim, 60);
    const normalDist = player.stats.distance;
    expect(normalDist).toBeCloseTo(config.snake.normalSpeed, 0);

    player.grantAbility('speed', config);
    const before = player.stats.distance;
    step(sim, 60);
    const fastDist = player.stats.distance - before;
    expect(fastDist).toBeCloseTo(config.snake.normalSpeed * config.abilities.speedMultiplier, 0);
    // No length is consumed by the speed ability.
    expect(player.length).toBe(200);
    expect(player.boosting).toBe(false);

    // Boost stacks with the speed ability (and boost still costs length).
    sim.setPlayerInput(0, true);
    const beforeBoost = player.stats.distance;
    step(sim, 30);
    const boostDist = (player.stats.distance - beforeBoost) * 2;
    expect(boostDist).toBeCloseTo(config.snake.boostSpeed * config.abilities.speedMultiplier, 0);
    expect(player.length).toBeLessThan(200);
    sim.setPlayerInput(0, false);

    // Timer counts down in simulation time and the effect ends.
    const remaining = player.speedTimer;
    step(sim, Math.ceil(remaining / DT) + 2);
    expect(player.hasSpeed).toBe(false);
    const after = player.stats.distance;
    step(sim, 60);
    expect(player.stats.distance - after).toBeCloseTo(config.snake.normalSpeed, 0);
  });

  it('pauses with the game (timers do not run while paused)', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    sim.player.spawn(1500, 1500, 0, 40, config);
    sim.player.grantAbility('speed', config);
    sim.pause();
    step(sim, 120);
    expect(sim.player.speedTimer).toBeCloseTo(config.abilities.speedDuration, 5);
    sim.resume();
    step(sim, 60);
    expect(sim.player.speedTimer).toBeCloseTo(config.abilities.speedDuration - 1, 1);
  });
});

describe('2x Food ability', () => {
  it('doubles the growth and score of collected food, then expires', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    const player = sim.player;
    player.spawn(1500, 1500, 0, 60, config);
    player.grantAbility('double', config);

    // Normal food (growth 1) sits straight ahead.
    sim.food.spawn('normal', 1600, 1500, 1);
    const events: SimEvent[] = [];
    step(sim, 40, events);
    expect(player.stats.foodEaten).toBe(1);
    expect(player.stats.growthCollected).toBe(2); // 1 x 2
    expect(sim.playerScore).toBe(2 * config.scoring.scorePerGrowth);
    const ev = events.find((e) => e.type === 'food' && e.isPlayer);
    expect(ev && ev.type === 'food' && ev.growth).toBe(2);

    // After the timer ends, food gives its normal growth again. Drive in a
    // wide circle while waiting so the snake does not reach the wall.
    const waitSteps = Math.ceil(config.abilities.doubleFoodDuration / DT) + 5;
    for (let i = 0; i < waitSteps; i++) {
      sim.setPlayerInput(player.angle + 1.2, false);
      sim.update(DT);
    }
    expect(player.hasDoubleFood).toBe(false);
    player.spawn(1500, 1500, 0, 60, config); // fresh position, stats reset
    sim.food.spawn('normal', 1600, 1500, 1);
    step(sim, 40);
    expect(player.stats.foodEaten).toBe(1);
    expect(player.stats.growthCollected).toBe(1); // +1, not doubled
  });
});

describe('Shield ability', () => {
  it('breaks on the first lethal touch and saves the snake', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    const player = sim.player;
    player.spawn(1500, 1500, 0, 40, config);
    player.grantAbility('shield', config);
    expect(player.shield).toBe(true);

    const events: SimEvent[] = [];
    // Drive straight into the right wall.
    sim.setPlayerInput(0, false);
    let hitStep = -1;
    for (let i = 0; i < 60 * 15 && hitStep < 0; i++) {
      step(sim, 1, events);
      if (events.some((e) => e.type === 'shieldBreak')) hitStep = i;
    }
    expect(hitStep).toBeGreaterThan(0);
    expect(player.alive).toBe(true);
    expect(player.shield).toBe(false);
    expect(player.isInvincible).toBe(true); // short grace period after the break
    const brk = events.find((e) => e.type === 'shieldBreak');
    expect(brk && brk.type === 'shieldBreak' && brk.isPlayer).toBe(true);
    expect(events.some((e) => e.type === 'death')).toBe(false);

    // The next hit, after the grace period, is lethal.
    step(sim, 60 * 2, events);
    expect(player.alive).toBe(false);
    expect(events.some((e) => e.type === 'death' && e.isPlayer)).toBe(true);
  });

  it('saves the player from an enemy body hit', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    clearPickups(sim);
    makeBotStraight(sim, 1);
    const player = sim.player;
    const bot = sim.slots[0].snake;
    player.spawn(1500, 1500, 0, 40, config);
    bot.spawn(1600, 1440, Math.PI / 2, 80, config); // trailing body still crosses y=1500 at x=1600 when the player arrives
    player.grantAbility('shield', config);
    const events: SimEvent[] = [];
    step(sim, 60, events);
    expect(player.alive).toBe(true);
    expect(player.shield).toBe(false);
    expect(events.some((e) => e.type === 'shieldBreak' && e.isPlayer)).toBe(true);
  });

  it('a protected snake in a head-on clash survives and the other dies', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    clearPickups(sim);
    makeBotStraight(sim, 1);
    const player = sim.player;
    const bot = sim.slots[0].snake;
    player.spawn(1500, 1500, 0, 40, config);
    bot.spawn(1570, 1500, Math.PI, 40, config);
    player.grantAbility('invincible', config);
    const events: SimEvent[] = [];
    step(sim, 20, events);
    expect(player.alive).toBe(true);
    expect(bot.alive).toBe(false);
    const death = events.find((e) => e.type === 'death');
    expect(death && death.type === 'death' && death.isPlayer === false).toBe(true);
  });
});

describe('Invincible ability', () => {
  it('passes through bodies and slides along walls without dying, then expires', () => {
    const { sim, config } = setup({ bots: { count: 0 } });
    clearPickups(sim);
    const player = sim.player;
    player.spawn(300, 1500, Math.PI, 40, config);
    player.grantAbility('invincible', config);
    expect(player.isInvincible).toBe(true);
    sim.setPlayerInput(Math.PI, false);

    // Head straight into the left wall: clamped inside the arena, still alive.
    const events: SimEvent[] = [];
    step(sim, 60 * 2, events);
    expect(player.alive).toBe(true);
    expect(player.x).toBeGreaterThanOrEqual(player.collisionRadius);
    expect(player.x).toBeLessThan(60);
    expect(events.some((e) => e.type === 'death')).toBe(false);

    // Turn along the wall: no self collision or wall death while invincible.
    player.grantAbility('invincible', config);
    sim.setPlayerInput(Math.PI / 2, false);
    step(sim, 60 * 3, events);
    expect(player.alive).toBe(true);

    // After the timer runs out, touching the wall kills again.
    step(sim, Math.ceil(config.abilities.invincibleDuration / DT) + 5, events);
    expect(player.isInvincible).toBe(false);
    step(sim, 60, events);
    expect(player.alive).toBe(false);
  });

  it('eliminates an enemy that charges into an invincible player', () => {
    const { sim, config } = setup({ bots: { count: 1 } });
    clearPickups(sim);
    makeBotStraight(sim, 1);
    const player = sim.player;
    const bot = sim.slots[0].snake;
    player.spawn(1500, 1500, 0, 40, config);
    bot.spawn(1600, 1500, Math.PI, 40, config); // drives into the player's head path
    player.grantAbility('invincible', config);
    const events: SimEvent[] = [];
    step(sim, 20, events);
    expect(player.alive).toBe(true);
    const death = events.find((e) => e.type === 'death');
    expect(death && death.type === 'death' && death.isPlayer === false).toBe(true);
  });
});

describe('AI uses powerups', () => {
  class FakeSensor implements AISensor {
    worldWidth = 3000;
    worldHeight = 3000;
    time = 0;
    snakes: SensedSnake[] = [];
    circles: SensedCircle[] = [];
    foods: SensedFood[] = [];
    pickups: SensedPowerup[] = [];
    querySnakes(x: number, y: number, r: number, out: SensedSnake[]) {
      out.length = 0;
      for (const s of this.snakes) if (distance(x, y, s.x, s.y) <= r) out.push(s);
      return out;
    }
    queryCircles(x: number, y: number, r: number, out: SensedCircle[]) {
      out.length = 0;
      for (const c of this.circles) if (distance(x, y, c.x, c.y) <= r) out.push(c);
      return out;
    }
    queryFood(x: number, y: number, r: number, out: SensedFood[]) {
      out.length = 0;
      for (const f of this.foods) if (distance(x, y, f.x, f.y) <= r) out.push(f);
      return out;
    }
    queryPowerups(x: number, y: number, r: number, out: SensedPowerup[]) {
      out.length = 0;
      for (const p of this.pickups) if (distance(x, y, p.x, p.y) <= r) out.push(p);
      return out;
    }
  }

  function botWith(kind: AbilityKind | null) {
    const config = createConfig({ food: { targetPopulation: 0 }, bots: { count: 0 } });
    const snake = new Snake(1, 'Bot', false, SNAKE_PALETTES[0], 'opportunist', 60);
    snake.spawn(1500, 1500, 0, 60, config);
    const controller = new AIController(PERSONALITIES.opportunist, DIFFICULTY.normal, 1234, config);
    const sensor = new FakeSensor();
    const self: SensedSnake = { id: 1, x: 1500, y: 1500, angle: 0, speed: 200, radius: snake.radius, length: 60, boosting: false, prevX: 1500, prevY: 1500, isPlayer: false };
    sensor.snakes.push(self);
    if (kind) sensor.pickups.push({ id: 1, x: 1680, y: 1500, radius: config.abilities.pickupRadius, kind });
    for (let i = 0; i < 30; i++) {
      sensor.time += DT;
      const dec = controller.update(DT, snake, sensor);
      snake.inputAngle = dec.desiredAngle;
      snake.advance(DT, config, dec.wantBoost);
      self.x = snake.x; self.y = snake.y; self.angle = snake.angle; self.length = snake.length;
    }
    return { controller, snake, config };
  }

  it('steers toward a nearby pickup instead of ignoring it', () => {
    const { controller, snake } = botWith('shield');
    const goal = controller.debugGoal;
    expect(goal.targetId).toBeLessThan(0); // pickup target
    expect(Math.hypot(goal.x - 1680, goal.y - 1500)).toBeLessThan(5);
    // Facing the pickup: the bot drove toward it for 0.5 s.
    expect(distance(snake.x, snake.y, 1680, 1500)).toBeLessThan(90);
  });

  it('prefers food over a shield pickup when it already has a shield', () => {
    function runCase(withShield: boolean) {
      const config = createConfig({ food: { targetPopulation: 0 }, bots: { count: 0 } });
      const snake = new Snake(1, 'Bot', false, SNAKE_PALETTES[0], 'opportunist', 60);
      snake.spawn(1500, 1500, 0, 60, config);
      if (withShield) snake.grantAbility('shield', config);
      const controller = new AIController(PERSONALITIES.opportunist, DIFFICULTY.normal, 1234, config);
      const sensor = new FakeSensor();
      const self: SensedSnake = { id: 1, x: 1500, y: 1500, angle: 0, speed: 200, radius: snake.radius, length: 60, boosting: false, prevX: 1500, prevY: 1500, isPlayer: false };
      sensor.snakes.push(self);
      sensor.pickups.push({ id: 1, x: 1680, y: 1500, radius: config.abilities.pickupRadius, kind: 'shield' });
      sensor.foods.push({ id: 50, x: 1700, y: 1500, radius: 5, growth: 1, kind: 'normal' });
      // Run long enough for the first state switch (initial state is EXPLORING).
      for (let i = 0; i < 25; i++) {
        sensor.time += DT;
        const dec = controller.update(DT, snake, sensor);
        snake.inputAngle = dec.desiredAngle;
        snake.advance(DT, config, dec.wantBoost);
        self.x = snake.x;
        self.y = snake.y;
        self.angle = snake.angle;
      }
      return controller.debugGoal;
    }
    const noShield = runCase(false);
    expect(noShield.targetId).toBe(-1); // pickup target (negative id)
    const withShield = runCase(true);
    expect(withShield.targetId).toBe(50); // goes for the food instead
  });
});
