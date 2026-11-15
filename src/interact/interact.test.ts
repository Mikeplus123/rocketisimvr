import { describe, expect, it, beforeAll } from 'vitest';
import * as THREE from 'three';
import { ThrowTracker, driveLinear, driveAngular, rotVec, type Q4 } from './motion';
import { Aimer, AIM_CONE, aimMiss, nearGrab } from './aim';
import { canSnap, magnetBlend, shouldDetach, snapStrength, tiltAngle, SNAP_ANGLE } from '../building/snapRules';
import { checkLayout, overlaps, type LayoutItem } from '../core/layoutTable';
import { LAB_LAYOUT } from '../lab/labLayout';
import { Button, Guard, Lever, Stick, Switch, BUTTON_TRAVEL, PokeLatch } from './controls';
import { Hand } from '../xr/hands';
import { conventionQuaternion } from '../core/axes';
import { initPhysics, PhysWorld } from '../phys/physics';

const qY = (a: number): Q4 => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];

describe('throw velocity', () => {
  it('averages the last 5 frames and boosts x1.2', () => {
    const t = new ThrowTracker();
    // 10 slow frames, then 5 fast ones at 2 m/s along x
    let x = 0;
    for (let i = 0; i < 10; i++) t.push([(x += 0.001), 0, 0], qY(0), 1 / 72);
    for (let i = 0; i < 5; i++) t.push([(x += 2 / 72), 0, 0], qY(0), 1 / 72);
    const v = t.velocity();
    expect(v.lin[0]).toBeCloseTo(2 * 1.2, 5);
    expect(v.lin[1]).toBe(0);
  });
  it('averages angular velocity', () => {
    const t = new ThrowTracker();
    for (let i = 0; i <= 5; i++) t.push([0, 0, 0], qY(i * 0.05), 0.01);
    expect(t.velocity(1).ang[1]).toBeCloseTo(5, 4);
  });
  it('is zero with fewer than two frames', () => {
    const t = new ThrowTracker();
    t.push([1, 2, 3], qY(0), 0.01);
    expect(t.velocity().lin).toEqual([0, 0, 0]);
  });
  it('drive velocity closes the gap and is clamped', () => {
    expect(driveLinear([0, 0, 0], [0.01, 0, 0], 1 / 60)[0]).toBeCloseTo(0.36, 5);
    expect(Math.hypot(...driveLinear([0, 0, 0], [5, 5, 0], 1 / 60))).toBeCloseTo(14, 5);
    expect(driveAngular(qY(0), qY(0.1), 1 / 60)[1]).toBeCloseTo(3.6, 4);
    expect(rotVec(qY(0.2), qY(0.2))).toEqual([0, 0, 0]);
  });
});

describe('aiming', () => {
  const targets = [
    { id: 'a', pos: [0, 0, -1] as [number, number, number], r: 0.02 },
    { id: 'b', pos: [0.12, 0, -1] as [number, number, number], r: 0.02 },
  ];
  const dirAt = (deg: number): [number, number, number] => [Math.sin((deg * Math.PI) / 180), 0, -Math.cos((deg * Math.PI) / 180)];
  it('cone cast accepts a 3 deg miss only', () => {
    expect(aimMiss([0, 0, 0], dirAt(0), targets[0].pos, 0.02).miss).toBe(0);
    const a = new Aimer();
    expect(a.pick([0, 0, 0], dirAt(-3.5), targets, 5)?.id).toBe('a');
    expect(new Aimer().pick([0, 0, 0], dirAt(-5), targets, 5)).toBeNull();
    expect(AIM_CONE).toBeCloseTo(0.05236, 4);
  });
  it('keeps the target until 5 deg off (hysteresis)', () => {
    const a = new Aimer();
    expect(a.pick([0, 0, 0], dirAt(0), targets, 5)).toMatchObject({ id: 'a', changed: true });
    // 4.5 deg: nearer to b, but a is still within its 5 deg keep zone
    expect(a.pick([0, 0, 0], dirAt(4.5), targets, 5)).toMatchObject({ id: 'a', changed: false });
    expect(a.pick([0, 0, 0], dirAt(6.8), targets, 5)).toMatchObject({ id: 'b', changed: true });
  });
  it('near grab: nearest inside 10 cm wins', () => {
    expect(nearGrab([0.05, 0, -1], targets)).toBe('a');
    expect(nearGrab([0.09, 0, -1], targets)).toBe('b');
    expect(nearGrab([0, 0.5, -1], targets)).toBeNull();
  });
});

describe('snap rules', () => {
  it('needs 5 cm AND 25 deg', () => {
    expect(canSnap(0.049, 0.3)).toBe(true);
    expect(canSnap(0.051, 0)).toBe(false);
    expect(canSnap(0.01, SNAP_ANGLE + 0.01)).toBe(false);
    expect(canSnap(2, 0)).toBe(false);
  });
  it('haptics ramp, magnet takes 0.15 s, detach at 8 cm', () => {
    expect(snapStrength(0.05)).toBe(0);
    expect(snapStrength(0)).toBe(1);
    expect(snapStrength(0.025)).toBeCloseTo(0.5);
    expect(magnetBlend(0)).toBe(0);
    expect(magnetBlend(0.15)).toBe(1);
    expect(magnetBlend(0.075)).toBeCloseTo(0.5);
    expect(shouldDetach(0.079)).toBe(false);
    expect(shouldDetach(0.08)).toBe(true);
  });
  it('tilt angle of a quaternion', () => {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);
    expect(tiltAngle(q)).toBeCloseTo(0.4, 5);
    expect(tiltAngle(q, true)).toBeCloseTo(Math.PI - 0.4, 5);
  });
});

describe('layout tables', () => {
  it('detects overlap, reach and label problems', () => {
    const a: LayoutItem = { id: 'a', kind: 'button', interact: true, pos: [0, 0, -0.5], rot: [0, 0, 0], size: [0.04, 0.04, 0.02], label: 'A', textH: 0.012 };
    const b: LayoutItem = { ...a, id: 'b', pos: [0.045, 0, -0.5] };
    expect(overlaps(a, b)).toBe(true);
    expect(overlaps(a, { ...b, pos: [0.051, 0, -0.5] })).toBe(false);
    expect(checkLayout([a])).toEqual([]);
    expect(checkLayout([{ ...a, pos: [0, 0, -0.9] }]).join()).toMatch(/reach/);
    expect(checkLayout([{ ...a, rot: [0, Math.PI / 2, 0] }]).join()).toMatch(/faces away/);
    expect(checkLayout([{ ...a, textH: 0.008 }]).join()).toMatch(/too small/);
  });
  it('lab build station is valid', () => {
    expect(checkLayout(LAB_LAYOUT)).toEqual([]);
  });
});

describe('controls', () => {
  const hand = new Hand('right', true);
  it('button fires once at 80 % of 1 cm travel and re-arms', () => {
    const b = new Button('b', 'B');
    let n = 0;
    b.onPress = () => n++;
    b.touch(new THREE.Vector3(0, 0, b.top - 0.004), hand);
    b.tick(0.01);
    expect(n).toBe(0);
    b.touch(new THREE.Vector3(0, 0, b.top - 0.009), hand);
    b.tick(0.01);
    b.touch(new THREE.Vector3(0, 0, b.top - 0.02), hand);
    b.tick(0.01);
    expect(n).toBe(1);
    expect(b.depth).toBe(BUTTON_TRAVEL);
    for (let i = 0; i < 20; i++) b.tick(0.02);
    b.touch(new THREE.Vector3(0, 0, b.top - 0.009), hand);
    expect(n).toBe(2);
    b.enabled = false;
    b.poke();
    expect(n).toBe(2);
  });
  it('switch flicks with the finger direction', () => {
    const s = new Switch('s', 'S');
    s.touch(new THREE.Vector3(0, -0.01, 0.02), hand);
    s.touch(new THREE.Vector3(0, 0.0, 0.02), hand);
    expect(s.on).toBe(true);
    s.touch(new THREE.Vector3(0, -0.012, 0.02), hand);
    expect(s.on).toBe(false);
    s.poke();
    expect(s.on).toBe(true);
  });
  it('lever projects the hand onto its slot and snaps to detents', () => {
    const l = new Lever('l', 'L', { mode: 'slide', a: -0.06, b: 0.06, detents: [0, 0.5, 1] });
    l.grabStart(hand);
    l.grabMove(new THREE.Vector3(0.3, 0.02, 0.2), hand);
    expect(l.value).toBeCloseTo(0.6667, 3);
    l.grabEnd();
    expect(l.value).toBe(0.5);
    l.grabMove(new THREE.Vector3(0, 9, 0), hand);
    expect(l.value).toBe(1);
  });
  it('guard stays open or shut', () => {
    const g = new Guard('g', 'G');
    expect(g.open).toBe(false);
    g.grabStart(hand);
    g.setValue(0.7);
    g.grabEnd();
    expect(g.value).toBe(1);
    expect(g.open).toBe(true);
    g.poke();
    expect(g.open).toBe(false);
  });
  it('stick clamps at 25 deg and springs back', () => {
    const s = new Stick('s', 'S');
    s.setFromRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.2));
    expect(s.pitch).toBeCloseTo(0.2 / ((25 * Math.PI) / 180), 3);
    s.setFromRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -1.2));
    expect(s.roll).toBe(1);
    for (let i = 0; i < 100; i++) s.tick(0.02);
    expect(s.roll).toBe(0);
  });
  it('poke latch fires on entry only', () => {
    const p = new PokeLatch();
    expect(p.test('x', 0.01, 0.03)).toBe(true);
    expect(p.test('x', 0.01, 0.03)).toBe(false);
    expect(p.test('x', 0.2, 0.03)).toBe(false);
    expect(p.test('x', 0.02, 0.03)).toBe(true);
  });
});

describe('axes + physics', () => {
  beforeAll(() => initPhysics());
  it('convention: Z-up model ends Y-up', () => {
    const q = conventionQuaternion('+z', '+x');
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(q).y).toBeCloseTo(1);
    expect(new THREE.Vector3(1, 0, 0).applyQuaternion(q).z).toBeCloseTo(-1);
  });
  it('parts stack into a tower on the table', () => {
    const w = new PhysWorld();
    w.fixedBox(0, -0.05, 0, 2, 0.05, 2);
    const q = new THREE.Quaternion();
    const bodies = [0, 1, 2].map((i) => w.dynamicCylinder(new THREE.Vector3(0, 0.06 + i * 0.11, 0), q, 0.05, 0.05));
    for (let i = 0; i < 180; i++) w.step(1 / 60);
    bodies.forEach((b, i) => {
      expect(b.translation().y).toBeCloseTo(0.05 + i * 0.1, 1);
      expect(PhysWorld.speed(b)).toBeLessThan(0.05);
    });
    expect(w.step(0.05)).toBe(3);
    w.free();
  });
});
