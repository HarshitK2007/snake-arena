/**
 * Lightweight performance monitor (development tool).
 * It is only visible when the URL has `?debug=1`; production stays clean.
 */
export interface PerfSample {
  fps: number;
  frameMs: number;
  simMs: number;
  activeSnakes: number;
  activeFood: number;
  particles: number;
}

export class PerfMonitor {
  enabled = false;
  private el: HTMLDivElement | null = null;
  private frames = 0;
  private accumMs = 0;
  private fps = 60;
  private frameMs = 0;
  private simMs = 0;
  private worstFrameMs = 0;
  private lastUpdate = 0;

  constructor() {
    try {
      const params = new URLSearchParams(window.location.search);
      this.enabled = params.get('debug') === '1';
    } catch {
      this.enabled = false;
    }
    if (this.enabled) {
      const el = document.createElement('div');
      el.id = 'perf-overlay';
      el.style.cssText =
        'position:fixed;left:8px;bottom:8px;z-index:60;padding:6px 9px;border-radius:8px;' +
        'background:rgba(0,0,0,0.72);color:#a7f3d0;font:11px/1.45 ui-monospace,Consolas,monospace;' +
        'pointer-events:none;white-space:pre;';
      document.body.appendChild(el);
      this.el = el;
    }
  }

  /** Call once per rendered frame. `simMs` is the time spent in simulation+AI this frame. */
  frame(now: number, frameMs: number, simMs: number): void {
    this.frames++;
    this.accumMs += frameMs;
    this.frameMs = this.frameMs === 0 ? frameMs : this.frameMs * 0.9 + frameMs * 0.1;
    this.simMs = this.simMs === 0 ? simMs : this.simMs * 0.9 + simMs * 0.1;
    if (frameMs > this.worstFrameMs) this.worstFrameMs = frameMs;
    if (now - this.lastUpdate >= 500) {
      this.fps = (this.frames * 1000) / Math.max(1, now - this.lastUpdate || this.accumMs);
      this.frames = 0;
      this.accumMs = 0;
      this.lastUpdate = now;
      this.worstFrameMs *= 0.6;
    }
  }

  get sample(): PerfSample {
    return {
      fps: this.fps,
      frameMs: this.frameMs,
      simMs: this.simMs,
      activeSnakes: 0,
      activeFood: 0,
      particles: 0,
    };
  }

  render(sample: PerfSample): void {
    if (!this.enabled || !this.el) return;
    this.el.textContent =
      `FPS ${sample.fps.toFixed(0).padStart(3)}  frame ${sample.frameMs.toFixed(1)}ms  sim ${sample.simMs.toFixed(2)}ms\n` +
      `snakes ${sample.activeSnakes}  food ${sample.activeFood}  fx ${sample.particles}  worst ${this.worstFrameMs.toFixed(1)}ms`;
  }
}
