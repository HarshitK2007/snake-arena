import type { FoodKind, GameConfig } from '../config';
import { foodRadius } from '../config';
import { SpatialHash } from '../core/SpatialHash';
import type { Rng } from '../core/rng';
import type { Arena } from './Arena';

export interface Food {
  id: number;
  x: number;
  y: number;
  kind: FoodKind;
  growth: number;
  radius: number;
  color: number;
  active: boolean;
  /** Phase offset for a subtle render pulse. */
  phase: number;
  /** Small scatter offset animation (px) from spawn; purely visual. */
  scatterX: number;
  scatterY: number;
  /** Internal query de-duplication stamp. */
  queryStamp: number;
}

export interface FoodSpawnCheck {
  /** Returns true when (x, y) is clear of snake bodies. */
  (x: number, y: number, radius: number): boolean;
}

const FOOD_CELL_SIZE = 100;

const NORMAL_COLORS = [0xf87171, 0xfbbf24, 0x4ade80, 0x38bdf8, 0xc084fc, 0xf472b6, 0xfde047, 0x5eead4];
const LARGE_COLORS = [0xfde047, 0xfacc15, 0xfef08a];

/**
 * Owns every food item. Items are pooled and indexed in a spatial hash so
 * nearby queries and collection checks stay cheap as food drops accumulate.
 */
export class FoodManager {
  readonly hash = new SpatialHash<Food>(FOOD_CELL_SIZE);
  data: Food[] = [];
  private pool: Food[] = [];
  private nextId = 1;
  private refillAccum = 0;
  private queryStamp = 1;
  private scatterSpawned = 0;
  /** Area scale (1 = 3000 x 3000). Food target and cap follow the arena size. */
  private areaScale = 1;
  /** Optional hooks used by the multiplayer host to forward food changes. */
  onSpawn?: (food: Food) => void;
  onRemove?: (food: Food) => void;

  constructor(
    private readonly config: GameConfig,
    private readonly arena: Arena,
    private rng: Rng,
  ) {}

  /** Re-seed the generator (called at the start of every match). */
  setRng(rng: Rng): void {
    this.rng = rng;
  }

  get count(): number {
    return this.data.length;
  }

  /** Scale food population with the arena area (used by multiplayer rooms). */
  setAreaScale(scale: number): void {
    this.areaScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private get targetPopulation(): number {
    const cfg = this.config.food;
    return Math.max(1, Math.min(Math.round(cfg.targetPopulation * this.areaScale), this.hardCap));
  }

  private get hardCap(): number {
    return Math.max(1, Math.round(this.config.food.hardMaxFood * Math.max(1, this.areaScale)));
  }

  /** Spawn one food item. Returns null if the arena food hard cap is reached. */
  spawn(kind: FoodKind, x: number, y: number, growth?: number, color?: number): Food | null {
    const cfg = this.config.food;
    if (this.data.length >= this.hardCap) return null;
    const radius = foodRadius(this.config, kind);
    const mx = this.arena.clampX(x, radius + 1);
    const my = this.arena.clampY(y, radius + 1);

    let food = this.pool.pop();
    if (!food) {
      food = {
        id: 0, x: 0, y: 0, kind: 'normal', growth: 1, radius: 5, color: 0xffffff,
        active: false, phase: 0, scatterX: 0, scatterY: 0, queryStamp: 0,
      };
    }
    food.id = this.nextId++;
    food.x = mx;
    food.y = my;
    food.kind = kind;
    food.growth = growth ?? (kind === 'large' ? cfg.largeGrowth : kind === 'normal' ? cfg.normalGrowth : 1);
    food.radius = radius;
    food.color =
      color ??
      (kind === 'large'
        ? LARGE_COLORS[this.rng.int(0, LARGE_COLORS.length)]
        : NORMAL_COLORS[this.rng.int(0, NORMAL_COLORS.length)]);
    food.active = true;
    food.phase = this.rng.next() * Math.PI * 2;
    food.scatterX = kind === 'normal' || kind === 'large' ? 0 : 0;
    food.scatterY = 0;
    food.queryStamp = 0;
    this.data.push(food);
    this.hash.insert(food, radius);
    this.onSpawn?.(food);
    return food;
  }

  /** Remove a food item (collected or expired). Returns it to the pool. */
  remove(food: Food): void {
    if (!food.active) return;
    this.onRemove?.(food);
    food.active = false;
    this.hash.remove(food, food.radius);
    const idx = this.data.indexOf(food);
    if (idx !== -1) {
      const last = this.data.length - 1;
      this.data[idx] = this.data[last];
      this.data.pop();
    }
    if (this.pool.length < this.hardCap) this.pool.push(food);
  }

  /** Remove every item and return them to the pool (new match). */
  clear(): void {
    for (const food of this.data) {
      food.active = false;
      if (this.pool.length < this.hardCap) this.pool.push(food);
    }
    this.data.length = 0;
    this.hash.clear();
    this.refillAccum = 0;
  }

  /** Query active food near a point. Result may contain no duplicates. */
  queryNear(x: number, y: number, radius: number, out: Food[]): Food[] {
    const stamp = ++this.queryStamp;
    out.length = 0;
    const raw: Food[] = [];
    this.hash.query(x, y, radius, raw);
    for (let i = 0; i < raw.length; i++) {
      const f = raw[i];
      if (!f.active || f.queryStamp === stamp) continue;
      f.queryStamp = stamp;
      out.push(f);
    }
    return out;
  }

  /** Query food inside a rectangle (used by rendering culling). */
  queryRect(minX: number, minY: number, maxX: number, maxY: number, out: Food[]): Food[] {
    const raw: Food[] = [];
    this.hash.queryRect(minX, minY, maxX, maxY, raw);
    const stamp = ++this.queryStamp;
    out.length = 0;
    for (let i = 0; i < raw.length; i++) {
      const f = raw[i];
      if (!f.active || f.queryStamp === stamp) continue;
      f.queryStamp = stamp;
      out.push(f);
    }
    return out;
  }

  /** Fill the arena up to the target population, respecting the spawn rate. */
  refill(dt: number, isFree: FoodSpawnCheck): void {
    const cfg = this.config.food;
    const target = this.targetPopulation;
    if (this.data.length >= target) {
      this.refillAccum = 0;
      return;
    }
    this.refillAccum += cfg.respawnPerSecond * dt;
    let budget = Math.min(40, Math.floor(this.refillAccum));
    if (budget <= 0) return;
    while (budget-- > 0 && this.data.length < target) {
      if (!this.spawnRandomNormal(isFree)) {
        this.refillAccum = Math.min(this.refillAccum, 1);
        return;
      }
      this.refillAccum -= 1;
    }
  }

  /** Fill instantly (match start). */
  fillInitial(isFree: FoodSpawnCheck): void {
    const target = this.targetPopulation;
    let guard = target * 4;
    while (this.data.length < target && guard-- > 0) {
      this.spawnRandomNormal(isFree, true);
    }
  }

  private spawnRandomNormal(isFree: FoodSpawnCheck, allowRetry = false): boolean {
    const cfg = this.config.food;
    const attempts = allowRetry ? 6 : 3;
    for (let i = 0; i < attempts; i++) {
      const kind: FoodKind = this.rng.next() < cfg.largeRatio ? 'large' : 'normal';
      const radius = foodRadius(this.config, kind);
      const margin = 30;
      let x = margin + this.rng.next() * (this.arena.width - margin * 2);
      let y = margin + this.rng.next() * (this.arena.height - margin * 2);
      // Occasional small cluster so the arena has natural feeding spots.
      if (this.scatterSpawned > 0) {
        x = this.arena.clampX(x, margin);
        y = this.arena.clampY(y, margin);
      }
      if (!isFree(x, y, radius)) continue;
      this.scatterSpawned = (this.scatterSpawned + 1) % 5;
      this.spawn(kind, x, y);
      return true;
    }
    return false;
  }
}
