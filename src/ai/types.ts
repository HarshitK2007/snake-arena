import type { AbilityKind, FoodKind } from '../config';

/** Immutable snapshot of another snake's head as perceived by a bot. */
export interface SensedSnake {
  id: number;
  x: number;
  y: number;
  angle: number;
  speed: number;
  radius: number;
  length: number;
  boosting: boolean;
  prevX: number;
  prevY: number;
  isPlayer: boolean;
}

/** A sampled body circle from the spatial hash. */
export interface SensedCircle {
  x: number;
  y: number;
  r: number;
  snakeId: number;
  distFromHead: number;
}

export interface SensedFood {
  id: number;
  x: number;
  y: number;
  radius: number;
  growth: number;
  kind: FoodKind;
}

/** A nearby ability pickup. */
export interface SensedPowerup {
  id: number;
  x: number;
  y: number;
  radius: number;
  kind: AbilityKind;
}

/**
 * Limited perception interface. A bot can only ask about a local radius,
 * which mirrors what a player can see on screen. Bots never read full world
 * state or future positions.
 */
export interface AISensor {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly time: number;
  querySnakes(x: number, y: number, radius: number, out: SensedSnake[]): SensedSnake[];
  queryCircles(x: number, y: number, radius: number, out: SensedCircle[]): SensedCircle[];
  queryFood(x: number, y: number, radius: number, out: SensedFood[]): SensedFood[];
  queryPowerups(x: number, y: number, radius: number, out: SensedPowerup[]): SensedPowerup[];
}

export type AIState =
  | 'FORAGING'
  | 'EXPLORING'
  | 'HUNTING'
  | 'INTERCEPTING'
  | 'ESCAPING'
  | 'COLLECTING_DROPS'
  | 'RECOVERING'
  | 'WALL_AVOIDANCE';

export const AI_STATES: AIState[] = [
  'FORAGING',
  'EXPLORING',
  'HUNTING',
  'INTERCEPTING',
  'ESCAPING',
  'COLLECTING_DROPS',
  'RECOVERING',
  'WALL_AVOIDANCE',
];
