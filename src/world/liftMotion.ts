/**
 * Lift platform motion (pure, unit tested). A click toggles continuous travel
 * up or down; the speed eases in and out (velocity follows its target on a
 * critically damped spring, so acceleration also starts and ends at zero) and
 * the platform brakes smoothly into the top / bottom stop.
 */

const MAX_ACCEL = 4.5;

export type LiftEvent = 'start' | 'stop' | null;

export class LiftMotion {
  height = 0;
  velocity = 0;
  /** Rate of change of the velocity (for the ease-in / ease-out). */
  private accel = 0;
  /** -1 down, 0 stopped, 1 up. */
  command: -1 | 0 | 1 = 0;
  private moving = false;

  constructor(
    public maxHeight: number,
    public speed: number,
    /** Spring rate of the velocity (1/s): ~2/omega seconds to reach speed. */
    private omega = 3.2,
    /** Deceleration used for the approach to the end stops (m/s^2). */
    private brake = 1.6,
  ) {}

  /** Click on the UP (+1) or DOWN (-1) button. */
  toggle(dir: 1 | -1): void {
    if (this.command === dir) this.command = 0;
    else if ((dir > 0 && this.height < this.maxHeight - 1e-3) || (dir < 0 && this.height > 1e-3)) this.command = dir;
  }

  stop(): void {
    this.command = 0;
  }

  reset(height = 0): void {
    this.height = height;
    this.velocity = 0;
    this.accel = 0;
    this.command = 0;
    this.moving = false;
  }

  get isMoving(): boolean {
    return this.moving;
  }

  step(dt: number): LiftEvent {
    if (dt <= 0) return null;
    let event: LiftEvent = null;
    // allowed speed so we can still stop gently at the end (allowing for spring lag)
    const lag = 2 / this.omega;
    let target = this.command * this.speed;
    if (target > 0) {
      const dist = Math.max(0, this.maxHeight - this.height - Math.abs(this.velocity) * lag * 0.5);
      target = Math.min(target, Math.sqrt(2 * this.brake * dist));
    } else if (target < 0) {
      const dist = Math.max(0, this.height - Math.abs(this.velocity) * lag * 0.5);
      target = Math.max(target, -Math.sqrt(2 * this.brake * dist));
    }
    // critically damped spring on the velocity (stiffer while braking for an end stop)
    const braking = Math.abs(target) < Math.abs(this.velocity) && this.command !== 0;
    const w = braking ? this.omega * 2.2 : this.omega;
    const e = Math.exp(-w * dt);
    const delta = this.velocity - target;
    const temp = (this.accel + w * delta) * dt;
    this.velocity = target + (delta + temp) * e;
    this.accel = (this.accel - w * temp) * e;
    // a lift never jerks: cap the acceleration
    if (Math.abs(this.accel) > MAX_ACCEL) {
      this.accel = Math.sign(this.accel) * MAX_ACCEL;
    }

    this.height += this.velocity * dt;
    // the braking curve approaches the end stop asymptotically: snap the last 2 mm
    if (this.command > 0 && this.height > this.maxHeight - 0.002) this.height = this.maxHeight;
    if (this.command < 0 && this.height < 0.002) this.height = 0;
    if (this.height >= this.maxHeight) {
      this.height = this.maxHeight;
      if (this.velocity > 0) this.velocity = this.accel = 0;
      if (this.command > 0) this.command = 0;
    } else if (this.height <= 0) {
      this.height = 0;
      if (this.velocity < 0) this.velocity = this.accel = 0;
      if (this.command < 0) this.command = 0;
    }
    // coming to rest
    if (this.command === 0 && Math.abs(this.velocity) < 0.01 && Math.abs(this.accel) < 0.05) {
      this.velocity = this.accel = 0;
      // settle exactly on an end stop
      if (this.height < 0.002) this.height = 0;
      else if (this.height > this.maxHeight - 0.002) this.height = this.maxHeight;
    }
    const nowMoving = this.velocity !== 0;
    if (nowMoving && !this.moving) event = 'start';
    if (!nowMoving && this.moving) event = 'stop';
    this.moving = nowMoving;
    return event;
  }
}
