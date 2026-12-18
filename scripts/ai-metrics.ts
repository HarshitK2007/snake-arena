/**
 * Development tool: run headless AI matches and print behavioural metrics.
 * Usage: bun run scripts/ai-metrics.ts [difficulty] [seconds] [seeds]
 */
import { createConfig, type DifficultyId } from '../src/config';
import { runHeadlessBatch } from '../src/ai/aiSimulation';

const difficulty = (process.argv[2] as DifficultyId) || 'normal';
const duration = Number(process.argv[3] ?? 60);
const seedCount = Number(process.argv[4] ?? 3);
const seeds = [101, 202, 303, 404, 505, 606].slice(0, seedCount);

const config = createConfig();
const botsOnly = process.argv[5] !== 'with-player';
const agg = runHeadlessBatch(config, difficulty, seeds, { duration, botsOnly });

console.log(`\n=== Snake Arena AI metrics: ${difficulty}, ${duration}s, seeds ${seeds.join(',')}, botsOnly=${botsOnly} ===`);
console.log(`avg step time: ${agg.avgStepMs.toFixed(3)} ms (budget 16.6 ms)`);
console.log(`player: survived ${agg.avgPlayerSurvived.toFixed(1)}s, score ${agg.avgPlayerScore.toFixed(0)}`);
console.log(`bots: deaths/match ${(Object.values(agg.botDeathsByCause).reduce((a, b) => a + b, 0) / agg.matches).toFixed(2)}`,
  JSON.stringify(agg.botDeathsByCause));
console.log(`bots: avg alive ${agg.botAvgAlive.toFixed(2)}, avg lifetime ${agg.botAvgLifetime.toFixed(1)}s, speed ${agg.botAvgDistancePerSec.toFixed(1)} u/s`);
console.log(`bots: food/min ${agg.botFoodPerMinute.toFixed(1)}, kills/min ${agg.botKillsPerMinute.toFixed(2)}`);
for (const [pid, p] of Object.entries(agg.personality)) {
  console.log(
    `${pid.padEnd(11)} lives ${p.lives.toFixed(0).padStart(2)} life ${p.avgLifetime.toFixed(1).padStart(5)}s ` +
      `kills ${p.avgKills.toFixed(2)} food/min ${p.foodPerMinute.toFixed(1).padStart(5)} growth ${p.avgGrowth.toFixed(0).padStart(4)} ` +
      `hunt ${(p.huntTimeFrac * 100).toFixed(0).padStart(2)}% food ${(p.foodTimeFrac * 100).toFixed(0).padStart(2)}% escape ${(p.escapeTimeFrac * 100).toFixed(0).padStart(2)}% ` +
      `intercepts ${p.interceptsPerLife.toFixed(2)} escapes ${p.escapesPerLife.toFixed(2)} boosts ${p.boostDecisionsPerLife.toFixed(2)}`,
  );
}
