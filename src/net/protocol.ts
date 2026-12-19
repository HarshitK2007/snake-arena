import type { DifficultyId } from '../config';
import { BOT_PALETTES, ROOM_MAX_BOTS, ROOM_MAX_PLAYERS, SNAKE_PALETTES, type Palette } from '../config';
import type { SimEvent } from '../world/Simulation';

/** Multiplayer room protocol: codes, names, palettes and message shapes. */

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;
export const PLAYER_NAME_MAX = 16;

/** Generate a room code such as "K7Q2M". */
export function generateRoomCode(rng: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += ROOM_CODE_ALPHABET[Math.floor(rng() * ROOM_CODE_ALPHABET.length) % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

/** Upper case, letters and digits only (for people who type spaces or dashes). */
export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  return true;
}

/** PeerJS peer id for a room code. */
export function roomPeerId(code: string): string {
  return `snakearena-v1-${code.toLowerCase()}`;
}

/** Clean a player name: no control characters, single spaces, trimmed, max 16 chars. */
export function sanitizePlayerName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PLAYER_NAME_MAX)
    .trim();
}

export function findPaletteById(id: string): Palette | undefined {
  return SNAKE_PALETTES.find((p) => p.id === id) ?? BOT_PALETTES.find((p) => p.id === id);
}

const ROOM_DEFAULT_PALETTE_IDS = ['lime', 'azure', 'amber', 'coral', 'violet'];

/**
 * Pick the snake for a player from the name they typed. A special name
 * (the secret codes, or the special snake's own name) gives that snake with
 * its original abilities. Other names get a plain colour by room slot.
 */
export function paletteForName(name: string, slot: number): Palette {
  const key = sanitizePlayerName(name).toLowerCase();
  if (key) {
    const special = SNAKE_PALETTES.find(
      (p) => p.unlockName !== undefined && (p.unlockName === key || p.name.toLowerCase() === key),
    );
    if (special) return special;
  }
  const n = ROOM_DEFAULT_PALETTE_IDS.length;
  const id = ROOM_DEFAULT_PALETTE_IDS[((slot % n) + n) % n];
  return SNAKE_PALETTES.find((p) => p.id === id) ?? SNAKE_PALETTES[0];
}

export interface LobbyPlayer {
  /** Room slot 0..4. Slot 0 is the host. In a match this is the snake id. */
  index: number;
  name: string;
  paletteId: string;
  special: boolean;
}

export interface LobbyState {
  code: string;
  players: LobbyPlayer[];
  bots: number;
}

export interface RosterEntry {
  id: number;
  name: string;
  paletteId: string;
  human: boolean;
}

export interface StartInfo {
  seed: number;
  difficulty: DifficultyId;
  arenaSize: number;
  humans: LobbyPlayer[];
  roster: RosterEntry[];
  botCount: number;
}

/**
 * Compact snapshot sent from the host to each client ~15 times a second.
 * Numbers are rounded to keep messages small.
 */
export interface Snapshot {
  time: number;
  /** Per snake: [id, x, y, angle, length, flags, shieldT, invT, speedT, doubleT, scoreBoostT, stressT]. */
  s: number[][];
  /** Per human: [growth, kills, bonusScore, foodEaten, maxLength, timeAlive]. */
  h: number[][];
  /** New food: [hostId, kindIndex, x, y, growth, color]. */
  fa?: number[][];
  /** Removed food (host ids). */
  fr?: number[];
  /** Powerups: [hostId, kindIndex, x, y, age, phase]. */
  pw: number[][];
  /** Food shots: [x, y, px, py, vx, vy, remaining, radius, color]. */
  fs: number[][];
  /** Kota balls: [id, x, y, radius, remaining, maxLife, phase]. */
  kb: number[][];
}

export type NetMessage =
  | { t: 'hello'; name: string }
  | { t: 'welcome'; you: number; lobby: LobbyState }
  | { t: 'reject'; reason: string }
  | { t: 'lobby'; lobby: LobbyState }
  | { t: 'start'; info: StartInfo }
  | { t: 'foods'; items: number[][] }
  | { t: 'snap'; snap: Snapshot; ev: SimEvent[] }
  | { t: 'input'; angle: number | null; boost: boolean }
  | { t: 'pause'; on: boolean }
  | { t: 'pauseReq' }
  | { t: 'endRound' }
  | { t: 'leave' }
  | { t: 'closed'; reason?: string };

export { ROOM_MAX_BOTS, ROOM_MAX_PLAYERS };

/** Mapping from index to food kind name (for serialisation). */
export const FOOD_KIND_BY_INDEX: ReadonlyArray<string> = ['normal', 'large', 'powerup', 'kota'];