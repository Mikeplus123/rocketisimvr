/** Game loop with a clamped delta time and a simple FPS / frame-time meter. */

export class Loop {
  private last = 0;
  private running = false;
  /** Smoothed frames per second. */
  fps = 60;
  /** Smoothed frame time in ms. */
  frameMs = 16.7;
  /** Worst frame in the last second (ms). */
  worstMs = 0;
  private worstAcc = 0;
  private worstTimer = 0;
  time = 0;

  /** `setLoop` = renderer.setAnimationLoop (needed for WebXR); falls back to rAF. */
  constructor(private tick: (dt: number, time: number) => void, private setLoop?: (fn: ((now: number) => void) | null) => void) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const frame = (now: number) => {
      if (!this.running) return;
      const rawMs = now - this.last;
      this.last = now;
      const dt = Math.min(0.05, Math.max(0.0001, rawMs / 1000));
      this.time += dt;
      this.frameMs += (rawMs - this.frameMs) * 0.08;
      this.fps = 1000 / Math.max(0.01, this.frameMs);
      this.worstAcc = Math.max(this.worstAcc, rawMs);
      this.worstTimer += rawMs;
      if (this.worstTimer > 1000) {
        this.worstMs = this.worstAcc;
        this.worstAcc = 0;
        this.worstTimer = 0;
      }
      this.tick(dt, this.time);
      if (!this.setLoop) requestAnimationFrame(frame);
    };
    if (this.setLoop) this.setLoop(frame);
    else requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
  }
}
