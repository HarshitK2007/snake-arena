import { describe, expect, it } from 'vitest';
import { createConfig, SNAKE_PALETTES } from '../../src/config';
import { Snake } from '../../src/snake/Snake';
import { distance } from '../../src/core/math';

const DT = 1 / 60;

function makeSnake(config = createConfig(), length = 40): Snake {
  const s = new Snake(1, 'Test', false, SNAKE_PALETTES[0], null, length);
  s.spawn(2000, 2000, 0, length, config);
  return s;
}

function run(snake: Snake, config: ReturnType<typeof createConfig>, seconds: number, angle: number | null = null, boost = false) {
  const steps = Math.round(seconds * config.sim.hz);
  let drops = 0;
  for (let i = 0; i < steps; i++) {
    snake.inputAngle = angle;
    snake.inputBoost = boost;
    drops += snake.advance(DT, config, boost).boostDropped;
  }
  return drops;
}

describe('Snake movement', () => {
  it('moves forward at the configured normal speed', () => {
    const config = createConfig();
    const s = makeSnake(config);
    run(s, config, 1);
    expect(config.snake.normalSpeed).toBeGreaterThan(0);
    expect(s.x).toBeCloseTo(2000 + config.snake.normalSpeed, 0);
    expect(s.y).toBeCloseTo(2000, 3);
    expect(s.stats.distance).toBeCloseTo(config.snake.normalSpeed, 0);
  });

  it('respects the configured speeds (no hardcoded movement values)', () => {
    const config = createConfig({ snake: { normalSpeed: 100, boostSpeed: 260 } });
    const s = makeSnake(config, 80);
    run(s, config, 1);
    expect(s.stats.distance).toBeCloseTo(100, 0);

    const s2 = makeSnake(config, 80);
    run(s2, config, 1, 0, true);
    expect(s2.stats.distance).toBeCloseTo(260, 0);
  });

  it('limits turning rate to the configured maximum per step', () => {
    const config = createConfig();
    const s = makeSnake(config);
    s.inputAngle = Math.PI; // ask for an instant 180
    s.advance(DT, config, false);
    const maxStep = ((config.snake.maxTurnRateDeg * Math.PI) / 180) * DT;
    expect(Math.abs(s.angle)).toBeLessThanOrEqual(maxStep + 1e-9);
    // Sharp steering: at the configured rate (340 deg/s = 170 deg in 0.5 s) the
    // heading changes by about 2.97 rad in half a second, not instantly.
    const s2 = makeSnake(config);
    run(s2, config, 0.5, Math.PI);
    const expectedTurn = Math.min(Math.PI, ((config.snake.maxTurnRateDeg * Math.PI) / 180) * 0.5);
    expect(Math.abs(s2.angle)).toBeCloseTo(expectedTurn, 1);
    // In a single step the heading still turns by far less than a half turn.
    expect(maxStep).toBeLessThan(Math.PI / 2);
  });

  it('never flips instantly, whichever direction is requested', () => {
    const config = createConfig();
    const maxStep = ((config.snake.maxTurnRateDeg * Math.PI) / 180) * DT;
    for (const target of [Math.PI / 2, -Math.PI / 2, Math.PI * 0.75, -Math.PI * 0.9]) {
      const s = makeSnake(config);
      s.inputAngle = target;
      s.advance(DT, config, false);
      expect(Math.abs(s.angle)).toBeLessThanOrEqual(maxStep + 1e-9);
      expect(Math.abs(s.angle)).toBeLessThan(0.2); // one 60 Hz step turns only 5.7 degrees
    }
  });

  it('keeps heading when input angle is null or invalid', () => {
    const config = createConfig();
    const s = makeSnake(config);
    s.angle = 0.5;
    run(s, config, 0.5, null);
    expect(s.angle).toBeCloseTo(0.5, 6);
    run(s, config, 0.5, Number.NaN);
    expect(s.angle).toBeCloseTo(0.5, 6);
  });

  it('handles rapidly alternating input without snapping', () => {
    const config = createConfig();
    const s = makeSnake(config);
    const maxStep = ((config.snake.maxTurnRateDeg * Math.PI) / 180) * DT;
    for (let i = 0; i < 120; i++) {
      s.inputAngle = i % 2 === 0 ? Math.PI / 2 : -Math.PI / 2;
      const before = s.angle;
      s.advance(DT, config, false);
      expect(Math.abs(s.angle - before)).toBeLessThanOrEqual(maxStep + 1e-9);
    }
  });
});

describe('Snake trail and body sampling', () => {
  it('samples body points at consistent intervals along the path', () => {
    const config = createConfig();
    const s = makeSnake(config, 60);
    run(s, config, 2, 0.6);
    const pts = s.sampleBody(10, 0, s.length, []);
    expect(pts.length).toBeGreaterThan(5);
    const head = { x: s.x, y: s.y };
    expect(distance(pts[0].x, pts[0].y, head.x, head.y)).toBeLessThan(0.01);
    for (let i = 1; i < pts.length; i++) {
      const d = distance(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      // chord length is slightly shorter than arc length on a curve, never longer
      expect(d).toBeGreaterThan(9.5);
      expect(d).toBeLessThanOrEqual(10.01);
    }
  });

  it('body follows curves smoothly with no gaps', () => {
    const config = createConfig();
    const s = makeSnake(config, 80);
    run(s, config, 3, 0.4);
    const pts = s.sampleBody(5, 0, s.length, []);
    for (let i = 1; i < pts.length; i++) {
      const d = distance(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      expect(d).toBeLessThanOrEqual(5.01);
    }
    // The tail should be roughly `length` behind the head along the path.
    const tail = s.getPointAt(s.length, { x: 0, y: 0 });
    const tailDist = distance(tail.x, tail.y, s.x, s.y);
    expect(tailDist).toBeGreaterThan(s.length * 0.7);
  });

  it('prunes trail history so memory stays bounded as the snake travels', () => {
    const config = createConfig();
    const s = makeSnake(config, 100);
    // Drive in a wide circle for a long time.
    for (let i = 0; i < 60 * 60; i++) {
      s.inputAngle = s.angle + 0.6;
      s.advance(DT, config, false);
    }
    const maxPoints = Math.ceil((s.length + config.snake.trailSpacing * 2 + 8) / config.snake.trailSpacing) + 4;
    expect(s.trail.length).toBeLessThanOrEqual(maxPoints);
    expect(s.trail.length).toBeGreaterThan(10);
  });

  it('keeps initial body length behind the spawn point', () => {
    const config = createConfig();
    const s = makeSnake(config, 40);
    const tail = s.getPointAt(40, { x: 0, y: 0 });
    expect(tail.x).toBeCloseTo(1960, 0);
    expect(tail.y).toBeCloseTo(2000, 0);
  });
});

describe('Growth', () => {
  it('grows progressively toward the desired length (medium curve)', () => {
    const config = createConfig();
    const s = makeSnake(config, 40);
    s.addGrowth(10);
    s.advance(DT, config, false);
    // One step grows by growthPerSecond * dt = 14/60
    expect(s.length).toBeCloseTo(40 + 14 / 60, 3);
    expect(s.pendingGrowth).toBeCloseTo(10 - 14 / 60, 3);
    run(s, config, 0.5);
    expect(s.length).toBeLessThan(50); // still growing, not instant
    expect(s.length).toBeGreaterThan(46);
    run(s, config, 1.0);
    expect(s.length).toBeCloseTo(50, 2);
    expect(s.pendingGrowth).toBeCloseTo(0, 2);
  });

  it('uses configurable growth values', () => {
    const config = createConfig({ snake: { growthPerSecond: 40 } });
    const s = makeSnake(config);
    s.addGrowth(10);
    run(s, config, 0.3);
    expect(s.length).toBeCloseTo(50, 1);
  });

  it('snake can grow beyond the old hard cap', () => {
    const config = createConfig({ snake: { hardMaxLength: 120, softMaxLength: 90 } });
    const s = makeSnake(config, 100);
    s.addGrowth(500);
    run(s, config, 20);
    // Hard cap removed: length should now exceed 120
    expect(s.length).toBeGreaterThan(120);
  });

  it('grows radius slowly with length up to the configured maximum', () => {
    const config = createConfig();
    const s = makeSnake(config, 40);
    const r0 = s.radius;
    s.length = 200;
    const r1 = s.radius;
    s.length = 1000;
    const r2 = s.radius;
    expect(r1).toBeGreaterThan(r0);
    expect(r2).toBeCloseTo(config.snake.maxRadius, 5);
  });
});

describe('Boost', () => {
  it('increases speed to the configured boost speed', () => {
    const config = createConfig();
    const s = makeSnake(config, 80);
    const res = s.advance(DT, config, true);
    expect(res.boosting).toBe(true);
    expect(res.speed).toBe(config.snake.boostSpeed);
    expect(config.snake.boostSpeed).toBeCloseTo(config.snake.normalSpeed * config.boost.multiplier, 5);
  });

  it('consumes length over time', () => {
    const config = createConfig();
    const s = makeSnake(config, 80);
    run(s, config, 2, 0, true);
    expect(s.length).toBeCloseTo(80 - config.boost.consumePerSec * 2, 1);
  });

  it('drops food behind the snake while boosting', () => {
    const config = createConfig();
    const s = makeSnake(config, 80);
    const drops = run(s, config, 1, 0, true);
    expect(drops).toBe(Math.floor((1 + 1e-9) / config.boost.dropInterval));
  });

  it('cannot reduce the snake below its minimum length and stops boosting', () => {
    const config = createConfig();
    const s = makeSnake(config, config.snake.minLength + config.boost.minExcess + 0.5);
    let result = s.advance(DT, config, true);
    for (let i = 0; i < 120; i++) result = s.advance(DT, config, true);
    expect(s.length).toBeGreaterThanOrEqual(config.snake.minLength);
    expect(result.boosting).toBe(false);
    expect(s.speed(config)).toBe(config.snake.normalSpeed);
  });

  it('does not allow boosting when there is not enough excess length', () => {
    const config = createConfig();
    const s = makeSnake(config, config.snake.minLength + config.boost.minExcess);
    const res = s.advance(DT, config, true);
    expect(res.boosting).toBe(false);
    expect(res.boostDropped).toBe(0);
    expect(s.length).toBe(config.snake.minLength + config.boost.minExcess);
  });

  it('returns to normal speed when boost is released', () => {
    const config = createConfig();
    const s = makeSnake(config, 80);
    run(s, config, 0.5, 0, true);
    expect(s.boosting).toBe(true);
    const res = s.advance(DT, config, false);
    expect(res.boosting).toBe(false);
    expect(res.speed).toBe(config.snake.normalSpeed);
  });

  it('kill() stops boosting permanently', () => {
    const config = createConfig();
    const s = makeSnake(config, 80);
    s.boosting = true;
    s.kill();
    expect(s.alive).toBe(false);
    expect(s.boosting).toBe(false);
    expect(s.inputBoost).toBe(false);
  });
});
