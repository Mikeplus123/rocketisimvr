import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Button, ControlSet, Guard, Lever, Stick, Switch, FLICK, HAND_COOLDOWN, STICK_FULL_OFFSET, STICK_FULL_TILT } from './controls';
import { capZones, segDist, zoneOverlaps, ZONE_GAP, type ZoneSpec } from './zones';
import { Hand } from '../xr/hands';

const hand = new Hand('right', true);

describe('controls: easy but deliberate', () => {
  it('switch: a 1.5 cm upward flick turns it ON only; OFF needs a press', () => {
    const s = new Switch('s', 'S');
    s.touch(new THREE.Vector3(0, -0.01, 0.02), hand);
    s.touch(new THREE.Vector3(0.02, -0.01, 0.02), hand); // sideways: nothing
    expect(s.on).toBe(false);
    s.touch(new THREE.Vector3(0, -0.01 + FLICK * 0.8, 0.02), hand);
    expect(s.on).toBe(false);
    s.touch(new THREE.Vector3(0, -0.01 + FLICK + 0.001, 0.02), hand);
    expect(s.on).toBe(true);
    // brushing down cannot undo it
    s.touch(new THREE.Vector3(0, -0.03, 0.02), hand);
    expect(s.on).toBe(true);
    s.trigger(hand);
    expect(s.on).toBe(false);
    // not the "next" switch: flicks do nothing, a press still works
    s.flickable = false;
    s.leave(hand);
    s.touch(new THREE.Vector3(0, -0.02, 0.02), hand);
    s.touch(new THREE.Vector3(0, 0.02, 0.02), hand);
    expect(s.on).toBe(false);
    s.trigger(hand);
    expect(s.on).toBe(true);
  });

  it('throttle-style lever: 12 cm of hand for the full range, deadzone, no jump on grab, keeps its place', () => {
    const l = new Lever('t', 'T', { mode: 'slide', a: -0.055, b: 0.055, span: 0.12, deadzone: 0.004 });
    l.grabStart(hand);
    l.grabMove(new THREE.Vector3(0, 0.05, 0.03), hand); // grabbed off the handle: no jump
    expect(l.value).toBe(0);
    l.grabMove(new THREE.Vector3(0, 0.053, 0.03), hand); // inside the deadzone
    expect(l.value).toBe(0);
    l.grabMove(new THREE.Vector3(0, 0.05 + 0.064, 0.03), hand);
    expect(l.value).toBeCloseTo(0.5, 3);
    l.grabMove(new THREE.Vector3(0, 0.05 + 0.13, 0.03), hand); // past the end: clamped
    expect(l.value).toBe(1);
    l.grabEnd();
    for (let i = 0; i < 30; i++) l.tick(0.02);
    expect(l.value).toBe(1);
  });

  it('guard + button: the first trigger lifts the cover, a second one fires', () => {
    const g = new Guard('g', 'G');
    const b = new Button('b', 'B');
    g.setCover(b);
    g.onOpen = (open) => (b.enabled = open);
    b.enabled = false;
    let n = 0;
    b.onPress = () => n++;
    g.trigger(hand);
    expect(g.open).toBe(true);
    expect(n).toBe(0);
    g.trigger(hand);
    expect(n).toBe(1);
    expect(b.coveredBy).toBe(g);
  });

  it('stick: full at 15 deg or 6 cm (the larger), 2 deg deadzone, smoothed, recentres, thumbstick drive', () => {
    const s = new Stick('s', 'S');
    const rx = (a: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a);
    s.setFromRotation(rx(-THREE.MathUtils.degToRad(1.5)));
    expect(s.want.pitch).toBe(0);
    s.setFromRotation(rx(-STICK_FULL_TILT));
    expect(s.want.pitch).toBeCloseTo(1, 6);
    s.setFromRotation(rx(-THREE.MathUtils.degToRad(8.5)));
    expect(s.want.pitch).toBeCloseTo(0.5, 3);
    // a 6 cm push forward beats a small tilt
    s.setFromRotation(rx(-THREE.MathUtils.degToRad(4)), new THREE.Vector3(0, 0, -STICK_FULL_OFFSET));
    expect(s.want.pitch).toBeCloseTo(1, 6);
    // smoothed while held
    s.grabStart(hand);
    s.setFromRotation(new THREE.Quaternion(), new THREE.Vector3(STICK_FULL_OFFSET * 2, 0, 0));
    expect(s.want.roll).toBe(1);
    s.tick(1 / 72);
    expect(s.roll).toBeGreaterThan(0);
    expect(s.roll).toBeLessThan(0.5);
    for (let i = 0; i < 60; i++) s.tick(1 / 72);
    expect(s.roll).toBeCloseTo(1, 3);
    s.grabEnd();
    for (let i = 0; i < 100; i++) s.tick(0.02);
    expect(s.roll).toBe(0);
    for (let i = 0; i < 60; i++) {
      s.pad(0.5, 0);
      s.tick(0.02);
    }
    expect(s.pitch).toBeCloseTo(0.5, 3);
  });
});

describe('hit zones', () => {
  it('segment distance', () => {
    expect(segDist([0, 0, 0], [1, 0, 0], [0.5, 1, 0], [0.5, 2, 0])).toBeCloseTo(1, 9);
    expect(segDist([0, 0, 0], [0, 0, 0], [3, 4, 0], [3, 4, 0])).toBeCloseTo(5, 9);
  });
  it('grow only into free space and never overlap', () => {
    const specs: ZoneSpec[] = [
      { id: 'a', a: [0, 0, 0], b: [0, 0, 0], want: 0.045 },
      { id: 'b', a: [0.06, 0, 0], b: [0.06, 0, 0], want: 0.045 },
      { id: 'c', a: [0.5, 0, 0], b: [0.5, 0.1, 0], want: 0.1 },
      { id: 'd', a: [0.62, 0.05, 0], b: [0.62, 0.05, 0], want: 0.1, extent: 0.02 },
    ];
    const r = capZones(specs);
    expect(r.get('a')).toBeCloseTo(0.03 - ZONE_GAP, 9);
    expect(r.get('c')).toBeCloseTo((0.12 - 0.02) / 2 - ZONE_GAP, 9);
    expect(zoneOverlaps(specs, r)).toEqual([]);
  });
});

/** A VR hand whose tip and grip are both at p. */
function vrHand(p: THREE.Vector3): Hand {
  const h = new Hand('right', true);
  h.connected = true;
  h.origin.copy(p);
  h.pos.copy(p);
  h.dir.set(0, 0, -1);
  return h;
}
function frame(h: Hand, p: THREE.Vector3, o: { press?: boolean; grab?: boolean; release?: boolean } = {}): void {
  h.origin.copy(p);
  h.pos.copy(p);
  h.pressDown = !!o.press;
  h.grabDown = !!o.grab;
  h.grabUp = !!o.release;
}

describe('control set (VR)', () => {
  const build = () => {
    const set = new ControlSet();
    const a = set.add(new Switch('a', 'A'));
    const b = set.add(new Switch('b', 'B'));
    const t = set.add(new Lever('t', 'T', { mode: 'slide', a: -0.05, b: 0.05, span: 0.12 }));
    a.root.position.set(0, 0, -0.5);
    b.root.position.set(0.06, 0, -0.5);
    t.root.position.set(0, -0.25, -0.4);
    for (const c of set.controls) c.root.updateMatrixWorld(true);
    set.setZones(capZones(set.controls.map((c): ZoneSpec => {
      const p = c.handleWorld(new THREE.Vector3());
      return { id: c.id, a: [p.x, p.y, p.z], b: [p.x, p.y, p.z], want: c.draggable ? 0.1 : 0.045 };
    })));
    return { set, a, b, t };
  };

  it('locks the first switch touched, flicks it with 1.5 cm up, then cools down', () => {
    const { set, a, b } = build();
    const tip = new THREE.Vector3(0, -0.01, -0.48);
    const h = vrHand(tip);
    set.update(1 / 72, [h]);
    expect(set.hover.get(h)).toBe(a);
    // drift toward b while still inside a's zone: a stays the target
    frame(h, tip.set(0.02, -0.01, -0.48));
    set.update(1 / 72, [h]);
    expect(set.hover.get(h)).toBe(a);
    frame(h, tip.set(0.02, 0.008, -0.48));
    set.update(1 / 72, [h]);
    expect(a.on).toBe(true);
    expect(b.on).toBe(false);
    // a trigger press right after is swallowed by the 0.3 s cooldown
    frame(h, tip, { press: true });
    set.update(HAND_COOLDOWN / 3, [h]);
    expect(a.on).toBe(true);
    // after the cooldown a deliberate press turns it off
    frame(h, tip);
    set.update(HAND_COOLDOWN, [h]);
    frame(h, tip, { press: true });
    set.update(1 / 72, [h]);
    expect(a.on).toBe(false);
  });

  it('ray: the highlight shows first, the trigger acts only from the next frame', () => {
    const { set, b } = build();
    const h = vrHand(new THREE.Vector3(0.06, 0.02, 0));
    frame(h, h.origin, { press: true });
    set.update(1 / 72, [h]);
    expect(set.hover.get(h)).toBe(b);
    expect(b.on).toBe(false);
    frame(h, h.origin, { press: true });
    set.update(1 / 72, [h]);
    expect(b.on).toBe(true);
  });

  it('a lever takes grip only, and stays held when the hand drifts off until grip is let go', () => {
    const { set, t } = build();
    const p = t.handleWorld(new THREE.Vector3());
    const h = vrHand(p);
    frame(h, p, { press: true });
    set.update(1 / 72, [h]);
    expect(t.heldBy).toBe(null);
    frame(h, p, { grab: true });
    set.update(1 / 72, [h]);
    expect(t.heldBy).toBe(h);
    frame(h, p.clone().add(new THREE.Vector3(0.3, 0.07, 0.3)));
    set.update(1 / 72, [h]);
    expect(t.heldBy).toBe(h);
    expect(t.value).toBeGreaterThan(0.5);
    frame(h, h.origin, { release: true });
    set.update(1 / 72, [h]);
    expect(t.heldBy).toBe(null);
  });
});
