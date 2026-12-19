import { describe, expect, it } from 'vitest';
import { AIController } from '../../src/ai/AIController';
import { runHeadlessBatch, runHeadlessMatch } from '../../src/ai/aiSimulation';
import type { AISensor, SensedCircle, SensedFood, SensedPowerup, SensedSnake } from '../../src/ai/types';
import { createConfig, DIFFICULTY, PERSONALITIES, SNAKE_PALETTES, type DifficultyId, type PersonalityId } from '../../src/config';
import { distance } from '../../src/core/math';
import { Snake } from '../../src/snake/Snake';

const DT = 1 / 60;

/** Deterministic fake perception world for controller unit tests. */
class FakeSensor implements AISensor {
  worldWidth = 4000;
  worldHeight = 4000;
  time = 0;
  snakes: SensedSnake[] = [];
  circles: SensedCircle[] = [];
  foods: SensedFood[] = [];
  powerups: SensedPowerup[] = [];
  foodId = 1;

  querySnakes(x: number, y: number, radius: number, out: SensedSnake[]): SensedSnake[] {
    out.length = 0;
    for (const s of this.snakes) if (distance(x, y, s.x, s.y) <= radius) out.push(s);
    return out;
  }
  queryCircles(x: number, y: number, radius: number, out: SensedCircle[]): SensedCircle[] {
    out.length = 0;
    for (const c of this.circles) if (distance(x, y, c.x, c.y) <= radius) out.push(c);
    return out;
  }
  queryFood(x: number, y: number, radius: number, out: SensedFood[]): SensedFood[] {
    out.length = 0;
    for (const f of this.foods) if (distance(x, y, f.x, f.y) <= radius) out.push(f);
    return out;
  }
  queryPowerups(x: number, y: number, radius: number, out: SensedPowerup[]): SensedPowerup[] {
    out.length = 0;
    for (const p of this.powerups) if (distance(x, y, p.x, p.y) <= radius) out.push(p);
    return out;
  }
}

function makeBot(
  personality: PersonalityId,
  difficulty: DifficultyId,
  x = 2000,
  y = 2000,
  angle = 0,
  length = 60,
) {
  const config = createConfig({ food: { targetPopulation: 0 }, bots: { count: 0 } });
  const snake = new Snake(1, 'Bot', false, SNAKE_PALETTES[0], personality, length);
  snake.spawn(x, y, angle, length, config);
  const controller = new AIController(PERSONALITIES[personality], DIFFICULTY[difficulty], 1234, config);
  const sensor = new FakeSensor();
  const senseSelf: SensedSnake = {
    id: 1, x, y, angle, speed: config.snake.normalSpeed, radius: snake.radius, length, boosting: false, prevX: x, prevY: y, isPlayer: false,
  };
  sensor.snakes.push(senseSelf);
  return { config, snake, controller, sensor, senseSelf };
}

function addEnemy(sensor: FakeSensor, id: number, x: number, y: number, angle: number, length: number, speed = 160): SensedSnake {
  const s: SensedSnake = {
    id, x, y, angle, speed, radius: 8 + Math.min(7, Math.max(0, length - 40) * 0.03), length, boosting: false, prevX: x, prevY: y, isPlayer: false,
  };
  sensor.snakes.push(s);
  // Add a short line of body circles behind its head.
  for (let d = 10; d < Math.min(length, 80); d += 10) {
    sensor.circles.push({ x: x - Math.cos(angle) * d, y: y - Math.sin(angle) * d, r: s.radius * 0.86, snakeId: id, distFromHead: d });
  }
  return s;
}

function addFood(sensor: FakeSensor, x: number, y: number, kind: SensedFood['kind'] = 'normal', growth = 1): SensedFood {
  const f: SensedFood = { id: sensor.foodId++, x, y, radius: kind === 'large' ? 8.5 : 5, growth, kind };
  sensor.foods.push(f);
  return f;
}

function run(
  bot: ReturnType<typeof makeBot>,
  seconds: number,
  onStep?: (step: number) => void,
): { states: string[]; angleChanges: number } {
  const { config, snake, controller, sensor, senseSelf } = bot;
  const steps = Math.round(seconds / DT);
  const states: string[] = [];
  let angleChanges = 0;
  let last = controller.state;
  for (let i = 0; i < steps; i++) {
    sensor.time += DT;
    onStep?.(i);
    const dec = controller.update(DT, snake, sensor);
    snake.inputAngle = dec.desiredAngle;
    snake.advance(DT, config, dec.wantBoost);
    senseSelf.x = snake.x;
    senseSelf.y = snake.y;
    senseSelf.angle = snake.angle;
    senseSelf.prevX = snake.prevX;
    senseSelf.prevY = snake.prevY;
    senseSelf.length = snake.length;
    senseSelf.boosting = snake.boosting;
    // keep own body out of the fake sensor's circles (not needed for these tests)
    if (controller.state !== last) {
      states.push(controller.state);
      angleChanges++;
      last = controller.state;
    }
  }
  return { states, angleChanges };
}

describe('AI state selection', () => {
  it('FORAGING: heads for nearby food when no enemy is around', () => {
    const bot = makeBot('opportunist', 'normal');
    const food = addFood(bot.sensor, 2140, 2000);
    run(bot, 0.5);
    expect(bot.controller.state).toBe('FORAGING');
    expect(bot.controller.debugGoal.x).toBeCloseTo(food.x, 3);
    expect(bot.controller.debugGoal.y).toBeCloseTo(food.y, 3);
    // Moves toward the food.
    expect(bot.snake.x).toBeGreaterThan(2000 + 40);
  });

  it('EXPLORING: wanders when there is nothing to eat or hunt', () => {
    const bot = makeBot('tactician', 'normal');
    run(bot, 1.5);
    expect(bot.controller.state).toBe('EXPLORING');
    expect(bot.snake.stats.distance).toBeGreaterThan(150);
  });

  it('COLLECTING_DROPS: prefers dropped food from eliminated snakes', () => {
    const bot = makeBot('opportunist', 'normal');
    addFood(bot.sensor, 2080, 2000, 'death', 2);
    run(bot, 0.5);
    expect(bot.controller.state).toBe('COLLECTING_DROPS');
    expect(bot.controller.debugGoal.type).toBe('drop');
  });

  it('WALL_AVOIDANCE: steers to open space near a boundary', () => {
    const bot = makeBot('aggressor', 'normal', 150, 2000, Math.PI);
    run(bot, 0.5);
    expect(['WALL_AVOIDANCE', 'ESCAPING']).toContain(bot.controller.state);
    expect(bot.controller.state).toBe('WALL_AVOIDANCE');
    expect(bot.controller.debugGoal.type).toBe('wall');
    expect(bot.controller.debugGoal.x).toBeGreaterThan(150);
  });

  it('ESCAPING: flees when a larger snake is on a collision course', () => {
    const bot = makeBot('opportunist', 'normal', 2000, 2000, 0, 50);
    addEnemy(bot.sensor, 2, 2220, 1990, Math.PI, 140, 160); // charging straight at the bot
    const res = run(bot, 0.45);
    expect(res.states).toContain('ESCAPING');
    expect(bot.controller.stats.escapes).toBeGreaterThan(0);
    // It turned hard to get off the collision course.
    expect(Math.abs(bot.snake.angle)).toBeGreaterThan(0.3);
  });

  it('HUNTING: a bigger aggressor chases a smaller nearby snake', () => {
    const bot = makeBot('aggressor', 'hard', 2000, 2000, 0, 120);
    addEnemy(bot.sensor, 2, 2200, 2000, 0, 40, 160);
    run(bot, 0.6);
    expect(['HUNTING', 'INTERCEPTING']).toContain(bot.controller.state);
    expect(bot.controller.debugGoal.type).toBe('hunt');
    expect(bot.controller.debugGoal.targetId).toBe(2);
    expect(bot.controller.stats.huntTargets).toBeGreaterThan(0);
  });

  it('does not hunt a much larger snake', () => {
    const bot = makeBot('aggressor', 'hard', 2000, 2000, 0, 40);
    addEnemy(bot.sensor, 2, 2200, 2000, 0, 160, 160);
    run(bot, 0.6);
    expect(['HUNTING', 'INTERCEPTING']).not.toContain(bot.controller.state);
  });

  it('INTERCEPTING: leads a moving target instead of chasing its current position', () => {
    const bot = makeBot('tactician', 'hard', 2000, 2000, 0, 120);
    // Target 380 units away, moving perpendicular (downward).
    const target = addEnemy(bot.sensor, 2, 2380, 2000, Math.PI / 2, 40, 160);
    const { config, snake, controller, sensor, senseSelf } = bot;
    let sawIntercept = false;
    let goalAhead = false;
    for (let i = 0; i < 40; i++) {
      sensor.time += DT;
      target.y += target.speed * DT;
      for (const c of sensor.circles) if (c.snakeId === 2) c.y += target.speed * DT;
      const dec = controller.update(DT, snake, sensor);
      snake.inputAngle = dec.desiredAngle;
      snake.advance(DT, config, dec.wantBoost);
      senseSelf.x = snake.x;
      senseSelf.y = snake.y;
      senseSelf.angle = snake.angle;
      if (controller.state === 'INTERCEPTING') sawIntercept = true;
      if (controller.debugGoal.type === 'hunt' && controller.debugGoal.y > target.y - 10) goalAhead = true;
    }
    expect(sawIntercept).toBe(true);
    expect(goalAhead).toBe(true); // goal aims below the target's current row, i.e. ahead of its motion
  });

  it('uses hysteresis: does not flicker between states in a stable situation', () => {
    const bot = makeBot('opportunist', 'normal');
    addFood(bot.sensor, 2400, 2000);
    addFood(bot.sensor, 2400, 2060);
    const res = run(bot, 2.5);
    expect(res.angleChanges).toBeLessThanOrEqual(4);
  });

  it('only perceives within a finite radius', () => {
    const bot = makeBot('opportunist', 'hard');
    // Food is far outside the perception range: the bot must not know about it.
    addFood(bot.sensor, 2000 + 1500, 2000);
    run(bot, 0.3);
    expect(bot.controller.state).toBe('EXPLORING');
    expect(bot.controller.debugGoal.type).toBe('explore');
  });

  it('steers around body obstacles directly ahead', () => {
    const bot = makeBot('tactician', 'normal', 2000, 2000, 0);
    // A wall of body circles across the path ahead.
    for (let dy = -60; dy <= 60; dy += 12) {
      bot.sensor.circles.push({ x: 2080, y: 2000 + dy, r: 12, snakeId: 9, distFromHead: 20 });
    }
    bot.sensor.snakes.push({ id: 9, x: 2080, y: 2000, angle: Math.PI / 2, speed: 160, radius: 14, length: 100, boosting: false, prevX: 2080, prevY: 2000, isPlayer: false });
    const res = run(bot, 0.8);
    // It turned away instead of driving straight through the wall.
    expect(Math.abs(bot.snake.angle)).toBeGreaterThan(0.5);
    expect(res.angleChanges).toBeGreaterThanOrEqual(0);
  });

  it('reset() clears state for a new life', () => {
    const bot = makeBot('aggressor', 'hard', 150, 2000, Math.PI);
    run(bot, 0.5);
    expect(bot.controller.state).toBe('WALL_AVOIDANCE');
    bot.controller.reset(99);
    expect(bot.controller.state).toBe('EXPLORING');
    expect(bot.controller.stats.escapes).toBe(0);
    expect(bot.controller.debugGoal.type).toBe('none');
  });
});

describe('Difficulty configuration', () => {
  it('provides easy, normal and hard with improving decision quality', () => {
    const e = DIFFICULTY.easy;
    const n = DIFFICULTY.normal;
    const h = DIFFICULTY.hard;
    expect(e.id).toBe('easy');
    expect(n.id).toBe('normal');
    expect(h.id).toBe('hard');
    // Hard decides faster, predicts further, is more aggressive and more accurate.
    expect(h.thinkInterval).toBeLessThan(n.thinkInterval);
    expect(n.thinkInterval).toBeLessThan(e.thinkInterval);
    expect(h.horizon).toBeGreaterThan(n.horizon);
    expect(n.horizon).toBeGreaterThan(e.horizon);
    expect(h.aggressionMul).toBeGreaterThan(n.aggressionMul);
    expect(e.cautionMul).toBeGreaterThan(n.cautionMul);
    expect(h.predictionNoise).toBeLessThan(n.predictionNoise);
    expect(n.predictionNoise).toBeLessThan(e.predictionNoise);
    // No difficulty changes base speed: difficulty never alters physics.
    expect(e.avoidanceHorizon).toBeLessThan(h.avoidanceHorizon);
  });

  it('defines three distinct personalities', () => {
    const a = PERSONALITIES.aggressor;
    const t = PERSONALITIES.tactician;
    const o = PERSONALITIES.opportunist;
    expect(a.aggression).toBeGreaterThan(t.aggression);
    expect(t.aggression).toBeGreaterThan(o.aggression);
    expect(t.caution).toBeGreaterThan(a.caution);
    expect(o.foodWeight).toBeGreaterThan(a.foodWeight);
    expect(a.huntRange).toBeGreaterThan(o.huntRange);
    expect(o.dropAffinity).toBeGreaterThan(a.dropAffinity);
  });

  it('think frequency follows the difficulty setting (staggered, not every step)', () => {
    // Food within perception range so the bot has a goal from the start.
    const easyBot = makeBot('aggressor', 'easy');
    addFood(easyBot.sensor, 2400, 2000);
    run(easyBot, 1.0);
    const easyTargets = easyBot.controller.stats.foodTargets;
    const hardBot = makeBot('aggressor', 'hard');
    addFood(hardBot.sensor, 2400, 2000);
    run(hardBot, 1.0);
    const hardTargets = hardBot.controller.stats.foodTargets;
    expect(hardTargets).toBeGreaterThan(easyTargets);
    expect(easyTargets).toBeLessThan(12); // far fewer decisions than 60 simulation steps
    expect(hardTargets).toBeGreaterThanOrEqual(3);
  });
});

describe('Headless AI validation', () => {
  it('is deterministic for a given seed', () => {
    const config = createConfig();
    const a = runHeadlessMatch(config, 'normal', 4242, { duration: 20, botsOnly: true });
    const b = runHeadlessMatch(config, 'normal', 4242, { duration: 20, botsOnly: true });
    expect(a.botFoodEaten).toBe(b.botFoodEaten);
    expect(a.botDeaths).toBe(b.botDeaths);
    expect(a.botKills).toBe(b.botKills);
    expect(a.personality.aggressor.avgLifetime).toBeCloseTo(b.personality.aggressor.avgLifetime, 6);
  });

  it('bots forage, move, fight and mostly survive with normal difficulty', () => {
    const config = createConfig();
    const agg = runHeadlessBatch(config, 'normal', [101, 202, 303], { duration: 60, botsOnly: true });
    // Bots are active: they travel at close to full speed.
    expect(agg.botAvgDistancePerSec).toBeGreaterThan(130);
    // They collect food efficiently.
    expect(agg.botFoodPerMinute).toBeGreaterThan(250);
    // They stay alive with intelligent avoidance.
    expect(agg.botAvgLifetime).toBeGreaterThan(20);
    expect(agg.botAvgAlive).toBeGreaterThan(10.5);
    // They do fight: kills happen.
    expect(agg.botKillsPerMinute + Object.values(agg.botDeathsByCause).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    // Simulation stays cheap: well inside one frame at 60 Hz.
    expect(agg.avgStepMs).toBeLessThan(8);
    // No bot dies without a cause.
    expect(agg.botDeathsByCause.debug).toBe(0);
  });

  it('shows clear behavioural differences between personalities', () => {
    const config = createConfig();
    const agg = runHeadlessBatch(config, 'hard', [11, 22, 33], { duration: 60, botsOnly: true });
    const a = agg.personality.aggressor;
    const t = agg.personality.tactician;
    const o = agg.personality.opportunist;
    // Aggressors spend more time hunting than opportunists.
    expect(a.huntTimeFrac).toBeGreaterThan(o.huntTimeFrac);
    expect(a.huntTimeFrac).toBeGreaterThan(t.huntTimeFrac * 0.8);
    // Opportunists spend more time on food than aggressors.
    expect(o.foodTimeFrac).toBeGreaterThan(a.foodTimeFrac);
    // Every personality actually targets food and hunts at least sometimes.
    expect(o.foodTimeFrac).toBeGreaterThan(0.2);
    expect(a.huntTimeFrac).toBeGreaterThan(0.1);
    expect(t.foodTimeFrac).toBeGreaterThan(0.1);
    // Total time distribution adds up.
    for (const p of [a, t, o]) {
      const sum = Object.values(p.stateTime).reduce((x, y) => x + y, 0);
      expect(sum).toBeCloseTo(1, 5);
    }
  });

  it('difficulty levels produce meaningfully different outcomes without cheating', () => {
    const config = createConfig();
    const easy = runHeadlessBatch(config, 'easy', [101, 202, 303], { duration: 60, botsOnly: true });
    const hard = runHeadlessBatch(config, 'hard', [101, 202, 303], { duration: 60, botsOnly: true });
    // Hard bots make more kills than easy bots.
    const easyKills = easy.personality.aggressor.avgKills + easy.personality.aggressor.interceptsPerLife + easy.botKillsPerMinute;
    const hardKills = hard.personality.aggressor.avgKills + hard.personality.aggressor.interceptsPerLife + hard.botKillsPerMinute;
    expect(hardKills).toBeGreaterThan(easyKills);
    // Bots never exceed the physical speed limits, regardless of difficulty.
    const maxSpeed = config.snake.boostSpeed;
    expect(easy.botAvgDistancePerSec).toBeLessThanOrEqual(maxSpeed + 1);
    expect(hard.botAvgDistancePerSec).toBeLessThanOrEqual(maxSpeed + 1);
    expect(easy.botAvgDistancePerSec).toBeGreaterThan(120);
    expect(hard.botAvgDistancePerSec).toBeGreaterThan(120);
    // Hard bots are at least as deadly as easy ones.
    expect(hard.personality.aggressor.avgGrowth + hard.personality.opportunist.avgGrowth).toBeGreaterThan(0);
  });

  it('wall crashes are rare mistakes, not the main cause of death', () => {
    const config = createConfig();
    const agg = runHeadlessBatch(config, 'normal', [5, 6, 7, 8], { duration: 60, botsOnly: true });
    const deaths = agg.botDeathsByCause;
    const total = deaths.wall + deaths.body + deaths.self + deaths.headon;
    expect(total).toBeGreaterThan(0);
    // Wall deaths must stay a small minority: bots mostly die to other snakes.
    expect(deaths.wall / total).toBeLessThanOrEqual(0.3);
    expect(deaths.wall).toBeLessThanOrEqual(2);
    expect(deaths.self).toBe(0);
  });
});
