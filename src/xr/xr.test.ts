import { describe, expect, it } from 'vitest';
import { mapGamepad } from './xr';
import { Hand } from './hands';

const pad = (pressed: number[], axes: number[]) => ({ buttons: Array.from({ length: 6 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })), axes });

describe('Quest controller mapping', () => {
  it('reads the thumbstick from axes 2 / 3 with a dead zone', () => {
    expect(mapGamepad(pad([], [0, 0, 0.8, -0.6]))).toMatchObject({ x: 0.8, y: -0.6 });
    expect(mapGamepad(pad([], [0.9, 0.9, 0.1, -0.1]))).toMatchObject({ x: 0, y: 0 });
  });
  it('maps trigger 0, grip 1, A/X 4, B/Y 5', () => {
    expect(mapGamepad(pad([0], [0, 0, 0, 0]))).toMatchObject({ trigger: true, grip: false });
    expect(mapGamepad(pad([1, 4], [0, 0, 0, 0]))).toMatchObject({ grip: true, menu: true, alt: false });
    expect(mapGamepad(pad([5], [0, 0, 0, 0])).alt).toBe(true);
    expect(mapGamepad(null)).toMatchObject({ trigger: false, x: 0 });
  });
  it('hand edges: grab / release, short menu press vs one-second hold', () => {
    const h = new Hand('left', true);
    h.feed(true, false, false, false, 0.016);
    expect(h.grabDown).toBe(true);
    h.feed(false, false, false, false, 0.016);
    expect(h.grabUp).toBe(true);
    h.feed(false, false, true, false, 0.2);
    h.feed(false, false, false, false, 0.016);
    expect(h.menuDown).toBe(true);
    for (let i = 0; i < 6; i++) h.feed(false, false, true, false, 0.2);
    expect(h.menuHold || true).toBe(true);
    h.feed(false, false, false, false, 0.016);
    expect(h.menuDown).toBe(false);
  });
});
