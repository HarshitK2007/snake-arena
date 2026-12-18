/** Small, dependency-free math helpers shared by simulation, AI and rendering. */

export const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Normalize an angle to (-PI, PI]. */
export function normalizeAngle(angle: number): number {
  let a = angle % TAU;
  if (a > Math.PI) a -= TAU;
  if (a <= -Math.PI) a += TAU;
  return a;
}

/** Shortest signed difference from angle `from` to angle `to`. */
export function angleDifference(from: number, to: number): number {
  return normalizeAngle(to - from);
}

/** Rotate `angle` toward `target` by at most `maxStep` radians. */
export function rotateToward(angle: number, target: number, maxStep: number): number {
  const diff = angleDifference(angle, target);
  if (Math.abs(diff) <= maxStep) return normalizeAngle(target);
  return normalizeAngle(angle + Math.sign(diff) * maxStep);
}

export function distanceSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.sqrt(distanceSq(ax, ay, bx, by));
}

/**
 * Squared distance from point (px, py) to the segment (ax, ay)-(bx, by).
 */
export function pointSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) return distanceSq(px, py, ax, ay);
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return distanceSq(px, py, cx, cy);
}

/** Distance from point to segment. */
export function pointSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  return Math.sqrt(pointSegmentDistanceSq(px, py, ax, ay, bx, by));
}

/** Exponential smoothing factor for frame-rate independent lerp. */
export function damp(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

/** Returns the closest point on segment AB to P. Writes into `out`. */
export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  out: { x: number; y: number },
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) {
    out.x = ax;
    out.y = ay;
    return;
  }
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  out.x = ax + abx * t;
  out.y = ay + aby * t;
}
