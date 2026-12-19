import type { DifficultyId, GameConfig } from '../config';
import type { Snake } from '../snake/Snake';
import type { Food } from './FoodManager';
import type { Powerup } from './PowerupManager';
import type { FoodShot, KotaBall, MatchResult, SimEvent, SimState } from './Simulation';

/** Everything the renderer and HUD read from the world (host sim or remote mirror). */
export interface GameSim {
  readonly arena: { width: number; height: number };
  readonly config: GameConfig;
  readonly food: { queryRect(minX: number, minY: number, maxX: number, maxY: number, out: Food[]): Food[]; readonly count: number };
  readonly powerups: { queryRect(minX: number, minY: number, maxX: number, maxY: number, out: Powerup[]): Powerup[]; readonly count: number };
  readonly snakes: Snake[];
  readonly player: Snake;
  readonly foodShots: FoodShot[];
  readonly kotaBalls: KotaBall[];
  state: SimState;
  time: number;
  gameDuration: number;
  gameTimer: number;
  difficulty: DifficultyId;
  events: SimEvent[];
  readonly playerScore: number;
  readonly aliveBotCount: number;
  setPlayerInput(angle: number | null, boost: boolean): void;
  update(dt: number): void;
  pause(): void;
  resume(): void;
  stop(): void;
  getPlayerResult(): MatchResult;
  debugKillPlayer(): void;
}
