import type { AbilityKind, DifficultyId, GameConfig, Palette, PersonalityId } from '../config';
import {
  BOT_NAMES,
  BOT_PALETTES,
  DIFFICULTY,
  ENEMY_COUNT_MAX,
  PERSONALITIES,
  PERSONALITY_ORDER,
  SNAKE_PALETTES,
} from '../config';
import { AIController } from '../ai/AIController';
import type { AISensor, SensedCircle, SensedFood, SensedPowerup, SensedSnake } from '../ai/types';
import { clamp, distanceSq } from '../core/math';
import { Rng } from '../core/rng';
import { SpatialHash } from '../core/SpatialHash';
import type { Food, FoodManager } from './FoodManager';
import { FoodManager as FoodManagerClass } from './FoodManager';
import type { Powerup } from './PowerupManager';
import { PowerupManager } from './PowerupManager';
import { Arena } from './Arena';
import { Snake } from '../snake/Snake';

export type SimState = 'idle' | 'running' | 'paused' | 'over';

export type DeathCause = 'wall' | 'body' | 'self' | 'headon' | 'debug';

export interface MatchResult {
  score: number;
  maxLength: number;
  survivalTime: number;
  kills: number;
  foodEaten: number;
  difficulty: DifficultyId;
}

export type SimEvent =
  | { type: 'food'; snakeId: number; isPlayer: boolean; kind: Food['kind']; growth: number }
  | { type: 'death'; snakeId: number; isPlayer: boolean; cause: DeathCause; killerId: number | null; x: number; y: number }
  | { type: 'spawn'; snakeId: number; isPlayer: boolean; x: number; y: number }
  | { type: 'boostDrop'; snakeId: number; isPlayer: boolean }
  | { type: 'powerup'; snakeId: number; isPlayer: boolean; kind: AbilityKind; x: number; y: number }
  | { type: 'shieldBreak'; snakeId: number; isPlayer: boolean; x: number; y: number; reason?: 'hit' | 'timeout' }
  | { type: 'stress'; snakeId: number; isPlayer: boolean; x: number; y: number; length: number }
  | { type: 'kota'; snakeId: number; isPlayer: boolean; x: number; y: number; score: number; multiplier: number; duration: number }
  | { type: 'gameover'; result: MatchResult };

export interface MatchOptions {
  difficulty: DifficultyId;
  seed: number;
  playerPalette?: Palette;
  /** Number of enemies for this match (defaults to config.bots.count). */
  botCount?: number;
  /** Game duration in seconds. */
  duration?: number;
}

export interface BotSlot {
  index: number;
  snake: Snake;
  controller: AIController;
  personality: PersonalityId;
  respawnTimer: number;
  respawnCount: number;
}

/** Suhana's special "kota" ball: a timed bonus food only she can eat. */
export interface KotaBall {
  id: number;
  x: number;
  y: number;
  radius: number;
  /** Seconds left before the ball disappears. */
  remaining: number;
  /** Lifetime at spawn (for blink / timer drawing). */
  maxLife: number;
  /** Id of the Suhana snake that spawned it. */
  ownerId: number;
  /** Render pulse phase. */
  phase: number;
}

interface BodyCircle {
  x: number;
  y: number;
  r: number;
  snakeId: number;
  distFromHead: number;
}

interface PendingDeath {
  snake: Snake;
  cause: DeathCause;
  killer: Snake | null;
}

/** Food launched ahead by Jiya. It passes through snakes (no damage) and lands as normal food. */
export interface FoodShot {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  remaining: number;
  growth: number;
  radius: number;
  color: number;
}

const BODY_CELL_SIZE = 64;
const BODY_CIRCLE_SPACING = 10;
const TAIL_RADIUS_MAX = 16;

export class Simulation implements AISensor {
  readonly arena: Arena;
  readonly config: GameConfig;
  readonly food: FoodManager;
  readonly powerups: PowerupManager;
  readonly bodyHash = new SpatialHash<BodyCircle>(BODY_CELL_SIZE);
  readonly snakes: Snake[] = [];
  readonly player: Snake;
  /** All human snakes in the match (index = human id). Single player has one. */
  humans: Snake[] = [];
  humanCount = 1;
  slots: BotSlot[] = [];
  /** Food shots in flight (Jiya). */
  foodShots: FoodShot[] = [];
  private foodShotTimers = new Map<number, number>();
  /** Suhana's special kota balls. */
  kotaBalls: KotaBall[] = [];
  private kotaTimers = new Map<number, number>();
  private shrinkTimers = new Map<number, number>();
  private kotaBallSeq = 1;
  /** Optional listener for every event (used by the multiplayer host). */
  onEvent?: (ev: SimEvent) => void;

  state: SimState = 'idle';
  difficulty: DifficultyId = 'normal';
  rng: Rng;
  time = 0;
  stepCount = 0;
  events: SimEvent[] = [];
  gameDuration = 0;
  gameTimer = 0;

  private snakeMap = new Map<number, Snake>();
  private slotById = new Map<number, BotSlot>();
  private circlePool: BodyCircle[] = [];
  private circlePoolIdx = 0;
  private deaths: PendingDeath[] = [];
  private deadIds = new Set<number>();

  // Sensor scratch buffers
  private sensedSnakes: SensedSnake[] = [];
  private sensedCircles: SensedCircle[] = [];
  private sensedFoods: SensedFood[] = [];
  private circleQueryRaw: BodyCircle[] = [];
  private foodScratch: Food[] = [];
  private powerupScratch: Powerup[] = [];
  private powerupQueryRaw: Powerup[] = [];
  private sensedPowerups: SensedPowerup[] = [];
  private tmpPoint = { x: 0, y: 0 };
  private matchSeed = 1;

  constructor(config: GameConfig, seed = 1) {
    this.config = config;
    this.arena = new Arena(config.world.width, config.world.height);
    this.rng = new Rng(seed);
    this.matchSeed = seed;
    this.food = new FoodManagerClass(config, this.arena, this.rng);
    this.powerups = new PowerupManager(config, this.arena, this.rng);
    const playerPalette = SNAKE_PALETTES[0];
    this.player = new Snake(0, 'You', true, playerPalette, null, config.snake.startLength);
    this.player.bindConfig(config.snake);
    this.snakes.push(this.player);
    this.snakeMap.set(0, this.player);
    this.humans = [this.player];
  }

  /** Push an event and notify the optional listener (multiplayer host). */
  private emit(ev: SimEvent): void {
    this.events.push(ev);
    this.onEvent?.(ev);
  }

  /** AISensor implementation (local perception only). */
  get worldWidth(): number {
    return this.arena.width;
  }

  get worldHeight(): number {
    return this.arena.height;
  }

  // ---------------------------------------------------------------------------
  // Match lifecycle
  // ---------------------------------------------------------------------------

  startMatch(options: MatchOptions): void {
    const cfg = this.config;
    this.difficulty = options.difficulty;
    this.matchSeed = options.seed >>> 0;
    this.rng = new Rng(this.matchSeed);
    this.food.setRng(this.rng);
    this.powerups.setRng(this.rng);
    this.time = 0;
    this.stepCount = 0;
    this.events.length = 0;
    this.state = 'running';
    this.gameDuration = options.duration ?? 0;
    this.gameTimer = 0;
    this.humanCount = 0;

    // Reset food, pickups, grids and snakes.
    this.food.clear();
    this.powerups.clear();
    this.foodShots.length = 0;
    this.foodShotTimers.clear();
    this.kotaBalls.length = 0;
    this.kotaTimers.clear();
    this.shrinkTimers.clear();
    this.kotaBallSeq = 1;
    this.bodyHash.clear();
    this.circlePoolIdx = 0;

    // Remove all previous snakes; they are rebuilt below.
    this.snakes.length = 0;
    this.snakeMap.clear();
    this.slots = [];
    this.slotById.clear();

    // --- Humans (single player: just the local player) ---
    const humanSpecs: { id: number; name: string; palette: Palette }[] =
      [{ id: 0, name: 'You', palette: options.playerPalette ?? this.player.palette }];
    const humanSnakes: Snake[] = [];
    for (let i = 0; i < humanSpecs.length; i++) {
      const spec = humanSpecs[i];
      let snake: Snake;
      if (i === 0) {
        snake = this.player;
        snake.name = spec.name;
        snake.palette = spec.palette;
      } else {
        snake = new Snake(spec.id, spec.name, true, spec.palette, null, cfg.snake.startLength);
      }
      snake.bindConfig(cfg.snake);
      humanSnakes.push(snake);
      this.snakes.push(snake);
      this.snakeMap.set(snake.id, snake);
    }
    this.humans = humanSnakes;
    this.humanCount = humanSnakes.length;

    // --- Build bot roster with randomized personalities and palettes ---
    const requested = options.botCount ?? cfg.bots.count;
    const count = Math.max(0, Math.min(ENEMY_COUNT_MAX, Math.floor(requested)));

    const personalities: PersonalityId[] = [];
    for (let i = 0; i < count; i++) personalities.push(PERSONALITY_ORDER[i % PERSONALITY_ORDER.length]);
    this.rng.shuffle(personalities);
    const palettes = this.rng.shuffle(BOT_PALETTES.slice());
    const names = this.rng.shuffle(BOT_NAMES.slice());

    for (let i = 0; i < count; i++) {
      const id = this.humanCount + i;
      const personality = personalities[i];
      const palette = palettes[i % palettes.length];
      const name = names[i % names.length];
      const snake = new Snake(id, name, false, palette, personality, cfg.snake.startLength);
      snake.bindConfig(cfg.snake);
      const controller = new AIController(
        PERSONALITIES[personality],
        DIFFICULTY[options.difficulty],
        (this.matchSeed ^ Math.imul(id + 1, 0x9e3779b1)) >>> 0,
        cfg,
      );
      const slot: BotSlot = { index: i, snake, controller, personality, respawnTimer: 0, respawnCount: 0 };
      this.slots.push(slot);
      this.slotById.set(id, slot);
      this.snakes.push(snake);
      this.snakeMap.set(id, snake);
    }

        // --- Secretly give 2x growth power to a random 2-4 bots for the whole match ---
    // At most 4 snakes may hold this power at any time. Use a separate RNG so
    // match simulation randomness stays the same.
    const powerRng = new Rng((this.matchSeed ^ 0x53c0ffee) >>> 0);
    const powerCount = Math.min(4, Math.min(count, 2 + Math.floor(powerRng.next() * 3)));
    const powerIndices = powerRng.shuffle(Array.from({ length: count }, (_, i) => i));
    for (let i = 0; i < powerCount; i++) {
      const slot = this.slots[powerIndices[i]];
      if (slot) slot.snake.secretPower = true;
    }

    // --- Spawn the humans ---
    for (const human of humanSnakes) {
      const spawn = this.findSpawnPoint({
        minDistFromPlayer: 0,
        minDistFromSnake: 200,
        wallMargin: 320,
        clearance: 120,
      }) ?? { x: this.arena.width / 2, y: this.arena.height / 2 };
      const angle = Math.atan2(this.arena.height / 2 - spawn.y, this.arena.width / 2 - spawn.x) + this.rng.signed() * 0.8;
      human.spawn(spawn.x, spawn.y, angle, cfg.snake.startLength, cfg);
      this.emit({ type: 'spawn', snakeId: human.id, isPlayer: true, x: human.x, y: human.y });
    }

    // --- Spawn the bots ---
    for (const slot of this.slots) {
      slot.respawnTimer = this.rng.range(0, 0.4);
      slot.respawnCount = 0;
      this.trySpawnBot(slot, true);
    }

    // Build the body grid, then fill food around the snakes.
    this.rebuildBodyGrid();
    this.food.fillInitial((x, y, r) => this.isSpawnFreeOfBodies(x, y, r));
    this.powerups.fillInitial((x, y, r) => this.isSpawnFreeOfBodies(x, y, r));
  }

  /** End the current match and return to idle state. */
  stop(): void {
    this.state = 'idle';
    for (const s of this.snakes) {
      s.kill();
      s.trail.length = 0;
    }
    this.bodyHash.clear();
    this.food.clear();
    this.powerups.clear();
    this.foodShots.length = 0;
    this.foodShotTimers.clear();
    this.kotaBalls.length = 0;
    this.kotaTimers.clear();
    this.shrinkTimers.clear();
    this.events.length = 0;
  }

  pause(): void {
    if (this.state === 'running') {
      this.state = 'paused';
      for (const s of this.snakes) {
        s.inputBoost = false;
        if (s.alive) s.boosting = false;
      }
      for (const slot of this.slots) slot.snake.inputBoost = false;
    }
  }

  resume(): void {
    if (this.state === 'paused') this.state = 'running';
  }

  /** Player input (set by InputManager each frame). */
  setPlayerInput(angle: number | null, boost: boolean): void {
    this.setHumanInput(0, angle, boost);
  }

  /** Input for one human player (multiplayer host: index = human id). */
  setHumanInput(index: number, angle: number | null, boost: boolean): void {
    const snake = this.humans[index];
    if (!snake || !snake.alive) return;
    snake.inputAngle = angle;
    snake.inputBoost = boost;
  }

  // ---------------------------------------------------------------------------
  // Fixed step update
  // ---------------------------------------------------------------------------

  /** Advance the simulation by one fixed step (dt seconds). */
  update(dt: number): void {
    // Events describe only the most recent step. When the match is not running
    // (paused / over / idle) pending events are kept for the caller to consume.
    if (this.state !== 'running') return;
    this.events.length = 0;
    const cfg = this.config;
    this.time += dt;
    this.stepCount++;
    // Game timer for time-based matches.
          if (this.gameDuration > 0) {
        this.gameTimer += dt;
        if (this.gameTimer >= this.gameDuration) {
          this.state = 'over';
          this.emit({
            type: 'gameover',
            result: {
              score: 0,
              maxLength: 0,
              survivalTime: this.gameTimer,
              kills: 0,
              foodEaten: 0,
              difficulty: this.difficulty,
            },
          });
        }
      }

    // 1. Think + move every living snake.
    // Respawn dead humans after 5 seconds with 0 score.
    for (const s of this.snakes) {
      if (s.alive) continue;
      if (s.isPlayer && s.respawnTimer <= 0) {
        const spawn = this.findSpawnPoint({
          minDistFromPlayer: 0,
          minDistFromSnake: 200,
          wallMargin: 320,
          clearance: 120,
        }) ?? { x: this.arena.width / 2, y: this.arena.height / 2 };
        const angle = Math.atan2(this.arena.height / 2 - spawn.y, this.arena.width / 2 - spawn.x) + this.rng.signed() * 0.8;
        s.spawn(spawn.x, spawn.y, angle, cfg.snake.startLength, cfg);
        s.stats.kills = 0;
        s.stats.foodEaten = 0;
        s.stats.growthCollected = 0;
        s.stats.bonusScore = 0;
        s.stats.boostsStarted = 0;
        s.stats.boostTime = 0;
        s.stats.timeAlive = 0;
        s.stats.distance = 0;
        s.stats.maxLength = cfg.snake.startLength;
        s.pendingGrowth = 0;
        s.respawnTimer = 0;
        this.emit({ type: 'spawn', snakeId: s.id, isPlayer: true, x: s.x, y: s.y });
      }
    }
    for (const s of this.snakes) {
      if (!s.alive) continue;
      let wantBoost = s.inputBoost;
      const slot = this.slotById.get(s.id);
      if (slot) {
        // Bots think here; human headings stay as set by input.
        const decision = slot.controller.update(dt, s, this);
        s.inputAngle = decision.desiredAngle;
        wantBoost = decision.wantBoost;
      }
      s.tickAbilities(dt);
      // Shield bursts when its timer runs out.
      if (s.shield && s.shieldTimer <= 0) {
        s.shield = false;
        this.emit({ type: 'shieldBreak', snakeId: s.id, isPlayer: s.isPlayer, x: s.x, y: s.y, reason: 'timeout' });
      }
      const before = this.tailDropPoint(s);
      const result = s.advance(dt, cfg, wantBoost);
      if (result.boostDropped > 0) {
        this.spawnBoostDrops(s, result.boostDropped, before);
      }
      // Invincible and god snakes slide along the arena wall instead of dying on it.
      if (s.isGod || s.invincibleTimer > 0) {
        const r = s.collisionRadius;
        s.x = clamp(s.x, r + 0.5, this.arena.width - r - 0.5);
        s.y = clamp(s.y, r + 0.5, this.arena.height - r - 0.5);
      }
    }

    // 2. Food and ability pickup collection.
    this.collectFood();
    this.collectPowerups();

    // 2b. Suhana's powers: length shrink + stress, kota balls.
    this.updateSuhana(dt);

    // 3. Refresh the collision grid with post-move positions.
    this.rebuildBodyGrid();

    // 4. Collisions and eliminations.
    this.resolveCollisions();

    // 5. Bot respawn timers.
    this.updateRespawns(dt);

    // 6. Jiya's food shots travel ahead, pass through snakes and land as food.
    this.updateFoodShots(dt);

    // 7. Maintain food population and ability pickups.
    this.food.refill(dt, (x, y, r) => this.isSpawnFreeOfBodies(x, y, r));
    this.powerups.update(dt, (x, y, r) => this.isSpawnFreeOfBodies(x, y, r));
  }

  /** Fire a food shot ahead of every living snake with the foodShot trait. */
  private updateFoodShots(dt: number): void {
    const cfg = this.config;
    for (const s of this.snakes) {
      if (!s.alive || !s.palette.foodShot) continue;
      let timer = this.foodShotTimers.get(s.id);
      if (timer === undefined) timer = 0.7;
      timer -= dt;
      if (timer <= 0) {
        timer = cfg.snake.foodShotInterval;
        const cos = Math.cos(s.angle);
        const sin = Math.sin(s.angle);
        const offset = s.collisionRadius + 14;
        const speed = cfg.snake.foodShotSpeed;
        this.foodShots.push({
          x: s.x + cos * offset,
          y: s.y + sin * offset,
          px: s.x + cos * offset,
          py: s.y + sin * offset,
          vx: cos * speed,
          vy: sin * speed,
          remaining: cfg.snake.foodShotRange,
          growth: cfg.food.normalGrowth,
          radius: cfg.food.radiusDrop + 0.5,
          color: s.palette.gradient ? s.palette.gradient[0] : s.palette.head,
        });
      }
      this.foodShotTimers.set(s.id, timer);
    }

    const W = this.arena.width;
    const H = this.arena.height;
    for (let i = this.foodShots.length - 1; i >= 0; i--) {
      const shot = this.foodShots[i];
      const stepLen = Math.hypot(shot.vx, shot.vy) * dt;
      shot.px = shot.x;
      shot.py = shot.y;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.remaining -= stepLen;
      const out = shot.x < 0 || shot.y < 0 || shot.x > W || shot.y > H;
      if (shot.remaining <= 0 || out) {
        // Land as normal food. It does no damage to anything on the way.
        this.food.spawn('normal', shot.x, shot.y, shot.growth);
        this.foodShots.splice(i, 1);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Food helpers
  // ---------------------------------------------------------------------------

  private tailDropPoint(snake: Snake): { x: number; y: number } {
    const p = snake.getPointAt(Math.min(snake.length, snake.availableTrailLength), this.tmpPoint);
    return { x: p.x, y: p.y };
  }

  private spawnBoostDrops(snake: Snake, count: number, tail: { x: number; y: number }): void {
    for (let i = 0; i < count; i++) {
      const jitter = this.rng.signed() * 7;
      const dx = tail.x + jitter;
      const dy = tail.y + this.rng.signed() * 7;
      const food = this.food.spawn('drop', dx, dy, this.config.boost.dropGrowth, snake.palette.body);
      if (food) {
        this.emit({ type: 'boostDrop', snakeId: snake.id, isPlayer: snake.isPlayer });
      }
    }
  }

  /** Release food along a snake's body when it is eliminated. */
  private releaseDeathFood(snake: Snake): void {
    const cfg = this.config.food;
    const length = snake.length;
    const total = Math.min(length * cfg.deathDropLengthScale, cfg.deathDropMaxCount * cfg.deathDropMaxGrowthPerDrop);
    const count = Math.round(clamp(total / 2.6, cfg.deathDropMinCount, cfg.deathDropMaxCount));
    if (count <= 0) return;
    const perDrop = Math.min(total / count, cfg.deathDropMaxGrowthPerDrop);
    const spacing = Math.max(2, length / count);
    const p = { x: 0, y: 0 };
    for (let i = 0; i < count; i++) {
      const d = Math.min(i * spacing + spacing * 0.5, snake.availableTrailLength);
      snake.getPointAt(d, p);
      this.food.spawn('death', p.x + this.rng.signed() * 5, p.y + this.rng.signed() * 5, perDrop, snake.palette.body);
    }
  }

  private collectFood(): void {
    const cfg = this.config;
    const maxFoodRadius = cfg.food.radiusLarge;
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const reach = s.collisionRadius + cfg.food.pickupPadding + maxFoodRadius;
      const foods = this.food.queryNear(s.x, s.y, reach, this.foodScratch);
      for (let i = 0; i < foods.length; i++) {
        const f = foods[i];
        if (!f.active) continue;
        const sum = s.collisionRadius + f.radius + cfg.food.pickupPadding;
        if (distanceSq(s.x, s.y, f.x, f.y) <= sum * sum) {
          this.food.remove(f);
          // Dhruv's food only works some of the time. Failed food gives nothing.
          const chance = s.palette.foodChance;
          if (chance !== undefined && this.rng.next() >= chance) continue;
          // Double food ability, the god snake, Harshit (2x) and secret power (2x) double the growth.
          const baseMult = Math.max(s.palette.foodMultiplier ?? 1, s.isGod ? cfg.abilities.doubleFoodMultiplier : 1, s.secretPower ? 2 : 1);
          const mult = s.hasDoubleFood
            ? Math.max(baseMult, cfg.abilities.doubleFoodMultiplier)
            : baseMult;
          const growth = f.growth * mult;
          s.stats.foodEaten++;
          s.stats.growthCollected += growth;
          // Suhana's 3x score boost adds the extra 2x while it lasts.
          if (s.scoreBoostTimer > 0) {
            s.stats.bonusScore += growth * cfg.scoring.scorePerGrowth * (cfg.snake.kotaBallScoreMultiplier - 1);
          }
          s.addGrowth(growth * cfg.snake.growthEfficiency);
          this.emit({ type: 'food', snakeId: s.id, isPlayer: s.isPlayer, kind: f.kind, growth });
        }
      }
    }
  }

  /** Collect ability pickups with any snake head (player and bots alike). */
  private collectPowerups(): void {
    const cfg = this.config;
    const ab = cfg.abilities;
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const reach = s.collisionRadius + ab.pickupPadding + ab.pickupRadius;
      const pickups = this.powerups.queryNear(s.x, s.y, reach, this.powerupScratch);
      for (let i = 0; i < pickups.length; i++) {
        const p = pickups[i];
        if (!p.active) continue;
        const sum = s.collisionRadius + p.radius + ab.pickupPadding;
        if (distanceSq(s.x, s.y, p.x, p.y) <= sum * sum) {
          this.powerups.remove(p);
          s.grantAbility(p.kind, cfg);
          this.emit({ type: 'powerup', snakeId: s.id, isPlayer: s.isPlayer, kind: p.kind, x: p.x, y: p.y });
        }
      }
    }
  }

  /**
   * Suhana's powers:
   * - every 5 s she loses 10% of her current length (not below minLength) and
   *   a stress animation starts on her;
   * - she spawns special "kota" balls around her that disappear after a while;
   * - eating a kota ball gives +50 points and 4x score for 5 seconds.
   */
  private updateSuhana(dt: number): void {
    const cfg = this.config;
    const sc = cfg.snake;
    for (let i = this.kotaBalls.length - 1; i >= 0; i--) {
      const b = this.kotaBalls[i];
      b.remaining -= dt;
      if (b.remaining <= 0) this.kotaBalls.splice(i, 1);
    }

    for (const s of this.snakes) {
      if (!s.alive) continue;
      if (s.palette.shrink) {
        let timer = this.shrinkTimers.get(s.id);
        if (timer === undefined) timer = sc.suhanaShrinkInterval;
        timer -= dt;
        if (timer <= 0) {
          timer = sc.suhanaShrinkInterval;
          const before = s.length;
          const next = Math.max(sc.minLength, s.length * (1 - sc.suhanaShrinkFraction));
          s.length = next;
          s.pendingGrowth *= 1 - sc.suhanaShrinkFraction;
          s.stressTimer = sc.suhanaStressDuration;
          if (next < before) {
            this.emit({ type: 'stress', snakeId: s.id, isPlayer: s.isPlayer, x: s.x, y: s.y, length: Math.floor(next) });
          }
        }
        this.shrinkTimers.set(s.id, timer);
      }
      if (s.palette.kotaBalls) {
        let owned = 0;
        for (const b of this.kotaBalls) if (b.ownerId === s.id) owned++;
        let timer = this.kotaTimers.get(s.id);
        if (timer === undefined) timer = 0.8;
        timer -= dt;
        if (timer <= 0) {
          timer = sc.kotaBallInterval;
          if (owned < sc.kotaBallMax) this.spawnKotaBall(s);
        }
        this.kotaTimers.set(s.id, timer);
      }
    }

    // Only Suhana snakes can eat kota balls.
    for (const s of this.snakes) {
      if (!s.alive || !s.palette.kotaBalls) continue;
      for (let i = this.kotaBalls.length - 1; i >= 0; i--) {
        const b = this.kotaBalls[i];
        const sum = s.collisionRadius + b.radius + cfg.food.pickupPadding;
        if (distanceSq(s.x, s.y, b.x, b.y) > sum * sum) continue;
        this.kotaBalls.splice(i, 1);
        s.stats.bonusScore += sc.kotaBallScore;
        s.scoreBoostTimer = Math.max(s.scoreBoostTimer, sc.kotaBallScoreDuration);
        this.emit({
          type: 'kota',
          snakeId: s.id,
          isPlayer: s.isPlayer,
          x: b.x,
          y: b.y,
          score: sc.kotaBallScore,
          multiplier: sc.kotaBallScoreMultiplier,
          duration: sc.kotaBallScoreDuration,
        });
      }
    }
  }

  /** Spawn one kota ball near a Suhana snake at a spot clear of bodies. */
  private spawnKotaBall(owner: Snake): void {
    const sc = this.config.snake;
    const radius = sc.kotaBallRadius;
    const margin = radius + 20;
    for (let attempt = 0; attempt < 20; attempt++) {
      const angle = this.rng.next() * Math.PI * 2;
      const dist = sc.kotaBallSpawnMinDist + this.rng.next() * (sc.kotaBallSpawnMaxDist - sc.kotaBallSpawnMinDist);
      const x = this.arena.clampX(owner.x + Math.cos(angle) * dist, margin);
      const y = this.arena.clampY(owner.y + Math.sin(angle) * dist, margin);
      if (!this.isSpawnFreeOfBodies(x, y, radius + 14)) continue;
      let tooClose = false;
      for (const other of this.kotaBalls) {
        if (distanceSq(x, y, other.x, other.y) < 90 * 90) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      this.kotaBalls.push({
        id: this.kotaBallSeq++,
        x,
        y,
        radius,
        remaining: sc.kotaBallLifetime,
        maxLife: sc.kotaBallLifetime,
        ownerId: owner.id,
        phase: this.rng.next() * Math.PI * 2,
      });
      return;
    }
  }

  private isSpawnFreeOfBodies(x: number, y: number, radius: number): boolean {
    const raw = this.bodyHash.query(x, y, radius + TAIL_RADIUS_MAX, this.circleQueryRaw);
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const dx = c.x - x;
      const dy = c.y - y;
      const sum = c.r + radius;
      if (dx * dx + dy * dy < sum * sum) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Spatial grid
  // ---------------------------------------------------------------------------

  private acquireCircle(): BodyCircle {
    let c = this.circlePool[this.circlePoolIdx];
    if (!c) {
      c = { x: 0, y: 0, r: 0, snakeId: 0, distFromHead: 0 };
      this.circlePool[this.circlePoolIdx] = c;
    }
    this.circlePoolIdx++;
    return c;
  }

  private rebuildBodyGrid(): void {
    this.bodyHash.clear();
    this.circlePoolIdx = 0;
    const p = { x: 0, y: 0 };
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const end = Math.min(s.length, s.availableTrailLength);
      const r = s.collisionRadius;
      let d = 3;
      for (; d <= end; d += BODY_CIRCLE_SPACING) {
        s.getPointAt(d, p);
        const c = this.acquireCircle();
        c.x = p.x;
        c.y = p.y;
        c.r = r;
        c.snakeId = s.id;
        c.distFromHead = d;
        this.bodyHash.insert(c, r);
      }
      // Tail tip sample
      s.getPointAt(end, p);
      const c = this.acquireCircle();
      c.x = p.x;
      c.y = p.y;
      c.r = r;
      c.snakeId = s.id;
      c.distFromHead = end;
      this.bodyHash.insert(c, r);
    }
  }

  // ---------------------------------------------------------------------------
  // Collisions and elimination
  // ---------------------------------------------------------------------------

  private markDeath(snake: Snake, cause: DeathCause, killer: Snake | null): void {
    if (this.deadIds.has(snake.id)) return;
    this.deadIds.add(snake.id);
    this.deaths.push({ snake, cause, killer });
  }

  /**
   * Mark a death unless an ability saves the snake.
   * - Invincible: the hit is ignored completely.
   * - Shield: absorbs one hit, breaks, and gives a short grace period to get clear.
   */
  private tryMarkDeath(snake: Snake, cause: DeathCause, killer: Snake | null): void {
    if (this.deadIds.has(snake.id)) return;
    // The god snake cannot die, no matter what hits it.
    if (snake.isGod) return;
    if (snake.isInvincible) return;
    if (snake.shield) {
      snake.shield = false;
      snake.shieldTimer = 0;
      snake.invincibleTimer = Math.max(snake.invincibleTimer, this.config.abilities.shieldBreakGrace);
      this.emit({ type: 'shieldBreak', snakeId: snake.id, isPlayer: snake.isPlayer, x: snake.x, y: snake.y, reason: 'hit' });
      return;
    }
    this.markDeath(snake, cause, killer);
  }

  private resolveCollisions(): void {
    const cfg = this.config;
    const W = this.arena.width;
    const H = this.arena.height;
    this.deaths.length = 0;
    this.deadIds.clear();

    // 1. Wall collisions.
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const r = s.collisionRadius;
      if (s.x <= r || s.y <= r || s.x >= W - r || s.y >= H - r) {
        this.tryMarkDeath(s, 'wall', null);
      }
    }

    // 2. Head-to-head collisions eliminate both snakes. This runs before the
    //    body checks so a symmetric clash always counts as a head-on and both
    //    snakes are eliminated (the first check must not take the neck hit).
    for (let i = 0; i < this.snakes.length; i++) {
      const a = this.snakes[i];
      if (!a.alive || this.deadIds.has(a.id)) continue;
      for (let j = i + 1; j < this.snakes.length; j++) {
        const b = this.snakes[j];
        if (!b.alive || this.deadIds.has(b.id)) continue;
        const sum = a.collisionRadius + b.collisionRadius;
        if (distanceSq(a.x, a.y, b.x, b.y) < sum * sum) {
          // The god snake always wins the clash; the other snake dies.
          if (a.isGod && b.isGod) continue;
          if (a.isGod) {
            this.tryMarkDeath(b, 'headon', a);
            continue;
          }
          if (b.isGod) {
            this.tryMarkDeath(a, 'headon', b);
            continue;
          }
          // A protected snake survives the clash; the other one still dies.
          const aProtected = a.isInvincible || a.shield;
          const bProtected = b.isInvincible || b.shield;
          this.tryMarkDeath(a, 'headon', bProtected ? b : null);
          this.tryMarkDeath(b, 'headon', aProtected ? a : null);
        }
      }
    }

        // 3. Head vs body (including own body beyond the safe neck distance).
    const baseSelfSafe = cfg.snake.selfCollisionSafeDistance;
    for (const s of this.snakes) {
      if (!s.alive || this.deadIds.has(s.id)) continue;
            const r = s.collisionRadius;
      const selfSafe = baseSelfSafe + (s.secretPower ? 24 : 0);
      const raw = this.bodyHash.query(s.x, s.y, r + TAIL_RADIUS_MAX + 4, this.circleQueryRaw);
      for (let i = 0; i < raw.length; i++) {
        const c = raw[i];
        const sum = r + c.r;
        if (c.snakeId === s.id) {
          // The god snake cannot die on its own body.
          if (s.isGod) continue;
          // Own body: ignore the neck region behind the head, and test only
          // against the current head position. A swept test would falsely hit
          // the snake's own trail that lies along the step just travelled.
          if (c.distFromHead <= selfSafe) continue;
          const dx = c.x - s.x;
          const dy = c.y - s.y;
          if (dx * dx + dy * dy < sum * sum) {
            this.tryMarkDeath(s, 'self', null);
            break;
          }
          continue;
        }
        // Other snakes: swept check from the previous to the current head
        // position so fast movement cannot tunnel through a thin body.
        const dSq = pointSegDistSq(c.x, c.y, s.prevX, s.prevY, s.x, s.y);
        if (dSq < sum * sum) {
          const other = this.snakeMap.get(c.snakeId) ?? null;
          if (s.isGod) {
            // The god snake cuts through: the snake it touches dies instead.
            if (other && !other.isGod) this.tryMarkDeath(other, 'body', s);
            continue;
          }
          this.tryMarkDeath(s, 'body', other);
          break;
        }
      }
    }

    // 4. Apply eliminations after all checks so every check sees the same world.
    for (const death of this.deaths) {
      this.eliminate(death.snake, death.cause, death.killer);
    }
    this.deaths.length = 0;
    this.deadIds.clear();
  }

  private eliminate(snake: Snake, cause: DeathCause, killer: Snake | null): void {
    if (!snake.alive) return;
    const x = snake.x;
    const y = snake.y;

    // Release food before the trail is cleared.
    this.releaseDeathFood(snake);
    snake.kill();
    snake.trail.length = 0;

    // Credit the killer when it was a real opponent.
    if (killer && killer.id !== snake.id && killer.alive) {
      killer.stats.kills++;
      // Suhana's 4x score boost also multiplies elimination bonus points.
      if (killer.scoreBoostTimer > 0) {
        killer.stats.bonusScore += this.config.scoring.killBonus * (this.config.snake.kotaBallScoreMultiplier - 1);
      }
      const killerSlot = this.slotById.get(killer.id);
      killerSlot?.controller.notifyKill();
    }

    this.emit({
      type: 'death',
      snakeId: snake.id,
      isPlayer: snake.isPlayer,
      cause,
      killerId: killer && killer.id !== snake.id ? killer.id : null,
      x,
      y,
    });

    if (snake.isPlayer) {
      // In a time-based game, the player respawns after 5 seconds.
      if (this.gameDuration > 0) {
        // Don't end the game; respawn will happen automatically.
      } else {
        // Single player: the match ends at once.
        const otherHumanAlive = this.humans.some((h) => h !== snake && h.alive && !h.isGod);
        if (this.humanCount <= 1 || !otherHumanAlive) {
          this.state = 'over';
          this.emit({ type: 'gameover', result: this.getPlayerResult() });
        }
      }
    } else {
      const slot = this.slotById.get(snake.id);
      if (slot) {
        slot.controller.notifyDeath();
        slot.respawnTimer = this.rng.range(this.config.bots.respawnMinDelay, this.config.bots.respawnMaxDelay);
      }
    }
  }

  /** Player score from collected growth, eliminations and bonus points. */
  get playerScore(): number {
    return this.scoreOf(this.player);
  }

  /** Score for any snake. */
  scoreOf(snake: Snake): number {
    return Math.floor(
      snake.stats.growthCollected * this.config.scoring.scorePerGrowth +
        snake.stats.kills * this.config.scoring.killBonus +
        snake.stats.bonusScore,
    );
  }

  getPlayerResult(): MatchResult {
    return {
      score: this.playerScore,
      maxLength: Math.floor(this.player.stats.maxLength),
      survivalTime: this.player.stats.timeAlive,
      kills: this.player.stats.kills,
      foodEaten: this.player.stats.foodEaten,
      difficulty: this.difficulty,
    };
  }

  /** Debug / test helper: eliminate the player immediately. */
  debugKillPlayer(): void {
    if (this.player.alive) this.eliminate(this.player, 'debug', null);
  }

  /** Debug / test helper: eliminate a bot by id. */
  debugKillSnake(id: number): void {
    const s = this.snakeMap.get(id);
    if (s && s.alive) this.eliminate(s, 'debug', null);
  }

  /** Debug / test helper: give the player an ability. */
  debugGrantAbility(kind: AbilityKind): void {
    if (this.player.alive) this.player.grantAbility(kind, this.config);
  }

  // ---------------------------------------------------------------------------
  // Spawning and respawning
  // ---------------------------------------------------------------------------

  private isSpawnAreaClear(x: number, y: number, clearance: number): boolean {
    if (!this.isSpawnFreeOfBodies(x, y, clearance)) return false;
    const p = { x: 0, y: 0 };
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const end = Math.min(s.length, s.availableTrailLength);
      for (let d = 0; d <= end; d += 20) {
        s.getPointAt(d, p);
        const sum = clearance + s.collisionRadius;
        if (distanceSq(p.x, p.y, x, y) < sum * sum) return false;
      }
    }
    return true;
  }

  private findSpawnPoint(opts: {
    minDistFromPlayer: number;
    minDistFromSnake: number;
    wallMargin: number;
    clearance: number;
  }): { x: number; y: number } | null {
    const W = this.arena.width;
    const H = this.arena.height;
    const margin = opts.wallMargin;
    for (let attempt = 0; attempt < this.config.bots.spawnAttempts; attempt++) {
      const x = margin + this.rng.next() * (W - margin * 2);
      const y = margin + this.rng.next() * (H - margin * 2);
      if (!this.isSpawnAreaClear(x, y, opts.clearance)) continue;
      let ok = true;
      for (const s of this.snakes) {
        if (!s.alive) continue;
        const need = s.isPlayer ? opts.minDistFromPlayer : opts.minDistFromSnake;
        if (distanceSq(x, y, s.x, s.y) < need * need) {
          ok = false;
          break;
        }
      }
      if (ok) return { x, y };
    }
    return null;
  }

  private trySpawnBot(slot: BotSlot, initial = false): boolean {
    const cfg = this.config;
    const b = cfg.bots;
    const spawn = this.findSpawnPoint({
      minDistFromPlayer: b.spawnMinDistPlayer,
      minDistFromSnake: b.spawnMinDistSnake,
      wallMargin: b.spawnWallMargin,
      clearance: b.spawnBodyClearance,
    });
    if (!spawn) {
      slot.respawnTimer = 0.25;
      return false;
    }
    // Face roughly toward the arena center so new snakes do not start into a wall.
    const toCenter = Math.atan2(this.arena.height / 2 - spawn.y, this.arena.width / 2 - spawn.x);
    const angle = toCenter + this.rng.signed() * 0.9;
    const length = initial
      ? this.rng.range(cfg.snake.botSpawnLengthMin, cfg.snake.botSpawnLengthMax)
      : this.rng.range(cfg.snake.botSpawnLengthMin, cfg.snake.botSpawnLengthMax * 0.85);
    slot.snake.spawn(spawn.x, spawn.y, angle, length, cfg);
    slot.controller.reset((this.matchSeed ^ Math.imul(slot.index + 7, 0x85ebca6b) ^ (slot.respawnCount * 0x27d4eb2d)) >>> 0);
    slot.respawnCount++;
    this.emit({ type: 'spawn', snakeId: slot.snake.id, isPlayer: false, x: spawn.x, y: spawn.y });
    return true;
  }

  private updateRespawns(dt: number): void {
    if (this.state !== 'running') return;
    for (const slot of this.slots) {
      if (slot.snake.alive) continue;
      slot.respawnTimer -= dt;
      if (slot.respawnTimer <= 0) {
        this.trySpawnBot(slot);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // AISensor queries (local radius only)
  // ---------------------------------------------------------------------------

  querySnakes(x: number, y: number, radius: number, out: SensedSnake[]): SensedSnake[] {
    out.length = 0;
    const rSq = radius * radius;
    for (let i = 0; i < this.snakes.length; i++) {
      const s = this.snakes[i];
      if (!s.alive) continue;
      const dx = s.x - x;
      const dy = s.y - y;
      if (dx * dx + dy * dy > rSq) continue;
      let sensed = this.sensedSnakes[i];
      if (!sensed) {
        sensed = { id: 0, x: 0, y: 0, angle: 0, speed: 0, radius: 0, length: 0, boosting: false, prevX: 0, prevY: 0, isPlayer: false };
        this.sensedSnakes[i] = sensed;
      }
      sensed.id = s.id;
      sensed.x = s.x;
      sensed.y = s.y;
      sensed.prevX = s.prevX;
      sensed.prevY = s.prevY;
      sensed.angle = s.angle;
      sensed.speed = s.currentSpeed(this.config);
      sensed.radius = s.radius;
      sensed.length = s.length;
      sensed.boosting = s.boosting;
      sensed.isPlayer = s.isPlayer;
      out.push(sensed);
    }
    return out;
  }

  queryCircles(x: number, y: number, radius: number, out: SensedCircle[]): SensedCircle[] {
    out.length = 0;
    const raw = this.bodyHash.query(x, y, radius, this.circleQueryRaw);
    const rSq = radius * radius;
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const dx = c.x - x;
      const dy = c.y - y;
      if (dx * dx + dy * dy > rSq) continue;
      let sensed = this.sensedCircles[i];
      if (!sensed) {
        sensed = { x: 0, y: 0, r: 0, snakeId: 0, distFromHead: 0 };
        this.sensedCircles[i] = sensed;
      }
      sensed.x = c.x;
      sensed.y = c.y;
      sensed.r = c.r;
      sensed.snakeId = c.snakeId;
      sensed.distFromHead = c.distFromHead;
      out.push(sensed);
    }
    return out;
  }

  queryFood(x: number, y: number, radius: number, out: SensedFood[]): SensedFood[] {
    const raw = this.food.queryNear(x, y, radius, this.foodScratch);
    const rSq = radius * radius;
    out.length = 0;
    for (let i = 0; i < raw.length; i++) {
      const f = raw[i];
      const dx = f.x - x;
      const dy = f.y - y;
      if (dx * dx + dy * dy > rSq) continue;
      let sensed = this.sensedFoods[i];
      if (!sensed) {
        sensed = { id: 0, x: 0, y: 0, radius: 0, growth: 0, kind: 'normal' };
        this.sensedFoods[i] = sensed;
      }
      sensed.id = f.id;
      sensed.x = f.x;
      sensed.y = f.y;
      sensed.radius = f.radius;
      sensed.growth = f.growth;
      sensed.kind = f.kind;
      out.push(sensed);
    }
    return out;
  }

  queryPowerups(x: number, y: number, radius: number, out: SensedPowerup[]): SensedPowerup[] {
    const raw = this.powerups.queryNear(x, y, radius, this.powerupQueryRaw);
    out.length = 0;
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      let sensed = this.sensedPowerups[i];
      if (!sensed) {
        sensed = { id: 0, x: 0, y: 0, radius: 0, kind: 'speed' };
        this.sensedPowerups[i] = sensed;
      }
      sensed.id = p.id;
      sensed.x = p.x;
      sensed.y = p.y;
      sensed.radius = p.radius;
      sensed.kind = p.kind;
      out.push(sensed);
    }
    return out;
  }

  /** Count living bots (for HUD/debug). */
  get aliveBotCount(): number {
    let n = 0;
    for (const slot of this.slots) if (slot.snake.alive) n++;
    return n;
  }

  /** Count bots that hold the hidden 2x power (all, alive or dead). */
  get poweredBotCount(): number {
    let n = 0;
    for (const slot of this.slots) if (slot.snake.secretPower) n++;
    return n;
  }
  get secretPowerCount(): number { return this.poweredBotCount; }
  get powerCount(): number { return this.poweredBotCount; }
  get poweredCount(): number { return this.poweredBotCount; }
  get secretPoweredCount(): number { return this.poweredBotCount; }
  get poweredSnakes(): Snake[] { return this.slots.filter((s) => s.snake.secretPower).map((s) => s.snake); }
}

/** Local segment-distance helper (kept here to avoid importing the module namespace in hot loops). */
function pointSegDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

