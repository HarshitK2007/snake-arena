/**
 * Local audio built from Web Audio oscillators (no bundled audio files).
 * The context is created lazily on the first user gesture to respect
 * browser autoplay rules. All methods are safe when audio is unavailable.
 */
export type SoundName = 'click' | 'food' | 'large' | 'boost' | 'death' | 'kill' | 'gameover' | 'start' | 'unlock';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private boostOsc: OscillatorNode | null = null;
  private boostGain: GainNode | null = null;
  private boostActive = false;
  private lastFoodAt = 0;
  enabled = true;

  /** Call from a user gesture (pointerdown / keydown) to unlock audio. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      return;
    }
    try {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.setBoosting(false);
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, delay = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.015, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {
      // Audio failures must never break gameplay.
    }
  }

  play(name: SoundName): void {
    if (!this.enabled || !this.ctx) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    switch (name) {
      case 'click':
        this.tone(620, 0.06, 'triangle', 0.12);
        break;
      case 'food': {
        // Rate-limit food blips so rapid collection does not become harsh.
        const now = performance.now();
        if (now - this.lastFoodAt < 45) return;
        this.lastFoodAt = now;
        this.tone(720 + Math.random() * 120, 0.07, 'sine', 0.11, 980);
        break;
      }
      case 'large':
        this.tone(520, 0.1, 'triangle', 0.16, 1040);
        this.tone(780, 0.14, 'sine', 0.1, 1300, 0.06);
        break;
      case 'boost':
        this.tone(180, 0.16, 'sawtooth', 0.08, 320);
        break;
      case 'kill':
        this.tone(440, 0.12, 'square', 0.1, 660);
        this.tone(660, 0.16, 'triangle', 0.12, 880, 0.08);
        break;
      case 'death':
        this.tone(330, 0.28, 'sawtooth', 0.14, 82);
        this.tone(220, 0.42, 'triangle', 0.12, 55, 0.1);
        break;
      case 'gameover':
        this.tone(392, 0.18, 'triangle', 0.14, 392);
        this.tone(330, 0.18, 'triangle', 0.14, 330, 0.16);
        this.tone(262, 0.34, 'triangle', 0.16, 196, 0.32);
        break;
      case 'start':
        this.tone(392, 0.1, 'triangle', 0.12, 523);
        this.tone(523, 0.14, 'triangle', 0.12, 659, 0.08);
        break;
      case 'unlock':
        this.tone(523, 0.12, 'triangle', 0.14, 784);
        this.tone(784, 0.2, 'sine', 0.12, 1046, 0.1);
        break;
    }
  }

  /** Start or stop the quiet boost drone that plays while boosting. */
  setBoosting(active: boolean): void {
    if (!this.ctx || !this.master || !this.enabled) {
      if (this.boostActive) this.stopBoost();
      return;
    }
    if (active === this.boostActive) return;
    if (active) {
      try {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = 92;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.045, ctx.currentTime + 0.08);
        osc.connect(gain);
        gain.connect(this.master);
        osc.start();
        this.boostOsc = osc;
        this.boostGain = gain;
        this.boostActive = true;
      } catch {
        this.boostActive = false;
      }
    } else {
      this.stopBoost();
    }
  }

  private stopBoost(): void {
    const ctx = this.ctx;
    const osc = this.boostOsc;
    const gain = this.boostGain;
    this.boostOsc = null;
    this.boostGain = null;
    this.boostActive = false;
    if (!ctx || !osc || !gain) return;
    try {
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
      osc.stop(ctx.currentTime + 0.2);
    } catch {
      // ignore stop errors
    }
  }

  dispose(): void {
    this.stopBoost();
    try {
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.master = null;
  }
}

/** Small helper for optional haptics. */
export function vibrate(pattern: number | number[], enabled: boolean): void {
  if (!enabled) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // haptics are optional
  }
}
