import type { DifficultyId } from '../config';
import { DIFFICULTY, ENEMY_COUNT_DEFAULT, ENEMY_COUNT_MAX, ENEMY_COUNT_MIN, SNAKE_PALETTES } from '../config';

export type VisualQuality = 'low' | 'medium' | 'high';

export interface Settings {
  soundOn: boolean;
  vibrationOn: boolean;
  /** Joystick sensitivity 0.5 (slow) .. 1.5 (fast). */
  sensitivity: number;
  leftHanded: boolean;
  visualQuality: VisualQuality;
  showMinimap: boolean;
  suhanaWalkOn: boolean;
}

export interface SaveData {
  version: 1;
  bestScore: number;
  longestSnake: number;
  longestTime: number;
  totalMatches: number;
  totalKills: number;
  difficulty: DifficultyId;
  /** Enemy (bot) counter chosen in the menu. */
  enemyCount: number;
  settings: Settings;
  selectedSkin: string;
  unlockedSkins: string[];
}

export interface MatchRecordInput {
  score: number;
  maxLength: number;
  survivalTime: number;
  kills: number;
  difficulty: DifficultyId;
}

export interface MatchRecordOutcome {
  newBestScore: boolean;
  newLongestSnake: boolean;
  newLongestTime: boolean;
  unlockedSkins: string[];
  data: SaveData;
}

export const SAVE_KEY = 'snake-arena-save';
export const SAVE_VERSION = 1;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function defaultSettings(): Settings {
  return {
    soundOn: true,
    vibrationOn: true,
    sensitivity: 1,
    leftHanded: false,
    visualQuality: 'high',
    showMinimap: true,
    suhanaWalkOn: true,
  };
}

export function defaultSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    bestScore: 0,
    longestSnake: 0,
    longestTime: 0,
    totalMatches: 0,
    totalKills: 0,
    difficulty: 'normal',
    enemyCount: ENEMY_COUNT_DEFAULT,
    settings: defaultSettings(),
    selectedSkin: SNAKE_PALETTES[0].id,
    // Special face skins start locked: they need their secret name.
    unlockedSkins: SNAKE_PALETTES.filter((p) => !p.unlockName && p.unlockScore <= 0).map((p) => p.id),
  };
}

function finiteNumber(value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Validate and repair a settings object. */
export function sanitizeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const quality = r.visualQuality;
  return {
    soundOn: bool(r.soundOn, d.soundOn),
    vibrationOn: bool(r.vibrationOn, d.vibrationOn),
    sensitivity: finiteNumber(r.sensitivity, d.sensitivity, 0.5, 1.5),
    leftHanded: bool(r.leftHanded, d.leftHanded),
    visualQuality: quality === 'low' || quality === 'medium' || quality === 'high' ? quality : d.visualQuality,
    showMinimap: bool(r.showMinimap, d.showMinimap),
    suhanaWalkOn: bool(r.suhanaWalkOn, d.suhanaWalkOn),
  };
}

/** Validate and repair a save object (returns defaults for corrupt input). */
export function sanitizeSave(raw: unknown): SaveData {
  const d = defaultSaveData();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const difficulty: DifficultyId =
    typeof r.difficulty === 'string' && r.difficulty in DIFFICULTY ? (r.difficulty as DifficultyId) : d.difficulty;

  const unlocked = new Set<string>(d.unlockedSkins);
  if (Array.isArray(r.unlockedSkins)) {
    for (const id of r.unlockedSkins) {
      if (typeof id === 'string' && SNAKE_PALETTES.some((p) => p.id === id)) unlocked.add(id);
    }
  }
  // Skins earned by score are always unlocked. Special face skins are not.
  const bestScore = Math.floor(finiteNumber(r.bestScore, 0));
  for (const p of SNAKE_PALETTES) if (!p.unlockName && p.unlockScore <= bestScore) unlocked.add(p.id);

  let selectedSkin = typeof r.selectedSkin === 'string' ? r.selectedSkin : d.selectedSkin;
  if (!unlocked.has(selectedSkin)) selectedSkin = d.selectedSkin;

  return {
    version: SAVE_VERSION,
    bestScore,
    longestSnake: Math.floor(finiteNumber(r.longestSnake, 0)),
    longestTime: finiteNumber(r.longestTime, 0),
    totalMatches: Math.floor(finiteNumber(r.totalMatches, 0)),
    totalKills: Math.floor(finiteNumber(r.totalKills, 0)),
    difficulty,
    enemyCount: Math.floor(finiteNumber(r.enemyCount, d.enemyCount, ENEMY_COUNT_MIN, ENEMY_COUNT_MAX)),
    settings: sanitizeSettings(r.settings),
    selectedSkin,
    unlockedSkins: Array.from(unlocked),
  };
}

function detectStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__snake_arena_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}

export class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

/**
 * Versioned LocalStorage persistence with validation, defaults, corruption
 * recovery and an in-memory fallback when storage is unavailable.
 */
export class SaveManager {
  private storage: StorageLike;
  private readonly key: string;
  private data: SaveData;
  /** True when the stored data was corrupt and defaults were restored. */
  recoveredFromCorruption = false;

  constructor(storage?: StorageLike | null, key = SAVE_KEY) {
    const resolved = storage === undefined ? detectStorage() : storage;
    this.storage = resolved ?? new MemoryStorage();
    this.key = key;
    this.data = this.read();
  }

  private read(): SaveData {
    let rawText: string | null = null;
    try {
      rawText = this.storage.getItem(this.key);
    } catch {
      rawText = null;
    }
    if (rawText === null || rawText === '') return defaultSaveData();
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object') {
        this.recoveredFromCorruption = true;
        return defaultSaveData();
      }
      const sanitized = sanitizeSave(parsed);
      return sanitized;
    } catch {
      this.recoveredFromCorruption = true;
      return defaultSaveData();
    }
  }

  get(): SaveData {
    return this.data;
  }

  /** Persist the current data. Returns false if storage failed. */
  save(): boolean {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  /** Update settings and persist. */
  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = sanitizeSettings({ ...this.data.settings, ...patch });
    this.save();
    return this.data.settings;
  }

  setDifficulty(difficulty: DifficultyId): void {
    if (difficulty in DIFFICULTY) {
      this.data.difficulty = difficulty;
      this.save();
    }
  }

  /** Set the enemy count, clamped to the allowed range, and persist. */
  setEnemyCount(count: number): void {
    if (!Number.isFinite(count)) return;
    const next = Math.min(ENEMY_COUNT_MAX, Math.max(ENEMY_COUNT_MIN, Math.floor(count)));
    if (next === this.data.enemyCount) return;
    this.data.enemyCount = next;
    this.save();
  }

  selectSkin(id: string): boolean {
    if (!this.data.unlockedSkins.includes(id)) return false;
    this.data.selectedSkin = id;
    this.save();
    return true;
  }

  /**
   * Unlock a special face skin with its secret name. Case and outer spaces
   * do not matter. On success the skin is saved and selected.
   */
  unlockSpecialSkin(id: string, name: string): boolean {
    const palette = SNAKE_PALETTES.find((p) => p.id === id);
    if (!palette || !palette.unlockName) return false;
    if (name.trim().toLowerCase() !== palette.unlockName) return false;
    if (!this.data.unlockedSkins.includes(id)) this.data.unlockedSkins.push(id);
    this.data.selectedSkin = id;
    this.save();
    return true;
  }

  /** Record a finished match, update records and unlock skins. Returns what changed. */
  recordMatch(result: MatchRecordInput): MatchRecordOutcome {
    const d = this.data;
    const newBestScore = result.score > d.bestScore;
    const newLongestSnake = result.maxLength > d.longestSnake;
    const newLongestTime = result.survivalTime > d.longestTime;
    const before = new Set(d.unlockedSkins);

    d.totalMatches += 1;
    d.totalKills += Math.max(0, Math.floor(result.kills));
    if (newBestScore) d.bestScore = Math.floor(result.score);
    if (newLongestSnake) d.longestSnake = Math.floor(result.maxLength);
    if (newLongestTime) d.longestTime = result.survivalTime;

    for (const p of SNAKE_PALETTES) {
      if (!p.unlockName && p.unlockScore <= d.bestScore && !d.unlockedSkins.includes(p.id)) d.unlockedSkins.push(p.id);
    }
    const unlockedSkins = d.unlockedSkins.filter((id) => !before.has(id));
    this.save();
    return { newBestScore, newLongestSnake, newLongestTime, unlockedSkins, data: d };
  }

  /**
   * Clear progress: records, stats, unlocked snakes and the selected snake.
   * Settings, difficulty and enemy count stay the same.
   */
  resetProgress(): void {
    const { settings, difficulty, enemyCount } = this.data;
    this.data = defaultSaveData();
    this.data.settings = settings;
    this.data.difficulty = difficulty;
    this.data.enemyCount = enemyCount;
    this.save();
  }

  /** Wipe saved data (used by tests). */
  reset(): void {
    this.data = defaultSaveData();
    try {
      this.storage.removeItem(this.key);
    } catch {
      // ignore storage errors on reset
    }
  }
}
