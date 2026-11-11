import { describe, expect, it } from 'vitest';
import { LoosePhysics, type PhysicsEnv, type Platform } from './loosePhysics';

const bounds = { minX: -30, maxX: 30, minZ: -48, maxZ: 48 };

function env(extra: Partial<PhysicsEnv> = {}): PhysicsEnv {
  return { solids: [], cylinders: [], platform: null, bounds, ...extra };
}

function platform(top: number): Platform {
  const minX = -9.2;
  const maxX = -4.6;
  const minZ = -16.7;
  const maxZ = -11.3;
  return {
    minX, maxX, minZ, maxZ, top, dy: 0,
    rails: [
      { minX, maxX, minZ: minZ - 0.05, maxZ: minZ + 0.1, minY: top, maxY: top + 1.1 }, // back
      { minX: minX - 0.05, maxX: minX + 0.1, minZ, maxZ, minY: top, maxY: top + 1.1 }, // tower side
      { minX: maxX - 0.1, maxX: maxX + 0.05, minZ, maxZ, minY: top, maxY: top + 0.15 }, // toe board (open side)
    ],
  };
}

function run(p: LoosePhysics, e: PhysicsEnv, seconds: number, onStep?: (t: number) => void): void {
  for (let t = 0; t < seconds; t += 1 / 60) {
    onStep?.(t);
    p.step(1 / 60, e);
  }
}

describe('loose part physics', () => {
  it('falls, bounces a little and settles upright on the floor', () => {
    const p = new LoosePhysics();
    const b = p.add({ uid: 'a', x: 0, y: 4, z: 0, r: 0.6, h: 1.5, tiltX: 0.3 });
    let maxBounce = 0;
    let landed = false;
    for (let t = 0; t < 4; t += 1 / 60) {
      p.step(1 / 60, env());
      if (b.support) landed = true;
      if (landed) maxBounce = Math.max(maxBounce, b.y - 1.5);
    }
    expect(b.y).toBeCloseTo(1.5, 3);
    expect(b.support).toBe('floor');
    expect(Math.abs(b.tiltX)).toBeLessThan(0.01);
    expect(maxBounce).toBeLessThan(0.5);
  });

  it('rests on top of a box (the launch mount) and slides off its sides', () => {
    const p = new LoosePhysics();
    const mount = { minX: -4.25, maxX: 4.25, minZ: -18.25, maxZ: -9.75, minY: 0, maxY: 1.1 };
    const on = p.add({ uid: 'on', x: 2, y: 5, z: -14, r: 0.6, h: 0.5 });
    const beside = p.add({ uid: 'side', x: 4.5, y: 0.5, z: -14, r: 0.6, h: 0.5 });
    run(p, env({ solids: [mount] }), 3);
    expect(on.y - on.h).toBeCloseTo(1.1, 3);
    expect(beside.x).toBeGreaterThanOrEqual(4.25 + 0.6 - 1e-6);
    expect(beside.y).toBeCloseTo(0.5, 3);
  });

  it('lands on a raised platform instead of falling through', () => {
    const p = new LoosePhysics();
    const plat = platform(20.28);
    const b = p.add({ uid: 'a', x: -7, y: 23, z: -14, r: 0.6, h: 0.75, vy: -30 });
    run(p, env({ platform: plat }), 2);
    expect(b.support).toBe('platform');
    expect(b.y - b.h).toBeCloseTo(20.28, 3);
  });

  it('rides the platform up and down at full speed without lag or falling through', () => {
    const p = new LoosePhysics();
    const plat = platform(0.28);
    const e = env({ platform: plat });
    const b = p.add({ uid: 'a', x: -7, y: 0.28 + 0.75, z: -14, r: 0.6, h: 0.75 });
    const top = p.add({ uid: 'b', x: -7, y: 0.28 + 1.5 + 0.5, z: -14, r: 0.5, h: 0.5 });
    run(p, e, 0.5);
    let worst = 0;
    // up at 8 m/s, then down at 8 m/s (faster than the real lift)
    for (const v of [8, -8]) {
      for (let t = 0; t < 3; t += 1 / 60) {
        plat.dy = v / 60;
        plat.top += plat.dy;
        for (const r of plat.rails) {
          r.minY += plat.dy;
          r.maxY += plat.dy;
        }
        p.step(1 / 60, e);
        worst = Math.max(worst, Math.abs(b.y - b.h - plat.top), Math.abs(top.y - top.h - (b.y + b.h)));
      }
    }
    expect(worst).toBeLessThan(1e-6);
    expect(b.support).toBe('platform');
    expect(top.support).toBe('body:a');
  });

  it('railings keep a sliding part on the platform; it falls off the open edge only past the toe board', () => {
    const p = new LoosePhysics();
    const plat = platform(10.28);
    const e = env({ platform: plat });
    const back = p.add({ uid: 'back', x: -7, y: 10.28 + 0.75, z: -14, r: 0.6, h: 0.75, vz: -6 });
    const open = p.add({ uid: 'open', x: -6, y: 10.28 + 0.75, z: -13, r: 0.6, h: 0.75, vx: 6 });
    run(p, e, 2);
    expect(back.z - back.r).toBeGreaterThanOrEqual(plat.minZ + 0.1 - 1e-6);
    expect(back.support).toBe('platform');
    expect(open.x + open.r).toBeLessThanOrEqual(plat.maxX - 0.1 + 1e-6);
    expect(open.support).toBe('platform');
  });

  it('pushes loose parts apart and stacks a part dropped on top of another', () => {
    const p = new LoosePhysics();
    const a = p.add({ uid: 'a', x: 0, y: 1, z: 0, r: 1, h: 1 });
    const b = p.add({ uid: 'b', x: 0.5, y: 1, z: 0, r: 1, h: 1 });
    const c = p.add({ uid: 'c', x: 10, y: 1.5, z: 0, r: 0.5, h: 0.5 });
    const d = p.add({ uid: 'd', x: 10.1, y: 6, z: 0, r: 0.4, h: 0.4 });
    run(p, env(), 3);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(2 - 1e-3);
    expect(c.support).toBe('floor');
    expect(d.support).toBe('body:c');
    expect(d.y - d.h).toBeCloseTo(1, 3);
  });

  it('a part loses its support when the one below is removed', () => {
    const p = new LoosePhysics();
    p.add({ uid: 'c', x: 0, y: 0.5, z: 0, r: 0.5, h: 0.5 });
    const d = p.add({ uid: 'd', x: 0, y: 1.4, z: 0, r: 0.4, h: 0.4 });
    run(p, env(), 1);
    expect(d.support).toBe('body:c');
    p.remove('c');
    run(p, env(), 2);
    expect(d.support).toBe('floor');
    expect(d.y).toBeCloseTo(0.4, 3);
  });

  it('a part released slightly sunk into the moving deck is pushed up onto it, not through it', () => {
    const p = new LoosePhysics();
    const plat = platform(20.28);
    const e = env({ platform: plat });
    // base 0.3 m below the deck surface, lift going up at 5.5 m/s
    const b = p.add({ uid: 'a', x: -7, y: 20.28 - 0.3 + 1.5, z: -14, r: 0.6, h: 1.5 });
    for (let i = 0; i < 120; i++) {
      plat.dy = 5.5 / 60;
      plat.top += plat.dy;
      p.step(1 / 60, e);
    }
    expect(b.support).toBe('platform');
    expect(b.y - b.h).toBeCloseTo(plat.top, 6);
  });
});
