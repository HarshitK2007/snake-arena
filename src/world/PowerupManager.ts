import type { AbilityKind, GameConfig } from '../config';
import { ABILITY_ORDER } from '../config';
import type { Rng } from '../core/rng';
import type { Arena } from './Arena';

export interface Powerup {
  id: number;
  kind: AbilityKind;
  x: number;
  y: number;
  radius: number;
  active: boolean;
  /** Seconds since spawn (pickups move to a new spot after `pickupLifetime`). */
  age: number;
  /** Phase offset for a subtle render pulse. */
  phase: number;
  /** Internal query de-duplication stamp. */
  queryStamp: number;
}

/** True when a pickup can be placed at (x, y) (clear of snake bodies). */
export type PowerupFreeCheck = (x: number, y: number, radius: number) => boolean;

const POWERUP_CELL_SIZE = 150;

/**
 * Owns ability pickups. Pickups are pooled, limited in number and placed
 * clear of snake bodies inside the arena.
 */
export class PowerupManager {
  data: Powerup[] = [];
  private hash = new Map<number, Powerup[]>();
  private pool: Powerup[] = [];
  private nextId = 1;
  private spawnTimer = 0;
  private queryStamp = 1;

  constructor(
    private readonly config: GameConfig,
    private readonly arena: Arena,
    private rng: Rng,
  ) {}

  setRng(rng: Rng): void {
    this.rng = rng;
  }

  get count(): number {
    return this.data.length;
  }

  /** Remove every pickup (new match / stop). */
  clear(): void {
    for (const p of this.data) {
      p.active = false;
      if (this.pool.length < 64) this.pool.push(p);
    }
    this.data.length = 0;
    this.hash.clear();
    this.spawnTimer = 0;
  }

  /** Place the initial pickups at match start. */
  fillInitial(isFree: PowerupFreeCheck): void {
    const cfg = this.config.abilities;
    const want = Math.min(cfg.initialCount, cfg.maxOnMap);
    for (let i = 0; i < want; i++) this.spawnRandom(isFree);
  }

  /**
   * Age existing pickups and place new ones on an interval while below
   * `maxOnMap`. Expired pickups move to a fresh spot (kept in the pool).
   */
  update(dt: number, isFree: PowerupFreeCheck): void {
    const cfg = this.config.abilities;
    for (let i = this.data.length - 1; i >= 0; i--) {
      const p = this.data[i];
      p.age += dt;
      if (p.age >= cfg.pickupLifetime) {
        // Relocate: remove, then try to spawn a replacement.
        this.remove(p);
        this.spawnRandom(isFree);
      }
    }
    if (this.data.length >= cfg.maxOnMap) {
      this.spawnTimer = 0;
      return;
    }
    this.spawnTimer += dt;
    if (this.spawnTimer >= cfg.respawnInterval) {
      this.spawnTimer = 0;
      this.spawnRandom(isFree);
    }
  }

  /** Spawn one pickup of a random kind at a free spot. */
  spawnRandom(isFree: PowerupFreeCheck): Powerup | null {
    const cfg = this.config.abilities;
    if (this.data.length >= cfg.maxOnMap) return null;
    const kind = this.pickKind();
    const radius = cfg.pickupRadius;
    const margin = 150;
    for (let attempt = 0; attempt < 30; attempt++) {
      const x = margin + this.rng.next() * (this.arena.width - margin * 2);
      const y = margin + this.rng.next() * (this.arena.height - margin * 2);
      if (!isFree(x, y, radius + 24)) continue;
      // Keep pickups apart from each other.
      let tooClose = false;
      for (const other of this.data) {
        const dx = other.x - x;
        const dy = other.y - y;
        if (dx * dx + dy * dy < 260 * 260) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      return this.spawn(kind, x, y);
    }
    return null;
  }

  /** Spawn a pickup of a given kind at a position (supports tests/debug). */
  spawn(kind: AbilityKind, x: number, y: number): Powerup {
    const radius = this.config.abilities.pickupRadius;
    let p = this.pool.pop();
    if (!p) {
      p = { id: 0, kind: 'speed', x: 0, y: 0, radius, active: false, age: 0, phase: 0, queryStamp: 0 };
    }
    p.id = this.nextId++;
    p.kind = kind;
    p.x = this.arena.clampX(x, radius + 2);
    p.y = this.arena.clampY(y, radius + 2);
    p.radius = radius;
    p.active = true;
    p.age = 0;
    p.phase = this.rng.next() * Math.PI * 2;
    p.queryStamp = 0;
    this.data.push(p);
    this.insertHash(p);
    return p;
  }

  remove(p: Powerup): void {
    if (!p.active) return;
    p.active = false;
    this.removeHash(p);
    const idx = this.data.indexOf(p);
    if (idx !== -1) {
      const last = this.data.length - 1;
      this.data[idx] = this.data[last];
      this.data.pop();
    }
    if (this.pool.length < 64) this.pool.push(p);
  }

  /** Query pickups within a radius (no duplicates). */
  queryNear(x: number, y: number, radius: number, out: Powerup[]): Powerup[] {
    out.length = 0;
    if (this.data.length === 0) return out;
    const stamp = ++this.queryStamp;
    const rSq = radius * radius;
    for (let i = 0; i < this.data.length; i++) {
      const p = this.data[i];
      if (!p.active || p.queryStamp === stamp) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      if (dx * dx + dy * dy > rSq) continue;
      p.queryStamp = stamp;
      out.push(p);
    }
    return out;
  }

  /** Query pickups inside a rectangle (rendering culling). */
  queryRect(minX: number, minY: number, maxX: number, maxY: number, out: Powerup[]): Powerup[] {
    out.length = 0;
    const stamp = ++this.queryStamp;
    for (let i = 0; i < this.data.length; i++) {
      const p = this.data[i];
      if (!p.active || p.queryStamp === stamp) continue;
      if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
      p.queryStamp = stamp;
      out.push(p);
    }
    return out;
  }

  private pickKind(): AbilityKind {
    const w = this.config.abilities.weights;
    let total = 0;
    for (const k of ABILITY_ORDER) total += Math.max(0, w[k]);
    if (total <= 0) return 'speed';
    let roll = this.rng.next() * total;
    for (const k of ABILITY_ORDER) {
      roll -= Math.max(0, w[k]);
      if (roll <= 0) return k;
    }
    return 'speed';
  }

  private cellKey(cx: number, cy: number): number {
    return (cx + 4096) * 8192 + (cy + 4096);
  }

  private insertHash(p: Powerup): void {
    const cx = Math.floor(p.x / POWERUP_CELL_SIZE);
    const cy = Math.floor(p.y / POWERUP_CELL_SIZE);
    const key = this.cellKey(cx, cy);
    const bucket = this.hash.get(key);
    if (bucket) bucket.push(p);
    else this.hash.set(key, [p]);
  }

  private removeHash(p: Powerup): void {
    const cx = Math.floor(p.x / POWERUP_CELL_SIZE);
    const cy = Math.floor(p.y / POWERUP_CELL_SIZE);
    const key = this.cellKey(cx, cy);
    const bucket = this.hash.get(key);
    if (!bucket) return;
    const idx = bucket.indexOf(p);
    if (idx !== -1) bucket.splice(idx, 1);
    if (bucket.length === 0) this.hash.delete(key);
  }
}
