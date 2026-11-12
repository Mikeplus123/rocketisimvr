/**
 * Floating origin: the flight scene is drawn in a small local frame that
 * travels with the rocket, so coordinates near the camera stay tiny even
 * though the simulation works with millions of metres.
 *
 *   X = east (direction of flight), Y = up (away from Earth's centre at the
 *   rocket), Z = south. Origin = the rocket's centre of mass.
 *
 * All conversions are done in double precision on the CPU.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { FlightSim } from '../sim/flight/flightSim';

/** Sun direction in the inertial frame (x, y in the flight plane, z = north). Morning launch. */
export const SUN_INERTIAL = new THREE.Vector3(-0.42, 0.82, -0.39).normalize();

/** Story flights launch at night (sun below the western horizon); everything else in the morning. */
export function setSunNight(night: boolean): void {
  if (night) SUN_INERTIAL.set(0.8, -0.45, -0.39).normalize();
  else SUN_INERTIAL.set(-0.42, 0.82, -0.39).normalize();
}

/** The visible ground lies this far below the launch platform deck (m). */
export const GROUND_DROP = 8;

export class LocalFrame {
  /** Rocket position: distance from Earth's centre and angle around it. */
  r = CONFIG.flight.earth.radius;
  theta = Math.PI / 2;
  private x = 0;
  private y = 0;
  private ex = -1;
  private ey = 0;
  private ux = 0;
  private uy = 1;
  /** Launch pad (deck centre) in the local frame, and how far the pad's "up" is turned from ours. */
  readonly padPos = new THREE.Vector3();
  padAngle = 0;
  /** Unit vector to the sun in the local frame. */
  readonly sun = new THREE.Vector3();
  /** Local direction -> Earth-fixed direction (x towards the pad, y east at the pad, z north). */
  readonly toEarth = new THREE.Matrix3();
  /** Local direction -> inertial direction (for the stars). */
  readonly toInertial = new THREE.Matrix3();
  /** 0 = rocket in Earth's shadow, 1 = in sunlight. */
  sunlight = 1;

  update(sim: FlightSim): void {
    const R = CONFIG.flight.earth.radius;
    this.x = sim.x;
    this.y = sim.y;
    this.r = Math.hypot(sim.x, sim.y);
    this.theta = Math.atan2(sim.y, sim.x);
    this.ux = sim.x / this.r;
    this.uy = sim.y / this.r;
    this.ex = -this.uy;
    this.ey = this.ux;

    const tp = sim.padTheta();
    const d = Math.atan2(Math.sin(tp - this.theta), Math.cos(tp - this.theta));
    this.padAngle = d;
    this.padPos.set(R * Math.sin(d), -(this.r - R) - 2 * R * Math.sin(d / 2) ** 2, 0);

    // inertial = X * east + Y * up + Z * south, with south = (0, 0, -1)
    const s = SUN_INERTIAL;
    this.sun.set(s.x * this.ex + s.y * this.ey, s.x * this.ux + s.y * this.uy, -s.z);
    this.toInertial.set(
      this.ex, this.ux, 0,
      this.ey, this.uy, 0,
      0, 0, -1,
    );
    // Earth-fixed = inertial turned back by the pad's angle
    const c = Math.cos(tp);
    const sn = Math.sin(tp);
    this.toEarth.set(
      c * this.ex + sn * this.ey, c * this.ux + sn * this.uy, 0,
      -sn * this.ex + c * this.ey, -sn * this.ux + c * this.uy, 0,
      0, 0, -1,
    );
    // Earth's shadow: behind the planet and inside its cylinder
    const along = this.sun.y * this.r;
    const off = Math.sqrt(Math.max(0, this.r * this.r - along * along));
    this.sunlight = along > 0 ? 1 : THREE.MathUtils.smoothstep(off, R - 20_000, R + 40_000);
  }

  /** A point of the flight plane (plus an offset to the south) in local coordinates. */
  toLocal(x: number, y: number, side: number, out: THREE.Vector3): THREE.Vector3 {
    const dx = x - this.x;
    const dy = y - this.y;
    return out.set(dx * this.ex + dy * this.ey, dx * this.ux + dy * this.uy, side);
  }

  /** Rotation (about the local Z axis) of something whose own "up" points along an inertial angle. */
  tilt(inertialAngle: number): number {
    return -(inertialAngle - this.theta);
  }
}
