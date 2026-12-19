import { ABILITY_ORDER } from '../config';
import type { Food } from '../world/FoodManager';
import type { Simulation } from '../world/Simulation';
import type { RosterEntry, Snapshot } from './protocol';

/** Snapshot encoding helpers shared by host and client. */

export const FOOD_KIND_BY_INDEX: Food['kind'][] = ['normal', 'large', 'drop', 'death'];
export const FOOD_KIND_INDEX: Record<Food['kind'], number> = { normal: 0, large: 1, drop: 2, death: 3 };

const r1 = (v: number): number => Math.round(v * 10) / 10;
const r2 = (v: number): number => Math.round(v * 100) / 100;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Food as a compact tuple: [hostId, kindIndex, x, y, growth, color]. */
export function encodeFood(food: Food): number[] {
  return [food.id, FOOD_KIND_INDEX[food.kind], r1(food.x), r1(food.y), r2(food.growth), food.color];
}

/** Build the per-frame world snapshot from the host simulation. */
export function buildSnapshot(sim: Simulation, foodAdds: number[][], foodRemoves: number[]): Snapshot {
  const s: number[][] = [];
  for (const sn of sim.snakes) {
    const flags =
      (sn.alive ? 1 : 0) |
      (sn.boosting ? 2 : 0) |
      (sn.shield ? 4 : 0) |
      (sn.isInvincible ? 8 : 0) |
      (sn.hasSpeed ? 16 : 0) |
      (sn.hasDoubleFood ? 32 : 0);
    s.push([
      sn.id,
      r1(sn.x),
      r1(sn.y),
      r3(sn.angle),
      r1(sn.length),
      flags,
      r1(sn.shieldTimer),
      r2(sn.invincibleTimer),
      r2(sn.speedTimer),
      r2(sn.doubleFoodTimer),
      r2(sn.scoreBoostTimer),
      r2(sn.stressTimer),
    ]);
  }
  const h = sim.humans.map((sn) => [
    r1(sn.stats.growthCollected),
    sn.stats.kills,
    Math.round(sn.stats.bonusScore),
    sn.stats.foodEaten,
    Math.floor(sn.stats.maxLength),
    r2(sn.stats.timeAlive),
  ]);
  const pw = sim.powerups.data.map((p) => [p.id, ABILITY_ORDER.indexOf(p.kind), r1(p.x), r1(p.y), r2(p.age), r2(p.phase)]);
  const fs = sim.foodShots.map((f) => [r1(f.x), r1(f.y), r1(f.px), r1(f.py), r1(f.vx), r1(f.vy), r1(f.remaining), r1(f.radius), f.color]);
  const kb = sim.kotaBalls.map((b) => [b.id, r1(b.x), r1(b.y), r1(b.radius), r2(b.remaining), r2(b.maxLife), r2(b.phase)]);
  const snap: Snapshot = { time: r2(sim.time), s, h, pw, fs, kb };
  if (foodAdds.length > 0) snap.fa = foodAdds;
  if (foodRemoves.length > 0) snap.fr = foodRemoves;
  return snap;
}

/** Roster of every snake in the host match (humans + bots), for the clients. */
export function buildRoster(sim: Simulation): RosterEntry[] {
  return sim.snakes.map((sn) => ({ id: sn.id, name: sn.name, paletteId: sn.palette.id, human: sn.isPlayer }));
}
