/**
 * Uniform grid spatial hash for fast nearby-object queries.
 * Items are stored in the cells their bounding circle overlaps.
 * A caller-owned pool of reusable result arrays keeps queries allocation-light.
 */

export interface HasPosition {
  x: number;
  y: number;
}

export class SpatialHash<T extends HasPosition> {
  readonly cellSize: number;
  readonly invCellSize: number;
  private readonly cells = new Map<number, T[]>();
  private readonly keyOffset = 1 << 15;
  private readonly stride = 1 << 16;
  private count = 0;

  constructor(cellSize: number) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  get size(): number {
    return this.count;
  }

  private cellIndex(value: number): number {
    return Math.floor(value * this.invCellSize) + this.keyOffset;
  }

  private key(cx: number, cy: number): number {
    return cx * this.stride + cy;
  }

  clear(): void {
    this.cells.clear();
    this.count = 0;
  }

  insert(item: T, radius = 0): void {
    const minX = this.cellIndex(item.x - radius);
    const maxX = this.cellIndex(item.x + radius);
    const minY = this.cellIndex(item.y - radius);
    const maxY = this.cellIndex(item.y + radius);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const k = this.key(cx, cy);
        let bucket = this.cells.get(k);
        if (!bucket) {
          bucket = [];
          this.cells.set(k, bucket);
        }
        bucket.push(item);
      }
    }
    this.count++;
  }

  remove(item: T, radius = 0): void {
    const minX = this.cellIndex(item.x - radius);
    const maxX = this.cellIndex(item.x + radius);
    const minY = this.cellIndex(item.y - radius);
    const maxY = this.cellIndex(item.y + radius);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const k = this.key(cx, cy);
        const bucket = this.cells.get(k);
        if (!bucket) continue;
        const idx = bucket.indexOf(item);
        if (idx !== -1) bucket.splice(idx, 1);
        if (bucket.length === 0) this.cells.delete(k);
      }
    }
    this.count = Math.max(0, this.count - 1);
  }

  /**
   * Collect items whose cell overlaps the query circle. Items may appear more
   * than once if a large item spans several cells; use the `stamp` field
   * (if present) or tolerate duplicates.
   */
  query(x: number, y: number, radius: number, out: T[]): T[] {
    out.length = 0;
    const minX = this.cellIndex(x - radius);
    const maxX = this.cellIndex(x + radius);
    const minY = this.cellIndex(y - radius);
    const maxY = this.cellIndex(y + radius);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const bucket = this.cells.get(this.key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) out.push(bucket[i]);
      }
    }
    return out;
  }

  queryRect(minX: number, minY: number, maxX: number, maxY: number, out: T[]): T[] {
    out.length = 0;
    const cx0 = this.cellIndex(minX);
    const cx1 = this.cellIndex(maxX);
    const cy0 = this.cellIndex(minY);
    const cy1 = this.cellIndex(maxY);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const bucket = this.cells.get(this.key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) out.push(bucket[i]);
      }
    }
    return out;
  }
}
