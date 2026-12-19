import Phaser from 'phaser';
import { ArenaScene, type SceneHost } from '../game/ArenaScene';
import { AudioManager, vibrate } from '../audio/AudioManager';
import { ABILITY_LABELS, createConfig, SNAKE_PALETTES, ENEMY_COUNT_MIN, ENEMY_COUNT_MAX, type AbilityKind, type DifficultyId, type GameConfig } from '../config';
import type { LobbyState } from '../net/protocol';
import { randomSeed } from '../core/rng';
import { InputManager } from '../input/InputManager';
import { PerfMonitor } from '../perf/PerfMonitor';
import { SaveManager, type VisualQuality } from '../storage/SaveManager';
import { UIManager, type HudState, type UIActions } from '../ui/UIManager';
import type { MatchResult, SimEvent, Simulation as SimulationType } from '../world/Simulation';
import { Simulation } from '../world/Simulation';
import type { GameSim } from '../world/GameSim';

const CAUSE_TEXT: Record<string, string> = {
  wall: 'You crashed into the arena wall.',
  body: 'You ran into another snake.',
  self: 'You ran into yourself.',
  headon: 'Head-on collision.',
  debug: '',
};

/** Debug/test API exposed on window.__snakeArena. */
export interface SnakeArenaDebugApi {
  getState(): Record<string, unknown>;
  startMatch(options?: { difficulty?: DifficultyId; seed?: number; botCount?: number }): void;
  pause(): void;
  resume(): void;
  toMenu(): void;
  killPlayer(): void;
  killSnake(id: number): void;
  grantAbility(kind: AbilityKind): void;
  sim: SimulationType;
  save: SaveManager;
  input: InputManager;
  setPlayerInput(angle: number | null, boost: boolean): void;
  clearPlayerInput(): void;
  perf: PerfMonitor;
  clearAutoPause?: () => void;
}

declare global {
  interface Window {
    __snakeArena?: SnakeArenaDebugApi;
  }
}

/**
 * Application controller: owns the simulation, Phaser game, UI, input,
 * audio and persistence, and connects them together.
 */
export class App implements SceneHost {
  readonly config: GameConfig = createConfig();
  readonly sim: Simulation;
  readonly perf = new PerfMonitor();
  readonly save: SaveManager;
  readonly ui: UIManager;
  readonly audio = new AudioManager();
  readonly input: InputManager;
  readonly scene: ArenaScene;

  getSim(): GameSim {
    return this.sim;
  }

  private game!: Phaser.Game;
  private settingsReturn: 'menu' | 'pause' = 'menu';
  private lastDeathCause = 'body';
  private gameOverTimer = 0;
  private gameOverShown = false;
  private autoPauseEnabled = true;

  constructor() {
    this.save = new SaveManager();
    this.sim = new Simulation(this.config, randomSeed());
    this.ui = new UIManager(this.makeActions());
    const gameRoot = document.getElementById('game') as HTMLElement;
    this.input = new InputManager(
      gameRoot,
      this.ui.boostButton,
      { base: this.ui.joystickBase, knob: this.ui.joystickKnob },
      {
        onPause: () => this.onPauseKey(),
        onGesture: () => this.audio.unlock(),
        onBoostChange: (boosting) => {
          if (boosting) this.audio.play('boost');
        },
      },
    );
    this.applySettings();
    this.scene = new ArenaScene(this);
    this.createGame();
    this.input.attach();

    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pagehide', this.onPageHide);
    this.ui.showMenu(this.save.get());
    if (this.save.recoveredFromCorruption) {
      this.ui.showToast('Saved data was damaged and has been reset.', undefined, undefined, 4000);
    }
    this.exposeDebugApi();
  }

  private createGame(): void {
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: 'game',
      backgroundColor: '#0b1220',
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.NO_CENTER,
        width: window.innerWidth,
        height: window.innerHeight,
      },
      render: {
        antialias: true,
        powerPreference: 'high-performance',
      },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      audio: { noAudio: true },
      banner: false,
      disableContextMenu: true,
      scene: [this.scene],
    });
  }

  // ---------------------------------------------------------------------------
  // UI actions
  // ---------------------------------------------------------------------------

  private makeActions(): UIActions {
    return {
      onPlay: () => this.startMatch(),
      onSelectDifficulty: (d) => {
        this.save.setDifficulty(d);
        this.ui.refreshSaveView(this.save.get());
      },
      onSelectEnemyCount: (count) => {
        this.save.setEnemyCount(count);
        this.ui.refreshSaveView(this.save.get());
      },
      onPauseClick: () => this.onPauseKey(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.startMatch(),
      onRestartFromGameOver: () => this.startMatch(),
      onOpenSettings: () => {
        this.settingsReturn = this.ui.screen === 'pause' || this.sim.state === 'paused' ? 'pause' : 'menu';
        this.ui.showSettings(this.settingsReturn, this.save.get().settings);
      },
      onCloseSettings: () => {
        this.ui.closeSettings(this.save.get().settings);
        if (this.settingsReturn === 'menu') this.ui.refreshSaveView(this.save.get());
      },
      onReturnToMenu: () => this.returnToMenu(),
      onSettingsChange: (patch) => {
        this.save.updateSettings(patch);
        this.applySettings();
        this.pushHudIfNeeded();
      },
      onSelectSkin: (id) => {
        if (this.save.selectSkin(id)) this.ui.refreshSaveView(this.save.get());
      },
      onUnlockSpecialSkin: (code) => {
        const data = this.save.get();
        // The same code box opens any locked secret snake; the code picks which one.
        for (const p of SNAKE_PALETTES) {
          if (!p.unlockName || data.unlockedSkins.includes(p.id)) continue;
          if (this.save.unlockSpecialSkin(p.id, code)) {
            this.ui.refreshSaveView(this.save.get());
            this.audio.play('unlock');
            return p.id;
          }
        }
        return null;
      },
      onResetProgress: () => {
        this.save.resetProgress();
        this.applySettings();
        this.ui.refreshSaveView(this.save.get());
        this.audio.play('unlock');
      },
      onSubmitRoom: (_mode: 'create' | 'join', _name: string, _code: string) => {
        // UI handles room creation/joining; just close modal.
        this.ui.closeRoomModal();
      },
      onLobbyLeave: () => {
        this.returnToMenu();
      },
      onLobbyStart: () => {
        // When host starts, read room state and show lobby, then start match.
        const stored = localStorage.getItem('room');
        if (!stored) {
          this.ui.showRoomError('No room found. Create a new room.');
          return;
        }
        const room = JSON.parse(stored);
        const lobby: LobbyState = {
          code: room.code,
          players: room.players.map((p: any) => ({ name: p.name, index: p.index })),
          bots: 0,
        };
        this.ui.showLobby(lobby, 0, true);
        // Auto-start after a short delay so UI is visible
        setTimeout(() => {
          this.startMatch({ difficulty: this.save.get().difficulty, seed: randomSeed(), botCount: 5 });
        }, 1500);
      },
      onLobbyBots: (delta: number) => {
        const current = this.save.get().enemyCount;
        const next = Math.max(ENEMY_COUNT_MIN, Math.min(ENEMY_COUNT_MAX, current + delta));
        this.save.setEnemyCount(next);
        this.ui.refreshSaveView(this.save.get());
      },
      onUiSound: () => {
        this.audio.unlock();
        this.audio.play('click');
      },
    };
  }

  private applySettings(): void {
    const s = this.save.get().settings;
    this.audio.setEnabled(s.soundOn);
    this.audio.setSuhanaWalk(s.suhanaWalkOn);
    this.audio.setWalkVolume(this.config.snake.suhanaWalkVolume);
    this.input.sensitivity = s.sensitivity;
    this.ui.applySettings(s);
  }

  private pushHudIfNeeded(): void {
    // Called after a settings change: refresh minimap visibility immediately.
    if (this.sim.state === 'running' || this.sim.state === 'paused') {
      this.ui.applySettings(this.save.get().settings);
    }
  }

  // ---------------------------------------------------------------------------
  // Match lifecycle
  // ---------------------------------------------------------------------------

  startMatch(options?: { difficulty?: DifficultyId; seed?: number; botCount?: number }): void {
    window.clearTimeout(this.gameOverTimer);
    this.audio.unlock();
    const data = this.save.get();
    const difficulty = options?.difficulty ?? data.difficulty;
    const seed = options?.seed ?? randomSeed();
    const botCount = options?.botCount ?? data.enemyCount;
    const palette = SNAKE_PALETTES.find((p) => p.id === data.selectedSkin) ?? SNAKE_PALETTES[0];
    this.sim.startMatch({ difficulty, seed, playerPalette: palette, botCount });
    this.gameOverShown = false;
    this.input.enabled = true;
    this.input.reset();
    this.scene.onMatchStarted();
    this.ui.showGameHud();
    this.ui.hideToast();
    const touch = typeof window !== 'undefined' && window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
    this.ui.showHint(touch ? 'Drag anywhere to steer · hold BOOST to speed up' : 'WASD / arrows / mouse to steer · Space to boost · Esc to pause', 4500);
    this.audio.play('start');
  }

  pauseGame(): void {
    if (this.sim.state !== 'running') return;
    this.sim.pause();
    this.input.enabled = false;
    this.input.reset();
    this.audio.setBoosting(false);
    this.ui.hideHint();
    this.ui.showPause();
  }

  resumeGame(): void {
    if (this.sim.state !== 'paused') return;
    this.sim.resume();
    this.input.enabled = true;
    this.input.reset();
    this.ui.showGameHud();
  }

  private onPauseKey(): void {
    if (this.sim.state === 'running') this.pauseGame();
    else if (this.sim.state === 'paused' && this.ui.screen === 'pause') this.resumeGame();
  }

  returnToMenu(): void {
    window.clearTimeout(this.gameOverTimer);
    this.sim.stop();
    this.sim.state = 'idle';
    this.input.enabled = false;
    this.input.reset();
    this.audio.setBoosting(false);
    this.ui.hideHint();
    this.ui.showMenu(this.save.get());
  }

  private finishMatch(result: MatchResult): void {
    this.input.enabled = false;
    this.input.reset();
    this.gameOverShown = true;
    const outcome = this.save.recordMatch({
      score: result.score,
      maxLength: result.maxLength,
      survivalTime: result.survivalTime,
      kills: result.kills,
      difficulty: result.difficulty,
    });
    this.ui.showGameOver(result, CAUSE_TEXT[this.lastDeathCause] ?? '', outcome);
    if (outcome.unlockedSkins.length > 0) this.audio.play('unlock');
  }

  // ---------------------------------------------------------------------------
  // SceneHost
  // ---------------------------------------------------------------------------

  getQuality(): VisualQuality {
    return this.save.get().settings.visualQuality;
  }

  getShowMinimap(): boolean {
    return this.save.get().settings.showMinimap;
  }

  isSuhanaWalkOn(): boolean {
    return this.save.get().settings.suhanaWalkOn;
  }

  setHud(state: HudState): void {
    this.ui.updateHud(state);
  }

  handleEvent(ev: SimEvent): void {
    const settings = this.save.get().settings;
    switch (ev.type) {
      case 'food':
        if (ev.isPlayer) this.audio.play(ev.kind === 'large' ? 'large' : 'food');
        break;
      case 'death': {
        if (ev.isPlayer) {
          this.lastDeathCause = ev.cause;
          this.input.enabled = false;
          this.audio.setBoosting(false);
          this.audio.play('death');
          vibrate(140, settings.vibrationOn);
          window.clearTimeout(this.gameOverTimer);
          this.gameOverTimer = window.setTimeout(() => {
            if (this.sim.state === 'over' && !this.gameOverShown) {
              this.finishMatch(this.sim.getPlayerResult());
            }
          }, 650);
        } else if (ev.killerId === 0) {
          const victim = this.sim.snakes[ev.snakeId];
          const bonus = this.config.scoring.killBonus;
          this.audio.play('kill');
          vibrate(45, settings.vibrationOn);
          this.ui.showToast(`Eliminated ${victim ? victim.name : 'rival'}  +${bonus}`, undefined, undefined, 1700);
        }
        break;
      }
      case 'powerup':
        if (ev.isPlayer) {
          this.audio.play('unlock');
          vibrate(30, settings.vibrationOn);
          this.ui.showToast(`${ABILITY_LABELS[ev.kind]}!`, undefined, undefined, 1200);
        }
        break;
      case 'shieldBreak':
        if (ev.isPlayer) {
          this.audio.play('large');
          vibrate(40, settings.vibrationOn);
          this.ui.showToast('Shield broken', undefined, undefined, 1200);
        }
        break;
      case 'gameover':
        this.lastDeathCause = this.lastDeathCause || 'body';
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Browser lifecycle
  // ---------------------------------------------------------------------------

  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      if (this.autoPauseEnabled && this.sim.state === 'running') {
        this.pauseGame();
        this.input.reset();
      }
      if (this.sim.state === 'running' || this.sim.state === 'paused') this.audio.setBoosting(false);
    }
  };

  private onPageHide = (): void => {
    this.audio.setBoosting(false);
  };

  // ---------------------------------------------------------------------------
  // Debug / test API
  // ---------------------------------------------------------------------------

  private exposeDebugApi(): void {
    const self = this;
    const api: SnakeArenaDebugApi = {
      sim: this.sim,
      save: this.save,
      input: this.input,
      perf: this.perf,
      getState() {
        const sim = self.sim;
        const p = sim.player;
        return {
          screen: self.ui.screen,
          skin: self.save.get().selectedSkin,
          simState: sim.state,
          difficulty: sim.difficulty,
          score: sim.playerScore,
          length: p.length,
          maxLength: p.stats.maxLength,
          survivalTime: p.stats.timeAlive,
          kills: p.stats.kills,
          foodEaten: p.stats.foodEaten,
          growth: p.stats.growthCollected,
          pendingGrowth: p.pendingGrowth,
          boosting: p.boosting,
          alive: p.alive,
          x: p.x,
          y: p.y,
          angle: p.angle,
          aliveBots: sim.aliveBotCount,
          botCount: sim.slots.length,
          foodCount: sim.food.count,
          simTime: sim.time,
          renderer: self.game ? (self.game.renderer ? self.game.renderer.type : -1) : -1,
          abilities: {
            shield: p.shield,
            speed: p.speedTimer,
            double: p.doubleFoodTimer,
            invincible: p.invincibleTimer,
          },
          powerups: sim.powerups.count,
          camera: self.scene.cameraView,
          input: self.input.debug,
          perf: self.perf.sample,
        };
      },
      startMatch(options) {
        self.startMatch(options);
      },
      pause() {
        self.pauseGame();
      },
      resume() {
        self.resumeGame();
      },
      toMenu() {
        self.returnToMenu();
      },
      killPlayer() {
        self.sim.debugKillPlayer();
      },
      killSnake(id: number) {
        self.sim.debugKillSnake(id);
      },
      grantAbility(kind: AbilityKind) {
        self.sim.debugGrantAbility(kind);
      },
      setPlayerInput(angle: number | null, boost: boolean) {
        self.input.setForced(angle, boost, true);
      },
      clearPlayerInput() {
        self.input.setForced(null, false, false);
      },
      clearAutoPause() {
        self.autoPauseEnabled = false;
      },
    };
    window.__snakeArena = api;
  }
}
