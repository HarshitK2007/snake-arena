/**
 * Central gameplay configuration for Snake Arena.
 * Every tunable gameplay value lives here. Tests may override values
 * through `createConfig(overrides)` instead of editing constants.
 */

export interface SnakeConfig {
  normalSpeed: number;
  boostSpeed: number;
  /** Speed multiplier for the god snake (always faster than other snakes). */
  godSpeedMultiplier: number;
  maxTurnRateDeg: number;
  startLength: number;
  minLength: number;
  baseRadius: number;
  maxRadius: number;
  radiusPerLength: number;
  collisionRadiusFactor: number;
  trailSpacing: number;
  selfCollisionSafeDistance: number;
  softMaxLength: number;
  hardMaxLength: number;
  /** Body radius multiplier for fat snakes (Garima, Harshit). */
  fatRadiusMultiplier: number;
  /** Jiya's food shot: seconds between shots, shot speed and travel distance. */
  foodShotInterval: number;
  foodShotSpeed: number;
  foodShotRange: number;
  /** Suhana: length loss every interval (fraction of current length). */
  suhanaShrinkInterval: number;
  suhanaShrinkFraction: number;
  suhanaStressDuration: number;
  /** Suhana's special "kota" balls: spawn interval, lifetime, max count, size. */
  kotaBallInterval: number;
  kotaBallLifetime: number;
  kotaBallMax: number;
  kotaBallRadius: number;
  kotaBallSpawnMinDist: number;
  kotaBallSpawnMaxDist: number;
  /** Kota ball pickup: flat bonus points and score multiplier for a short time. */
  kotaBallScore: number;
  kotaBallScoreMultiplier: number;
  kotaBallScoreDuration: number;
  /** Volume of Suhana's walk sound loop (0..1, on top of the master gain). */
  suhanaWalkVolume: number;
  /** Length units gained per second while pending growth exists (medium curve). */
  growthPerSecond: number;
  /** Food growth -> length conversion (medium = 1). */
  growthEfficiency: number;
  /** Bot length multiplier range at spawn. */
  botSpawnLengthMin: number;
  botSpawnLengthMax: number;
}

export interface BoostConfig {
  multiplier: number;
  consumePerSec: number;
  dropInterval: number;
  dropGrowth: number;
  /** Minimum length above minLength before boost is allowed. */
  minExcess: number;
}

export interface FoodConfig {
  targetPopulation: number;
  largeRatio: number;
  normalGrowth: number;
  largeGrowth: number;
  radiusNormal: number;
  radiusLarge: number;
  radiusDrop: number;
  radiusDeath: number;
  respawnPerSecond: number;
  hardMaxFood: number;
  deathDropSpacing: number;
  deathDropLengthScale: number;
  deathDropMaxCount: number;
  deathDropMinCount: number;
  deathDropMaxGrowthPerDrop: number;
  pickupPadding: number;
}

export interface BotsConfig {
  count: number;
  respawnMinDelay: number;
  respawnMaxDelay: number;
  spawnMinDistPlayer: number;
  spawnMinDistSnake: number;
  spawnWallMargin: number;
  spawnBodyClearance: number;
  spawnAttempts: number;
}

export interface ScoringConfig {
  scorePerGrowth: number;
  killBonus: number;
}

export type AbilityKind = 'speed' | 'double' | 'shield' | 'invincible';

export const ABILITY_ORDER: AbilityKind[] = ['speed', 'double', 'shield', 'invincible'];

export const ABILITY_LABELS: Record<AbilityKind, string> = {
  speed: 'Speed',
  double: '2× Food',
  shield: 'Shield',
  invincible: 'Invincible',
};

export const ABILITY_COLORS: Record<AbilityKind, number> = {
  speed: 0xfacc15,
  double: 0xfb923c,
  shield: 0x38bdf8,
  invincible: 0xc084fc,
};

export interface AbilitiesConfig {
  /** Multiplier on normal and boost speed while the speed ability is active. */
  speedMultiplier: number;
  speedDuration: number;
  doubleFoodMultiplier: number;
  doubleFoodDuration: number;
  invincibleDuration: number;
  /** Shield lifetime: the shield bursts when the timer runs out. */
  shieldDuration: number;
  /** Short invincibility after a shield breaks, so the snake can get clear. */
  shieldBreakGrace: number;
  pickupRadius: number;
  pickupPadding: number;
  /** Maximum ability pickups on the map at the same time. */
  maxOnMap: number;
  /** Pickups at match start. */
  initialCount: number;
  /** Seconds between new pickups while below maxOnMap. */
  respawnInterval: number;
  /** Seconds before an uncollected pickup moves to a new spot. */
  pickupLifetime: number;
  /** Relative chance of each pickup kind. */
  weights: Record<AbilityKind, number>;
}

export interface GameConfig {
  world: { width: number; height: number; gridSize: number };
  sim: { hz: number; maxFrameTime: number; maxUpdatesPerFrame: number };
  snake: SnakeConfig;
  boost: BoostConfig;
  food: FoodConfig;
  bots: BotsConfig;
  scoring: ScoringConfig;
  abilities: AbilitiesConfig;
  camera: { followLerp: number; baseViewSize: number; minZoom: number; maxZoom: number };
  minimap: { radius: number; updateHz: number };
  ai: {
    thinkIntervalScale: number;
    perceptionRadius: number;
  };
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function merge<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (!patch) return base;
  const out = { ...base } as Record<string, unknown>;
  for (const key of Object.keys(patch)) {
    const value = (patch as Record<string, unknown>)[key];
    const baseValue = (base as Record<string, unknown>)[key];
    if (value && typeof value === 'object' && baseValue && typeof baseValue === 'object') {
      out[key] = merge(baseValue, value as DeepPartial<unknown>);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as T;
}

/** Limits for the enemy (bot) counter in the menu. */
export const ENEMY_COUNT_MIN = 4;
export const ENEMY_COUNT_MAX = 24;
export const ENEMY_COUNT_DEFAULT = 12;

/** Multiplayer room limits. A room needs all 5 human players to start. */
export const ROOM_MAX_PLAYERS = 5;
export const ROOM_MIN_PLAYERS = 5;
export const ROOM_MAX_BOTS = 20;
export const ROOM_MIN_SNAKES = 5;
export const ROOM_MAX_SNAKES = 25;
export const ROOM_DEFAULT_BOTS = 12;

/**
 * Arena side length (square) for a given number of snakes in a room (5..25).
 * Keeps the same snake density as the single-player game (13 snakes in a
 * 3000 x 3000 arena), rounded to the 150 unit grid.
 */
export function arenaSizeForSnakes(snakeCount: number): number {
  const n = Math.min(ROOM_MAX_SNAKES, Math.max(ROOM_MIN_SNAKES, snakeCount));
  const side = 3000 * Math.sqrt(n / 13);
  return Math.max(1500, Math.round(side / 150) * 150);
}

export const DEFAULT_CONFIG: GameConfig = {
  // Compact arena: 3000 x 3000 (was 4000) so action is denser.
  world: { width: 3000, height: 3000, gridSize: 150 },
  sim: { hz: 60, maxFrameTime: 0.1, maxUpdatesPerFrame: 5 },
  snake: {
    normalSpeed: 200,
    boostSpeed: 300,
    godSpeedMultiplier: 1.35,
    // Sharp steering: 340 degrees per second (was 180).
    maxTurnRateDeg: 340,
    startLength: 40,
    minLength: 20,
    baseRadius: 8,
    maxRadius: 15,
    radiusPerLength: 0.03,
    fatRadiusMultiplier: 1.5,
    foodShotInterval: 1.6,
    foodShotSpeed: 460,
    foodShotRange: 280,
    suhanaShrinkInterval: 5,
    suhanaShrinkFraction: 0.1,
    suhanaStressDuration: 1.5,
    kotaBallInterval: 2.5,
    kotaBallLifetime: 12,
    kotaBallMax: 4,
    kotaBallRadius: 11,
    kotaBallSpawnMinDist: 220,
    kotaBallSpawnMaxDist: 650,
    kotaBallScore: 50,
    kotaBallScoreMultiplier: 4,
    kotaBallScoreDuration: 5,
    suhanaWalkVolume: 0.85,
    collisionRadiusFactor: 0.86,
    trailSpacing: 4,
    selfCollisionSafeDistance: 34,
    softMaxLength: 420,
    hardMaxLength: 600,
    growthPerSecond: 14,
    growthEfficiency: 1,
    botSpawnLengthMin: 34,
    botSpawnLengthMax: 90,
  },
  boost: {
    multiplier: 1.5,
    consumePerSec: 6,
    dropInterval: 0.22,
    dropGrowth: 1,
    minExcess: 4,
  },
  food: {
    // 2x food: twice the old count in a smaller arena.
    targetPopulation: 1200,
    largeRatio: 0.06,
    normalGrowth: 1,
    largeGrowth: 5,
    radiusNormal: 5,
    radiusLarge: 8.5,
    radiusDrop: 4.5,
    radiusDeath: 6,
    respawnPerSecond: 70,
    hardMaxFood: 1800,
    deathDropSpacing: 11,
    deathDropLengthScale: 0.6,
    deathDropMaxCount: 44,
    deathDropMinCount: 4,
    deathDropMaxGrowthPerDrop: 5,
    pickupPadding: 4,
  },
  bots: {
    count: ENEMY_COUNT_DEFAULT,
    respawnMinDelay: 1.5,
    respawnMaxDelay: 3.5,
    spawnMinDistPlayer: 560,
    spawnMinDistSnake: 300,
    spawnWallMargin: 140,
    spawnBodyClearance: 80,
    spawnAttempts: 40,
  },
  scoring: { scorePerGrowth: 2, killBonus: 50 },
  abilities: {
    speedMultiplier: 1.6,
    speedDuration: 6,
    doubleFoodMultiplier: 2,
    doubleFoodDuration: 10,
    invincibleDuration: 5,
    shieldDuration: 12,
    shieldBreakGrace: 0.7,
    pickupRadius: 15,
    pickupPadding: 6,
    maxOnMap: 6,
    initialCount: 4,
    respawnInterval: 5,
    pickupLifetime: 30,
    weights: { speed: 1, double: 1.1, shield: 1.2, invincible: 0.8 },
  },
  camera: { followLerp: 12, baseViewSize: 720, minZoom: 0.5, maxZoom: 1.0 },
  minimap: { radius: 700, updateHz: 10 },
  ai: { thinkIntervalScale: 1, perceptionRadius: 650 },
};

export function createConfig(overrides?: DeepPartial<GameConfig>): GameConfig {
  return merge(structuredCloneSafe(DEFAULT_CONFIG), overrides);
}

/** structuredClone is available in modern browsers and Node/Bun; fall back to JSON. */
function structuredCloneSafe<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/** How much length growth each food type gives. */
export function foodGrowth(config: GameConfig, kind: FoodKind): number {
  switch (kind) {
    case 'large':
      return config.food.largeGrowth;
    case 'normal':
      return config.food.normalGrowth;
    default:
      return config.food.normalGrowth;
  }
}

export function foodRadius(config: GameConfig, kind: FoodKind): number {
  switch (kind) {
    case 'large':
      return config.food.radiusLarge;
    case 'drop':
      return config.food.radiusDrop;
    case 'death':
      return config.food.radiusDeath;
    default:
      return config.food.radiusNormal;
  }
}

export type FoodKind = 'normal' | 'large' | 'drop' | 'death';

export interface Palette {
  id: string;
  name: string;
  body: number;
  bodyDark: number;
  head: number;
  accent: number;
  eye: number;
  unlockScore: number;
  /** Special face skins: body gradient colours from head to tail. */
  gradient?: number[];
  /** Special face skins: face image path (in public/). */
  face?: string;
  /** Special face skins: secret code (lowercase) that unlocks the skin. */
  unlockName?: string;
  /** God snake: cannot die, gets 2x food and moves faster than other snakes. */
  god?: boolean;
  /** Skeleton body look (Dhruv): bones and ribs instead of round body dots. */
  skeleton?: boolean;
  /** Speed multiplier on normal and boost speed (Dhruv faster, Garima/Harshit slower). */
  speedFactor?: number;
  /** Fat body: wider body radius and collision radius. */
  fat?: boolean;
  /** Slightly thicker tail end (Harshit). */
  thiccAss?: boolean;
  /** Food only works with this chance (Dhruv: 0.5). Failed food gives nothing. */
  foodChance?: number;
  /** Food always works this many times (Harshit: 2x, does not stack with 2x Food). */
  foodMultiplier?: number;
  /** Shoots food ahead from the head at intervals (Jiya). Food does no damage. */
  foodShot?: boolean;
  /** All enemy snakes turn rainbow coloured (Garima). */
  rainbowEnemies?: boolean;
  /** Suhana: loses 10% length every 5 seconds, with a stress animation. */
  shrink?: boolean;
  /** Suhana: spawns special "kota" balls she can eat for bonus score. */
  kotaBalls?: boolean;
  /** Suhana: plays the walk sound loop while moving. */
  walkSound?: boolean;
}

/** Snake color options. The first entries are available from the start. */
export const SNAKE_PALETTES: Palette[] = [
  { id: 'lime', name: 'Lime', body: 0x4ade80, bodyDark: 0x22c55e, head: 0x86efac, accent: 0x166534, eye: 0xffffff, unlockScore: 0 },
  { id: 'azure', name: 'Azure', body: 0x38bdf8, bodyDark: 0x0ea5e9, head: 0x7dd3fc, accent: 0x075985, eye: 0xffffff, unlockScore: 0 },
  { id: 'amber', name: 'Amber', body: 0xfbbf24, bodyDark: 0xf59e0b, head: 0xfde68a, accent: 0x92400e, eye: 0x1c1917, unlockScore: 0 },
  { id: 'coral', name: 'Coral', body: 0xfb7185, bodyDark: 0xf43f5e, head: 0xfda4af, accent: 0x881337, eye: 0xffffff, unlockScore: 800 },
  { id: 'violet', name: 'Violet', body: 0xa78bfa, bodyDark: 0x8b5cf6, head: 0xc4b5fd, accent: 0x4c1d95, eye: 0xffffff, unlockScore: 2000 },
  { id: 'ember', name: 'Ember', body: 0xf97316, bodyDark: 0xea580c, head: 0xfdba74, accent: 0x7c2d12, eye: 0xffffff, unlockScore: 4000 },
  // Special face snakes: free to unlock, but only with the right name.
  {
    id: 'suhana', name: 'Suhana', body: 0xe0a06a, bodyDark: 0x7a4a2c, head: 0xf2c08b, accent: 0x3b2418, eye: 0xffffff, unlockScore: 0,
    gradient: [0xf2c08b, 0xd9975f, 0x7a4a2c], face: './faces/suhana.png', unlockName: 'suhana',
    shrink: true, kotaBalls: true, walkSound: true,
  },
  {
    id: 'garima', name: 'Garima', body: 0xd99a6c, bodyDark: 0x6b422a, head: 0xf3c9a3, accent: 0x4a2c1d, eye: 0xffffff, unlockScore: 0,
    gradient: [0xf3c9a3, 0xd4976a, 0x4a2c1d], face: './faces/garima.png', unlockName: 'garima',
    fat: true, speedFactor: 0.8, rainbowEnemies: true,
  },
  {
    id: 'jiya', name: 'Jiya', body: 0xc79a6b, bodyDark: 0x3e5c3a, head: 0xe8c39e, accent: 0x2f4a2b, eye: 0xffffff, unlockScore: 0,
    gradient: [0xe8c39e, 0xc79a6b, 0x3e5c3a], face: './faces/jiya.png', unlockName: 'jiya',
    foodShot: true,
  },
  {
    id: 'modi', name: 'Modi', body: 0xff9a3c, bodyDark: 0x4e9a5a, head: 0xffe0b0, accent: 0x7c3a0c, eye: 0x1c1917, unlockScore: 0,
    gradient: [0xffb04a, 0xffe9c4, 0x4e9a5a], face: './faces/modi.png', unlockName: 'godmodi', god: true,
  },
  {
    id: 'dhruv', name: 'Dhruv', body: 0xe7dfcb, bodyDark: 0x9a8f78, head: 0xf5f0e3, accent: 0x4b4335, eye: 0x1c1917, unlockScore: 0,
    gradient: [0xf4efe2, 0xd8d0bd, 0x9a8f78], face: './faces/dhruv.png', unlockName: 'dhruv',
    skeleton: true, speedFactor: 1.15, foodChance: 0.5,
  },
  {
    id: 'harshit', name: 'Harshit', body: 0x5b9bd5, bodyDark: 0x2f6aa3, head: 0x9cc8ef, accent: 0x173a5e, eye: 0xffffff, unlockScore: 0,
    gradient: [0x9cc8ef, 0x5b9bd5, 0x1f3f66], face: './faces/harshit.png', unlockName: 'harshit',
    fat: true, thiccAss: true, speedFactor: 0.8, foodMultiplier: 2,
  },
];

/** Bot body colors (distinct from the default player palettes). */
export const BOT_PALETTES: Palette[] = [
  { id: 'bot-rose', name: 'Rose', body: 0xf472b6, bodyDark: 0xdb2777, head: 0xf9a8d4, accent: 0x831843, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-teal', name: 'Teal', body: 0x2dd4bf, bodyDark: 0x14b8a6, head: 0x5eead4, accent: 0x134e4a, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-gold', name: 'Gold', body: 0xeab308, bodyDark: 0xca8a04, head: 0xfde047, accent: 0x713f12, eye: 0x1c1917, unlockScore: 0 },
  { id: 'bot-indigo', name: 'Indigo', body: 0x818cf8, bodyDark: 0x6366f1, head: 0xa5b4fc, accent: 0x312e81, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-orange', name: 'Tangerine', body: 0xfb923c, bodyDark: 0xf97316, head: 0xfdba74, accent: 0x7c2d12, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-pink', name: 'Magenta', body: 0xe879f9, bodyDark: 0xc026d3, head: 0xf0abfc, accent: 0x701a75, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-sky', name: 'Sky', body: 0x60a5fa, bodyDark: 0x3b82f6, head: 0x93c5fd, accent: 0x1e3a8a, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-mint', name: 'Mint', body: 0x34d399, bodyDark: 0x10b981, head: 0x6ee7b7, accent: 0x064e3b, eye: 0x1c1917, unlockScore: 0 },
  { id: 'bot-red', name: 'Crimson', body: 0xef4444, bodyDark: 0xdc2626, head: 0xfca5a5, accent: 0x7f1d1d, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-sand', name: 'Sand', body: 0xd6d3a3, bodyDark: 0xb8b27a, head: 0xe7e5b8, accent: 0x57534e, eye: 0x1c1917, unlockScore: 0 },
  { id: 'bot-slate', name: 'Slate', body: 0x94a3b8, bodyDark: 0x64748b, head: 0xcbd5e1, accent: 0x1e293b, eye: 0xffffff, unlockScore: 0 },
  { id: 'bot-plum', name: 'Plum', body: 0xc084fc, bodyDark: 0x9333ea, head: 0xd8b4fe, accent: 0x581c87, eye: 0xffffff, unlockScore: 0 },
];

export const BOT_NAMES = [
  'Viper', 'Krait', 'Mamba', 'Cobra', 'Python', 'Boa',
  'Adder', 'Racer', 'Taipan', 'Copper', 'Asp', 'Sidewinder',
  'Basilisk', 'Lance', 'Fang', 'Coil',
];

export type DifficultyId = 'easy' | 'normal' | 'hard';

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  /** Seconds between tactical AI decisions (before per-bot stagger). */
  thinkInterval: number;
  /** Seconds of movement prediction used for avoidance and interception. */
  horizon: number;
  /** Multiplier on AI aggression (hunting, boosting). */
  aggressionMul: number;
  /** Multiplier on AI caution (risk aversion, abort thresholds). */
  cautionMul: number;
  /** Random noise (fraction) added to predicted positions. */
  predictionNoise: number;
  /** 0..1 chance to use boost when a boost opportunity is found. */
  boostUse: number;
  /** Multiplier on hunting range. */
  huntRangeMul: number;
  /** Multiplier on avoidance look-ahead horizon for emergency steer. */
  avoidanceHorizon: number;
  /** How much a bot values nearby food relative to hunting. */
  foodBias: number;
}

export const DIFFICULTY: Record<DifficultyId, DifficultyConfig> = {
  easy: {
    id: 'easy',
    label: 'Easy',
    thinkInterval: 0.26,
    horizon: 0.38,
    aggressionMul: 0.55,
    cautionMul: 1.35,
    predictionNoise: 0.35,
    boostUse: 0.35,
    huntRangeMul: 0.75,
    avoidanceHorizon: 0.34,
    foodBias: 1.25,
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    thinkInterval: 0.16,
    horizon: 0.5,
    aggressionMul: 1.0,
    cautionMul: 1.0,
    predictionNoise: 0.14,
    boostUse: 0.65,
    huntRangeMul: 1.0,
    avoidanceHorizon: 0.42,
    foodBias: 1.0,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    thinkInterval: 0.1,
    horizon: 0.66,
    aggressionMul: 1.35,
    cautionMul: 0.8,
    predictionNoise: 0.04,
    boostUse: 0.9,
    huntRangeMul: 1.2,
    avoidanceHorizon: 0.5,
    foodBias: 0.9,
  },
};

export type PersonalityId = 'aggressor' | 'tactician' | 'opportunist';

export interface PersonalityConfig {
  id: PersonalityId;
  label: string;
  /** 0..1 weight on hunting targets. */
  aggression: number;
  /** 0..1 weight on self-preservation, aborting risky hunts. */
  caution: number;
  /** Weight on food and drop collection. */
  foodWeight: number;
  /** Preferred hunting range in world units. */
  huntRange: number;
  /** How far ahead of a target the bot aims (cut-off offset factor). */
  interceptLead: number;
  /** Extra value placed on dropped food. */
  dropAffinity: number;
  /** 0..1 chance to boost during a hunt. */
  huntBoost: number;
  /** 0..1 chance to boost during a chase of a food cluster. */
  foodBoost: number;
  /** Minimum length before this personality is willing to boost. */
  minLengthToBoost: number;
}

export const PERSONALITIES: Record<PersonalityId, PersonalityConfig> = {
  aggressor: {
    id: 'aggressor',
    label: 'Aggressor',
    aggression: 0.95,
    caution: 0.4,
    foodWeight: 0.7,
    huntRange: 700,
    interceptLead: 1.0,
    dropAffinity: 0.6,
    huntBoost: 0.85,
    foodBoost: 0.2,
    minLengthToBoost: 42,
  },
  tactician: {
    id: 'tactician',
    label: 'Tactician',
    aggression: 0.6,
    caution: 0.95,
    foodWeight: 1.0,
    huntRange: 560,
    interceptLead: 1.35,
    dropAffinity: 0.8,
    huntBoost: 0.5,
    foodBoost: 0.06,
    minLengthToBoost: 36,
  },
  opportunist: {
    id: 'opportunist',
    label: 'Opportunist',
    aggression: 0.4,
    caution: 0.7,
    foodWeight: 1.45,
    huntRange: 430,
    interceptLead: 0.75,
    dropAffinity: 1.6,
    huntBoost: 0.55,
    foodBoost: 0.15,
    minLengthToBoost: 48,
  },
};

export const PERSONALITY_ORDER: PersonalityId[] = ['aggressor', 'tactician', 'opportunist'];
