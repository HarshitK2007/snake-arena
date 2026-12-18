import type { DifficultyId, GameConfig, PersonalityId } from '../config';
import { AI_STATES, type AIState } from './types';
import type { DeathCause } from '../world/Simulation';
import { Simulation } from '../world/Simulation';

export interface PersonalityMetrics {
  lives: number;
  avgLifetime: number;
  avgKills: number;
  avgGrowth: number;
  avgDistance: number;
  foodPerMinute: number;
  interceptsPerLife: number;
  escapesPerLife: number;
  boostDecisionsPerLife: number;
  stateTime: Record<AIState, number>;
  /** Fraction of life time spent in each state group. */
  huntTimeFrac: number;
  foodTimeFrac: number;
  escapeTimeFrac: number;
  totalTime: number;
}

export interface MatchMetrics {
  seed: number;
  difficulty: DifficultyId;
  duration: number;
  steps: number;
  playerSurvived: number;
  playerScore: number;
  playerKills: number;
  playerLength: number;
  playerFoodEaten: number;
  botDeaths: number;
  botDeathsByCause: Record<DeathCause, number>;
  botKills: number;
  botKillsPerMinute: number;
  botFoodEaten: number;
  botFoodPerMinute: number;
  botAvgLifetime: number;
  botAvgAlive: number;
  botAvgDistancePerSec: number;
  botBoosts: number;
  avgStepMs: number;
  personality: Record<PersonalityId, PersonalityMetrics>;
}

function emptyPersonalityMetrics(): PersonalityMetrics {
  const stateTime = {} as Record<AIState, number>;
  for (const s of AI_STATES) stateTime[s] = 0;
  return {
    lives: 0,
    avgLifetime: 0,
    avgKills: 0,
    avgGrowth: 0,
    avgDistance: 0,
    foodPerMinute: 0,
    interceptsPerLife: 0,
    escapesPerLife: 0,
    boostDecisionsPerLife: 0,
    stateTime,
    huntTimeFrac: 0,
    foodTimeFrac: 0,
    escapeTimeFrac: 0,
    totalTime: 0,
  };
}

interface LifeRecord {
  spawnTime: number;
  kills: number;
  growth: number;
  food: number;
  distance: number;
  escapes: number;
  intercepts: number;
  boostDecisions: number;
  stateTime: Record<AIState, number>;
}

function snapshotLife(sim: Simulation, snakeId: number, spawnTime: number): LifeRecord {
  const snake = sim.snakes[snakeId];
  const ctrl = sim.slots[snakeId - 1]?.controller;
  const stateTime = {} as Record<AIState, number>;
  for (const s of AI_STATES) stateTime[s] = ctrl ? ctrl.stats.timeInState[s] : 0;
  return {
    spawnTime,
    kills: snake ? snake.stats.kills : 0,
    growth: snake ? snake.stats.growthCollected : 0,
    food: snake ? snake.stats.foodEaten : 0,
    distance: snake ? snake.stats.distance : 0,
    escapes: ctrl ? ctrl.stats.escapes : 0,
    intercepts: ctrl ? ctrl.stats.interceptions : 0,
    boostDecisions: ctrl ? ctrl.stats.boostDecisions : 0,
    stateTime,
  };
}

function finishLife(rec: LifeRecord, endTime: number, out: PersonalityMetrics): void {
  const life = Math.max(0, endTime - rec.spawnTime);
  out.lives++;
  out.avgLifetime += life;
  out.avgKills += rec.kills;
  out.avgGrowth += rec.growth;
  out.avgDistance += rec.distance;
  out.foodPerMinute += life > 0.5 ? rec.food / (life / 60) : 0; // averaged later
  out.interceptsPerLife += rec.intercepts;
  out.escapesPerLife += rec.escapes;
  out.boostDecisionsPerLife += rec.boostDecisions;
  for (const s of AI_STATES) out.stateTime[s] += Math.max(0, rec.stateTime[s]);
  out.totalTime += life;
}

function finalizePersonality(m: PersonalityMetrics): void {
  const n = Math.max(1, m.lives);
  m.avgLifetime /= n;
  m.avgKills /= n;
  m.avgGrowth /= n;
  m.avgDistance /= n;
  m.foodPerMinute /= n;
  m.interceptsPerLife /= n;
  m.escapesPerLife /= n;
  m.boostDecisionsPerLife /= n;
  const total = Math.max(1e-6, m.totalTime);
  for (const s of AI_STATES) m.stateTime[s] = m.stateTime[s] / total;
  m.huntTimeFrac = m.stateTime.HUNTING + m.stateTime.INTERCEPTING;
  m.foodTimeFrac = m.stateTime.FORAGING + m.stateTime.COLLECTING_DROPS + m.stateTime.RECOVERING;
  m.escapeTimeFrac = m.stateTime.ESCAPING + m.stateTime.WALL_AVOIDANCE;
}

export interface HeadlessOptions {
  duration?: number;
  /** If true, the player snake is removed (killed at start) so only bots run. */
  botsOnly?: boolean;
}

/**
 * Run a headless match with a simple wall-avoiding dummy player and collect
 * behavioural metrics for every bot personality. Deterministic for a seed.
 */
export function runHeadlessMatch(
  config: GameConfig,
  difficulty: DifficultyId,
  seed: number,
  options: HeadlessOptions = {},
): MatchMetrics {
  const duration = options.duration ?? 60;
  const sim = new Simulation(config, seed);
  sim.startMatch({ difficulty, seed });

  const byCause: Record<DeathCause, number> = { wall: 0, body: 0, self: 0, headon: 0, debug: 0 };
  const personality: Record<PersonalityId, PersonalityMetrics> = {
    aggressor: emptyPersonalityMetrics(),
    tactician: emptyPersonalityMetrics(),
    opportunist: emptyPersonalityMetrics(),
  };
  const lives = new Map<number, LifeRecord>(); // snakeId -> current life record
  const lifetimes: number[] = [];

  // Initial lives
  for (const slot of sim.slots) {
    if (slot.snake.alive) {
      lives.set(slot.snake.id, snapshotLife(sim, slot.snake.id, 0));
    }
  }

  let botDeaths = 0;
  let botKills = 0;
  let botFood = 0;
  let aliveSum = 0;
  let simMs = 0;
  let playerSurvived = duration;
  let steps = 0;
  const dt = 1 / config.sim.hz;
  const totalSteps = Math.round(duration / dt);

  if (options.botsOnly) {
    sim.debugKillPlayer();
    sim.state = 'running'; // keep bots running after the player is gone
  }

  for (; steps < totalSteps; steps++) {
    // Dummy player: steer gently toward the arena center to stay alive.
    if (sim.player.alive) {
      const cx = sim.arena.width / 2;
      const cy = sim.arena.height / 2;
      const toCenter = Math.atan2(cy - sim.player.y, cx - sim.player.x);
      const dist = Math.hypot(cx - sim.player.x, cy - sim.player.y);
      if (dist > 500) sim.setPlayerInput(toCenter + Math.sin(sim.time * 0.7) * 0.6, false);
      else sim.setPlayerInput(sim.player.angle + 0.02, false);
    }

    const t0 = performance.now();
    sim.update(dt);
    simMs += performance.now() - t0;

    if (options.botsOnly && sim.state === 'over') sim.state = 'running';

    for (const ev of sim.events) {
      if (ev.type === 'food') {
        if (!ev.isPlayer) botFood++;
      } else if (ev.type === 'spawn' && !ev.isPlayer) {
        const idx = ev.snakeId - 1;
        const slot = sim.slots[idx];
        if (slot) {
          // New life: controller counters for timeInState were reset on spawn.
          const rec = snapshotLife(sim, ev.snakeId, sim.time);
          rec.kills = 0;
          rec.growth = 0;
          rec.food = 0;
          rec.distance = 0;
          lives.set(ev.snakeId, rec);
        }
      } else if (ev.type === 'death') {
        if (ev.isPlayer) {
          playerSurvived = sim.time;
        } else {
          botDeaths++;
          byCause[ev.cause]++;
          const idx = ev.snakeId - 1;
          const slot = sim.slots[idx];
          const rec = lives.get(ev.snakeId);
          if (slot && rec) {
            // Body stats were reset by kill()? No - stats persist until next spawn.
            const dead = sim.snakes[ev.snakeId];
            const finalRec: LifeRecord = {
              ...rec,
              kills: dead ? dead.stats.kills : rec.kills,
              growth: dead ? dead.stats.growthCollected : rec.growth,
              food: dead ? dead.stats.foodEaten : rec.food,
              distance: dead ? dead.stats.distance : rec.distance,
              escapes: slot.controller.stats.escapes,
              intercepts: slot.controller.stats.interceptions,
              boostDecisions: slot.controller.stats.boostDecisions,
              stateTime: { ...slot.controller.stats.timeInState },
            };
            lifetimes.push(sim.time - rec.spawnTime);
            finishLife(finalRec, sim.time, personality[slot.personality]);
            lives.delete(ev.snakeId);
          }
        }
        if (ev.killerId !== null && ev.killerId !== 0) botKills++;
      }
    }

    aliveSum += sim.aliveBotCount;
    if (sim.state === 'over') break;
  }

  // Finalize still-alive lives.
  for (const slot of sim.slots) {
    const rec = lives.get(slot.snake.id);
    if (slot.snake.alive && rec) {
      const ctrl = slot.controller;
      const finalRec: LifeRecord = {
        ...rec,
        kills: slot.snake.stats.kills,
        growth: slot.snake.stats.growthCollected,
        food: slot.snake.stats.foodEaten,
        distance: slot.snake.stats.distance,
        escapes: ctrl.stats.escapes,
        intercepts: ctrl.stats.interceptions,
        boostDecisions: ctrl.stats.boostDecisions,
        stateTime: { ...ctrl.stats.timeInState },
      };
      lifetimes.push(sim.time - rec.spawnTime);
      finishLife(finalRec, sim.time, personality[slot.personality]);
    }
  }
  for (const p of Object.values(personality)) finalizePersonality(p);

  // Bot distance per second: sum of distance over sum of life time.
  let distSum = 0;
  let timeSum = 0;
  for (const p of Object.values(personality)) {
    distSum += p.avgDistance * p.lives;
    timeSum += p.avgLifetime * p.lives;
  }

  const actualDuration = sim.time;
  const botBoosts = Object.values(personality).reduce((acc, p) => acc + p.boostDecisionsPerLife * p.lives, 0);

  return {
    seed,
    difficulty,
    duration: actualDuration,
    steps: steps + 1,
    playerSurvived,
    playerScore: sim.playerScore,
    playerKills: sim.player.stats.kills,
    playerLength: Math.floor(sim.player.length),
    playerFoodEaten: sim.player.stats.foodEaten,
    botDeaths,
    botDeathsByCause: byCause,
    botKills,
    botKillsPerMinute: actualDuration > 0 ? (botKills / actualDuration) * 60 : 0,
    botFoodEaten: botFood,
    botFoodPerMinute: actualDuration > 0 ? (botFood / actualDuration) * 60 : 0,
    botAvgLifetime: lifetimes.length ? lifetimes.reduce((a, b) => a + b, 0) / lifetimes.length : 0,
    botAvgAlive: aliveSum / Math.max(1, steps + 1),
    botAvgDistancePerSec: timeSum > 0 ? distSum / timeSum : 0,
    botBoosts,
    avgStepMs: simMs / Math.max(1, steps + 1),
    personality,
  };
}

export interface AggregateMetrics {
  matches: number;
  duration: number;
  difficulty: DifficultyId;
  avgPlayerSurvived: number;
  avgPlayerScore: number;
  botDeathsByCause: Record<DeathCause, number>;
  botKillsPerMinute: number;
  botFoodPerMinute: number;
  botAvgLifetime: number;
  botAvgAlive: number;
  botAvgDistancePerSec: number;
  avgStepMs: number;
  personality: Record<PersonalityId, PersonalityMetrics>;
}

/** Run several seeds and average the results. */
export function runHeadlessBatch(
  config: GameConfig,
  difficulty: DifficultyId,
  seeds: number[],
  options: HeadlessOptions = {},
): AggregateMetrics {
  const results = seeds.map((seed) => runHeadlessMatch(config, difficulty, seed, options));
  const agg: AggregateMetrics = {
    matches: results.length,
    duration: results.reduce((a, r) => a + r.duration, 0) / Math.max(1, results.length),
    difficulty,
    avgPlayerSurvived: results.reduce((a, r) => a + r.playerSurvived, 0) / Math.max(1, results.length),
    avgPlayerScore: results.reduce((a, r) => a + r.playerScore, 0) / Math.max(1, results.length),
    botDeathsByCause: { wall: 0, body: 0, self: 0, headon: 0, debug: 0 },
    botKillsPerMinute: results.reduce((a, r) => a + r.botKillsPerMinute, 0) / Math.max(1, results.length),
    botFoodPerMinute: results.reduce((a, r) => a + r.botFoodPerMinute, 0) / Math.max(1, results.length),
    botAvgLifetime: results.reduce((a, r) => a + r.botAvgLifetime, 0) / Math.max(1, results.length),
    botAvgAlive: results.reduce((a, r) => a + r.botAvgAlive, 0) / Math.max(1, results.length),
    botAvgDistancePerSec: results.reduce((a, r) => a + r.botAvgDistancePerSec, 0) / Math.max(1, results.length),
    avgStepMs: results.reduce((a, r) => a + r.avgStepMs, 0) / Math.max(1, results.length),
    personality: {
      aggressor: emptyPersonalityMetrics(),
      tactician: emptyPersonalityMetrics(),
      opportunist: emptyPersonalityMetrics(),
    },
  };
  for (const r of results) {
    for (const c of ['wall', 'body', 'self', 'headon', 'debug'] as DeathCause[]) {
      agg.botDeathsByCause[c] += r.botDeathsByCause[c];
    }
  }
  for (const pid of ['aggressor', 'tactician', 'opportunist'] as PersonalityId[]) {
    const target = agg.personality[pid];
    const src = results.map((r) => r.personality[pid]);
    target.lives = src.reduce((a, p) => a + p.lives, 0);
    target.avgLifetime = src.reduce((a, p) => a + p.avgLifetime, 0) / src.length;
    target.avgKills = src.reduce((a, p) => a + p.avgKills, 0) / src.length;
    target.avgGrowth = src.reduce((a, p) => a + p.avgGrowth, 0) / src.length;
    target.avgDistance = src.reduce((a, p) => a + p.avgDistance, 0) / src.length;
    target.foodPerMinute = src.reduce((a, p) => a + p.foodPerMinute, 0) / src.length;
    target.interceptsPerLife = src.reduce((a, p) => a + p.interceptsPerLife, 0) / src.length;
    target.escapesPerLife = src.reduce((a, p) => a + p.escapesPerLife, 0) / src.length;
    target.boostDecisionsPerLife = src.reduce((a, p) => a + p.boostDecisionsPerLife, 0) / src.length;
    for (const s of AI_STATES) target.stateTime[s] = src.reduce((a, p) => a + p.stateTime[s], 0) / src.length;
    target.huntTimeFrac = src.reduce((a, p) => a + p.huntTimeFrac, 0) / src.length;
    target.foodTimeFrac = src.reduce((a, p) => a + p.foodTimeFrac, 0) / src.length;
    target.escapeTimeFrac = src.reduce((a, p) => a + p.escapeTimeFrac, 0) / src.length;
    target.totalTime = src.reduce((a, p) => a + p.totalTime, 0) / src.length;
  }
  return agg;
}
