/** Square arena: bounds, clamping and safe spawn point selection. */
export interface Point2 {
  x: number;
  y: number;
}

export class Arena {
  constructor(
    public width: number,
    public height: number,
  ) {}

  /** Change the arena size (multiplayer rooms scale it with the snake count). */
  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  contains(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x <= this.width && y <= this.height;
  }

  clampX(x: number, margin = 0): number {
    return Math.min(this.width - margin, Math.max(margin, x));
  }

  clampY(y: number, margin = 0): number {
    return Math.min(this.height - margin, Math.max(margin, y));
  }

  /** Distance from a point to the nearest wall (positive inside the arena). */
  distanceToWall(x: number, y: number): number {
    return Math.min(x, y, this.width - x, this.height - y);
  }

  /** A random point at least `margin` units from every wall. */
  randomPoint(rng: { next(): number }, margin = 40): Point2 {
    return {
      x: margin + rng.next() * (this.width - margin * 2),
      y: margin + rng.next() * (this.height - margin * 2),
    };
  }
}
