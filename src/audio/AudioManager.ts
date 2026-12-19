/**
 * Local audio built from Web Audio oscillators (no bundled audio files).
 * The context is created lazily on the first user gesture to respect
 * browser autoplay rules. All methods are safe when audio is unavailable.
 */
export type SoundName =
  | 'click'
  | 'food'
  | 'large'
  | 'boost'
  | 'death'
  | 'kill'
  | 'gameover'
  | 'start'
  | 'unlock'
  | 'kota'
  | 'stress';

/** Suhana's walk loop. Replace this file with your own audio, or tell me to swap it. */
export const SUHANA_WALK_URL = './audio/suhana-walk.mp3';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private boostOsc: OscillatorNode | null = null;
  private boostGain: GainNode | null = null;
  private boostActive = false;
  private lastFoodAt = 0;
  enabled = true;

  // Suhana's walk sound loop
  private walkActive = false;
  private walkSrc: AudioBufferSourceNode | null = null;
  private walkGain: GainNode | null = null;
  private walkBuffer: AudioBuffer | null = null;
  private walkLoading = false;
  private walkFallbackTimer: ReturnType<typeof setInterval> | null = null;
  private walkVolume = 0.85;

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
      if (this.walkActive) {
        this.ensureWalkLoaded();
        this.startWalk();
      }
    } catch {
      this.ctx = null;
      this.master = null;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.setBoosting(false);
      this.stopWalkNodes();
    } else if (this.walkActive) {
      this.ensureWalkLoaded();
      this.startWalk();
    }
  }

  /** Set the volume of Suhana's walk loop (0..1, on top of the master gain). */
  setWalkVolume(volume: number): void {
    this.walkVolume = Math.max(0, Math.min(1.5, volume));
    if (this.walkGain && this.ctx) this.walkGain.gain.value = this.walkVolume;
  }

  /**
   * Start or stop Suhana's walk sound. The WAV/MP3 file is loaded once; if
   * it is not available, a soft synthesized shuffle is used instead.
   */
  setSuhanaWalk(active: boolean): void {
    if (active === this.walkActive) {
      if (active) {
        this.ensureWalkLoaded();
        if (!this.walkSrc && !this.walkFallbackTimer) this.startWalk();
      }
      return;
    }
    this.walkActive = active;
    if (active) {
      this.ensureWalkLoaded();
      this.startWalk();
    } else {
      this.stopWalkNodes();
    }
  }

  private ensureWalkLoaded(): void {
    if (this.walkBuffer || this.walkLoading || !this.ctx) return;
    const ctx = this.ctx;
    this.walkLoading = true;
    try {
      fetch(SUHANA_WALK_URL)
        .then((res) => {
          if (!res.ok) throw new Error('walk sound not found');
          return res.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data))
        .then((decoded) => {
          this.walkBuffer = decoded;
          // Restart with the real file if the fallback was playing.
          if (this.walkActive) {
            this.stopWalkNodes();
            this.startWalk();
          }
        })
        .catch(() => {
          // Keep the synthesized fallback sound.
        })
        .finally(() => {
          this.walkLoading = false;
        });
    } catch {
      this.walkLoading = false;
    }
  }

  private startWalk(): void {
    if (!this.walkActive || !this.enabled || !this.ctx || !this.master) return;
    if (this.walkSrc || this.walkFallbackTimer) return;
    if (this.walkBuffer) {
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = this.walkBuffer;
        src.loop = true;
        const gain = this.ctx.createGain();
        gain.gain.value = this.walkVolume;
        src.connect(gain);
        gain.connect(this.master);
        src.start();
        this.walkSrc = src;
        this.walkGain = gain;
        return;
      } catch {
        // fall through to the synthesized shuffle
      }
    }
    // Fallback until the audio file arrives: a quiet soft footstep shuffle.
    this.walkFallbackTimer = setInterval(() => {
      if (!this.walkActive || !this.enabled || !this.ctx) return;
      this.tone(150, 0.09, 'triangle', 0.24, 95);
      this.tone(85, 0.07, 'sine', 0.18, 65, 0.13);
    }, 360);
  }

  private stopWalkNodes(): void {
    if (this.walkFallbackTimer !== null) {
      clearInterval(this.walkFallbackTimer);
      this.walkFallbackTimer = null;
    }
    const src = this.walkSrc;
    const gain = this.walkGain;
    this.walkSrc = null;
    this.walkGain = null;
    if (src) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore stop errors
      }
    }
    if (gain) {
      try {
        gain.disconnect();
      } catch {
        // ignore
      }
    }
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
      case 'kota':
        this.tone(660, 0.1, 'triangle', 0.18, 880);
        this.tone(990, 0.16, 'sine', 0.14, 1320, 0.08);
        this.tone(1320, 0.2, 'sine', 0.1, 1760, 0.16);
        break;
      case 'stress':
        this.tone(240, 0.12, 'sawtooth', 0.12, 180);
        this.tone(180, 0.12, 'sawtooth', 0.1, 220, 0.1);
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
    this.walkActive = false;
    this.stopWalkNodes();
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
