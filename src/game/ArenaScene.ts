import Phaser from 'phaser';
import { ABILITY_COLORS, type GameConfig, type Palette } from '../config';
import { clamp, damp } from '../core/math';
import type { PerfMonitor } from '../perf/PerfMonitor';
import { MinimapRenderer } from '../render/MinimapRenderer';
import type { TrailPoint } from '../snake/Snake';
import type { VisualQuality } from '../storage/SaveManager';
import type { HudAbility, HudLeader, HudState } from '../ui/UIManager';
import type { Food } from '../world/FoodManager';
import type { GameSim } from '../world/GameSim';
import type { Powerup } from '../world/PowerupManager';
import type { SimEvent } from '../world/Simulation';
import type { InputState } from '../input/InputManager';

export interface SceneHost {
  /** The world to draw: the local simulation, or the room mirror on clients. */
  getSim(): GameSim;
  readonly config: GameConfig;
  readonly perf: PerfMonitor;
  readonly input: {
    getState(): InputState;
    setViewCenter(x: number, y: number): void;
  };
  readonly audio: {
    play(name: string): void;
    setBoosting(active: boolean): void;
    /** Suhana's walk sound loop (stops when false). */
    setSuhanaWalk(active: boolean): void;
  };
  getQuality(): VisualQuality;
  /** Whether Suhana's walk sound is globally enabled (settings). */
  isSuhanaWalkOn(): boolean;
  getShowMinimap(): boolean;
  setHud(state: HudState): void;
  /** App-level reaction to simulation events (save, game over screen, audio...). */
  handleEvent(ev: SimEvent): void;
  /** Called once per rendered frame (room host uses it to send snapshots). */
  onFrame?(dt: number): void;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
}

interface Ring {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  maxR: number;
  color: number;
  width: number;
}

const MAX_PARTICLES = 140;
const LEADERBOARD_SIZE = 5;
/** Camera can show up to this many world units outside the arena wall. */
const CAM_OUTSIDE_MAX = 140;
/** Share of the half-view kept outside the wall when the player is at the boundary. */
const CAM_OUTSIDE_FRAC = 0.2;

const hexColor = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

function lerpColor(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  return (
    (Math.round(ar + (br - ar) * t) << 16) |
    (Math.round(ag + (bg - ag) * t) << 8) |
    Math.round(ab + (bb - ab) * t)
  );
}

/** Colour on a multi-stop gradient at t in 0..1. */
function gradientAt(stops: number[], t: number): number {
  if (t <= 0) return stops[0];
  if (t >= 1) return stops[stops.length - 1];
  const f = t * (stops.length - 1);
  const i = Math.floor(f);
  return lerpColor(stops[i], stops[i + 1], f - i);
}

/** HSL (h in degrees, s and l in 0..1) to a 0xRRGGBB colour number. */
function hslToColor(h: number, s: number, l: number): number {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = hue / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) { r = c; g = x; }
  else if (hp < 2) { r = x; g = c; }
  else if (hp < 3) { g = c; b = x; }
  else if (hp < 4) { g = x; b = c; }
  else if (hp < 5) { r = x; b = c; }
  else { r = c; b = x; }
  const m = l - c / 2;
  return (Math.round((r + m) * 255) << 16) | (Math.round((g + m) * 255) << 8) | Math.round((b + m) * 255);
}

/**
 * Phaser scene: fixed-timestep simulation driver + world renderer + camera.
 * The simulation runs at 60 Hz regardless of the render frame rate; the
 * accumulator is capped so a slow frame never causes a catch-up spiral.
 */
export class ArenaScene extends Phaser.Scene {
  private gridGfx!: Phaser.GameObjects.Graphics;
  private foodGfx!: Phaser.GameObjects.Graphics;
  private powerGfx!: Phaser.GameObjects.Graphics;
  private snakeGfx!: Phaser.GameObjects.Graphics;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private powerScratch: Powerup[] = [];

  private accumulator = 0;
  private camX = 0;
  private camY = 0;
  /** Camera centre actually applied last frame (after the boundary clamp). */
  private camViewX = 0;
  private camViewY = 0;
  private camInit = false;
  private boostSoundOn = false;
  private walkSoundOn = false;
  private hudTimer = 0;
  private minimapTimer = 0;
  private boostFxTimer = 0;

  private readonly particles: Particle[] = [];
  private particleCursor = 0;
  private readonly rings: Ring[] = [];
  private readonly foodScratch: Food[] = [];
  private readonly bodyX: number[] = [];
  private readonly bodyY: number[] = [];
  private readonly tmpPoint: TrailPoint = { x: 0, y: 0 };
  /** Head face images for special face skins, one sprite per texture key. */
  private readonly faceSprites = new Map<string, Phaser.GameObjects.Image>();
  private readonly shownFaces = new Set<string>();
  private readonly requestedFaces = new Set<string>();
  private minimap: MinimapRenderer | null = null;

  constructor(private readonly host: SceneHost) {
    super({ key: 'ArenaScene' });
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 2, color: 0xffffff });
    }
  }

  create(): void {
    const cfg = this.host.config;
    const cam = this.cameras.main;
    cam.setBackgroundColor('#0b1220');
    // Bounds are a little larger than the arena so the camera can show a strip
    // of space outside the wall when the player is at the boundary.
    // (set again in onMatchStarted: room arenas change size with snake count)
    const arena = this.host.getSim().arena;
    cam.setBounds(-CAM_OUTSIDE_MAX, -CAM_OUTSIDE_MAX, arena.width + 2 * CAM_OUTSIDE_MAX, arena.height + 2 * CAM_OUTSIDE_MAX);

    this.gridGfx = this.add.graphics().setDepth(0);
    this.foodGfx = this.add.graphics().setDepth(1);
    this.powerGfx = this.add.graphics().setDepth(1.5);
    this.snakeGfx = this.add.graphics().setDepth(2);
    this.fxGfx = this.add.graphics().setDepth(3);
    this.drawGrid();

    this.minimap = new MinimapRenderer(
      document.getElementById('minimap') as HTMLCanvasElement,
      cfg.minimap.radius,
    );

    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.onResize, this));
    this.onResize();
    this.onMatchStarted();
  }

  private onResize = (): void => {
    this.updateViewCenter();
  };

  private updateViewCenter(): void {
    this.host.input.setViewCenter(window.innerWidth / 2, window.innerHeight / 2);
  }

  /** Call when a new match begins: reset camera, timers and effects. */
  onMatchStarted(): void {
    const sim = this.host.getSim();
    this.accumulator = 0;
    this.camInit = false;
    this.camX = sim.player.x;
    this.camY = sim.player.y;
    this.boostSoundOn = false;
    if (this.walkSoundOn) {
      this.walkSoundOn = false;
      this.host.audio.setSuhanaWalk(false);
    }
    // Room arenas scale with the snake count: update the camera bounds and grid.
    const cam = this.cameras.main;
    cam.setBounds(-CAM_OUTSIDE_MAX, -CAM_OUTSIDE_MAX, sim.arena.width + 2 * CAM_OUTSIDE_MAX, sim.arena.height + 2 * CAM_OUTSIDE_MAX);
    this.drawGrid();
    this.hudTimer = 0;
    this.minimapTimer = 0;
    for (const p of this.particles) p.active = false;
    this.rings.length = 0;
    for (const img of this.faceSprites.values()) img.setVisible(false);
    this.shownFaces.clear();
    if (this.fxGfx) this.fxGfx.clear();
    if (this.powerGfx) this.powerGfx.clear();
  }

  private drawGrid(): void {
    const cfg = this.host.config;
    const g = this.gridGfx;
    const arena = this.host.getSim().arena;
    const W = arena.width;
    const H = arena.height;
    const cell = cfg.world.gridSize;
    g.clear();
    // Dark red band outside the arena so the boundary is easy to see when the
    // camera shows the strip of space beyond the wall.
    const out = CAM_OUTSIDE_MAX + 120;
    g.fillStyle(0x2a0d13, 1);
    g.fillRect(-out, -out, W + 2 * out, out);
    g.fillRect(-out, H, W + 2 * out, out);
    g.fillRect(-out, 0, out, H);
    g.fillRect(W, 0, out, H);
    // Subtle cell grid.
    g.lineStyle(1, 0x1b2942, 1);
    for (let x = cell; x < W; x += cell) g.lineBetween(x, 0, x, H);
    for (let y = cell; y < H; y += cell) g.lineBetween(0, y, W, y);
    // Stronger lines every 5 cells.
    g.lineStyle(1.5, 0x233650, 1);
    for (let x = cell * 5; x < W; x += cell * 5) g.lineBetween(x, 0, x, H);
    for (let y = cell * 5; y < H; y += cell * 5) g.lineBetween(0, y, W, y);
    // Arena boundary: a clear danger line.
    g.lineStyle(10, 0xef4444, 0.28);
    g.strokeRect(5, 5, W - 10, H - 10);
    g.lineStyle(3, 0xf87171, 0.9);
    g.strokeRect(1.5, 1.5, W - 3, H - 3);
  }

  override update(time: number, delta: number): void {
    const host = this.host;
    const sim = host.getSim();
    const cfg = host.config;
    const dtRaw = Math.min(delta, 250) / 1000;
    let simMs = 0;

    if (sim.state === 'running') {
      const inputState = host.input.getState();
      sim.setPlayerInput(inputState.angle, inputState.boost);

      this.accumulator = Math.min(this.accumulator + dtRaw, cfg.sim.maxFrameTime);
      const step = 1 / cfg.sim.hz;
      const t0 = performance.now();
      let steps = 0;
      while (this.accumulator >= step && steps < cfg.sim.maxUpdatesPerFrame) {
        sim.update(step);
        this.accumulator -= step;
        steps++;
        this.processEvents();
      }
      simMs = performance.now() - t0;
      if (this.accumulator > step) this.accumulator = 0; // never build a backlog

      // Boost audio feedback
      const boostingNow = sim.player.alive && sim.player.boosting;
      if (boostingNow !== this.boostSoundOn) {
        this.boostSoundOn = boostingNow;
        host.audio.setBoosting(boostingNow);
      }
      if (boostingNow && host.getQuality() !== 'low') {
        this.boostFxTimer -= dtRaw;
        if (this.boostFxTimer <= 0) {
          this.boostFxTimer = 0.045;
          this.emitBoostParticle();
        }
      }
    } else {
      this.accumulator = 0;
      if (this.boostSoundOn) {
        this.boostSoundOn = false;
        host.audio.setBoosting(false);
      }
      // Consume events that were queued outside the step loop (e.g. debug kills).
      if (sim.events.length > 0) this.processEvents();
    }

    // Suhana's walk sound plays while she is on the move (not paused, dead or idle).
    const walkNow = sim.state === 'running' && sim.player.alive && sim.player.palette.walkSound === true && this.host.isSuhanaWalkOn();
    if (walkNow !== this.walkSoundOn) {
      this.walkSoundOn = walkNow;
      this.host.audio.setSuhanaWalk(walkNow);
    }

    this.updateCameraAndZoom();
    this.renderWorld(time, dtRaw);
    this.updateHud(dtRaw);

    this.host.onFrame?.(dtRaw);
    this.host.perf.frame(time, delta, simMs);
    const sample = this.host.perf.sample;
    let alive = 0;
    for (const s of sim.snakes) if (s.alive) alive++;
    let activeParticles = 0;
    for (const p of this.particles) if (p.active) activeParticles++;
    sample.activeSnakes = alive;
    sample.activeFood = sim.food.count;
    sample.particles = activeParticles;
    this.host.perf.render(sample);
  }

  private updateCameraAndZoom(): void {
    const cam = this.cameras.main;
    const cfg = this.host.config;
    const view = Math.min(this.scale.width, this.scale.height);
    const zoom = clamp(view / cfg.camera.baseViewSize, cfg.camera.minZoom, cfg.camera.maxZoom);
    if (Math.abs(cam.zoom - zoom) > 0.002) cam.setZoom(zoom);
  }

  /**
   * Camera view in world units for the last rendered frame (for tests and debugging).
   * `left/top/right/bottom` are the world edges of the visible area.
   */
  get cameraView(): { x: number; y: number; zoom: number; left: number; top: number; right: number; bottom: number } {
    const zoom = this.cameras.main.zoom;
    const halfW = this.scale.width / (2 * zoom);
    const halfH = this.scale.height / (2 * zoom);
    return {
      x: this.camViewX,
      y: this.camViewY,
      zoom,
      left: this.camViewX - halfW,
      top: this.camViewY - halfH,
      right: this.camViewX + halfW,
      bottom: this.camViewY + halfH,
    };
  }

  // ---------------------------------------------------------------------------
  // Events → visuals / audio
  // ---------------------------------------------------------------------------

  private processEvents(): void {
    const sim = this.host.getSim();
    const events = sim.events;
    const localId = sim.player.id;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const isLocal = 'snakeId' in ev && ev.snakeId === localId;
      if (ev.type === 'death') {
        const snake = sim.snakes[ev.snakeId];
        const color = snake ? snake.palette.body : 0xffffff;
        this.spawnDeathEffect(ev.x, ev.y, color, isLocal);
        if (isLocal) {
          if (typeof this.cameras.main.shake === 'function') this.cameras.main.shake(150, 0.006);
        }
      } else if (ev.type === 'powerup') {
        // Burst of sparks in the ability colour.
        const color = ABILITY_COLORS[ev.kind];
        for (let k = 0; k < 7; k++) {
          const a = (Math.PI * 2 * k) / 7;
          const sp = 45 + Math.random() * 30;
          this.spawnParticle(ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.35, 3, color);
        }
      } else if (ev.type === 'shieldBreak') {
        this.rings.push({ x: ev.x, y: ev.y, life: 0.4, maxLife: 0.4, maxR: 62, color: ABILITY_COLORS.shield, width: 3 });
      } else if (ev.type === 'kota') {
        // Kota ball pickup: gold sparkle burst.
        for (let k = 0; k < 10; k++) {
          const a = (Math.PI * 2 * k) / 10;
          const sp = 50 + Math.random() * 45;
          this.spawnParticle(ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.45, 3.2, k % 2 === 0 ? 0xffd166 : 0xff5fa2);
        }
        this.rings.push({ x: ev.x, y: ev.y, life: 0.45, maxLife: 0.45, maxR: 74, color: 0xffd166, width: 3 });
      } else if (ev.type === 'stress' && isLocal) {
        // Stress burst: a few red sparks around the head.
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI * 2 * k) / 6;
          const sp = 30 + Math.random() * 30;
          this.spawnParticle(ev.x, ev.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.3, 2.6, 0xf87171);
        }
      } else if (ev.type === 'food' && isLocal) {
        const head = sim.player;
        const color = ev.kind === 'large' ? 0xfde047 : head.palette.head;
        for (let k = 0; k < 2; k++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 20 + Math.random() * 35;
          this.spawnParticle(head.x, head.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.25 + Math.random() * 0.15, 2.2, color);
        }
      }
      this.host.handleEvent(ev);
    }
    events.length = 0; // events are consumed exactly once
  }

  private spawnParticle(x: number, y: number, vx: number, vy: number, life: number, size: number, color: number): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.maxLife = life;
    p.size = size;
    p.color = color;
  }

  private spawnDeathEffect(x: number, y: number, color: number, isPlayer: boolean): void {
    const quality = this.host.getQuality();
    const count = quality === 'high' ? 18 : quality === 'medium' ? 9 : 0;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 150;
      this.spawnParticle(x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.35 + Math.random() * 0.4, 2 + Math.random() * 3, color);
    }
    if (quality !== 'low') {
      this.rings.push({ x, y, life: 0.55, maxLife: 0.55, maxR: isPlayer ? 130 : 90, color, width: 3 });
      if (this.rings.length > 24) this.rings.shift();
    }
  }

  private emitBoostParticle(): void {
    const sim = this.host.getSim();
    const p = sim.player;
    if (!p.alive) return;
    const end = Math.min(p.length, p.availableTrailLength);
    p.getPointAt(end, this.tmpPoint);
    const back = p.angle + Math.PI;
    const spread = (Math.random() - 0.5) * 0.9;
    const sp = 30 + Math.random() * 40;
    this.spawnParticle(
      this.tmpPoint.x + (Math.random() - 0.5) * 6,
      this.tmpPoint.y + (Math.random() - 0.5) * 6,
      Math.cos(back + spread) * sp,
      Math.sin(back + spread) * sp,
      0.32,
      3.2,
      p.palette.head,
    );
  }

  // ---------------------------------------------------------------------------
  // World rendering
  // ---------------------------------------------------------------------------

  private renderWorld(timeMs: number, dt: number): void {
    const sim = this.host.getSim();
    const cfg = this.host.config;
    const cam = this.cameras.main;
    const player = sim.player;

    // --- Camera follow with smooth interpolation ---
    const targetX = player.alive ? player.x : this.camX;
    const targetY = player.alive ? player.y : this.camY;
    if (!this.camInit) {
      this.camX = targetX;
      this.camY = targetY;
      this.camInit = true;
    } else {
      const k = damp(cfg.camera.followLerp, dt);
      this.camX += (targetX - this.camX) * k;
      this.camY += (targetY - this.camY) * k;
    }
    const zoom = cam.zoom;
    const halfW = this.scale.width / (2 * zoom);
    const halfH = this.scale.height / (2 * zoom);
    const W = sim.arena.width;
    const H = sim.arena.height;
    // Away from the walls the camera keeps the player at the middle of the
    // screen. Near a wall it stops following the player and shifts so the
    // boundary is fully visible, with a strip of space outside the wall.
    const margin = Math.min(CAM_OUTSIDE_FRAC * Math.min(halfW, halfH), CAM_OUTSIDE_MAX);
    const camX = W >= 2 * halfW ? clamp(this.camX, halfW - margin, W - halfW + margin) : W / 2;
    const camY = H >= 2 * halfH ? clamp(this.camY, halfH - margin, H - halfH + margin) : H / 2;
    this.camViewX = camX;
    this.camViewY = camY;
    cam.centerOn(camX, camY);
    // Mouse steering aims from where the player is on screen, not from the screen centre.
    this.host.input.setViewCenter(
      (player.x - camX) * zoom + this.scale.width / 2,
      (player.y - camY) * zoom + this.scale.height / 2,
    );

    const vx0 = camX - halfW - 40;
    const vy0 = camY - halfH - 40;
    const vx1 = camX + halfW + 40;
    const vy1 = camY + halfH + 40;

    const quality = this.host.getQuality();
    this.drawFood(timeMs, vx0, vy0, vx1, vy1, quality);
    this.drawPowerups(timeMs, vx0, vy0, vx1, vy1, quality);
    this.drawSnakes(timeMs, vx0, vy0, vx1, vy1, quality);
    this.drawFx(dt);
  }

  /** Ability pickups: a glowing disc with a small glyph per ability kind. */
  private drawPowerups(timeMs: number, vx0: number, vy0: number, vx1: number, vy1: number, quality: VisualQuality): void {
    const g = this.powerGfx;
    g.clear();
    const pickups = this.host.getSim().powerups.queryRect(vx0, vy0, vx1, vy1, this.powerScratch);
    const t = timeMs / 1000;
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      const c = ABILITY_COLORS[p.kind];
      const pulse = quality === 'low' ? 1 : 1 + 0.09 * Math.sin(t * 4.2 + p.phase);
      const r = p.radius * pulse;
      const x = p.x;
      const y = p.y;
      // Soft halo, dark core, bright ring.
      g.fillStyle(c, 0.16);
      g.fillCircle(x, y, r * 1.75);
      g.fillStyle(0x0b1220, 0.82);
      g.fillCircle(x, y, r);
      g.lineStyle(2.2, c, 0.95);
      g.strokeCircle(x, y, r);
      g.fillStyle(c, 1);
      switch (p.kind) {
        case 'speed': // lightning bolt from two triangles
          g.fillTriangle(x + 0.34 * r, y - 0.6 * r, x - 0.34 * r, y + 0.06 * r, x + 0.08 * r, y + 0.06 * r);
          g.fillTriangle(x - 0.3 * r, y + 0.6 * r, x + 0.3 * r, y - 0.06 * r, x - 0.1 * r, y - 0.06 * r);
          break;
        case 'double': // three fruit dots
          g.fillCircle(x - 0.3 * r, y + 0.08 * r, 0.24 * r);
          g.fillCircle(x + 0.3 * r, y + 0.08 * r, 0.24 * r);
          g.fillCircle(x, y - 0.28 * r, 0.22 * r);
          break;
        case 'shield': // diamond
          g.fillTriangle(x, y - 0.52 * r, x + 0.44 * r, y, x - 0.44 * r, y);
          g.fillTriangle(x, y + 0.52 * r, x + 0.44 * r, y, x - 0.44 * r, y);
          break;
        case 'invincible': // star-like triangle
          g.fillTriangle(x, y - 0.5 * r, x + 0.48 * r, y + 0.36 * r, x - 0.48 * r, y + 0.36 * r);
          break;
      }
    }
  }

  private drawFood(timeMs: number, vx0: number, vy0: number, vx1: number, vy1: number, quality: VisualQuality): void {
    const g = this.foodGfx;
    g.clear();
    const sim = this.host.getSim();
    const foods = sim.food.queryRect(
      Math.max(0, vx0),
      Math.max(0, vy0),
      Math.min(sim.arena.width, vx1),
      Math.min(sim.arena.height, vy1),
      this.foodScratch,
    );
    const t = timeMs / 1000;
    for (let i = 0; i < foods.length; i++) {
      const f = foods[i];
      const pulse = quality === 'low' ? 1 : 1 + 0.1 * Math.sin(t * 3.4 + f.phase);
      const radius = f.radius * pulse;
      if (f.kind === 'large' && quality !== 'low') {
        g.lineStyle(1.5, f.color, 0.36);
        g.strokeCircle(f.x, f.y, radius + 3.5);
      }
      g.fillStyle(f.color, 1);
      g.fillCircle(f.x, f.y, radius);
    }
    // Jiya's food shots in flight: a bright pellet with a short trail.
    const shots = sim.foodShots;
    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      g.lineStyle(3, shot.color, 0.4);
      g.lineBetween(shot.px, shot.py, shot.x, shot.y);
      g.fillStyle(shot.color, 0.3);
      g.fillCircle(shot.x, shot.y, shot.radius * 1.9);
      g.fillStyle(0xfde047, 1);
      g.fillCircle(shot.x, shot.y, shot.radius);
    }
    // Suhana's special "kota" balls: golden-pink orbs with a timer ring.
    // They blink in the last 3 seconds before they disappear.
    const balls = sim.kotaBalls;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.x < vx0 - 40 || b.x > vx1 + 40 || b.y < vy0 - 40 || b.y > vy1 + 40) continue;
      const expiring = b.remaining <= 3;
      if (expiring && Math.sin(t * 18 + b.phase) < -0.1) continue;
      const pulse = quality === 'low' ? 1 : 1 + 0.1 * Math.sin(t * 5 + b.phase);
      const r = b.radius * pulse;
      const frac = clamp(b.remaining / Math.max(0.1, b.maxLife), 0, 1);
      g.fillStyle(0xff5fa2, 0.18);
      g.fillCircle(b.x, b.y, r * 2.15);
      g.fillStyle(0x2a1030, 0.85);
      g.fillCircle(b.x, b.y, r * 1.04);
      // Timer ring: the outer arc shrinks as the ball runs out of time.
      g.lineStyle(2.6, 0xffd166, 0.95);
      g.beginPath();
      g.arc(b.x, b.y, r * 1.35, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, false);
      g.strokePath();
      g.lineStyle(2, 0xff5fa2, 0.95);
      g.strokeCircle(b.x, b.y, r * 1.04);
      g.fillStyle(0xffe08a, 1);
      g.fillCircle(b.x, b.y, r * 0.72);
      g.fillStyle(0xffffff, 0.85);
      g.fillCircle(b.x - r * 0.22, b.y - r * 0.24, r * 0.2);
      // Small sparkle cross.
      g.lineStyle(1.6, 0xfff7d6, 0.85);
      g.lineBetween(b.x + r * 0.15, b.y - r * 1.65, b.x + r * 0.15, b.y - r * 1.05);
      g.lineBetween(b.x - r * 0.15, b.y - r * 1.35, b.x + r * 0.45, b.y - r * 1.35);
    }
  }

  private drawSnakes(timeMs: number, vx0: number, vy0: number, vx1: number, vy1: number, quality: VisualQuality): void {
    const g = this.snakeGfx;
    g.clear();
    this.shownFaces.clear();
    const sim = this.host.getSim();
    const spacing = quality === 'low' ? 8 : 5;
    const bxs = this.bodyX;
    const bys = this.bodyY;

    for (const s of sim.snakes) {
      if (!s.alive) continue;
      const end = Math.min(s.length, s.availableTrailLength);
      const r = s.radius;
      // Conservative culling: skip snakes whose whole bounding box is off screen.
      const pad = end + r + 60;
      if (s.x < vx0 - pad || s.x > vx1 + pad || s.y < vy0 - pad || s.y > vy1 + pad) continue;

      // Sample body points into reused flat arrays (no per-frame objects).
      bxs.length = 0;
      bys.length = 0;
      let d = 0;
      for (; d < end; d += spacing) {
        const p = s.getPointAt(d, this.tmpPoint);
        bxs.push(p.x);
        bys.push(p.y);
      }
      const tailP = s.getPointAt(end, this.tmpPoint);
      bxs.push(tailP.x);
      bys.push(tailP.y);
      const count = bxs.length;

      const pal = s.palette;
      // Invincible snakes turn into a see-through ghost.
      const ghost = s.isInvincible;
      // Garima makes every enemy rainbow coloured (every snake except herself).
      const rainbow = sim.player.palette.rainbowEnemies === true && s !== sim.player;
      // Special face skins use a gradient body from head to tail.
      const grad = pal.gradient && pal.gradient.length >= 2 ? pal.gradient : null;
      const bodyAlpha = ghost ? 0.45 : 1;
      // Harshit's slightly thick rear: the tail end gets a little wider.
      const radiusAt = (d: number): number => {
        if (!pal.thiccAss || end <= 1) return r;
        const tailSpan = Math.min(100, end * 0.35);
        const t = clamp((d - (end - tailSpan)) / tailSpan, 0, 1);
        const bump = t * t * (3 - 2 * t);
        return r * (1 + 0.55 * bump);
      };
      const distAt = (i: number): number => (i === count - 1 ? end : Math.min(i * spacing, end));

      // Human outline: a light rim makes players easy to pick out.
      if (s.isPlayer && !pal.skeleton) {
        g.fillStyle(0xf8fafc, ghost ? 0.4 : 0.92);
        for (let i = count - 1; i >= 0; i--) g.fillCircle(bxs[i], bys[i], radiusAt(distAt(i)) + 2.4);
      }

      // Body.
      if (rainbow) {
        const span = Math.max(1, count - 1);
        const drift = (timeMs / 1000) * 0.25;
        for (let i = count - 1; i >= 0; i--) {
          g.fillStyle(hslToColor(((i / span) * 0.85 + drift) * 360, 0.82, 0.58), bodyAlpha);
          g.fillCircle(bxs[i], bys[i], radiusAt(distAt(i)));
        }
      } else if (pal.skeleton) {
        // Dhruv's skeleton body: a bone spine with ribs across it.
        g.lineStyle(Math.max(2.6, r * 0.48), 0xeee7d4, bodyAlpha);
        for (let i = 0; i < count - 1; i++) g.lineBetween(bxs[i], bys[i], bxs[i + 1], bys[i + 1]);
        const ribGap = Math.max(2, Math.round(11 / spacing));
        for (let i = ribGap; i < count - 1; i += ribGap) {
          const ax = bxs[i + 1] - bxs[i - 1];
          const ay = bys[i + 1] - bys[i - 1];
          const len = Math.hypot(ax, ay) || 1;
          const nx = -ay / len;
          const ny = ax / len;
          const half = r * 1.5;
          const x1 = bxs[i] - nx * half;
          const y1 = bys[i] - ny * half;
          const x2 = bxs[i] + nx * half;
          const y2 = bys[i] + ny * half;
          g.lineStyle(Math.max(2.4, r * 0.38), 0xf3edde, bodyAlpha);
          g.lineBetween(x1, y1, x2, y2);
          g.fillStyle(0xf3edde, bodyAlpha);
          g.fillCircle(x1, y1, Math.max(2, r * 0.3));
          g.fillCircle(x2, y2, Math.max(2, r * 0.3));
        }
      } else if (grad) {
        const span = Math.max(1, count - 1);
        for (let i = count - 1; i >= 0; i--) {
          g.fillStyle(gradientAt(grad, i / span), bodyAlpha);
          g.fillCircle(bxs[i], bys[i], radiusAt(distAt(i)));
        }
      } else {
        g.fillStyle(pal.body, bodyAlpha);
        for (let i = count - 1; i >= 0; i--) g.fillCircle(bxs[i], bys[i], radiusAt(distAt(i)));
        // Darker belly stripe for a bit of texture.
        if (quality !== 'low') {
          g.fillStyle(pal.bodyDark, ghost ? 0.25 : 0.55);
          for (let i = 2; i < count; i += 3) g.fillCircle(bxs[i], bys[i], radiusAt(distAt(i)) * 0.48);
        }
      }

      // Head.
      const hx = s.x;
      const hy = s.y;
      const headColor = rainbow
        ? hslToColor(((timeMs / 1000) * 0.25) * 360, 0.85, 0.62)
        : grad ? grad[0] : pal.head;
      g.fillStyle(headColor, ghost ? 0.6 : 1);
      g.fillCircle(hx, hy, r * 1.14);
      if (s.isPlayer) {
        g.lineStyle(2.4, 0xf8fafc, ghost ? 0.45 : 0.95);
        g.strokeCircle(hx, hy, r * 1.14 + 1.8);
      }

      const faceKey = pal.face ? `face-${pal.id}` : null;
      const face = faceKey ? this.ensureFaceSprite(faceKey, pal) : null;
      if (face) {
        // The face photo is the head of the snake; no drawn eyes needed.
        const size = r * 3.4;
        face
          .setPosition(hx, hy)
          .setDisplaySize(size, size)
          .setAlpha(ghost ? 0.45 : 1)
          .setVisible(true);
        this.shownFaces.add(faceKey as string);
      } else {
        // Eyes: two white circles with pupils, placed forward and to each side.
        const fx = Math.cos(s.angle);
        const fy = Math.sin(s.angle);
        const px = -fy;
        const py = fx;
        const eyeF = r * 0.52;
        const eyeS = r * 0.52;
        const eyeR = Math.max(2.2, r * 0.35);
        for (let side = -1; side <= 1; side += 2) {
          const ex = hx + fx * eyeF + px * eyeS * side;
          const ey = hy + fy * eyeF + py * eyeS * side;
          g.fillStyle(pal.eye, 1);
          g.fillCircle(ex, ey, eyeR);
          g.fillStyle(0x0b1220, 1);
          g.fillCircle(ex + fx * eyeR * 0.35, ey + fy * eyeR * 0.35, eyeR * 0.52);
        }
      }

      // Ability rings around the head.
      let ring = r * 1.14 + 3.4;
      if (pal.god) {
        g.lineStyle(2.6, 0xffd166, 0.95);
        g.strokeCircle(hx, hy, ring);
        ring += 4;
      }
      if (s.shield) {
        g.lineStyle(2.6, ABILITY_COLORS.shield, 0.95);
        g.strokeCircle(hx, hy, ring);
        ring += 4;
      }
      if (ghost) {
        g.lineStyle(2.2, ABILITY_COLORS.invincible, 0.9);
        g.strokeCircle(hx, hy, ring);
        ring += 4;
      }
      if (s.hasSpeed) {
        g.lineStyle(2, ABILITY_COLORS.speed, 0.9);
        g.strokeCircle(hx, hy, ring);
        ring += 4;
      }
      if (s.hasDoubleFood) {
        g.lineStyle(2, ABILITY_COLORS.double, 0.9);
        g.strokeCircle(hx, hy, ring);
      }

      // Suhana's stress animation: after each length drop a red stress mark,
      // sweat drops and a pulsing red ring pop up on her for a moment.
      if (s.stressTimer > 0) {
        const total = this.host.config.snake.suhanaStressDuration;
        const st = clamp(1 - s.stressTimer / Math.max(0.1, total), 0, 1);
        const fade = 1 - st * st;
        const tsec = timeMs / 1000;
        g.lineStyle(3, 0xf87171, 0.85 * fade);
        g.strokeCircle(hx, hy, r * (1.7 + 0.45 * Math.sin(tsec * 16)));
        // Stress mark: four short red marks above the head.
        const markX = hx;
        const markY = hy - r * 2.6 - 10 - 8 * st;
        g.lineStyle(2.6, 0xef4444, fade);
        g.lineBetween(markX - 8, markY - 3, markX - 2, markY - 8);
        g.lineBetween(markX + 8, markY - 3, markX + 2, markY - 8);
        g.lineBetween(markX - 7, markY + 5, markX - 2, markY);
        g.lineBetween(markX + 7, markY + 5, markX + 2, markY);
        // Sweat drops flying out to both sides.
        for (let k = 0; k < 3; k++) {
          const ph = (st + k / 3) % 1;
          const side = k % 2 === 0 ? 1 : -1;
          const dx = side * (r * 1.3 + ph * 20);
          const dy = -r * 1.5 - 6 + ph * 14;
          g.fillStyle(0x7dd3fc, (1 - ph) * fade);
          g.fillCircle(hx + dx, hy + dy, 2.4 - ph * 0.8);
        }
      }
    }
    // Hide face sprites for snakes that are dead or off screen.
    for (const [key, img] of this.faceSprites) {
      if (!this.shownFaces.has(key)) img.setVisible(false);
    }
  }

  /** Face photos load on demand (only when a face snake is on screen). */
  private ensureFaceSprite(key: string, palette: Palette): Phaser.GameObjects.Image | null {
    if (!this.textures.exists(key)) {
      if (!this.requestedFaces.has(key) && palette.face) {
        this.requestedFaces.add(key);
        const photo = new Image();
        photo.onload = () => {
          if (!this.textures.exists(key)) this.textures.addImage(key, photo);
        };
        photo.src = palette.face;
      }
      return null;
    }
    let img = this.faceSprites.get(key);
    if (!img) {
      img = this.add.image(0, 0, key).setDepth(2.5).setVisible(false);
      this.faceSprites.set(key, img);
    }
    return img;
  }

  private drawFx(dt: number): void {
    const g = this.fxGfx;
    g.clear();

    // Particles
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - Math.min(1, 2.4 * dt);
      p.vy *= 1 - Math.min(1, 2.4 * dt);
      const a = clamp(p.life / p.maxLife, 0, 1);
      g.fillStyle(p.color, a * 0.9);
      g.fillCircle(p.x, p.y, p.size * (0.5 + 0.5 * a));
    }

    // Expanding rings (elimination)
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      const t = 1 - r.life / r.maxLife;
      const radius = 14 + (r.maxR - 14) * t;
      const a = (1 - t) * 0.85;
      g.lineStyle(r.width * (1 - t * 0.5), r.color, a);
      g.strokeCircle(r.x, r.y, radius);
    }
  }

  // ---------------------------------------------------------------------------
  // HUD / minimap
  // ---------------------------------------------------------------------------

  private updateHud(dt: number): void {
    const host = this.host;
    const sim = host.getSim();
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      const cfg = host.config;
      const player = sim.player;
      const score = sim.playerScore;
      const length = Math.floor(player.length);
      const denom = Math.max(1, cfg.snake.startLength - cfg.snake.minLength - cfg.boost.minExcess);
      const boostFraction = clamp((player.length - cfg.snake.minLength - cfg.boost.minExcess) / denom, 0, 1);
      const timeSec = Math.floor(player.stats.timeAlive);
      const abilities: HudAbility[] = [];
      if (player.speedTimer > 0) abilities.push({ kind: 'speed', time: player.speedTimer });
      if (player.doubleFoodTimer > 0) abilities.push({ kind: 'double', time: player.doubleFoodTimer });
      if (player.shield) abilities.push({ kind: 'shield', time: Math.max(0, player.shieldTimer) });
      if (player.invincibleTimer > 0) abilities.push({ kind: 'invincible', time: player.invincibleTimer });
      host.setHud({
        score,
        length,
        time: timeSec,
        boostFraction,
        boosting: player.boosting && player.alive,
        abilities,
        scoreBoost: player.scoreBoostTimer > 0 ? player.scoreBoostTimer : 0,
        leaders: this.topLeaders(),
      });
    }

    this.minimapTimer -= dt;
    if (this.minimapTimer <= 0) {
      this.minimapTimer = 1 / Math.max(1, host.config.minimap.updateHz);
      if (this.minimap && host.getShowMinimap()) this.minimap.render(sim);
    }
  }

  /**
   * The five longest living snakes, longest first. The player is shown as "You",
   * or by the skin name when a special face snake is selected.
   */
  private topLeaders(): HudLeader[] {
    const sim = this.host.getSim();
    const alive = sim.snakes.filter((s) => s.alive);
    alive.sort((a, b) => b.length - a.length);
    const out: HudLeader[] = [];
    for (let i = 0; i < alive.length && i < LEADERBOARD_SIZE; i++) {
      const s = alive[i];
      const pal = s.palette;
      const special = Boolean(pal.face);
      const local = s === sim.player;
      out.push({
        id: s.id,
        name: local ? (special ? pal.name : 'You') : s.name,
        length: Math.floor(s.length),
        color: hexColor(pal.body),
        gradient: pal.gradient ? `linear-gradient(135deg, ${pal.gradient.map(hexColor).join(', ')})` : undefined,
        you: local,
      });
    }
    return out;
  }
}

