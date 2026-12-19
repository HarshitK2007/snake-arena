import type { AbilityKind, DifficultyId, Palette } from '../config';
import {
  ABILITY_LABELS,
  ABILITY_ORDER,
  ENEMY_COUNT_MAX,
  ENEMY_COUNT_MIN,
  SNAKE_PALETTES,
} from '../config';
import type { MatchResult } from '../world/Simulation';
import type { MatchRecordOutcome, SaveData, Settings, VisualQuality } from '../storage/SaveManager';

export type ScreenName = 'menu' | 'pause' | 'gameover' | 'settings';

export interface UIActions {
  onPlay: () => void;
  onSelectDifficulty: (difficulty: DifficultyId) => void;
  /** New enemy count from the menu counter (already clamped by the UI). */
  onSelectEnemyCount: (count: number) => void;
  onPauseClick: () => void;
  onResume: () => void;
  onRestart: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onReturnToMenu: () => void;
  onRestartFromGameOver: () => void;
  onSettingsChange: (patch: Partial<Settings>) => void;
  onSelectSkin: (id: string) => void;
  /** Try to unlock a hidden special skin with the entered code. Returns the unlocked palette id, or null. */
  onUnlockSpecialSkin: (code: string) => string | null;
  /** Clear records and unlocked snakes (settings stay). */
  onResetProgress: () => void;
  onUiSound: () => void;
}

export interface GameOverOptions {
  title?: string;
  reason?: string;
  primaryLabel?: string;
  /** null hides the secondary button. */
  secondaryLabel?: string | null;
}

const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

const DIFFICULTY_HINTS: Record<DifficultyId, string> = {
  easy: 'Relaxed rivals. Learn the ropes.',
  normal: 'Balanced rivals. A fair fight.',
  hard: 'Sharp, aggressive hunters. Stay alert.',
};

export interface HudAbility {
  kind: AbilityKind;
  /** Seconds left until the ability runs out. */
  time: number | null;
}

export interface HudLeader {
  id: number;
  /** "You" for the player, the snake name for bots. */
  name: string;
  length: number;
  /** CSS colour (#rrggbb) from the snake palette. */
  color: string;
  /** CSS gradient for the dot of special face snakes. */
  gradient?: string;
  you: boolean;
}

export interface HudState {
  score: number;
  length: number;
  time: number;
  boostFraction: number;
  boosting: boolean;
  abilities: HudAbility[];
  /** Seconds left of Suhana's 4x score boost (0 = hidden). */
  scoreBoost?: number;
  /** Top 5 living snakes, longest first. */
  leaders: HudLeader[];
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

function $<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing UI element #${id}`);
  return node as T;
}

/** DOM based menus, HUD and overlays. Contains no gameplay logic. */
export class UIManager {
  readonly boostButton = $<HTMLButtonElement>('btn-boost');
  readonly joystickBase = $<HTMLDivElement>('joystick-base');
  readonly joystickKnob = $<HTMLDivElement>('joystick-knob');
  readonly hud = $<HTMLDivElement>('hud');
  readonly minimapWrap = $<HTMLDivElement>('minimap-wrap');
  readonly minimapCanvas = $<HTMLCanvasElement>('minimap');

  private readonly screens: Record<ScreenName, HTMLElement> = {
    menu: $<HTMLElement>('screen-menu'),
    pause: $<HTMLElement>('screen-pause'),
    gameover: $<HTMLElement>('screen-gameover'),
    settings: $<HTMLElement>('screen-settings'),
  };
  private readonly hudScore = $('hud-score');
  private readonly hudLength = $('hud-length');
  private readonly hudTime = $('hud-time');
  private readonly boostFill = $('boost-fill');
  private readonly boostMeter = $('boost-meter');
  private readonly hudHint = $('hud-hint');
  private readonly menuBest = $('menu-best');
  private readonly skinsWrap = $('menu-skins');
  private readonly difficultyHint = $('difficulty-hint');
  private readonly enemyCountEl = $('enemy-count');
  private readonly enemyMinus = $<HTMLButtonElement>('enemy-minus');
  private readonly enemyPlus = $<HTMLButtonElement>('enemy-plus');
  private readonly toastEl = $('toast');
  private enemyCount = 12;

  private readonly setSound = $<HTMLInputElement>('set-sound');
  private readonly setSuhanaWalk = $<HTMLInputElement>('set-suhana-walk');
  private readonly setVibration = $<HTMLInputElement>('set-vibration');
  private readonly setMinimap = $<HTMLInputElement>('set-minimap');
  private readonly setLeftHanded = $<HTMLInputElement>('set-lefthanded');
  private readonly setSensitivity = $<HTMLInputElement>('set-sensitivity');
  private readonly setSensValue = $('set-sens-value');
  private readonly resetConfirm = $<HTMLDivElement>('reset-confirm');
  private readonly btnResetProgress = $<HTMLButtonElement>('btn-reset-progress');
  private readonly btnResetConfirm = $<HTMLButtonElement>('btn-reset-confirm');
  private readonly btnResetCancel = $<HTMLButtonElement>('btn-reset-cancel');
  private readonly qualityBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn'));
  private readonly diffBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.diff-btn'));
  private readonly leaderList = $<HTMLOListElement>('leaderboard');
  private readonly fullscreenBtn = $<HTMLButtonElement>('btn-fullscreen');
  private readonly unlockModal = $<HTMLDivElement>('unlock-modal');
  private readonly unlockCard = $<HTMLDivElement>('unlock-card');
  private readonly unlockFace = $<HTMLImageElement>('unlock-face');
  private readonly unlockMystery = $('unlock-mystery');
  private readonly unlockTitle = $('unlock-title');
  private readonly unlockHint = $('unlock-hint');
  private readonly unlockForm = $<HTMLFormElement>('unlock-form');
  private readonly unlockInput = $<HTMLInputElement>('unlock-input');
  private readonly unlockError = $('unlock-error');
  private readonly unlockCancel = $<HTMLButtonElement>('unlock-cancel');
  private readonly unlockFx = $<HTMLDivElement>('unlock-fx');
  private unlockTimer = 0;
  private unlocking = false;

  private readonly btnAgain = $<HTMLButtonElement>('btn-again');
  private readonly btnGoMenu = $<HTMLButtonElement>('btn-go-menu');
  private readonly btnResume = $<HTMLButtonElement>('btn-resume');
  
  private currentScreen: ScreenName | null = null;
  private settingsReturn: ScreenName = 'menu';
  private toastTimer = 0;
  private hintTimer = 0;
  private lastHud = { score: -1, length: -1, time: '', boost: -1, low: false, boosting: false, abilities: '', kota: -1, leaders: '' };
  private readonly abChips = {} as Record<AbilityKind, HTMLElement>;
  private readonly abTexts = {} as Record<AbilityKind, HTMLElement>;
  private readonly abKota = $('ab-kota');
  private readonly abKotaText = $('ab-kota-text');

  constructor(private readonly actions: UIActions) {
    for (const kind of ABILITY_ORDER) {
      this.abChips[kind] = $(`ab-${kind}`);
      this.abTexts[kind] = $(`ab-${kind}-text`);
    }
    this.bind();
  }

  private bind(): void {
    const click = (el: HTMLElement, fn: () => void) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        this.actions.onUiSound();
        fn();
      });
    };
    click($('btn-play'), () => this.actions.onPlay());
    click($('btn-pause'), () => this.actions.onPauseClick());
    click($('btn-resume'), () => this.actions.onResume());
    click($('btn-restart'), () => this.actions.onRestart());
    click($('btn-pause-settings'), () => this.actions.onOpenSettings());
    click($('btn-pause-menu'), () => this.actions.onReturnToMenu());
    click($('btn-again'), () => this.actions.onRestartFromGameOver());
    click($('btn-go-menu'), () => this.actions.onReturnToMenu());
    click($('btn-settings'), () => this.actions.onOpenSettings());
    click($('btn-settings-back'), () => this.actions.onCloseSettings());
    click(this.btnResetProgress, () => this.resetConfirm.classList.remove('hidden'));
    click(this.btnResetCancel, () => this.resetConfirm.classList.add('hidden'));
    click(this.btnResetConfirm, () => {
      this.actions.onResetProgress();
      this.resetConfirm.classList.add('hidden');
      this.showToast('Progress reset.');
    });

    for (const btn of this.diffBtns) {
      click(btn, () => {
        const d = btn.dataset.difficulty as DifficultyId;
        if (d) this.actions.onSelectDifficulty(d);
      });
    }

    // Enemy counter: − and + step the count inside the allowed range.
    click(this.enemyMinus, () => {
      if (this.enemyCount > ENEMY_COUNT_MIN) this.actions.onSelectEnemyCount(this.enemyCount - 1);
    });
    click(this.enemyPlus, () => {
      if (this.enemyCount < ENEMY_COUNT_MAX) this.actions.onSelectEnemyCount(this.enemyCount + 1);
    });

    this.setupFullscreen();

    // Secret name unlock for special face snakes.
    this.unlockForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitUnlock();
    });
    this.unlockCancel.addEventListener('click', () => {
      this.actions.onUiSound();
      this.closeUnlock();
    });
    this.unlockModal.addEventListener('click', (e) => {
      if (e.target === this.unlockModal) {
        this.actions.onUiSound();
        this.closeUnlock();
      }
    });
    this.unlockModal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeUnlock();
      }
    });

    // Settings controls fire on change (no click sound needed).
    this.setSound.addEventListener('change', () => this.actions.onSettingsChange({ soundOn: this.setSound.checked }));
    this.setSuhanaWalk.addEventListener('change', () =>
      this.actions.onSettingsChange({ suhanaWalkOn: this.setSuhanaWalk.checked }),
    );
    this.setVibration.addEventListener('change', () =>
      this.actions.onSettingsChange({ vibrationOn: this.setVibration.checked }),
    );
    this.setMinimap.addEventListener('change', () =>
      this.actions.onSettingsChange({ showMinimap: this.setMinimap.checked }),
    );
    this.setLeftHanded.addEventListener('change', () =>
      this.actions.onSettingsChange({ leftHanded: this.setLeftHanded.checked }),
    );
    this.setSensitivity.addEventListener('input', () => {
      const value = Number(this.setSensitivity.value);
      this.setSensValue.textContent = `${value.toFixed(2).replace(/0$/, '')}×`;
      this.actions.onSettingsChange({ sensitivity: value });
    });
    for (const btn of this.qualityBtns) {
      btn.addEventListener('click', () => {
        this.actions.onUiSound();
        const q = btn.dataset.quality as VisualQuality;
        this.actions.onSettingsChange({ visualQuality: q });
      });
    }
  }

  /** Fullscreen toggle for handheld devices (touch screens with Fullscreen API support). */
  private setupFullscreen(): void {
    const btn = this.fullscreenBtn;
    const supported = typeof document !== 'undefined' && document.fullscreenEnabled === true;
    const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
    if (!supported || !touch) {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.remove('hidden');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      this.actions.onUiSound();
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => undefined);
      } else {
        void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => undefined);
      }
    });
    document.addEventListener('fullscreenchange', () => {
      const on = Boolean(document.fullscreenElement);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Enter fullscreen');
      btn.title = on ? 'Exit fullscreen' : 'Fullscreen';
    });
  }

  // ---------------------------------------------------------------------------
  // Screen management
  // ---------------------------------------------------------------------------

  showScreen(name: ScreenName | null): void {
    for (const key of Object.keys(this.screens) as ScreenName[]) {
      this.screens[key].classList.toggle('hidden', key !== name);
    }
    this.currentScreen = name;
    this.screens.settings.classList.toggle('hidden', name !== 'settings');
    document.body.classList.toggle('playing', name === null);
  }

  get screen(): ScreenName | null {
    return this.currentScreen;
  }

  showMenu(data: SaveData): void {
    this.showScreen('menu');
    this.hud.classList.add('hidden');
    this.refreshSaveView(data);
  }

  showSettings(from: ScreenName, settings: Settings): void {
    this.settingsReturn = from;
    this.resetConfirm.classList.add('hidden');
    this.showScreen('settings');
    this.refreshSettingsView(settings);
  }

  closeSettings(settings: Settings): void {
    this.refreshSettingsView(settings);
    this.showScreen(this.settingsReturn);
  }

  showPause(opts?: { canResume?: boolean }): void {
    this.btnResume.classList.toggle('hidden', opts?.canResume === false);
    this.showScreen('pause');
  }

  showGameOver(result: MatchResult, cause: string, outcome: MatchRecordOutcome, opts?: GameOverOptions): void {
    this.showScreen('gameover');
    this.hud.classList.add('hidden');
    $('go-title').textContent = opts?.title ?? 'Eliminated';
    $('go-reason').textContent = opts?.reason ?? cause;
    this.btnAgain.textContent = opts?.primaryLabel ?? 'Play again';
    this.btnAgain.classList.toggle('hidden', opts?.primaryLabel === undefined && false);
    const secondary = opts?.secondaryLabel === undefined ? 'Main menu' : opts.secondaryLabel;
    if (secondary === null) {
      this.btnGoMenu.classList.add('hidden');
    } else {
      this.btnGoMenu.classList.remove('hidden');
      this.btnGoMenu.textContent = secondary;
    }
    $('go-score').textContent = String(result.score);
    $('go-length').textContent = String(result.maxLength);
    $('go-time').textContent = formatTime(result.survivalTime);
    $('go-kills').textContent = String(result.kills);
    $('go-best').textContent = String(outcome.data.bestScore);
    $('go-newbest').classList.toggle('hidden', !outcome.newBestScore);
    const unlockEl = $('go-unlock');
    if (outcome.unlockedSkins.length > 0) {
      const names = outcome.unlockedSkins
        .map((id) => SNAKE_PALETTES.find((p) => p.id === id)?.name ?? id)
        .join(', ');
      unlockEl.textContent = `New snake color unlocked: ${names}`;
      unlockEl.classList.remove('hidden');
    } else {
      unlockEl.classList.add('hidden');
    }
  }

  showGameHud(): void {
    this.showScreen(null);
    this.hud.classList.remove('hidden');
    document.body.classList.add('playing');
    this.lastHud = { score: -1, length: -1, time: '', boost: -1, low: false, boosting: false, abilities: '', kota: -1, leaders: '' };
  }

  hideHud(): void {
    this.hud.classList.add('hidden');
    document.body.classList.remove('playing');
  }

  /** Update menu values (best score, difficulty, skins). */
  refreshSaveView(data: SaveData): void {
    this.menuBest.textContent = String(data.bestScore);
    for (const btn of this.diffBtns) {
      const selected = btn.dataset.difficulty === data.difficulty;
      btn.classList.toggle('selected', selected);
      btn.setAttribute('aria-checked', String(selected));
    }
    this.difficultyHint.textContent = DIFFICULTY_HINTS[data.difficulty];
    this.enemyCount = data.enemyCount;
    this.enemyCountEl.textContent = String(data.enemyCount);
    this.enemyMinus.disabled = data.enemyCount <= ENEMY_COUNT_MIN;
    this.enemyPlus.disabled = data.enemyCount >= ENEMY_COUNT_MAX;
    this.renderSkins(data);
    this.applySettings(data.settings);
  }

  private renderSkins(data: SaveData): void {
    this.skinsWrap.replaceChildren();
    for (const palette of SNAKE_PALETTES) {
      const unlocked = data.unlockedSkins.includes(palette.id);
      const special = Boolean(palette.unlockName);
      // Locked special skins stay hidden: one mystery button stands for all of them.
      if (special && !unlocked) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `skin-btn${special ? ' special' : ''}${palette.id === data.selectedSkin ? ' selected' : ''}${unlocked ? '' : ' locked'}`;
      btn.dataset.skin = palette.id;
      const lockText = `locked until score ${palette.unlockScore}`;
      btn.setAttribute('aria-label', unlocked ? `${palette.name} snake` : `${palette.name} - ${lockText}`);
      btn.title = unlocked ? palette.name : `${palette.name} (${lockText})`;
      if (special && palette.face) {
        const img = document.createElement('img');
        img.className = 'skin-face';
        img.src = palette.face;
        img.alt = '';
        img.draggable = false;
        btn.appendChild(img);
      } else {
        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        swatch.style.background = palette.gradient
          ? `linear-gradient(135deg, ${palette.gradient.map(hex).join(', ')})`
          : hex(palette.body);
        btn.appendChild(swatch);
      }
      btn.addEventListener('click', () => {
        this.actions.onUiSound();
        if (!unlocked) {
          this.showToast(`Reach a best score of ${palette.unlockScore} to unlock ${palette.name}`);
          return;
        }
        this.actions.onSelectSkin(palette.id);
      });
      this.skinsWrap.appendChild(btn);
    }
    // One hidden snake button while any secret snake is still locked. No face,
    // no name and no hint: the player has to think of the code.
    if (SNAKE_PALETTES.some((p) => p.unlockName && !data.unlockedSkins.includes(p.id))) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skin-btn special mystery';
      btn.dataset.skin = 'secret';
      btn.setAttribute('aria-label', 'Secret snake - locked');
      btn.title = 'Secret snake';
      const mark = document.createElement('span');
      mark.className = 'mystery-mark';
      mark.textContent = '?';
      btn.appendChild(mark);
      btn.addEventListener('click', () => {
        this.actions.onUiSound();
        this.openMystery();
      });
      this.skinsWrap.appendChild(btn);
    }
  }

  // ---------------------------------------------------------------------------
  // Secret code unlock (hidden face snakes)
  // ---------------------------------------------------------------------------

  private openMystery(): void {
    this.unlocking = false;
    window.clearTimeout(this.unlockTimer);
    // Hidden state: a question mark, no face and no name.
    this.unlockFace.classList.add('hidden');
    this.unlockFace.removeAttribute('src');
    this.unlockFace.alt = '';
    this.unlockMystery.classList.remove('hidden');
    this.unlockTitle.textContent = 'Secret snake';
    this.unlockHint.classList.remove('hidden');
    this.unlockForm.classList.remove('hidden');
    this.unlockInput.value = '';
    this.unlockInput.placeholder = 'Type code';
    this.unlockError.classList.add('hidden');
    this.unlockCard.classList.remove('unlocked', 'shake');
    this.unlockFx.replaceChildren();
    this.unlockModal.classList.remove('unlocked');
    this.unlockModal.classList.remove('hidden');
    this.unlockInput.focus();
  }

  private closeUnlock(): void {
    if (this.unlocking) return;
    window.clearTimeout(this.unlockTimer);
    this.unlockModal.classList.add('hidden');
    this.unlockModal.classList.remove('unlocked');
    this.unlockCard.classList.remove('unlocked', 'shake');
    this.unlockFx.replaceChildren();
  }

  private submitUnlock(): void {
    if (this.unlocking || this.unlockModal.classList.contains('hidden')) return;
    this.actions.onUiSound();
    const unlockedId = this.actions.onUnlockSpecialSkin(this.unlockInput.value);
    const palette = unlockedId ? SNAKE_PALETTES.find((p) => p.id === unlockedId) : undefined;
    if (!palette) {
      this.unlockError.classList.remove('hidden');
      this.unlockCard.classList.remove('shake');
      void this.unlockCard.offsetWidth; // restart the shake animation
      this.unlockCard.classList.add('shake');
      this.unlockInput.focus();
      this.unlockInput.select();
      return;
    }
    this.unlockError.classList.add('hidden');
    this.playUnlockAnimation(palette);
  }

  /** Celebration after the right code: reveal the face and name, glow and confetti. */
  private playUnlockAnimation(palette: Palette): void {
    this.unlocking = true;
    if (palette.face) this.unlockFace.src = palette.face;
    this.unlockFace.alt = `${palette.name} face`;
    this.unlockFace.classList.remove('hidden');
    this.unlockMystery.classList.add('hidden');
    this.unlockTitle.textContent = `${palette.name} unlocked!`;
    this.unlockHint.classList.add('hidden');
    this.unlockForm.classList.add('hidden');
    this.unlockInput.blur();
    this.unlockModal.classList.add('unlocked');
    this.unlockCard.classList.add('unlocked');
    const stops = palette.gradient ?? [palette.body, palette.head];
    const colors = [...stops, 0xffffff, 0xfde047].map(hex);
    const pieces: HTMLElement[] = [];
    for (let i = 0; i < 30; i++) {
      const piece = document.createElement('span');
      const angle = (Math.PI * 2 * i) / 30 + Math.random() * 0.3;
      const dist = 120 + Math.random() * 150;
      piece.style.background = colors[i % colors.length];
      piece.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      piece.style.setProperty('--dy', `${Math.sin(angle) * dist + 60}px`);
      piece.style.setProperty('--rot', `${Math.round(Math.random() * 720 - 360)}deg`);
      piece.style.animationDelay = `${Math.random() * 0.12}s`;
      pieces.push(piece);
    }
    this.unlockFx.replaceChildren(...pieces);
    this.showToast(`${palette.name} unlocked!`, undefined, undefined, 2600);
    this.unlockTimer = window.setTimeout(() => {
      this.unlocking = false;
      this.closeUnlock();
    }, 1500);
  }

  private refreshSettingsView(settings: Settings): void {
    this.setSound.checked = settings.soundOn;
    this.setSuhanaWalk.checked = settings.suhanaWalkOn;
    this.setVibration.checked = settings.vibrationOn;
    this.setMinimap.checked = settings.showMinimap;
    this.setLeftHanded.checked = settings.leftHanded;
    this.setSensitivity.value = String(settings.sensitivity);
    this.setSensValue.textContent = `${settings.sensitivity.toFixed(2).replace(/0$/, '')}×`;
    for (const btn of this.qualityBtns) {
      btn.classList.toggle('selected', btn.dataset.quality === settings.visualQuality);
    }
  }

  /** Apply layout-affecting settings immediately. */
  applySettings(settings: Settings): void {
    document.body.classList.toggle('left-handed', settings.leftHanded);
    this.minimapWrap.classList.toggle('hidden', !settings.showMinimap);
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------

  updateHud(state: HudState): void {
    const l = this.lastHud;
    if (state.score !== l.score) {
      this.hudScore.textContent = String(state.score);
      l.score = state.score;
    }
    if (state.length !== l.length) {
      this.hudLength.textContent = String(state.length);
      l.length = state.length;
    }
    const timeText = formatTime(state.time);
    if (timeText !== l.time) {
      this.hudTime.textContent = timeText;
      l.time = timeText;
    }
    const frac = Math.round(Math.max(0, Math.min(1, state.boostFraction)) * 100) / 100;
    if (frac !== l.boost) {
      this.boostFill.style.transform = `scaleX(${frac})`;
      l.boost = frac;
    }
    const low = state.boostFraction < 0.25;
    if (low !== l.low) {
      this.boostFill.classList.toggle('low', low);
      l.low = low;
    }
    if (state.boosting !== l.boosting) {
      this.boostMeter.classList.toggle('boosting', state.boosting);
      l.boosting = state.boosting;
    }
    // Active ability chips: show the remaining time in seconds.
    const key = state.abilities.map((a) => `${a.kind}:${a.time === null ? '-' : Math.ceil(a.time)}`).join('|');
    if (key !== l.abilities) {
      l.abilities = key;
      for (const kind of ABILITY_ORDER) {
        const active = state.abilities.find((a) => a.kind === kind);
        const chip = this.abChips[kind];
        if (!active) {
          chip.classList.add('hidden');
          continue;
        }
        chip.classList.remove('hidden');
        this.abTexts[kind].textContent =
          active.time === null ? ABILITY_LABELS[kind] : `${ABILITY_LABELS[kind]} ${Math.ceil(active.time)}s`;
      }
    }
    // Suhana's 4x score boost chip (from a kota ball).
    const boostSecs = state.scoreBoost && state.scoreBoost > 0 ? Math.ceil(state.scoreBoost) : 0;
    if (boostSecs !== l.kota) {
      l.kota = boostSecs;
      this.abKota.classList.toggle('hidden', boostSecs <= 0);
      if (boostSecs > 0) this.abKotaText.textContent = `4× Score ${boostSecs}s`;
    }
    this.updateLeaderboard(state.leaders);
  }

  /** Top 5 list: rank order, colour dot, name ("You" for the player) and length. */
  private updateLeaderboard(leaders: HudLeader[]): void {
    const key = leaders.map((x) => `${x.id}:${x.name}:${x.length}:${x.color}:${x.gradient ?? ''}:${x.you ? 1 : 0}`).join('|');
    if (key === this.lastHud.leaders) return;
    this.lastHud.leaders = key;
    const rows: HTMLLIElement[] = [];
    for (const e of leaders) {
      const li = document.createElement('li');
      if (e.you) li.className = 'you';
      const dot = document.createElement('span');
      dot.className = 'lb-dot';
      dot.style.background = e.gradient ?? e.color;
      const name = document.createElement('span');
      name.className = 'lb-name';
      name.textContent = e.name;
      name.style.color = e.color;
      const len = document.createElement('span');
      len.className = 'lb-len';
      len.textContent = String(e.length);
      li.append(dot, name, len);
      rows.push(li);
    }
    this.leaderList.replaceChildren(...rows);
  }

  showHint(text: string, durationMs = 4500): void {
    this.hudHint.textContent = text;
    this.hudHint.classList.add('show');
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hudHint.classList.remove('show'), durationMs);
  }

  hideHint(): void {
    window.clearTimeout(this.hintTimer);
    this.hudHint.classList.remove('show');
  }

  showToast(text: string, actionLabel?: string, onAction?: () => void, durationMs = 5000): void {
    this.toastEl.replaceChildren();
    const span = document.createElement('span');
    span.textContent = text;
    this.toastEl.appendChild(span);
    if (actionLabel && onAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => {
        onAction();
        this.hideToast();
      });
      this.toastEl.appendChild(btn);
    }
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.hideToast(), durationMs);
  }

  hideToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toastEl.classList.add('hidden');
  }
}
