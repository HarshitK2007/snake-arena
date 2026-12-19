import type { AbilityKind, GameConfig, Palette, PersonalityId } from '../config';
import {
  angleDifference,
  clamp,
  normalizeAngle,
  rotateToward,
} from '../core/math';

export interface TrailPoint {
  x: number;
  y: number;
}

export interface SnakeStats {
  foodEaten: number;
  growthCollected: number;
  /** Extra score: Suhana's kota balls and extra points from her 4x score boost. */
  bonusScore: number;
  kills: number;
  boostsStarted: number;
  boostTime: number;
  timeAlive: number;
  distance: number;
  maxLength: number;
}

export interface AdvanceResult {
  boostDropped: number;
  boosting: boolean;
  speed: number;
}

export function emptyStats(): SnakeStats {
  return {
    foodEaten: 0,
    growthCollected: 0,
    bonusScore: 0,
    kills: 0,
    boostsStarted: 0,
    boostTime: 0,
    timeAlive: 0,
    distance: 0,
    maxLength: 0,
  };
}

/**
 * A snake is a moving head plus a distance-sampled historical trail.
 * The body is fully derived from the trail; there are no per-segment physics
 * bodies. All movement uses the same rules for the player and for bots.
 */
export class Snake {
  readonly id: number;
  name: string;
  readonly isPlayer: boolean;
  personality: PersonalityId | null;
  palette: Palette;

  x = 0;
  y = 0;
  prevX = 0;
  prevY = 0;
  angle = 0;
  length: number;
  pendingGrowth = 0;
  alive = false;
  boosting = false;
  /** Desired heading set by input or AI. `null` keeps the current heading. */
  inputAngle: number | null = null;
  inputBoost = false;
  stats: SnakeStats = emptyStats();

  /** trail[0] is the live head; trail[1..] are path samples spaced `trailSpacing` apart. */
  trail: TrailPoint[] = [];
  /** Distance from the head to trail[1] (0..trailSpacing). */
  trailAcc = 0;
  private boostDropAccum = 0;

  // --- Abilities ---
  /** Shield: survives one touch, then breaks. */
  shield = false;
  /** Seconds left of the speed ability (free faster speed). */
  speedTimer = 0;
  /** Seconds left of the double food ability. */
  doubleFoodTimer = 0;
  /** Seconds left of invincibility (pass through snakes and walls). */
  invincibleTimer = 0;
  /** Seconds left before the shield bursts (runs out). */
  shieldTimer = 0;
  /** Seconds left before this snake respawns after death. */
  respawnTimer = 0;
  /** Seconds left of Suhana's 4x score boost from a kota ball. */
  scoreBoostTimer = 0;
  /** Seconds left of Suhana's stress animation after she loses length. */
  stressTimer = 0;
  /** Hidden 2x growth power for selected bot snakes. */
  private _secretPower = false;
  get secretPower(): boolean { return this._secretPower; }
  set secretPower(v: boolean) { this._secretPower = !!v; }
  get power2x(): boolean { return this._secretPower; }
  set power2x(v: boolean) { this._secretPower = !!v; }
  get hasPower(): boolean { return this._secretPower; }
  set hasPower(v: boolean) { this._secretPower = !!v; }
  get isPowered(): boolean { return this._secretPower; }
  set isPowered(v: boolean) { this._secretPower = !!v; }
  get doublePower(): boolean { return this._secretPower; }
  set doublePower(v: boolean) { this._secretPower = !!v; }
  get hasSecretPower(): boolean { return this._secretPower; }
  set hasSecretPower(v: boolean) { this._secretPower = !!v; }
  get has2xPower(): boolean { return this._secretPower; }
  set has2xPower(v: boolean) { this._secretPower = !!v; }
  get powerMultiplier(): number { return this._secretPower ? 2 : 1; }
  get growthMultiplier(): number { return this._secretPower ? 2 : 1; }

  // --- Remote render copy (multiplayer client side) ---
  /** True when this snake is a render-only copy driven by host snapshots. */
  remote = false;
  private rHasTarget = false;
  private rFromX = 0;
  private rFromY = 0;
  private rToX = 0;
  private rToY = 0;
  private rFromAngle = 0;
  private rToAngle = 0;
  private rFromLen = 0;
  private rToLen = 0;
  private rElapsed = 0;
  private rDuration = 1 / 15;

  constructor(
    id: number,
    name: string,
    isPlayer: boolean,
    palette: Palette,
    personality: PersonalityId | null,
    startLength: number,
  ) {
    this.id = id;
    this.name = name;
    this.isPlayer = isPlayer;
    this.palette = palette;
    this.personality = personality;
    this.length = startLength;
  }

  /** Visual body radius, grows slowly with length up to a cap. Fat snakes are wider. */
  get radius(): number {
    const { baseRadius, maxRadius, radiusPerLength, startLength, fatRadiusMultiplier } = this._cfg;
    const base = baseRadius + clamp((this.length - startLength) * radiusPerLength, 0, maxRadius - baseRadius);
    return base * (this.palette.fat ? fatRadiusMultiplier : 1);
  }

  /** Radius used for collision checks (slightly smaller than the visual body). */
  get collisionRadius(): number {
    return this.radius * this._cfg.collisionRadiusFactor;
  }

  private _cfg: GameConfig['snake'] = null as unknown as GameConfig['snake'];

  private trailSpacing = 4;

  bindConfig(cfg: GameConfig['snake']): void {
    this._cfg = cfg;
    this.trailSpacing = cfg.trailSpacing;
  }

  get hasSpeed(): boolean {
    return this.speedTimer > 0;
  }

  get hasDoubleFood(): boolean {
    return this.doubleFoodTimer > 0;
  }

  get isInvincible(): boolean {
    return this.invincibleTimer > 0;
  }

  /** God snakes never die, always get 2x food and move faster. */
  get isGod(): boolean {
    return this.palette.god === true;
  }

  /** True while Suhana's 4x score boost from a kota ball is active. */
  get hasScoreBoost(): boolean {
    return this.scoreBoostTimer > 0;
  }

  /** Apply the god/skin speed factor and the speed ability to a base speed. */
  private applySpeed(base: number, config: GameConfig): number {
    const god = this.isGod ? config.snake.godSpeedMultiplier : 1;
    const skin = this.palette.speedFactor ?? 1;
    const fast = this.speedTimer > 0 ? config.abilities.speedMultiplier : 1;
    return base * god * skin * fast;
  }

  /** Speed for the current boost state, including the speed ability. */
  currentSpeed(config: GameConfig): number {
    return this.applySpeed(this.boosting ? config.snake.boostSpeed : config.snake.normalSpeed, config);
  }

  /** Speed the snake moves at without boosting. */
  speed(config: GameConfig): number {
    return this.currentSpeed(config);
  }

  /** Give an ability to this snake. Re-collecting refreshes the timer. */
  grantAbility(kind: AbilityKind, config: GameConfig): void {
    const ab = config.abilities;
    switch (kind) {
      case 'speed':
        this.speedTimer = Math.max(this.speedTimer, ab.speedDuration);
        break;
      case 'double':
        this.doubleFoodTimer = Math.max(this.doubleFoodTimer, ab.doubleFoodDuration);
        break;
      case 'shield':
        this.shield = true;
        this.shieldTimer = Math.max(this.shieldTimer, ab.shieldDuration);
        break;
      case 'invincible':
        this.invincibleTimer = Math.max(this.invincibleTimer, ab.invincibleDuration);
        break;
    }
  }

  /** Count down ability timers by dt seconds. */
  tickAbilities(dt: number): void {
    if (this.speedTimer > 0) this.speedTimer = Math.max(0, this.speedTimer - dt);
    if (this.doubleFoodTimer > 0) this.doubleFoodTimer = Math.max(0, this.doubleFoodTimer - dt);
    if (this.invincibleTimer > 0) this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
    if (this.shield && this.shieldTimer > 0) this.shieldTimer = Math.max(0, this.shieldTimer - dt);
    if (this.scoreBoostTimer > 0) this.scoreBoostTimer = Math.max(0, this.scoreBoostTimer - dt);
    if (this.stressTimer > 0) this.stressTimer = Math.max(0, this.stressTimer - dt);
    if (!this.alive && this.respawnTimer > 0) this.respawnTimer = Math.max(0, this.respawnTimer - dt);
  }

  get canBoost(): boolean {
    return this.alive && this.length > this._cfg.minLength + this._cfgMinExcess + 0.001;
  }

  private _cfgMinExcess = 4;

  configureBoost(minExcess: number): void {
    this._cfgMinExcess = minExcess;
  }

  /** Place the snake at a spawn point with a body trail behind it. */
  spawn(x: number, y: number, angle: number, length: number, config: GameConfig): void {
    this.bindConfig(config.snake);
    this.configureBoost(config.boost.minExcess);
    this.pendingGrowth = 0;
    this.alive = true;
    this.boosting = false;
    this.inputAngle = null;
    this.inputBoost = false;
    this.stats = emptyStats();
    this.stats.maxLength = length;
    this.boostDropAccum = 0;
    this.shield = false;
    this.shieldTimer = 0;
    this.speedTimer = 0;
    this.doubleFoodTimer = 0;
    this.invincibleTimer = 0;
    this.scoreBoostTimer = 0;
    this.stressTimer = 0;
    this.rHasTarget = false;
    this.resetBody(x, y, angle, length);
  }

  /** Rebuild the trail behind the head without touching stats or abilities. */
  private resetBody(x: number, y: number, angle: number, length: number): void {
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
    this.angle = normalizeAngle(angle);
    this.length = length;
    // trail[1] sits exactly `spacing` behind the head, so the trail is
    // full-length immediately; recordTrail() keeps this invariant afterwards.
    this.trailAcc = this.trailSpacing;
    this.trail.length = 0;
    const spacing = this.trailSpacing;
    const points = Math.ceil((length + spacing * 2) / spacing) + 1;
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    this.trail.push({ x, y });
    for (let i = 1; i <= points; i++) {
      this.trail.push({ x: x - cos * i * spacing, y: y - sin * i * spacing });
    }
  }

  /** Stop the snake and free its trail (used when eliminated). */
  kill(): void {
    this.alive = false;
    this.boosting = false;
    this.inputAngle = null;
    this.inputBoost = false;
    this.shield = false;
    this.shieldTimer = 0;
    this.respawnTimer = 5; // 5 second respawn delay
    this.speedTimer = 0;
    this.doubleFoodTimer = 0;
    this.invincibleTimer = 0;
    this.scoreBoostTimer = 0;
    this.stressTimer = 0;
    this.rHasTarget = false;
  }

  /** Make this snake a network-driven render copy (multiplayer client). */
  makeRemote(): void {
    this.remote = true;
  }

  /**
   * Feed one host snapshot into a remote render copy. The body then glides
   * from the current head position to the new one during `duration` seconds.
   * Large jumps and new lives rebuild the trail at once.
   */
  setRemoteSnapshot(x: number, y: number, angle: number, length: number, alive: boolean, duration = 1 / 15): void {
    if (!alive) {
      if (this.alive) this.kill();
      this.trail.length = 0;
      this.rHasTarget = false;
      return;
    }
    const jump = Math.hypot(x - this.x, y - this.y);
    if (!this.alive || !this.rHasTarget || this.trail.length < 2 || jump > 260) {
      this.alive = true;
      this.rHasTarget = true;
      this.resetBody(x, y, angle, length);
      this.rFromX = x;
      this.rFromY = y;
      this.rFromAngle = angle;
      this.rFromLen = length;
      this.rToX = x;
      this.rToY = y;
      this.rToAngle = angle;
      this.rToLen = length;
      this.rElapsed = 0;
      this.rDuration = Math.max(0.02, duration);
      return;
    }
    this.rFromX = this.x;
    this.rFromY = this.y;
    this.rFromAngle = this.angle;
    this.rFromLen = this.length;
    this.rToX = x;
    this.rToY = y;
    this.rToAngle = angle;
    this.rToLen = length;
    this.rElapsed = 0;
    this.rDuration = Math.max(0.02, duration);
  }

  /** Advance the interpolation of a remote render copy by dt seconds. */
  stepRemote(dt: number): void {
    if (!this.remote || !this.alive || !this.rHasTarget) return;
    this.rElapsed = Math.min(this.rDuration, this.rElapsed + dt);
    const t = this.rElapsed / this.rDuration;
    const px = this.x;
    const py = this.y;
    const nx = this.rFromX + (this.rToX - this.rFromX) * t;
    const ny = this.rFromY + (this.rToY - this.rFromY) * t;
    this.length = this.rFromLen + (this.rToLen - this.rFromLen) * t;
    let delta = (this.rToAngle - this.rFromAngle) % (Math.PI * 2);
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    this.angle = normalizeAngle(this.rFromAngle + delta * t);
    this.prevX = px;
    this.prevY = py;
    this.x = nx;
    this.y = ny;
    const stepLen = Math.hypot(nx - px, ny - py);
    if (stepLen > 1e-6 && this.trail.length > 0) {
      this.recordTrail(px, py, nx, ny, stepLen, this.trailSpacing);
    }
  }

  /** Apply pending growth immediately (used by tests and simulation tooling). */
  addGrowth(amount: number): void {
    this.pendingGrowth += amount;
  }

  /** All length still owed to the snake (current + pending). */
  get desiredLength(): number {
    return this.length + this.pendingGrowth;
  }

  /** Soft cap check: above this, growth continues but is slower. */
  get isOverSoftLimit(): boolean {
    return this.length >= this._cfg.softMaxLength;
  }

  /**
   * Advance the snake by one fixed simulation step.
   * Handles turning limits, speed, boost consumption, growth and trail recording.
   */
  advance(dt: number, config: GameConfig, wantBoost: boolean): AdvanceResult {
    const cfg = config.snake;
    const boostCfg = config.boost;

    // Boost is only allowed when there is enough excess length.
    const canBoost = wantBoost && this.length > cfg.minLength + boostCfg.minExcess;
    const wasBoosting = this.boosting;
    this.boosting = canBoost;
    if (canBoost && !wasBoosting) this.stats.boostsStarted++;
    if (canBoost) this.stats.boostTime += dt;

    // Smooth turning toward the requested heading (never an instant snap).
    if (this.inputAngle !== null && Number.isFinite(this.inputAngle)) {
      const maxTurn = (cfg.maxTurnRateDeg * Math.PI) / 180 * dt;
      this.angle = rotateToward(this.angle, this.inputAngle, maxTurn);
    }

    const baseSpeed = canBoost ? cfg.boostSpeed : cfg.normalSpeed;
    const speed = this.applySpeed(baseSpeed, config);
    const stepLen = speed * dt;
    const px = this.x;
    const py = this.y;
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    const nx = px + cos * stepLen;
    const ny = py + sin * stepLen;

    this.prevX = px;
    this.prevY = py;
    this.x = nx;
    this.y = ny;

    // Boost consumes length and drops food behind the snake.
    let boostDropped = 0;
    if (canBoost) {
      this.length = Math.max(cfg.minLength, this.length - boostCfg.consumePerSec * dt);
      this.boostDropAccum += dt;
      while (this.boostDropAccum >= boostCfg.dropInterval) {
        this.boostDropAccum -= boostCfg.dropInterval;
        boostDropped++;
      }
      if (this.length <= cfg.minLength + 0.001) {
        this.boosting = false;
      }
    } else {
      this.boostDropAccum = 0;
    }

    // Progressive growth toward the desired length.
    if (this.pendingGrowth > 0) {
      // Medium curve: slightly slower above the soft limit, no hard cap.
      const rate = cfg.growthPerSecond * (this.isOverSoftLimit ? 0.6 : 1);
      const gain = Math.min(this.pendingGrowth, rate * dt);
      this.pendingGrowth -= gain;
      this.length += gain;
    }
    if (this.pendingGrowth < 0) this.pendingGrowth = 0;

    this.recordTrail(px, py, nx, ny, stepLen, cfg.trailSpacing);

    this.stats.timeAlive += dt;
    this.stats.distance += stepLen;
    if (this.length > this.stats.maxLength) this.stats.maxLength = this.length;

    return { boostDropped, boosting: this.boosting, speed };
  }

  private recordTrail(
    px: number,
    py: number,
    nx: number,
    ny: number,
    stepLen: number,
    spacing: number,
  ): void {
    if (this.trail.length === 0) {
      this.trail.push({ x: nx, y: ny });
      this.trailAcc = 0;
      return;
    }
    // Place fixed-spacing samples along the straight move from prev to new head.
    let nextAt = spacing - this.trailAcc;
    let lastPlaced = -1;
    const step = stepLen > 1e-9 ? stepLen : 1e-9;
    while (nextAt <= stepLen + 1e-9) {
      const f = clamp(nextAt / step, 0, 1);
      const rx = px + (nx - px) * f;
      const ry = py + (ny - py) * f;
      this.trail.splice(1, 0, { x: rx, y: ry });
      lastPlaced = nextAt;
      nextAt += spacing;
    }
    this.trailAcc = lastPlaced >= 0 ? stepLen - lastPlaced : this.trailAcc + stepLen;
    if (this.trailAcc >= spacing) this.trailAcc = spacing - 1e-6;

    this.trail[0].x = nx;
    this.trail[0].y = ny;

    // Prune trail points that are no longer needed for the current body length.
    const keep = Math.ceil((this.length + spacing * 2 + 8) / spacing) + 3;
    if (this.trail.length > keep) this.trail.length = keep;
  }

  /**
   * Point on the body path at `dist` units from the head (0 = head).
   * Uses the distance-based trail samples and interpolates between them.
   */
  getPointAt(dist: number, out: TrailPoint): TrailPoint {
    const trail = this.trail;
    if (trail.length === 0) {
      out.x = this.x;
      out.y = this.y;
      return out;
    }
    if (trail.length === 1) {
      out.x = trail[0].x;
      out.y = trail[0].y;
      return out;
    }
    if (dist <= this.trailAcc) {
      const t = this.trailAcc > 1e-6 ? clamp(dist / this.trailAcc, 0, 1) : 0;
      out.x = trail[0].x + (trail[1].x - trail[0].x) * t;
      out.y = trail[0].y + (trail[1].y - trail[0].y) * t;
      return out;
    }
    const spacing = this.trailSpacing;
    const t = (dist - this.trailAcc) / spacing;
    const idx = Math.floor(t);
    const i0 = 1 + idx;
    if (i0 >= trail.length - 1) {
      const last = trail[trail.length - 1];
      out.x = last.x;
      out.y = last.y;
      return out;
    }
    const f = t - idx;
    const a = trail[i0];
    const b = trail[i0 + 1];
    out.x = a.x + (b.x - a.x) * f;
    out.y = a.y + (b.y - a.y) * f;
    return out;
  }

  /** Total sampled path length currently available in the trail (capped). */
  get availableTrailLength(): number {
    if (this.trail.length < 2) return 0;
    return this.trailAcc + (this.trail.length - 2) * this.trailSpacing;
  }

  /** Sample the body from `from` to `to` (default: whole body) at `step` spacing. */
  sampleBody(step: number, from: number, to: number, out: TrailPoint[]): TrailPoint[] {
    out.length = 0;
    const end = Math.min(to, this.availableTrailLength - 1e-6);
    const p: TrailPoint = { x: 0, y: 0 };
    if (end < 0) return out;
    let d = from;
    for (; d < end; d += step) {
      this.getPointAt(d, p);
      out.push({ x: p.x, y: p.y });
    }
    this.getPointAt(end, p);
    out.push({ x: p.x, y: p.y });
    return out;
  }

  /** Shortest angle from the head heading to a point. */
  angleTo(x: number, y: number): number {
    return Math.atan2(y - this.y, x - this.x);
  }

  /** Absolute heading difference to a point (0..PI). */
  bearingTo(x: number, y: number): number {
    return Math.abs(angleDifference(this.angle, this.angleTo(x, y)));
  }
}
