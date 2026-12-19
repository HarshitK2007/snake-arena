import { describe, expect, it } from 'vitest';
import {
  MemoryStorage,
  SaveManager,
  defaultSaveData,
  defaultSettings,
  sanitizeSave,
  sanitizeSettings,
  SAVE_KEY,
  type StorageLike,
} from '../../src/storage/SaveManager';

describe('SaveManager', () => {
  it('returns safe defaults when nothing is stored', () => {
    const mgr = new SaveManager(new MemoryStorage());
    const d = mgr.get();
    expect(d.version).toBe(1);
    expect(d.bestScore).toBe(0);
    expect(d.difficulty).toBe('normal');
    expect(d.settings).toEqual(defaultSettings());
    expect(d.unlockedSkins).toContain('lime');
    expect(d.selectedSkin).toBe('lime');
    expect(d.totalMatches).toBe(0);
  });

  it('persists across instances', () => {
    const storage = new MemoryStorage();
    const a = new SaveManager(storage);
    a.setDifficulty('hard');
    a.updateSettings({ soundOn: false, sensitivity: 1.25, leftHanded: true });
    a.recordMatch({ score: 500, maxLength: 120, survivalTime: 88, kills: 3, difficulty: 'hard' });

    const b = new SaveManager(storage);
    expect(b.get().difficulty).toBe('hard');
    expect(b.get().settings.soundOn).toBe(false);
    expect(b.get().settings.sensitivity).toBe(1.25);
    expect(b.get().settings.leftHanded).toBe(true);
    expect(b.get().bestScore).toBe(500);
    expect(b.get().longestSnake).toBe(120);
    expect(b.get().longestTime).toBe(88);
    expect(b.get().totalMatches).toBe(1);
    expect(b.get().totalKills).toBe(3);
  });

  it('recovers from corrupt JSON', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '{not valid json!!');
    const mgr = new SaveManager(storage);
    expect(mgr.recoveredFromCorruption).toBe(true);
    expect(mgr.get()).toEqual(defaultSaveData());
    // Further saves work again.
    mgr.setDifficulty('easy');
    expect(new SaveManager(storage).get().difficulty).toBe('easy');
  });

  it('recovers from non-object JSON and wrong field types', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, '"hello"');
    const mgr = new SaveManager(storage);
    expect(mgr.recoveredFromCorruption).toBe(true);
    expect(mgr.get().bestScore).toBe(0);

    const repaired = sanitizeSave({
      bestScore: 'lots',
      longestSnake: -50,
      longestTime: Number.NaN,
      totalMatches: 3.7,
      totalKills: Infinity,
      difficulty: 'impossible',
      selectedSkin: 'not-a-skin',
      unlockedSkins: 'nope',
      settings: { soundOn: 'yes', sensitivity: 99, visualQuality: 'ultra', leftHanded: 1, showMinimap: null },
    });
    expect(repaired.bestScore).toBe(0);
    expect(repaired.longestSnake).toBe(0);
    expect(repaired.longestTime).toBe(0);
    expect(repaired.totalMatches).toBe(3);
    expect(repaired.totalKills).toBe(0);
    expect(repaired.difficulty).toBe('normal');
    expect(repaired.selectedSkin).toBe('lime');
    expect(repaired.settings.soundOn).toBe(true);
    expect(repaired.settings.sensitivity).toBeLessThanOrEqual(1.5);
    expect(repaired.settings.sensitivity).toBeGreaterThanOrEqual(0.5);
    expect(repaired.settings.visualQuality).toBe('high');
    expect(repaired.settings.leftHanded).toBe(false);
    expect(repaired.settings.showMinimap).toBe(true);
  });

  it('stores the enemy count, clamps it to 4..24 and defaults it to 12', () => {
    expect(defaultSaveData().enemyCount).toBe(12);
    const storage = new MemoryStorage();
    const mgr = new SaveManager(storage);
    mgr.setEnemyCount(18);
    expect(mgr.get().enemyCount).toBe(18);
    expect(new SaveManager(storage).get().enemyCount).toBe(18);
    mgr.setEnemyCount(100);
    expect(mgr.get().enemyCount).toBe(24);
    mgr.setEnemyCount(0);
    expect(mgr.get().enemyCount).toBe(4);
    mgr.setEnemyCount(Number.NaN);
    expect(mgr.get().enemyCount).toBe(4);
    // Bad values in stored data fall back or clamp.
    expect(sanitizeSave({ enemyCount: 'lots' }).enemyCount).toBe(12);
    expect(sanitizeSave({ enemyCount: 999 }).enemyCount).toBe(24);
    expect(sanitizeSave({ enemyCount: -5 }).enemyCount).toBe(4);
    expect(sanitizeSave({ enemyCount: 13.9 }).enemyCount).toBe(13);
  });

  it('validates settings strictly', () => {
    const s = sanitizeSettings({ sensitivity: 0.01, visualQuality: 'low', vibrationOn: false });
    expect(s.sensitivity).toBe(0.5);
    expect(s.visualQuality).toBe('low');
    expect(s.vibrationOn).toBe(false);
    expect(s.soundOn).toBe(true);
  });

  it('ignores unknown skins and locked skin selection', () => {
    const mgr = new SaveManager(new MemoryStorage());
    expect(mgr.selectSkin('violet')).toBe(false);
    expect(mgr.get().selectedSkin).toBe('lime');
    expect(mgr.selectSkin('azure')).toBe(true);
    expect(mgr.get().selectedSkin).toBe('azure');
    const data = sanitizeSave({ selectedSkin: 'violet', unlockedSkins: ['violet', 'hacker-skin', 42] });
    expect(data.unlockedSkins).toContain('violet');
    expect(data.unlockedSkins).not.toContain('hacker-skin');
    expect(data.selectedSkin).toBe('violet');
  });

  it('tracks record outcomes and unlocks skins by best score', () => {
    const mgr = new SaveManager(new MemoryStorage());
    const first = mgr.recordMatch({ score: 100, maxLength: 55, survivalTime: 30, kills: 1, difficulty: 'normal' });
    expect(first.newBestScore).toBe(true);
    expect(first.newLongestSnake).toBe(true);
    expect(first.newLongestTime).toBe(true);
    expect(first.unlockedSkins).toEqual([]);
    expect(mgr.get().totalMatches).toBe(1);

    const worse = mgr.recordMatch({ score: 50, maxLength: 40, survivalTime: 20, kills: 0, difficulty: 'normal' });
    expect(worse.newBestScore).toBe(false);
    expect(worse.newLongestSnake).toBe(false);
    expect(mgr.get().bestScore).toBe(100); // records are kept
    expect(mgr.get().totalMatches).toBe(2);
    expect(mgr.get().totalKills).toBe(1);

    const big = mgr.recordMatch({ score: 2500, maxLength: 300, survivalTime: 200, kills: 5, difficulty: 'hard' });
    expect(big.newBestScore).toBe(true);
    expect(big.unlockedSkins).toEqual(expect.arrayContaining(['coral', 'violet']));
    expect(big.unlockedSkins).not.toContain('ember'); // needs 4000
    expect(mgr.get().unlockedSkins).toContain('violet');
  });

  it('special face skins unlock only with the right name and are never unlocked by score', () => {
    const mem = new MemoryStorage();
    const mgr = new SaveManager(mem);
    // Free to unlock, but locked at the start.
    expect(mgr.get().unlockedSkins).not.toContain('suhana');
    expect(mgr.get().unlockedSkins).not.toContain('garima');
    expect(mgr.get().unlockedSkins).not.toContain('jiya');
    expect(mgr.get().unlockedSkins).not.toContain('modi');
    expect(mgr.get().unlockedSkins).not.toContain('dhruv');
    expect(mgr.get().unlockedSkins).not.toContain('harshit');
    // A high score unlocks score skins, never the face skins.
    const big = mgr.recordMatch({ score: 99999, maxLength: 600, survivalTime: 300, kills: 10, difficulty: 'hard' });
    expect(big.unlockedSkins).not.toContain('suhana');
    expect(mgr.get().unlockedSkins).not.toContain('garima');
    expect(mgr.get().unlockedSkins).not.toContain('modi');
    expect(sanitizeSave({ bestScore: 99999 }).unlockedSkins).not.toContain('suhana');
    expect(sanitizeSave({ bestScore: 99999 }).unlockedSkins).not.toContain('modi');
    // Wrong names and normal skins fail.
    expect(mgr.unlockSpecialSkin('suhana', 'Suhanaa')).toBe(false);
    expect(mgr.unlockSpecialSkin('suhana', '')).toBe(false);
    expect(mgr.unlockSpecialSkin('lime', 'lime')).toBe(false);
    expect(mgr.get().unlockedSkins).not.toContain('suhana');
    // Case and outer spaces do not matter; the snake is selected after unlock.
    expect(mgr.unlockSpecialSkin('suhana', '  SUHANA ')).toBe(true);
    expect(mgr.get().selectedSkin).toBe('suhana');
    expect(mgr.unlockSpecialSkin('garima', 'Garima')).toBe(true);
    expect(mgr.unlockSpecialSkin('jiya', 'jIyA')).toBe(true);
    // The god snake needs the code "godmodi", not the snake name "modi".
    expect(mgr.unlockSpecialSkin('modi', 'modi')).toBe(false);
    expect(mgr.unlockSpecialSkin('modi', 'god')).toBe(false);
    expect(mgr.get().unlockedSkins).not.toContain('modi');
    expect(mgr.unlockSpecialSkin('modi', '  GODMODI ')).toBe(true);
    expect(mgr.get().selectedSkin).toBe('modi');
    // Dhruv and Harshit also unlock only with their own names.
    expect(mgr.unlockSpecialSkin('dhruv', 'harshit')).toBe(false);
    expect(mgr.unlockSpecialSkin('harshit', 'dhruv')).toBe(false);
    expect(mgr.unlockSpecialSkin('dhruv', ' DHRUV ')).toBe(true);
    expect(mgr.unlockSpecialSkin('harshit', 'Harshit')).toBe(true);
    expect(mgr.get().selectedSkin).toBe('harshit');
    // Saved state keeps the unlocked skins and selection.
    mgr.selectSkin('suhana');
    const reloaded = new SaveManager(mem);
    expect(reloaded.get().unlockedSkins).toEqual(expect.arrayContaining(['suhana', 'garima', 'jiya', 'modi', 'dhruv', 'harshit']));
    expect(reloaded.get().selectedSkin).toBe('suhana');
  });

  it('resetProgress clears records and unlocked snakes but keeps settings and menu choices', () => {
    const mem = new MemoryStorage();
    const mgr = new SaveManager(mem);
    mgr.updateSettings({ soundOn: false, vibrationOn: false, leftHanded: true });
    mgr.setDifficulty('hard');
    mgr.setEnemyCount(18);
    mgr.recordMatch({ score: 99999, maxLength: 500, survivalTime: 300, kills: 12, difficulty: 'hard' });
    expect(mgr.unlockSpecialSkin('modi', 'godmodi')).toBe(true);
    expect(mgr.get().unlockedSkins).toEqual(expect.arrayContaining(['modi', 'ember', 'violet']));

    mgr.resetProgress();
    const d = mgr.get();
    expect(d.bestScore).toBe(0);
    expect(d.longestSnake).toBe(0);
    expect(d.longestTime).toBe(0);
    expect(d.totalMatches).toBe(0);
    expect(d.totalKills).toBe(0);
    expect(d.unlockedSkins).toEqual(['lime', 'azure', 'amber']);
    expect(d.selectedSkin).toBe('lime');
    // Settings and menu choices stay.
    expect(d.settings.soundOn).toBe(false);
    expect(d.settings.vibrationOn).toBe(false);
    expect(d.settings.leftHanded).toBe(true);
    expect(d.difficulty).toBe('hard');
    expect(d.enemyCount).toBe(18);
    // Saved on disk, so a reload stays reset.
    const reloaded = new SaveManager(mem);
    expect(reloaded.get().bestScore).toBe(0);
    expect(reloaded.get().unlockedSkins).toEqual(['lime', 'azure', 'amber']);
    expect(reloaded.get().settings.leftHanded).toBe(true);
  });

  it('falls back to memory when storage is unavailable or throws', () => {
    const throwing: StorageLike = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('quota');
      },
      removeItem() {
        throw new Error('denied');
      },
    };
    const mgr = new SaveManager(throwing);
    expect(mgr.get().bestScore).toBe(0);
    expect(mgr.save()).toBe(false);
    mgr.setDifficulty('hard'); // must not throw
    expect(mgr.get().difficulty).toBe('hard');
  });

  it('handles null storage (unavailable localStorage)', () => {
    const mgr = new SaveManager(null);
    expect(mgr.get()).toEqual(defaultSaveData());
    expect(mgr.save()).toBe(true); // memory fallback
  });
});
