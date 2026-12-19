import type { DifficultyConfig, GameConfig, PersonalityConfig } from '../config';
import {
  angleDifference,
  clamp,
  distance,
  normalizeAngle,
  pointSegmentDistanceSq,
  rotateToward,
} from '../core/math';
import { Rng } from '../core/rng';
import type { Snake } from '../snake/Snake';
import { AI_STATES, type AIState, type AISensor, type SensedCircle, type SensedFood, type SensedPowerup, type SensedSnake } from './types';

export interface AIDecision {
  desiredAngle: number;
  wantBoost: boolean;
}

type GoalType = 'none' | 'food' | 'drop' | 'hunt' | 'escape' | 'wall' | 'explore';

export interface AIStats {
  kills: number;
  deaths: number;
  escapes: number;
  interceptions: number;
  boostDecisions: number;
  foodTargets: number;
  huntTargets: number;
  timeInState: Record<AIState, number>;
  stateTransitions: number;
}

function emptyStateTimes(): Record<AIState, number> {
  const out = {} as Record<AIState, number>;
  for (const s of AI_STATES) out[s] = 0;
  return out;
}

const WALL_MARGIN = 215;

/** Steering candidate offsets from the goal heading (radians). 0 is the goal. */
const STEER_OFFSETS = [0, 0.35, -0.35, 0.75, -0.75, 1.2, -1.2, 1.8, -1.8];
const STEER_SUBSTEPS = 4;
/** Longer look-ahead used to score how close a candidate path passes to the goal. */
const STEER_GOAL_SUBSTEPS = 8;
const STEER_GOAL_HORIZON = 1.5;

/**
 * Autonomous bot brain.
 *
 * Two loops run at different rates:
 *  - think(): tactical decision making at the difficulty's think interval.
 *    Selects a state (FSM) and a goal point using utility scores, target
 *    evaluation, interception prediction and hysteresis.
 *  - steer(): predictive collision avoidance that runs every simulation step.
 *    It tries a set of candidate headings, simulates them forward over a
 *    short horizon against nearby bodies, predicted enemy heads and walls,
 *    and returns the safest heading that still moves toward the goal.
 *
 * The controller only reads through the AISensor interface (local queries),
 * so bots have the same limited perception as a player and no future knowledge.
 */
export class AIController {
  state: AIState = 'EXPLORING';
  stateTime = 0;
  stats: AIStats = {
    kills: 0,
    deaths: 0,
    escapes: 0,
    interceptions: 0,
    boostDecisions: 0,
    foodTargets: 0,
    huntTargets: 0,
    timeInState: emptyStateTimes(),
    stateTransitions: 0,
  };

  private thinkTimer = 0;
  private rng: Rng;
  private readonly seedBase: number;
  private goalX = 0;
  private goalY = 0;
  private goalSet = false;
  private goalType: GoalType = 'none';
  private targetId = -1;
  private boostUntil = -1;
  private recoveringUntil = -1;
  private escapeCooldownUntil = -1;
  private timeNow = 0;
  private exploreUntil = -1;

  private readonly circleBuf: SensedCircle[] = [];
  private readonly snakeBuf: SensedSnake[] = [];
  private readonly foodBuf: SensedFood[] = [];
  private readonly powerupBuf: SensedPowerup[] = [];
  private readonly knownSnakes: SensedSnake[] = [];

  constructor(
    readonly personality: PersonalityConfig,
    readonly difficulty: DifficultyConfig,
    seed: number,
    private readonly config: GameConfig,
  ) {
    this.seedBase = seed >>> 0;
    this.rng = new Rng(this.seedBase);
  }

  /** Reset for a new spawn. `seed` gives each life a different (but deterministic) random stream. */
  reset(seed = this.seedBase + 1): void {
    this.state = 'EXPLORING';
    this.stateTime = 0;
    this.thinkTimer = 0;
    this.rng = new Rng(seed >>> 0);
    this.goalSet = false;
    this.goalType = 'none';
    this.goalX = 0;
    this.goalY = 0;
    this.targetId = -1;
    this.boostUntil = -1;
    this.recoveringUntil = -1;
    this.escapeCooldownUntil = -1;
    this.timeNow = 0;
    this.exploreUntil = -1;
    this.debugThreat = null;
    this.stats = {
      kills: 0,
      deaths: 0,
      escapes: 0,
      interceptions: 0,
      boostDecisions: 0,
      foodTargets: 0,
      huntTargets: 0,
      timeInState: emptyStateTimes(),
      stateTransitions: 0,
    };
  }

  /** Called by the simulation when this bot was killed by another snake. */
  notifyDeath(): void {
    this.stats.deaths++;
  }

  /** Called by the simulation when this bot's target was eliminated by it. */
  notifyKill(): void {
    this.stats.kills++;
    if (this.state === 'HUNTING' || this.state === 'INTERCEPTING') this.stats.interceptions++;
  }

  /** One simulation step. Returns the heading the body should try to turn to. */
  update(dt: number, self: Snake, sensor: AISensor): AIDecision {
    const t = sensor.time;
    this.timeNow = t;
    this.stateTime += dt;
    this.stats.timeInState[this.state] += dt;

    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) {
      const jitter = 0.85 + this.rng.next() * 0.3;
      const interval = this.difficulty.thinkInterval * jitter;
      this.thinkTimer = Math.max(0.04, interval / Math.max(0.1, this.config.ai.thinkIntervalScale));
      this.think(self, sensor);
    }

    const minLen = this.config.snake.minLength + this.config.boost.minExcess + 6;
    const wantBoost = t < this.boostUntil && self.length > minLen;
    const desiredAngle = this.steer(self, sensor, wantBoost, dt);
    return { desiredAngle, wantBoost };
  }

  // ---------------------------------------------------------------------------
  // Tactical layer (FSM + utility)
  // ---------------------------------------------------------------------------

  private setState(next: AIState, t: number): void {
    if (this.state === next) return;
    if (next === 'ESCAPING') this.stats.escapes++;
    this.state = next;
    this.stateTime = 0;
    this.stats.stateTransitions++;
    void t;
  }

  /**
   * State transitions:
   *  - ESCAPING: a larger/equal snake is close and heading toward this bot
   *    (or its predicted head is near). Overrides all other states.
   *  - WALL_AVOIDANCE: near a wall. The wall goal points back toward open space.
   *  - RECOVERING: after an escape or while small, prefer food only.
   *  - HUNTING / INTERCEPTING: a vulnerable enemy scores higher than food.
   *    HUNTING when close (aim at cut-off point), INTERCEPTING when far.
   *  - COLLECTING_DROPS / FORAGING: best utility food target.
   *  - EXPLORING: no food or target in perception range.
   * Switching away from food/hunt states requires hysteresis (state age and
   * a utility margin) so bots do not flicker between two equal choices.
   */
  private think(self: Snake, sensor: AISensor): void {
    const cfg = this.config;
    const p = this.personality;
    const d = this.difficulty;
    const t = sensor.time;
    const W = sensor.worldWidth;
    const H = sensor.worldHeight;

    // --- Perception (local only) ---
    const snakes = sensor.querySnakes(self.x, self.y, cfg.ai.perceptionRadius, this.snakeBuf);
    this.knownSnakes.length = 0;
    for (let i = 0; i < snakes.length; i++) this.knownSnakes.push(snakes[i]);
    const food = sensor.queryFood(self.x, self.y, 540, this.foodBuf);
    const powerups = sensor.queryPowerups(self.x, self.y, 430, this.powerupBuf);

    // --- 1. Threat assessment -> ESCAPING ---
    const threat = this.findThreat(self);
    if (threat) {
      // A real collision course always switches to ESCAPING immediately.
      if (this.state !== 'ESCAPING') this.setState('ESCAPING', t);
      if (this.state === 'ESCAPING') {
        const g = this.escapeGoal(self, threat, W, H);
        this.goalX = g.x;
        this.goalY = g.y;
        this.goalSet = true;
        this.goalType = 'escape';
        this.targetId = -1;
        const dist = distance(self.x, self.y, threat.x, threat.y);
        if (
          dist < 200 &&
          self.length > cfg.snake.minLength + p.minLengthToBoost + 14 &&
          this.rng.chance(0.55 * d.boostUse) &&
          this.boostUntil < t
        ) {
          this.boostUntil = t + 0.65;
          this.stats.boostDecisions++;
        }
        return;
      }
      // State switch is on cooldown (just entered another state): fall through
      // with the current goal; steering still avoids the threat.
    } else if (this.state === 'ESCAPING' && this.stateTime >= 0.3) {
      if (self.length < cfg.snake.startLength * 1.35) this.recoveringUntil = t + 2.5;
      this.escapeCooldownUntil = t + 1.2;
      this.stateTime = 1; // allow the next decision to switch
    }

    // --- 2. Wall avoidance ---
    const wallGoal = this.wallGoal(self, W, H);
    if (wallGoal && this.state !== 'ESCAPING') {
      if (this.state !== 'WALL_AVOIDANCE') this.setState('WALL_AVOIDANCE', t);
      this.goalX = wallGoal.x;
      this.goalY = wallGoal.y;
      this.goalSet = true;
      this.goalType = 'wall';
      this.targetId = -1;
      return;
    }

    const minStateAge = 0.3;
    const recovering = t < this.recoveringUntil;
    const hyst = p.caution > 0.6 ? 1.25 : 1.1;

    // --- 3. Target evaluation (hunting / interception) ---
    let bestHunt: SensedSnake | null = null;
    let bestHuntUtility = 0;
    const huntingNow = this.state === 'HUNTING' || this.state === 'INTERCEPTING';
    const huntRange = p.huntRange * d.huntRangeMul;
    if (!recovering && self.length >= cfg.snake.startLength * 0.85) {
      for (let i = 0; i < this.knownSnakes.length; i++) {
        const s = this.knownSnakes[i];
        if (s.id === self.id) continue;
        const dist = distance(self.x, self.y, s.x, s.y);
        const range = s.isPlayer ? huntRange * 1.2 : huntRange;
        if (dist > range || dist < 45) continue;
        const sizeRatio = self.length / Math.max(s.length, 1);
        const minRatio = s.isPlayer
          ? p.id === 'aggressor' ? 0.72 : 0.9
          : p.id === 'aggressor' ? 0.8 : 1.0;
        if (sizeRatio < minRatio) continue;
        const prox = 1 - dist / range;
        const vuln = clamp((sizeRatio - 0.7) / 0.8, 0.15, 1.2);
        const toMe = Math.atan2(self.y - s.y, self.x - s.x);
        const towardMe = Math.abs(angleDifference(s.angle, toMe)) < 0.5 && dist < 320;
        const enemyWallDist = Math.min(s.x, s.y, W - s.x, H - s.y);
        const wallBonus = 1 + clamp((230 - enemyWallDist) / 230, 0, 1) * 0.45 * p.aggression;
        const lengthDrive = self.length > 70 ? 1 : 0.4;
        // Group targeting: prefer prey that is clustered with other snakes, so
        // bots converge on and hunt the same target as a pack.
        let groupCount = 0;
        for (let j = 0; j < this.knownSnakes.length; j++) {
          const other = this.knownSnakes[j];
          if (other.id === self.id || other.id === s.id) continue;
          if (distance(other.x, other.y, s.x, s.y) <= 250) groupCount++;
        }
        const groupBonus = 1 + groupCount * 0.05;
        // Strong bonus for hunting the human player.
        const playerBonus = s.isPlayer ? 1.9 : 1;
        let utility = p.aggression * d.aggressionMul * prox * vuln * wallBonus * lengthDrive * 3 * groupBonus * playerBonus;
        if (towardMe) utility *= 1 - 0.6 * p.caution;
        if (utility <= 0.05) continue;
        if (huntingNow && this.targetId === s.id) utility *= 1.3; // target hysteresis
        if (utility > bestHuntUtility) {
          bestHuntUtility = utility;
          bestHunt = s;
        }
      }
    }

    // --- 4. Food evaluation ---
    let bestFood: SensedFood | null = null;
    let bestFoodUtility = 0;
    const foodNow =
      this.state === 'FORAGING' || this.state === 'COLLECTING_DROPS' || this.state === 'RECOVERING';
    for (let i = 0; i < food.length; i++) {
      const f = food[i];
      if (!f) continue;
      const dist = distance(self.x, self.y, f.x, f.y);
      // Skip nearby food that pure pursuit cannot reach from the current
      // heading (it would cause an endless orbit around the item). Farther
      // food is always reachable because the bot has room to line up.
      if (dist > 20 && dist < 190) {
        const reachTol = self.collisionRadius + f.radius + this.config.food.pickupPadding * 0.5;
        if (this.pursuitClosest(self, f.x, f.y) > reachTol) continue;
      }
      const isDrop = f.kind === 'drop' || f.kind === 'death';
      // Nearby food is strongly preferred; value boosts large and dropped food.
      const value = isDrop
        ? Math.min(2.6, 1.2 + p.dropAffinity * 0.6 + f.growth * 0.12)
        : f.kind === 'large'
          ? 2.6
          : 1;
      const bearing = Math.abs(angleDifference(self.angle, Math.atan2(f.y - self.y, f.x - self.x)));
      const front = 1 - (bearing / Math.PI) * 0.25;
      // Steep distance preference: chain nearby food instead of crossing the
      // arena for one slightly better item.
      let util = (value * 100 * front * p.foodWeight * d.foodBias) / Math.pow(dist + 25, 1.2);
      if (foodNow && this.targetId === f.id) util *= 1.15;
      if (util > bestFoodUtility) {
        bestFoodUtility = util;
        bestFood = f;
      }
    }

    // --- 4b. Ability pickup evaluation (bots use abilities too) ---
    let bestPower: SensedPowerup | null = null;
    let bestPowerUtility = 0;
    for (let i = 0; i < powerups.length; i++) {
      const pu = powerups[i];
      if (!pu) continue;
      const dist = distance(self.x, self.y, pu.x, pu.y);
      if (dist > 20 && dist < 190) {
        const reachTol = self.collisionRadius + pu.radius + this.config.abilities.pickupPadding * 0.5;
        if (this.pursuitClosest(self, pu.x, pu.y) > reachTol) continue;
      }
      // Value depends on what the bot already has.
      let value: number;
      if (pu.kind === 'shield') value = self.shield ? 0.6 : 3.4;
      else if (pu.kind === 'invincible') value = self.isInvincible ? 0.6 : 3.2;
      else if (pu.kind === 'speed') value = self.hasSpeed ? 0.7 : 3.0;
      else value = self.hasDoubleFood ? 0.7 : 2.9;
      const bearing = Math.abs(angleDifference(self.angle, Math.atan2(pu.y - self.y, pu.x - self.x)));
      const front = 1 - (bearing / Math.PI) * 0.25;
      let util = (value * 100 * front * p.foodWeight * d.foodBias) / Math.pow(dist + 25, 1.2);
      if (foodNow && this.targetId === -pu.id) util *= 1.15;
      if (util > bestPowerUtility) {
        bestPowerUtility = util;
        bestPower = pu;
      }
    }
    const powerNow = bestPower !== null && bestPowerUtility > bestFoodUtility * 1.05;
    const goalUtility = powerNow ? bestPowerUtility : bestFoodUtility;

    // --- 5. Choose between hunting and food/pickups (with hysteresis) ---
    let chooseHunt = false;
    if (bestHunt) {
      const playerTarget = bestHunt.isPlayer;
      const foodHyst = playerTarget ? 1.0 : hyst;
      if (bestFood || powerNow) {
        if (huntingNow) chooseHunt = bestHuntUtility * (playerTarget ? 1.35 : hyst) >= goalUtility;
        else if (foodNow) chooseHunt = bestHuntUtility > goalUtility * foodHyst;
        else chooseHunt = bestHuntUtility > goalUtility * (playerTarget ? 0.85 : 1);
      } else {
        chooseHunt = true;
      }
    }
    if (recovering) chooseHunt = false;

    const canSwitch = (next: AIState) => this.state === next || this.stateTime >= minStateAge;

    if (chooseHunt && bestHunt) {
      const target = bestHunt;
      const dist = distance(self.x, self.y, target.x, target.y);
      const nextState: AIState = dist < 300 ? 'HUNTING' : 'INTERCEPTING';
      const g = this.interceptPoint(self, target, W, H);
      if (canSwitch(nextState) || !this.goalSet) {
        this.setState(nextState, t);
        this.goalX = g.x;
        this.goalY = g.y;
        this.goalSet = true;
        this.goalType = 'hunt';
        this.targetId = target.id;
        this.stats.huntTargets++;
        // Boost toward the interception point when there is enough length.
        if (
          dist > 110 &&
          dist < 460 &&
          self.length > cfg.snake.minLength + p.minLengthToBoost + 12 &&
          this.rng.chance(d.boostUse * p.huntBoost * (nextState === 'INTERCEPTING' ? 1 : 0.5)) &&
          this.boostUntil < t
        ) {
          // Keep a reserve: do not burn down below the safe length.
          const safeReserve = cfg.snake.minLength + 30;
          if (self.length - cfg.boost.consumePerSec * 0.7 > safeReserve) {
            this.boostUntil = t + 0.65;
            this.stats.boostDecisions++;
          }
        }
      }
      return;
    }

    if (powerNow && bestPower) {
      const nextState: AIState = recovering ? 'RECOVERING' : 'FORAGING';
      if (canSwitch(nextState) || !this.goalSet) {
        if (this.state !== nextState) this.setState(nextState, t);
        this.goalX = bestPower.x;
        this.goalY = bestPower.y;
        this.goalSet = true;
        this.goalType = 'food';
        this.targetId = -bestPower.id; // negative ids mark pickup targets
      }
      return;
    }

    if (bestFood) {
      const isDrop = bestFood.kind === 'drop' || bestFood.kind === 'death';
      let nextState: AIState = recovering ? 'RECOVERING' : isDrop ? 'COLLECTING_DROPS' : 'FORAGING';
      if (this.state === 'COLLECTING_DROPS' && !isDrop && !recovering) nextState = 'FORAGING';
      if (canSwitch(nextState)) {
        if (this.state !== nextState) this.setState(nextState, t);
        this.goalX = bestFood.x;
        this.goalY = bestFood.y;
        this.goalSet = true;
        this.goalType = isDrop ? 'drop' : 'food';
        this.targetId = bestFood.id;
        this.stats.foodTargets++;
        const dist = distance(self.x, self.y, bestFood.x, bestFood.y);
        if (
          bestFoodUtility > 2.2 &&
          dist > 170 &&
          self.length > cfg.snake.minLength + 34 &&
          this.rng.chance(d.boostUse * p.foodBoost) &&
          this.boostUntil < t
        ) {
          this.boostUntil = t + 0.5;
          this.stats.boostDecisions++;
        }
      }
      return;
    }

    // --- 6. Explore ---
    if (canSwitch('EXPLORING') || !this.goalSet) {
      this.setState('EXPLORING', t);
      const g = this.exploreGoal(self, W, H, t);
      this.goalX = g.x;
      this.goalY = g.y;
      this.goalSet = true;
      this.goalType = 'explore';
      this.targetId = -1;
    }
  }

  /** Debug info: the threat chosen in the last think() call. */
  debugThreat: { id: number; dist: number; headingErr: number } | null = null;
  /** When true, steer() records candidate costs for debugging. */
  debugCollect = false;
  debugSteer: { cand: number; risk: number; goalCost: number; minD: number; minK: number; cost: number }[] = [];

  /**
   * Find the most dangerous nearby snake head. A threat is a larger or equal
   * snake whose predicted head comes close to this bot's predicted head, or
   * one pointing almost straight at this bot from close range.
   */
  private findThreat(self: Snake): SensedSnake | null {
    const d = this.difficulty;
    const horizon = d.horizon;
    const mySpeed = self.boosting ? this.config.snake.boostSpeed : this.config.snake.normalSpeed;
    const myPx = self.x + Math.cos(self.angle) * mySpeed * horizon;
    const myPy = self.y + Math.sin(self.angle) * mySpeed * horizon;
    let threat: SensedSnake | null = null;
    let best = Infinity;
    for (let i = 0; i < this.knownSnakes.length; i++) {
      const s = this.knownSnakes[i];
      if (s.id === self.id) continue;
      if (s.length < self.length * 0.92) continue;
      const dist = distance(self.x, self.y, s.x, s.y);
      if (dist > 330) continue;
      const toMe = Math.atan2(self.y - s.y, self.x - s.x);
      const headingErr = Math.abs(angleDifference(s.angle, toMe));
      const px = s.x + Math.cos(s.angle) * s.speed * horizon;
      const py = s.y + Math.sin(s.angle) * s.speed * horizon;
      const predicted = distance(px, py, myPx, myPy);
      const predictedNear = predicted < 70 + s.radius + self.radius && predicted < dist - 6;
      const approaching = headingErr < 0.5 && dist < 170;
      if (!(predictedNear || approaching)) continue;
      // When the bot just escaped, only react to clear collision courses.
      if (this.escapeCooldownUntil > this.timeNow && !predictedNear) continue;
      if (dist < best) {
        best = dist;
        threat = s;
        this.debugThreat = { id: s.id, dist, headingErr };
      }
    }
    if (!threat) this.debugThreat = null;
    return threat;
  }

  /**
   * Pick a flee direction: probe a fan of headings around "directly away"
   * and prefer the one with open space ahead, distance from the threat and
   * a small turn cost.
   */
  private escapeGoal(self: Snake, threat: SensedSnake, W: number, H: number): { x: number; y: number } {
    const away = Math.atan2(self.y - threat.y, self.x - threat.x);
    const probe = 250;
    let bestX = self.x;
    let bestY = self.y;
    let bestScore = -Infinity;
    const spread = this.personality.caution > 0.8 ? 0.3 : 0.36;
    for (let k = -4; k <= 4; k++) {
      const ang = away + k * spread;
      const ex = self.x + Math.cos(ang) * probe;
      const ey = self.y + Math.sin(ang) * probe;
      const room = Math.min(ex, ey, W - ex, H - ey);
      if (room < 40) continue;
      const threatDist = distance(ex, ey, threat.x, threat.y);
      const turnCost = Math.abs(angleDifference(self.angle, ang)) * 55;
      const score = Math.min(room, 500) * 0.9 + Math.min(threatDist, 700) * 0.55 - turnCost;
      if (score > bestScore) {
        bestScore = score;
        bestX = ex;
        bestY = ey;
      }
    }
    if (bestScore === -Infinity) {
      // Boxed in: head for the arena center.
      bestX = W / 2;
      bestY = H / 2;
    }
    return { x: clamp(bestX, 60, W - 60), y: clamp(bestY, 60, H - 60) };
  }

  private wallGoal(self: Snake, W: number, H: number): { x: number; y: number } | null {
    const left = self.x;
    const right = W - self.x;
    const top = self.y;
    const bottom = H - self.y;
    const near = Math.min(left, right, top, bottom);
    if (near > WALL_MARGIN) return null;
    // Inward normal of the nearest wall.
    let nx = 0;
    let ny = 0;
    if (near === left) nx = 1;
    else if (near === right) nx = -1;
    else if (near === top) ny = 1;
    else ny = -1;
    // Aim well away from the wall and drift toward the middle of the arena.
    // The goal is stable (it does not depend on the current heading), so
    // bots near a wall do not wobble along it.
    let gx = self.x + nx * 320;
    let gy = self.y + ny * 320;
    if (nx !== 0) gy += Math.sign(H / 2 - self.y) * 160;
    else gx += Math.sign(W / 2 - self.x) * 160;
    return { x: clamp(gx, 60, W - 60), y: clamp(gy, 60, H - 60) };
  }

  /**
   * Simulate pure pursuit (turn toward the target at the maximum turn rate)
   * and return the closest distance the path gets to the goal within ~1.2s.
   */
  private pursuitClosest(self: Snake, gx: number, gy: number): number {
    const cfg = this.config.snake;
    const speed = cfg.normalSpeed;
    const subDt = 0.15;
    const maxTurn = ((cfg.maxTurnRateDeg * Math.PI) / 180) * subDt;
    let x = self.x;
    let y = self.y;
    let h = self.angle;
    let dx = gx - x;
    let dy = gy - y;
    let minD = Math.hypot(dx, dy);
    for (let k = 0; k < 8; k++) {
      h = rotateToward(h, Math.atan2(dy, dx), maxTurn);
      x += Math.cos(h) * speed * subDt;
      y += Math.sin(h) * speed * subDt;
      dx = gx - x;
      dy = gy - y;
      const d = Math.hypot(dx, dy);
      if (d < minD) minD = d;
      if (d < 12) break;
    }
    return minD;
  }

  /**
   * Predict where a target will be and aim at a cut-off point in front of it.
   * Prediction uses the target's observed heading and speed only.
   */
  private interceptPoint(self: Snake, target: SensedSnake, W: number, H: number): { x: number; y: number } {
    const cfg = this.config;
    const p = this.personality;
    const d = this.difficulty;
    const dist = distance(self.x, self.y, target.x, target.y);
    const mySpeed = cfg.snake.normalSpeed * 1.08;
    let T = dist / mySpeed;
    T = Math.min(T, 0.9 + d.horizon * 1.4);
    const noise = d.predictionNoise;
    const pxx = target.x + Math.cos(target.angle) * target.speed * T * (1 - noise * 0.4) + this.rng.signed() * noise * 70 * T;
    const pyy = target.y + Math.sin(target.angle) * target.speed * T * (1 - noise * 0.4) + this.rng.signed() * noise * 70 * T;
    const cx = clamp(pxx, 50, W - 50);
    const cy = clamp(pyy, 50, H - 50);
    // Perpendicular offset to the side where this bot currently is: cuts the target off.
    const nx = -Math.sin(target.angle);
    const ny = Math.cos(target.angle);
    const sideRaw = (self.x - target.x) * nx + (self.y - target.y) * ny;
    const side = sideRaw >= 0 ? 1 : -1;
    const lead = target.radius * 2.2 * p.interceptLead * side;
    return {
      x: clamp(cx + nx * lead, 45, W - 45),
      y: clamp(cy + ny * lead, 45, H - 45),
    };
  }

  private exploreGoal(self: Snake, W: number, H: number, t: number): { x: number; y: number } {
    if (t < this.exploreUntil && this.goalSet && this.goalType === 'explore') {
      return { x: this.goalX, y: this.goalY };
    }
    const ahead = 380 + this.rng.next() * 240;
    const ang = self.angle + this.rng.signed() * 1.0;
    let gx = self.x + Math.cos(ang) * ahead;
    let gy = self.y + Math.sin(ang) * ahead;
    // Pull toward the arena center so bots do not drift into corners.
    gx = gx * 0.65 + (W / 2) * 0.35;
    gy = gy * 0.65 + (H / 2) * 0.35;
    this.exploreUntil = t + 3 + this.rng.next() * 2;
    return { x: clamp(gx, 90, W - 90), y: clamp(gy, 90, H - 90) };
  }

  // ---------------------------------------------------------------------------
  // Predictive steering layer (every simulation step)
  // ---------------------------------------------------------------------------

  private steer(self: Snake, sensor: AISensor, wantBoost: boolean, _dt: number): number {
    const cfg = this.config;
    const d = this.difficulty;
    const W = sensor.worldWidth;
    const H = sensor.worldHeight;

    let goalAngle = this.goalSet ? Math.atan2(this.goalY - self.y, this.goalX - self.x) : self.angle;
    if (this.goalSet && this.goalType !== 'hunt' && this.goalType !== 'escape' && this.goalType !== 'wall') {
      const goalDist = distance(self.x, self.y, this.goalX, this.goalY);
      if (goalDist < 12) goalAngle = self.angle;
    }

    const maxTurnRate = (cfg.snake.maxTurnRateDeg * Math.PI) / 180;
    const canBoost = wantBoost && self.length > cfg.snake.minLength + cfg.boost.minExcess;
    const speed = canBoost ? cfg.snake.boostSpeed : cfg.snake.normalSpeed;
    const H0 = d.avoidanceHorizon * (this.state === 'ESCAPING' ? 1.2 : 1);
    const selfR = self.collisionRadius;
    const look = speed * H0 + 90;

    const circles = sensor.queryCircles(self.x, self.y, look, this.circleBuf);
    const heads = sensor.querySnakes(self.x, self.y, look + speed * H0 + 40, this.snakeBuf);

    const subDt = H0 / STEER_SUBSTEPS;
    const maxSubTurn = maxTurnRate * subDt;
    const safe = cfg.snake.selfCollisionSafeDistance + 4;
    const goalOffset = angleDifference(self.angle, goalAngle);
    const reachable = maxTurnRate * H0;
    const goalCand = normalizeAngle(self.angle + clamp(goalOffset, -reachable, reachable));

    let bestAngle = goalCand;
    let bestCost = Infinity;

    for (let ci = 0; ci < STEER_OFFSETS.length; ci++) {
      const off = STEER_OFFSETS[ci];
      const cand = ci === 0 ? goalCand : normalizeAngle(goalCand + off);
      let heading = self.angle;
      let x1 = self.x;
      let y1 = self.y;
      let risk = 0;

      for (let k = 1; k <= STEER_SUBSTEPS; k++) {
        heading = rotateToward(heading, cand, maxSubTurn);
        const nx = x1 + Math.cos(heading) * speed * subDt;
        const ny = y1 + Math.sin(heading) * speed * subDt;
        const stepWeight = 1 - (k - 1) / STEER_SUBSTEPS;

        // Walls
        const wd = Math.min(nx, ny, W - nx, H - ny);
        if (wd < selfR + 2) risk += 1600 * stepWeight + 1800;
        else if (wd < 90) risk += (90 - wd) * 2.1 * stepWeight;

        // Body circles (nearby static samples of all snakes, including own body)
        for (let i = 0; i < circles.length; i++) {
          const c = circles[i];
          if (c.snakeId === self.id && c.distFromHead <= safe) continue;
          const minDist = c.r + selfR;
          // quick reject: both endpoints near the circle
          const bx = nx - c.x;
          const by = ny - c.y;
          const reach = minDist + 30;
          if (Math.abs(bx) > reach && Math.abs(x1 - c.x) > reach) continue;
          if (by > reach && y1 - c.y > reach) continue;
          if (by < -reach && y1 - c.y < -reach) continue;
          const dSq = pointSegmentDistanceSq(c.x, c.y, x1, y1, nx, ny);
          if (dSq < minDist * minDist) {
            risk += 1200 * stepWeight + 1800;
          } else {
            const dd = Math.sqrt(dSq) - minDist;
            if (dd < 26) risk += (26 - dd) * 1.4 * stepWeight;
          }
        }

        // Predicted enemy heads (constant heading and speed)
        for (let i = 0; i < heads.length; i++) {
          const s = heads[i];
          if (s.id === self.id) continue;
          const ex = s.x + Math.cos(s.angle) * s.speed * subDt * k;
          const ey = s.y + Math.sin(s.angle) * s.speed * subDt * k;
          const minDist = s.radius * 0.9 + selfR + 6;
          const dSq = pointSegmentDistanceSq(ex, ey, x1, y1, nx, ny);
          if (dSq < minDist * minDist) risk += 1600 * stepWeight + 800;
        }

        x1 = nx;
        y1 = ny;
      }

      // Goal look-ahead: keep simulating this candidate and score how close
      // the path comes to the goal. This prevents orbiting a nearby target
      // that lies inside the snake's turning circle.
      let goalCost = 0;
      let lastMinD = 0;
      let lastMinK = 0;
      if (this.goalSet) {
        const goalSubDt = STEER_GOAL_HORIZON / STEER_GOAL_SUBSTEPS;
        const maxGoalTurn = maxTurnRate * goalSubDt;
        let hx = x1;
        let hy = y1;
        let hh = heading;
        let minD = distance(hx, hy, this.goalX, this.goalY);
        let minK = 0;
        for (let k = 1; k <= STEER_GOAL_SUBSTEPS; k++) {
          hh = rotateToward(hh, cand, maxGoalTurn);
          hx += Math.cos(hh) * speed * goalSubDt;
          hy += Math.sin(hh) * speed * goalSubDt;
          const dd = distance(hx, hy, this.goalX, this.goalY);
          if (dd < minD) {
            minD = dd;
            minK = k;
          }
        }
        const tol = this.goalType === 'food' || this.goalType === 'drop' ? 16 : 40;
        goalCost = Math.max(0, minD - tol) * 13 + minK * 5;
        lastMinD = minD;
        lastMinK = minK;
      }

      const deviation = Math.abs(angleDifference(cand, goalAngle));
      const devWeight = this.goalSet ? 1.5 : 10;
      const cost = risk + goalCost + deviation * devWeight + (ci === 0 ? 0 : Math.abs(off) * 0.5);
      if (this.debugCollect) {
        this.debugSteer[ci] = { cand, risk, goalCost, minD: lastMinD, minK: lastMinK, cost };
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestAngle = cand;
      }
    }

    return bestAngle;
  }

  /** Expose the current goal for debugging and tests. */
  get debugGoal(): { x: number; y: number; type: GoalType; targetId: number } {
    return { x: this.goalX, y: this.goalY, type: this.goalType, targetId: this.targetId };
  }
}
