/**
 * Input as abstract ACTIONS, not keys. Gameplay code only asks
 * "is `interact` down?" so another source (gamepad, WebXR controllers) can be
 * added later by implementing the same small surface.
 */

export type Action =
  | 'forward' | 'back' | 'left' | 'right' | 'sprint'
  | 'interact' | 'detach' | 'symmetry' | 'primary'
  | 'fps' | 'close';

export const KEY_BINDINGS: Record<string, Action> = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'sprint', ShiftRight: 'sprint',
  KeyE: 'interact',
  KeyR: 'detach',
  KeyQ: 'symmetry',
  F3: 'fps',
  Tab: 'close',
};

export class Input {
  private down = new Set<Action>();
  private pressed = new Set<Action>();
  private lookX = 0;
  private lookY = 0;
  private wheel = 0;
  private lockListeners: Array<(locked: boolean) => void> = [];
  /** When true the game behaves as if the pointer were locked (automated tests). */
  fakeLock = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      const a = KEY_BINDINGS[e.code];
      if (!a) return;
      if (e.code === 'Tab' || e.code === 'F3') e.preventDefault();
      if (!e.repeat) {
        this.down.add(a);
        this.pressed.add(a);
      }
    });
    window.addEventListener('keyup', (e) => {
      const a = KEY_BINDINGS[e.code];
      if (a) this.down.delete(a);
    });
    window.addEventListener('blur', () => this.down.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.lookX += e.movementX;
      this.lookY += e.movementY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) {
        this.down.add('primary');
        this.pressed.add('primary');
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.down.delete('primary');
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.locked) this.wheel += Math.sign(e.deltaY);
      },
      { passive: true },
    );
    document.addEventListener('pointerlockchange', () => {
      const locked = this.locked;
      if (!locked) this.down.clear();
      this.lockListeners.forEach((fn) => fn(locked));
    });
  }

  get locked(): boolean {
    return this.fakeLock || document.pointerLockElement === this.canvas;
  }

  /** Must be called from a user gesture. Resolves false if the browser refused. */
  async requestLock(): Promise<boolean> {
    if (this.fakeLock) return true;
    try {
      await (this.canvas.requestPointerLock() as unknown as Promise<void> | undefined);
      return true;
    } catch {
      return false;
    }
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  onLockChange(fn: (locked: boolean) => void): void {
    this.lockListeners.push(fn);
  }

  isDown(a: Action): boolean {
    return this.down.has(a);
  }

  /** True only on the frame the action was first pressed. */
  wasPressed(a: Action): boolean {
    return this.pressed.has(a);
  }

  /** Movement intent: x = strafe right, y = forward. */
  moveAxis(): { x: number; y: number } {
    const x = (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0);
    const y = (this.isDown('forward') ? 1 : 0) - (this.isDown('back') ? 1 : 0);
    return { x, y };
  }

  /** Accumulated mouse movement since the last call (pixels). */
  consumeLook(): { x: number; y: number } {
    const out = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return out;
  }

  /** Accumulated wheel steps since the last call. */
  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  /** Call once at the end of every frame. */
  endFrame(): void {
    this.pressed.clear();
  }

  /** Programmatic press (debug API / tests). */
  simulatePress(a: Action): void {
    this.pressed.add(a);
  }
}
