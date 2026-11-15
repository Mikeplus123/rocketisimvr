import { describe, expect, it } from 'vitest';
import { checkLayout } from '../core/layoutTable';
import { CABIN_BOX, CABIN_LAYOUT, EVA_BOX, HATCH, cabinClamp, railDistance, railEnds, TETHER_ANCHOR } from './cabinLayout';
import { aimsAtEarth, FloatBody, GasPack, PUFFS, softBox, Tether, tetherPull, TwistCounter, TWIST_STEP, type V3 } from './floatBody';

describe('cabin layout table', () => {
  it('no overlaps, labels readable', () => {
    // the player floats: no fixed reach band, labels are judged from the cabin centre
    const bad = checkLayout(CABIN_LAYOUT, [0, 0, 0.4], 0, Infinity).filter((b) => !b.includes('faces away'));
    expect(bad).toEqual([]);
    for (const it of CABIN_LAYOUT) if (it.label !== undefined) expect(it.textH).toBeGreaterThanOrEqual(0.012);
  });
  it('has rails inside and outside, cupola, suit, depress lever, hatch, bolt', () => {
    const ids = CABIN_LAYOUT.map((i) => i.id);
    for (const id of ['cupola', 'suit', 'depress', 'hatch', 'panel', 'bolt']) expect(ids).toContain(id);
    expect(CABIN_LAYOUT.filter((i) => i.kind === 'rail' && i.pos[2] < 1).length).toBeGreaterThanOrEqual(3);
    expect(CABIN_LAYOUT.filter((i) => i.kind === 'rail' && i.pos[2] > 1).length).toBeGreaterThanOrEqual(3);
    const [a, b] = railEnds(CABIN_LAYOUT[0]);
    expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeCloseTo(0.9, 6);
    expect(railDistance([a[0] + 0.05, a[1], (a[2] + b[2]) / 2], a, b)).toBeCloseTo(0.05, 6);
  });
});

describe('grab and pull', () => {
  it('body moves opposite to the hand and keeps momentum on release', () => {
    const b = new FloatBody();
    b.grab([0.3, 0, -0.4]);
    b.pull([0.3, 0, -0.2]); // hand pulled 20 cm toward the body (+z)
    expect(b.pos[2]).toBeCloseTo(-0.2, 9); // body went 20 cm forward (-z)
    b.step(0.1, softBox({ min: [-9, -9, -9], max: [9, 9, 9] }));
    expect(b.pos[2]).toBeCloseTo(-0.2, 9); // no drift while holding
    b.release([0, 0, 0.5]);
    expect(b.vel).toEqual([-0, -0, -0.5]);
    for (let i = 0; i < 100; i++) b.step(0.01, softBox({ min: [-9, -9, -9], max: [9, 9, 9] }));
    // one second later: ~0.5 m further, very low damping
    expect(b.pos[2]).toBeLessThan(-0.68);
    expect(b.vel[2]).toBeLessThan(-0.47);
  });
  it('soft bounce at the cabin walls', () => {
    const b = new FloatBody();
    b.vel = [1, 0, 0];
    const clamp = softBox(CABIN_BOX);
    for (let i = 0; i < 200; i++) b.step(0.01, clamp);
    expect(b.pos[0]).toBeLessThanOrEqual(CABIN_BOX.max[0]);
    expect(b.vel[0]).toBeLessThan(0);
    expect(Math.abs(b.vel[0])).toBeLessThan(0.4);
  });
  it('the hatch tunnel is only open when the hatch is', () => {
    let open = false;
    const clamp = cabinClamp(() => open);
    const p: V3 = [HATCH.x, HATCH.y, 1.0];
    const v: V3 = [0, 0, 0.3];
    clamp(p, v);
    expect(p[2]).toBe(CABIN_BOX.max[2]);
    expect(v[2]).toBeLessThan(0);
    open = true;
    const p2: V3 = [HATCH.x, HATCH.y, 1.0];
    const v2: V3 = [0, 0, 0.3];
    clamp(p2, v2);
    expect(p2[2]).toBe(1.0);
    expect(v2[2]).toBe(0.3);
    // beside the door the wall is still there
    const p3: V3 = [0.5, -0.5, 1.0];
    clamp(p3, [0, 0, 0.3]);
    expect(p3[2]).toBe(CABIN_BOX.max[2]);
    // outside stays outside
    const p4: V3 = [3, 0, EVA_BOX.min[2] - 0.1];
    clamp(p4, [0, 0, -1]);
    expect(p4[2]).toBe(EVA_BOX.min[2]);
  });
});

describe('tether', () => {
  it('20 segments, 15 m, slack inside, pulls back at full length', () => {
    const t = new Tether(TETHER_ANCHOR);
    expect(t.n).toBe(20);
    expect(t.length).toBe(15);
    const near: V3 = [TETHER_ANCHOR[0], TETHER_ANCHOR[1], TETHER_ANCHOR[2] + 6];
    expect(t.step(TETHER_ANCHOR, near).taut).toBe(false);
    const far: V3 = [TETHER_ANCHOR[0], TETHER_ANCHOR[1], TETHER_ANCHOR[2] + 16];
    const r = t.step(TETHER_ANCHOR, far);
    expect(r.taut).toBe(true);
    expect(r.pull[2]).toBeCloseTo(-1, 6);
    const b = new FloatBody();
    b.pos = [...far] as V3;
    b.vel = [0, 0, 2];
    tetherPull(b, TETHER_ANCHOR, r.pull);
    expect(b.pos[2]).toBeCloseTo(TETHER_ANCHOR[2] + 15, 6);
    expect(b.vel[2]).toBeLessThan(0); // comes back
  });
  it('rope points stay connected and finite', () => {
    const t = new Tether([0, 0, 0]);
    for (let i = 0; i < 120; i++) t.step([0, 0, 0], [Math.sin(i / 10) * 5, 2, 8]);
    for (let i = 0; i < t.n; i++) {
      const d = Math.hypot(t.pts[i * 3 + 3] - t.pts[i * 3], t.pts[i * 3 + 4] - t.pts[i * 3 + 1], t.pts[i * 3 + 5] - t.pts[i * 3 + 2]);
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeLessThan(t.seg * 1.6);
    }
  });
});

describe('spacewalk tools', () => {
  it('gas puff pushes the opposite way and runs out', () => {
    const g = new GasPack();
    const b = new FloatBody();
    expect(g.puff(b, [0, 0, -1])).toBe(true);
    expect(b.vel[2]).toBeGreaterThan(0.2);
    expect(g.gas).toBeCloseTo(1 - 1 / PUFFS, 9);
    for (let i = 0; i < PUFFS; i++) g.puff(b, [0, 0, -1]);
    expect(g.gas).toBe(0);
    expect(g.puff(b, [0, 0, -1])).toBe(false);
  });
  it('bolt: three wrist twists, turning back does not count', () => {
    const t = new TwistCounter();
    expect(t.add(TWIST_STEP * 0.6)).toBe(false);
    expect(t.add(-TWIST_STEP * 2)).toBe(false); // back
    expect(t.add(TWIST_STEP * 0.6)).toBe(false);
    expect(t.add(TWIST_STEP * 0.5)).toBe(true);
    expect(t.turns).toBe(1);
    t.add(TWIST_STEP);
    expect(t.done).toBe(false);
    t.add(TWIST_STEP);
    expect(t.done).toBe(true);
    expect(t.add(TWIST_STEP)).toBe(false);
  });
  it('photograph: the aim must hit the Earth', () => {
    const R = 6_371_000;
    expect(aimsAtEarth(1, 200_000, R)).toBe(true); // straight down
    expect(aimsAtEarth(Math.cos(1.0), 200_000, R)).toBe(true); // 57 deg off nadir still hits at 200 km
    expect(aimsAtEarth(0, 200_000, R)).toBe(false); // the horizon is below "level"
    expect(aimsAtEarth(-1, 200_000, R)).toBe(false); // straight up
  });
});
