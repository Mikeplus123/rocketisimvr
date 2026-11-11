/**
 * Simple physics for loose parts (dropped, knocked off the rocket, riding the
 * lift). Every part is an upright cylinder; the world is a floor, static
 * boxes (mount, props, tower), rocket cylinders and one moving platform.
 * Pure math - no Three.js - so it is unit tested.
 *
 * Supports are tracked explicitly: a part resting on the lift platform (or on
 * a part that rests on it) is carried by the platform's exact height change,
 * so it never lags, jitters or falls through, whatever the lift speed.
 */
import { CONFIG } from '../config';

/** Static axis-aligned box. Parts can rest on its top and are pushed off its sides. */
export interface Solid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

/** Vertical cylinder obstacle (attached rocket parts). Parts never rest on these. */
export interface Cylinder {
  x: number;
  z: number;
  r: number;
  minY: number;
  maxY: number;
}

/** The lift deck: a moving floor plus railings that move with it. */
export interface Platform {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Deck surface height now. */
  top: number;
  /** Height change since the previous physics step. */
  dy: number;
  /** Railings / toe boards in world space at the current height. */
  rails: Solid[];
}

export interface PhysicsEnv {
  solids: Solid[];
  cylinders: Cylinder[];
  platform: Platform | null;
  /** Hangar walls. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export type Support = 'floor' | 'solid' | 'platform' | `body:${string}` | null;

export interface Body {
  uid: string;
  /** Centre of the cylinder. */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  /** Half height. */
  h: number;
  yaw: number;
  /** Lean (radians) about the world X / Z axes and their rates. */
  tiltX: number;
  tiltZ: number;
  wX: number;
  wZ: number;
  support: Support;
  /** Seconds spent at rest (for "asleep" bookkeeping / tests). */
  rest: number;
}

export interface Landing {
  uid: string;
  /** Impact speed (m/s). */
  speed: number;
}

/** How far up a part may be lifted onto a surface it slides against (m). */
const STEP_UP = 0.12;
const SUBSTEP = 1 / 120;
/** Max depth a part may be sunk into a surface and still be pushed up onto it. */
const POP_UP = 0.45;

export class LoosePhysics {
  readonly bodies = new Map<string, Body>();

  add(b: Partial<Body> & Pick<Body, 'uid' | 'x' | 'y' | 'z' | 'r' | 'h'>): Body {
    const body: Body = {
      vx: 0, vy: 0, vz: 0, yaw: 0, tiltX: 0, tiltZ: 0, wX: 0, wZ: 0, support: null, rest: 0, ...b,
    };
    this.bodies.set(body.uid, body);
    return body;
  }

  remove(uid: string): void {
    this.bodies.delete(uid);
    // whatever rested on it has lost its support and will fall
    for (const b of this.bodies.values()) if (b.support === `body:${uid}`) b.support = null;
  }

  clear(): void {
    this.bodies.clear();
  }

  /** Advances the simulation. Platform `dy` is distributed over the substeps. */
  step(dt: number, env: PhysicsEnv): Landing[] {
    const landings: Landing[] = [];
    if (dt <= 0) return landings;
    const n = Math.max(1, Math.ceil(dt / SUBSTEP));
    const h = dt / n;
    const plat = env.platform;
    const totalDy = plat?.dy ?? 0;
    const finalTop = plat?.top ?? 0;
    for (let i = 0; i < n; i++) {
      if (plat) {
        // platform position at the end of this substep
        plat.dy = totalDy / n;
        const off = totalDy * ((n - 1 - i) / n);
        plat.top = finalTop - off;
        for (const r of plat.rails) {
          r.minY -= off;
          r.maxY -= off;
        }
      }
      this.substep(h, env, landings);
      if (plat) {
        const off = totalDy * ((n - 1 - i) / n);
        for (const r of plat.rails) {
          r.minY += off;
          r.maxY += off;
        }
      }
    }
    if (plat) {
      plat.dy = totalDy;
      plat.top = finalTop;
    }
    return landings;
  }

  private substep(dt: number, env: PhysicsEnv, landings: Landing[]): void {
    const P = CONFIG.partPhysics;
    // lower bodies first so a stack moves as one
    const list = [...this.bodies.values()].sort((a, b) => a.y - a.h - (b.y - b.h));
    const moved = new Map<string, number>();
    for (const b of list) {
      const prevBottom = b.y - b.h;
      // ---- carried by the platform / the part below
      let carry = 0;
      if (b.support === 'platform' && env.platform) carry = env.platform.dy;
      else if (b.support?.startsWith('body:')) carry = moved.get(b.support.slice(5)) ?? 0;
      b.y += carry;
      const supportedBottom = prevBottom + carry;

      // ---- integrate
      if (b.support) {
        const f = Math.exp(-P.groundFriction * dt);
        b.vx *= f;
        b.vz *= f;
      } else {
        b.vy -= P.gravity * dt;
      }
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.y += b.vy * dt;

      // ---- horizontal collisions (not against a surface it is landing on from above)
      this.collideSides(b, env, Math.max(b.y - b.h, supportedBottom));

      // ---- vertical support
      const bottom = b.y - b.h;
      // a part that starts slightly sunk into a surface (dropped from a lagging hand,
      // lift moving) is popped up onto it instead of falling through
      const ref = Math.max(supportedBottom, bottom) + Math.max(STEP_UP, Math.min(POP_UP, b.h));
      const s = this.findSupport(b, env, ref);
      if (bottom <= s.top + 1e-4) {
        const impact = -b.vy;
        b.y = s.top + b.h;
        if (!b.support && impact > P.restSpeed) {
          b.vy = impact * P.bounce;
          // a hard landing knocks it off balance a little
          b.wX += (Math.random() - 0.5) * impact * 0.5;
          b.wZ += (Math.random() - 0.5) * impact * 0.5;
          landings.push({ uid: b.uid, speed: impact });
          b.support = null;
        } else {
          if (!b.support && impact > 0.05) landings.push({ uid: b.uid, speed: impact });
          b.vy = 0;
          b.support = s.support;
        }
      } else if (bottom > s.top + 0.02) {
        b.support = null;
      } else {
        // within 2 cm: keep resting on it
        b.y = s.top + b.h;
        b.vy = Math.min(0, b.vy);
        b.support = s.support;
      }
      moved.set(b.uid, b.y - (prevBottom + b.h));

      // ---- stand upright again (damped spring on the lean)
      const w = P.tiltOmega;
      const z = b.support ? P.tiltDamping : 1.2;
      b.wX += (-w * w * b.tiltX - 2 * z * w * b.wX) * dt;
      b.wZ += (-w * w * b.tiltZ - 2 * z * w * b.wZ) * dt;
      b.tiltX += b.wX * dt;
      b.tiltZ += b.wZ * dt;

      const still = b.support && Math.abs(b.vx) + Math.abs(b.vz) + Math.abs(b.vy) < 0.05 && Math.abs(b.tiltX) + Math.abs(b.tiltZ) < 0.005;
      b.rest = still ? b.rest + dt : 0;
    }
  }

  /** Highest surface under the body's centre that it could be standing on. */
  private findSupport(b: Body, env: PhysicsEnv, maxTop: number): { top: number; support: Support } {
    let top = 0;
    let support: Support = 'floor';
    const consider = (t: number, s: Support) => {
      if (t <= maxTop && t > top) {
        top = t;
        support = s;
      }
    };
    for (const s of env.solids) {
      if (b.x >= s.minX && b.x <= s.maxX && b.z >= s.minZ && b.z <= s.maxZ) consider(s.maxY, 'solid');
    }
    const p = env.platform;
    if (p && b.x >= p.minX && b.x <= p.maxX && b.z >= p.minZ && b.z <= p.maxZ) consider(p.top, 'platform');
    for (const o of this.bodies.values()) {
      if (o === b) continue;
      // resting on another part only when the centre is over it
      if (Math.hypot(b.x - o.x, b.z - o.z) < o.r * 0.85) consider(o.y + o.h, `body:${o.uid}`);
    }
    return { top, support };
  }

  private collideSides(b: Body, env: PhysicsEnv, bottom: number): void {
    const topY = b.y + b.h;
    const overlapsY = (minY: number, maxY: number) => bottom < maxY - STEP_UP * 0.5 && topY > minY + STEP_UP * 0.5;
    const pushBox = (s: Solid) => {
      if (!overlapsY(s.minY, s.maxY)) return;
      const cx = Math.max(s.minX, Math.min(b.x, s.maxX));
      const cz = Math.max(s.minZ, Math.min(b.z, s.maxZ));
      let dx = b.x - cx;
      let dz = b.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= b.r * b.r) return;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        dx /= d;
        dz /= d;
        b.x = cx + dx * b.r;
        b.z = cz + dz * b.r;
      } else {
        // centre inside the box: out through the nearest face
        const l = b.x - s.minX;
        const r = s.maxX - b.x;
        const nn = b.z - s.minZ;
        const f = s.maxZ - b.z;
        const m = Math.min(l, r, nn, f);
        dx = m === l ? -1 : m === r ? 1 : 0;
        dz = m === nn ? -1 : m === f ? 1 : 0;
        if (dx) b.x = dx < 0 ? s.minX - b.r : s.maxX + b.r;
        else b.z = dz < 0 ? s.minZ - b.r : s.maxZ + b.r;
      }
      const vn = b.vx * dx + b.vz * dz;
      if (vn < 0) {
        b.vx -= vn * dx * 1.3;
        b.vz -= vn * dz * 1.3;
      }
    };
    for (const s of env.solids) pushBox(s);
    if (env.platform) for (const s of env.platform.rails) pushBox(s);

    const pushCyl = (x: number, z: number, r: number, other?: Body) => {
      let dx = b.x - x;
      let dz = b.z - z;
      const min = b.r + r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min) return;
      const d = Math.sqrt(d2);
      if (d > 1e-6) {
        dx /= d;
        dz /= d;
      } else {
        dx = Math.cos(b.uid.length);
        dz = Math.sin(b.uid.length);
      }
      const push = min - d;
      if (other) {
        // share the correction between two loose parts
        b.x += dx * push * 0.5;
        b.z += dz * push * 0.5;
        other.x -= dx * push * 0.5;
        other.z -= dz * push * 0.5;
      } else {
        b.x += dx * push;
        b.z += dz * push;
      }
      const vn = b.vx * dx + b.vz * dz;
      if (vn < 0) {
        b.vx -= vn * dx * 1.3;
        b.vz -= vn * dz * 1.3;
      }
    };
    for (const c of env.cylinders) if (overlapsY(c.minY, c.maxY)) pushCyl(c.x, c.z, c.r);
    for (const o of this.bodies.values()) {
      if (o === b) continue;
      if (b.support === `body:${o.uid}` || o.support === `body:${b.uid}`) continue;
      if (overlapsY(o.y - o.h, o.y + o.h)) pushCyl(o.x, o.z, o.r, o);
    }

    const B = env.bounds;
    b.x = Math.min(B.maxX - b.r, Math.max(B.minX + b.r, b.x));
    b.z = Math.min(B.maxZ - b.r, Math.max(B.minZ + b.r, b.z));
  }
}
