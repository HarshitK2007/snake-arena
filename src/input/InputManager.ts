/**
 * Unified input: floating touch joystick, hold-to-boost button, keyboard
 * (WASD / arrow keys, Space for boost) and mouse steering for desktop.
 *
 * Pointer Events are used so touch, pen and mouse share one code path and
 * multi-touch works (one finger on the joystick, one on the boost button).
 */

export interface InputState {
  /** Desired heading in radians, or null to keep the current heading. */
  angle: number | null;
  boost: boolean;
  source: 'none' | 'joystick' | 'keyboard' | 'mouse' | 'forced';
}

export interface InputCallbacks {
  onPause: () => void;
  onGesture?: () => void;
  onBoostChange?: (boosting: boolean) => void;
}

export interface JoystickElements {
  base: HTMLElement;
  knob: HTMLElement;
}

const JOY_MAX_RADIUS = 54;
const JOY_BASE_DEADZONE = 9;
const MOUSE_IDLE_MS = 4000;

export class InputManager {
  enabled = false;
  sensitivity = 1;

  private readonly keys = new Set<string>();
  private joyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private joyDirX = 0;
  private joyDirY = 0;
  private joyMagnitude = 0;
  private readonly boostPointers = new Set<number>();
  private keyboardBoost = false;

  /** Test/debug override: when set, getState() returns this instead of real input. */
  private forced: InputState | null = null;

  private mouseX = 0;
  private mouseY = 0;
  private lastMouseMove = -1e9;
  private mouseSeen = false;
  private viewCenterX = 0;
  private viewCenterY = 0;

  private attached = false;
  private readonly listeners: { target: EventTarget; type: string; fn: EventListener; opts?: AddEventListenerOptions }[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly boostButton: HTMLElement,
    private readonly joystick: JoystickElements,
    private readonly callbacks: InputCallbacks,
  ) {}

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.listen(window, 'keydown', this.onKeyDown as EventListener, { passive: false });
    this.listen(window, 'keyup', this.onKeyUp as EventListener);
    this.listen(window, 'blur', this.onBlur as EventListener);
    this.listen(this.root, 'pointerdown', this.onRootPointerDown as EventListener, { passive: false });
    this.listen(window, 'pointermove', this.onPointerMove as EventListener, { passive: false });
    this.listen(window, 'pointerup', this.onPointerEnd as EventListener);
    this.listen(window, 'pointercancel', this.onPointerEnd as EventListener);
    this.listen(this.boostButton, 'pointerdown', this.onBoostDown as EventListener, { passive: false });
    this.listen(this.boostButton, 'pointerup', this.onBoostEnd as EventListener);
    this.listen(this.boostButton, 'pointercancel', this.onBoostEnd as EventListener);
    this.listen(this.boostButton, 'lostpointercapture', this.onBoostEnd as EventListener);
    this.listen(this.boostButton, 'contextmenu', ((e: Event) => e.preventDefault()) as EventListener);
  }

  detach(): void {
    for (const l of this.listeners) l.target.removeEventListener(l.type, l.fn, l.opts);
    this.listeners.length = 0;
    this.attached = false;
    this.reset();
  }

  private listen(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.listeners.push({ target, type, fn, opts });
  }

  /** Screen-space center of the game view (where the player snake is drawn). */
  setViewCenter(x: number, y: number): void {
    this.viewCenterX = x;
    this.viewCenterY = y;
  }

  /** Clear all held inputs (pause, game over, focus loss). */
  reset(): void {
    this.keys.clear();
    this.keyboardBoost = false;
    this.boostPointers.clear();
    this.joyPointerId = null;
    this.joyDirX = 0;
    this.joyDirY = 0;
    this.joyMagnitude = 0;
    this.boostButton.classList.remove('active');
    this.joystick.base.classList.remove('visible');
    this.joystick.knob.classList.remove('visible');
    this.callbacks.onBoostChange?.(false);
  }

  private get joystickDeadZone(): number {
    return JOY_BASE_DEADZONE / Math.max(0.5, this.sensitivity);
  }

  private isBoostHeld(): boolean {
    return this.keyboardBoost || this.boostPointers.size > 0;
  }

  private notifyBoost(prev: boolean): void {
    const now = this.isBoostHeld();
    if (now !== prev) this.callbacks.onBoostChange?.(now);
  }

  /** Force a fixed input (tests only). Pass active=false to clear. */
  setForced(angle: number | null, boost: boolean, active: boolean): void {
    this.forced = active ? { angle, boost, source: 'forced' } : null;
  }

  getState(): InputState {
    if (this.forced) return this.forced;
    if (!this.enabled) return { angle: null, boost: false, source: 'none' };
    const boost = this.isBoostHeld();

    if (this.joyPointerId !== null && this.joyMagnitude > 0) {
      return { angle: Math.atan2(this.joyDirY, this.joyDirX), boost, source: 'joystick' };
    }

    // Keyboard direction (WASD or arrow keys).
    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;
    if (kx !== 0 || ky !== 0) {
      return { angle: Math.atan2(ky, kx), boost, source: 'keyboard' };
    }

    // Desktop mouse steering: point toward the cursor from the view center.
    if (this.mouseSeen && performance.now() - this.lastMouseMove < MOUSE_IDLE_MS) {
      const dx = this.mouseX - this.viewCenterX;
      const dy = this.mouseY - this.viewCenterY;
      if (dx * dx + dy * dy > 30 * 30) {
        return { angle: Math.atan2(dy, dx), boost, source: 'mouse' };
      }
    }

    return { angle: null, boost, source: 'none' };
  }

  // ---------------------------------------------------------------------------
  // Event handlers
  // ---------------------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent): void => {
    this.callbacks.onGesture?.();
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (!e.repeat) this.callbacks.onPause();
      return;
    }
    if (!this.enabled) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!this.keyboardBoost) {
        this.keyboardBoost = true;
        this.notifyBoost(false);
      }
      return;
    }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      this.keys.add(e.code);
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      if (this.keyboardBoost) {
        this.keyboardBoost = false;
        this.notifyBoost(true);
      }
      return;
    }
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.reset();
  };

  private onRootPointerDown = (e: PointerEvent): void => {
    this.callbacks.onGesture?.();
    if (!this.enabled) return;
    if (e.pointerType === 'mouse') {
      // Mouse steering is handled by pointermove; canvas focus only.
      return;
    }
    if (this.joyPointerId !== null) return; // already steering with another finger
    e.preventDefault();
    this.joyPointerId = e.pointerId;
    this.joyCenterX = e.clientX;
    this.joyCenterY = e.clientY;
    this.joyDirX = 0;
    this.joyDirY = 0;
    this.joyMagnitude = 0;
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      // pointer capture may fail on some browsers; moves still tracked on window
    }
    // Show the floating joystick where the finger landed.
    this.joystick.base.style.left = `${e.clientX}px`;
    this.joystick.base.style.top = `${e.clientY}px`;
    this.joystick.knob.style.transform = 'translate(-50%, -50%)';
    this.joystick.base.classList.add('visible');
    this.joystick.knob.classList.add('visible');
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') {
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      this.lastMouseMove = performance.now();
      this.mouseSeen = true;
    }
    if (this.joyPointerId !== null && e.pointerId === this.joyPointerId) {
      const dx = e.clientX - this.joyCenterX;
      const dy = e.clientY - this.joyCenterY;
      const len = Math.hypot(dx, dy);
      if (len < this.joystickDeadZone) {
        this.joyDirX = 0;
        this.joyDirY = 0;
        this.joyMagnitude = 0;
        this.joystick.knob.style.transform = 'translate(-50%, -50%)';
        return;
      }
      this.joyDirX = dx / len;
      this.joyDirY = dy / len;
      this.joyMagnitude = Math.min(1, len / JOY_MAX_RADIUS);
      const visual = Math.min(len, JOY_MAX_RADIUS);
      this.joystick.knob.style.transform = `translate(calc(-50% + ${(dx / len) * visual}px), calc(-50% + ${(dy / len) * visual}px))`;
    }
  };

  private onPointerEnd = (e: PointerEvent): void => {
    if (this.boostPointers.has(e.pointerId)) {
      this.boostPointers.delete(e.pointerId);
      if (this.boostPointers.size === 0) this.boostButton.classList.remove('active');
      this.notifyBoost(true);
    }
    if (this.joyPointerId !== null && e.pointerId === this.joyPointerId) {
      this.joyPointerId = null;
      this.joyDirX = 0;
      this.joyDirY = 0;
      this.joyMagnitude = 0;
      this.joystick.base.classList.remove('visible');
      this.joystick.knob.classList.remove('visible');
    }
  };

  private onBoostDown = (e: PointerEvent): void => {
    this.callbacks.onGesture?.();
    if (!this.enabled) return;
    e.preventDefault();
    e.stopPropagation();
    this.boostPointers.add(e.pointerId);
    this.boostButton.classList.add('active');
    try {
      this.boostButton.setPointerCapture(e.pointerId);
    } catch {
      // ignore capture errors
    }
    this.notifyBoost(false);
  };

  private onBoostEnd = (e: PointerEvent): void => {
    if (this.boostPointers.delete(e.pointerId)) {
      if (this.boostPointers.size === 0) this.boostButton.classList.remove('active');
      this.notifyBoost(true);
    }
  };

  /** Debug/test view of the internal state. */
  get debug(): { joystickActive: boolean; boost: boolean; keys: string[] } {
    return {
      joystickActive: this.joyPointerId !== null && this.joyMagnitude > 0,
      boost: this.isBoostHeld(),
      keys: Array.from(this.keys),
    };
  }
}
