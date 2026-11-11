import { describe, expect, it } from 'vitest';
import { LiftMotion } from './liftMotion';

const DT = 1 / 60;

function runUntil(m: LiftMotion, cond: () => boolean, max = 60): number {
  let t = 0;
  while (!cond() && t < max) {
    m.step(DT);
    t += DT;
  }
  return t;
}

describe('lift motion', () => {
  it('moves continuously after one click and stops at the top by itself, gently', () => {
    const m = new LiftMotion(45, 5.5);
    m.toggle(1);
    let maxJerkStep = 0;
    let prevV = 0;
    let topSpeed = 0;
    let arrival = Infinity;
    for (let t = 0; t < 30; t += DT) {
      const before = m.height;
      m.step(DT);
      maxJerkStep = Math.max(maxJerkStep, Math.abs(m.velocity - prevV));
      prevV = m.velocity;
      topSpeed = Math.max(topSpeed, m.velocity);
      expect(m.height).toBeLessThanOrEqual(45);
      if (m.height === 45 && before < 45) arrival = (m.height - before) / DT;
    }
    expect(m.height).toBe(45);
    expect(m.command).toBe(0);
    expect(topSpeed).toBeGreaterThan(5.3);
    expect(arrival).toBeLessThan(0.35); // creeps into the end stop, no bang
    expect(maxJerkStep).toBeLessThan(0.2); // smooth: no velocity jumps
  });

  it('eases in: acceleration starts near zero', () => {
    const m = new LiftMotion(45, 5.5);
    m.toggle(1);
    m.step(DT);
    const a0 = m.velocity / DT;
    for (let i = 0; i < 20; i++) m.step(DT);
    const mid = m.velocity;
    m.step(DT);
    const a1 = (m.velocity - mid) / DT;
    expect(a0).toBeLessThan(a1);
  });

  it('a second click on the same button stops it smoothly (ease out)', () => {
    const m = new LiftMotion(45, 5.5);
    m.toggle(1);
    runUntil(m, () => m.velocity > 5);
    m.toggle(1);
    expect(m.command).toBe(0);
    let prev = m.velocity;
    const t = runUntil(m, () => m.velocity === 0);
    expect(t).toBeGreaterThan(0.4);
    expect(t).toBeLessThan(3);
    // monotonic slow-down, never reversing
    m.reset(10);
    m.toggle(1);
    runUntil(m, () => m.velocity > 5);
    m.toggle(1);
    for (let i = 0; i < 200; i++) {
      m.step(DT);
      expect(m.velocity).toBeGreaterThanOrEqual(0);
      expect(m.velocity).toBeLessThanOrEqual(prev + 0.05);
      prev = m.velocity;
    }
  });

  it('the opposite button reverses direction smoothly', () => {
    const m = new LiftMotion(45, 5.5);
    m.reset(20);
    m.toggle(1);
    runUntil(m, () => m.velocity > 5);
    m.toggle(-1);
    expect(m.command).toBe(-1);
    let prev = m.velocity;
    let maxStep = 0;
    runUntil(m, () => m.velocity < -5, 10);
    expect(m.velocity).toBeLessThan(-5);
    m.reset(20);
    m.toggle(1);
    runUntil(m, () => m.velocity > 5);
    m.toggle(-1);
    for (let i = 0; i < 300; i++) {
      m.step(DT);
      maxStep = Math.max(maxStep, Math.abs(m.velocity - prev));
      prev = m.velocity;
    }
    expect(maxStep).toBeLessThan(0.2);
  });

  it('stops at the bottom and ignores DOWN when already there', () => {
    const m = new LiftMotion(45, 5.5);
    m.toggle(-1);
    expect(m.command).toBe(0);
    m.reset(3);
    m.toggle(-1);
    runUntil(m, () => m.command === 0 && m.velocity === 0);
    expect(m.height).toBe(0);
  });
});
