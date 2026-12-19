import { ABILITY_ORDER, BOT_PALETTES, SNAKE_PALETTES, type DifficultyId, type GameConfig } from '../config';
import type { FoodKind } from '../config';
import { Rng } from '../core/rng';
import { Snake } from '../snake/Snake';
import { Arena } from '../world/Arena';
import { FoodManager, type Food } from '../world/FoodManager';
import type { GameSim } from '../world/GameSim';
import { PowerupManager, type Powerup } from '../world/PowerupManager';
import type { FoodShot, KotaBall, MatchResult, SimEvent, SimState } from '../world/Simulation';
import { FOOD_KIND_BY_INDEX, findPaletteById, type Snapshot, type StartInfo } from './protocol';

/**
 * Client-side mirror of a room match. It holds no authoritative physics:
 * host snapshots move ghost snakes, sync food/powerups and deliver events for
 * the local player. The local player's input is sent to the host.
 */
export class RemoteSimulation implements GameSim {
  readonly config: GameConfig;
  readonly arena: Arena;
  readonly food: FoodManager;
  gameDuration = 0;
  gameTimer = 0;
  readonly powerups: PowerupManager;
  readonly snakes: Snake[] = [];
  /** Human ghosts by human id (0..4). */
  readonly humans: Snake[] = [];
  readonly player: Snake;
  foodShots: FoodShot[] = [];
  kotaBalls: KotaBall[] = [];
  state: SimState = 'running';
  time = 0;
  difficulty: DifficultyId;
  events: SimEvent[] = [];
  readonly localIndex: number;
  /** Called by the scene when the local player's input changes. */
  onInput?: (angle: number | null, boost: boolean) => void;

  private snakeById = new Map<number, Snake>();
  private foodByHostId = new Map<number, Food>();
  private powerupByHostId = new Map<number, Powerup>();
  private lastInput: { angle: number | null; boost: boolean } | null = null;

  constructor(config: GameConfig, info: StartInfo, localIndex: number) {
    this.config = config;
    this.difficulty = info.difficulty;
    this.localIndex = localIndex;
    this.arena = new Arena(info.arenaSize, info.arenaSize);
    this.food = new FoodManager(config, this.arena, new Rng(info.seed));
    this.food.setAreaScale((info.arenaSize * info.arenaSize) / (3000 * 3000));
    this.powerups = new PowerupManager(config, this.arena, new Rng(info.seed));

    const roster = info.roster.slice().sort((a, b) => a.id - b.id);
    for (const entry of roster) {
      const palette =
        findPaletteById(entry.paletteId) ?? (entry.human ? SNAKE_PALETTES[0] : BOT_PALETTES[0]);
      const snake = new Snake(entry.id, entry.name, entry.human, palette, null, config.snake.startLength);
      snake.bindConfig(config.snake);
      snake.configureBoost(config.boost.minExcess);
      snake.makeRemote();
      snake.alive = false;
      this.snakes.push(snake);
      this.snakeById.set(entry.id, snake);
      if (entry.human) this.humans[entry.id] = snake;
    }
    this.player = this.humans[localIndex] ?? this.snakes[0];
  }

  get playerScore(): number {
    const p = this.player.stats;
    return Math.floor(
      p.growthCollected * this.config.scoring.scorePerGrowth +
        p.kills * this.config.scoring.killBonus +
        p.bonusScore,
    );
  }

  get aliveBotCount(): number {
    let n = 0;
    for (const s of this.snakes) if (!s.isPlayer && s.alive) n++;
    return n;
  }

  getPlayerResult(): MatchResult {
    const p = this.player.stats;
    return {
      score: this.playerScore,
      maxLength: Math.floor(p.maxLength),
      survivalTime: p.timeAlive,
      kills: p.kills,
      foodEaten: p.foodEaten,
      difficulty: this.difficulty,
    };
  }

  /** Send the local heading to the host when it changes. */
  setPlayerInput(angle: number | null, boost: boolean): void {
    if (this.state !== 'running' || !this.player.alive) return;
    const last = this.lastInput;
    const angleChanged = !last || (angle === null) !== (last.angle === null) || (angle !== null && last.angle !== null && Math.abs(angle - last.angle) > 0.015);
    if (last && last.boost === boost && !angleChanged) return;
    this.lastInput = { angle, boost };
    this.onInput?.(angle, boost);
  }

  update(dt: number): void {
    if (this.state !== 'running') return;
    this.time += dt;
    for (const s of this.snakes) {
      if (s.alive) s.stepRemote(dt);
    }
    // Extrapolate shots between snapshots so they glide smoothly.
    for (const shot of this.foodShots) {
      shot.px = shot.x;
      shot.py = shot.y;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;
      shot.remaining -= Math.hypot(shot.vx, shot.vy) * dt;
    }
  }

  pause(): void {
    if (this.state === 'running') this.state = 'paused';
  }

  resume(): void {
    if (this.state === 'paused') {
      this.state = 'running';
      this.lastInput = null; // resend input after a pause
    }
  }

  /** Host pause broadcast: stops or resumes the remote view. */
  setRemotePaused(on: boolean): void {
    if (on) {
      if (this.state === 'running') this.state = 'paused';
    } else if (this.state === 'paused') {
      this.state = 'running';
      this.lastInput = null;
    }
  }

  stop(): void {
    this.state = 'idle';
    for (const s of this.snakes) {
      s.kill();
      s.trail.length = 0;
    }
    this.food.clear();
    this.powerups.clear();
    this.foodShots = [];
    this.kotaBalls = [];
    this.foodByHostId.clear();
    this.powerupByHostId.clear();
    this.events.length = 0;
  }

  debugKillPlayer(): void {
    // Clients do not change the world. The host decides eliminations.
  }

  /** Astro: initial food list (chunked messages from the host). */
  applyFoods(items: number[][]): void {
    for (let i = 0; i < items.length; i++) this.addFood(items[i]);
  }

  private addFood(item: number[]): void {
    const hostId = item[0];
    if (this.foodByHostId.has(hostId)) return;
    const kind = (FOOD_KIND_BY_INDEX[item[1]] ?? 'normal') as FoodKind;
    const food = this.food.spawn(kind, item[2], item[3], item[4], item[5]);
    if (food) this.foodByHostId.set(hostId, food);
  }

  /** Apply one host snapshot and its events for the local human. */
  applySnapshot(snap: Snapshot, ev: SimEvent[] = []): void {
    if (this.state === 'idle') return;
    this.time = snap.time;

    // --- Snakes ---
    const duration = 1 / 15;
    for (let i = 0; i < snap.s.length; i++) {
      const row = snap.s[i];
      const id = row[0];
      const snake = this.snakeById.get(id);
      if (!snake) continue;
      const flags = row[5];
      const alive = (flags & 1) !== 0;
      snake.setRemoteSnapshot(row[1], row[2], row[3], row[4], alive, duration);
      snake.boosting = (flags & 2) !== 0;
      snake.shield = (flags & 4) !== 0;
      snake.shieldTimer = row[6];
      snake.invincibleTimer = row[7];
      snake.speedTimer = row[8];
      snake.doubleFoodTimer = row[9];
      snake.scoreBoostTimer = row[10];
      snake.stressTimer = row[11];
    }

    // --- Human stats (score, length record, survival time) ---
    for (let i = 0; i < snap.h.length && i < this.humans.length; i++) {
      const row = snap.h[i];
      const human = this.humans[i];
      if (!human) continue;
      human.stats.growthCollected = row[0];
      human.stats.kills = row[1];
      human.stats.bonusScore = row[2];
      human.stats.foodEaten = row[3];
      human.stats.maxLength = Math.max(row[4], human.stats.maxLength);
      human.stats.timeAlive = row[5];
    }

    // --- Food deltas ---
    if (snap.fr) {
      for (let i = 0; i < snap.fr.length; i++) {
        const id = snap.fr[i];
        const food = this.foodByHostId.get(id);
        if (food) {
          this.foodByHostId.delete(id);
          this.food.remove(food);
        }
      }
    }
    if (snap.fa) {
      for (let i = 0; i < snap.fa.length; i++) this.addFood(snap.fa[i]);
    }

    // --- Powerups (reconcile by host id; positions never change for one id) ---
    const seen = new Set<number>();
    for (let i = 0; i < snap.pw.length; i++) {
      const row = snap.pw[i];
      const id = row[0];
      seen.add(id);
      let p = this.powerupByHostId.get(id);
      if (!p) {
        p = this.powerups.spawn(ABILITY_ORDER[row[1]] ?? 'speed', row[2], row[3]);
        this.powerupByHostId.set(id, p);
      }
      p.age = row[4];
    }
    if (this.powerupByHostId.size > seen.size) {
      for (const [id, p] of [...this.powerupByHostId]) {
        if (!seen.has(id)) {
          this.powerupByHostId.delete(id);
          this.powerups.remove(p);
        }
      }
    }

    // --- Jiya's food shots ---
    this.foodShots = [];
    for (let i = 0; i < snap.fs.length; i++) {
      const row = snap.fs[i];
      this.foodShots.push({
        x: row[0],
        y: row[1],
        px: row[2],
        py: row[3],
        vx: row[4],
        vy: row[5],
        remaining: row[6],
        growth: this.config.food.normalGrowth,
        radius: row[7],
        color: row[8],
      });
    }

    // --- Suhana's kota balls ---
    this.kotaBalls = [];
    for (let i = 0; i < snap.kb.length; i++) {
      const row = snap.kb[i];
      this.kotaBalls.push({
        id: row[0],
        x: row[1],
        y: row[2],
        radius: row[3],
        remaining: row[4],
        maxLife: row[5],
        ownerId: 0,
        phase: row[6],
      });
    }

    // --- Events for the local player ---
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'spawn') continue;
      if (e.type !== 'gameover' && e.snakeId !== this.player.id) continue;
      const event: SimEvent = e.type === 'gameover' ? { type: e.type, result: (e as any).result } : { ...e, isPlayer: true };
      this.events.push(event);
      if (e.type === 'death') {
        this.state = 'over';
        this.events.push({ type: 'gameover', result: this.getPlayerResult() });
      }
    }
  }
}
