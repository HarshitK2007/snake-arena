import type { Simulation } from '../world/Simulation';

/** Small overlay map: arena bounds, the player and nearby enemies only. */
export class MinimapRenderer {
  private ctx: CanvasRenderingContext2D | null;
  private readonly size: number;

  constructor(canvas: HTMLCanvasElement, private readonly radius: number) {
    this.ctx = canvas.getContext('2d');
    this.size = canvas.width;
  }

  render(sim: Simulation): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const size = this.size;
    const W = sim.arena.width;
    const s = size / W;
    const player = sim.player;
    ctx.clearRect(0, 0, size, size);

    // Arena background and boundary.
    ctx.fillStyle = 'rgba(13, 22, 40, 0.92)';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(120, 150, 200, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1.5, 1.5, size - 3, size - 3);

    // Grid hint (quarters).
    ctx.strokeStyle = 'rgba(120, 150, 200, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();

    // Nearby enemies only (limited radar around the player).
    const px = player.x;
    const py = player.y;
    const rSq = this.radius * this.radius;
    for (const slot of sim.slots) {
      const e = slot.snake;
      if (!e.alive) continue;
      const dx = e.x - px;
      const dy = e.y - py;
      if (dx * dx + dy * dy > rSq) continue;
      ctx.fillStyle = `#${e.palette.body.toString(16).padStart(6, '0')}`;
      ctx.beginPath();
      ctx.arc(e.x * s, e.y * s, e.boosting ? 3.6 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player marker with heading.
    if (player.alive) {
      const mx = px * s;
      const my = py * s;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(mx, my, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + Math.cos(player.angle) * 8, my + Math.sin(player.angle) * 8);
      ctx.stroke();
    }
  }
}
