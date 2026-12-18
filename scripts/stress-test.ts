/**
 * Stress and endurance checks for the simulation (headless, no browser).
 * Scenarios: 12 bots (default), 20 bots, 20 bots with long bodies + dense
 * food, and a long-session endurance run that samples step time and heap.
 * Run: bun run scripts/stress-test.ts
 */
import { createConfig } from '../src/config';
import { Simulation } from '../src/world/Simulation';

const DT = 1 / 60;

function runScenario(
  name: string,
  config: ReturnType<typeof createConfig>,
  seed: number,
  seconds: number,
  init?: (sim: Simulation) => void,
  beforeStep?: (sim: Simulation) => void,
): void {
  const sim = new Simulation(config, seed);
  sim.startMatch({ difficulty: 'normal', seed });
  sim.state = 'running';
  if (init) init(sim);
  const stepTimes: number[] = [];
  const totalSteps = Math.round(seconds / DT);
  let deaths = 0;
  let maxLen = 0;
  const t0 = performance.now();
  for (let i = 0; i < totalSteps; i++) {
    if (beforeStep) beforeStep(sim);
    const s0 = performance.now();
    sim.update(DT);
    stepTimes.push(performance.now() - s0);
    for (const ev of sim.events) if (ev.type === 'death') deaths++;
    for (const s of sim.snakes) if (s.alive && s.length > maxLen) maxLen = s.length;
    if ((sim.state as string) === 'over') sim.state = 'running';
  }
  const wall = performance.now() - t0;
  stepTimes.sort((a, b) => a - b);
  const p95 = stepTimes[Math.floor(stepTimes.length * 0.95)];
  const max = stepTimes[stepTimes.length - 1];
  const avg = wall / totalSteps;
  const heap = process.memoryUsage().heapUsed / 1048576;
  console.log(
    `${name}: ${seconds}s sim in ${(wall / 1000).toFixed(1)}s wall | step avg ${avg.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${max.toFixed(2)} ms | deaths ${deaths} | alive ${sim.aliveBotCount}/${sim.slots.length} | food ${sim.food.count} | maxLen ${Math.round(maxLen)} | heap ${heap.toFixed(1)} MB`,
  );
}

// A. Default 12-bot match, 3 simulated minutes.
runScenario('A. 12 bots, default', createConfig(), 42, 180);

// B. 20 opponents, 2 simulated minutes.
runScenario('B. 20 bots, default food', createConfig({ bots: { count: 20 } }), 7, 120);

// C. 20 opponents with long bodies and dense food: every snake starts at 600
// units, food population 2200 (hard cap 3000). Bots boost when their AI says so.
runScenario(
  'C. 20 bots, long bodies, dense food',
  createConfig({ bots: { count: 20 }, food: { targetPopulation: 2200, hardMaxFood: 3000 } }),
  11,
  120,
  (sim) => {
    for (const s of sim.snakes) {
      s.length = 600;
      s.stats.maxLength = 600;
    }
  },
  (sim) => {
    // Keep bodies long: top up any snake that shrinks below 400.
    for (const s of sim.snakes) if (s.alive && s.length < 400) s.length = 400;
  },
);

// D. Endurance: 20 bots, 5 simulated minutes, sample heap and step time per minute.
{
  const config = createConfig({ bots: { count: 20 }, food: { targetPopulation: 1500, hardMaxFood: 2000 } });
  const sim = new Simulation(config, 99);
  sim.startMatch({ difficulty: 'normal', seed: 99 });
  sim.state = 'running';
  let deaths = 0;
  console.log('D. Endurance (20 bots, 5 simulated minutes):');
  const gc = (globalThis as { Bun?: { gc?: (force: boolean) => void } }).Bun?.gc;
  for (let m = 0; m < 5; m++) {
    const steps = 60 * 60;
    const t0 = performance.now();
    for (let i = 0; i < steps; i++) {
      sim.update(DT);
      for (const ev of sim.events) if (ev.type === 'death') deaths++;
      if ((sim.state as string) === 'over') sim.state = 'running';
    }
    const ms = performance.now() - t0;
    if (gc) gc(true);
    const heap = process.memoryUsage().heapUsed / 1048576;
    let maxLen = 0;
    for (const s of sim.snakes) if (s.alive && s.length > maxLen) maxLen = s.length;
    console.log(
      `  minute ${m + 1}: step avg ${(ms / steps).toFixed(3)} ms | deaths ${deaths} | alive ${sim.aliveBotCount}/20 | food ${sim.food.count} | maxLen ${Math.round(maxLen)} | heap ${heap.toFixed(1)} MB`,
    );
  }
}
