import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyFeedPose, feedPose, FEED_FOV, type FeedShot, type RocketPose } from './feedPose';

/** Seeded random so failures repeat. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Is a world point inside the rocket's bounding cylinder (body Y axis, radius)? */
function onRocket(r: RocketPose, p: THREE.Vector3): boolean {
  const l = p.clone().applyMatrix4(r.body.clone().invert());
  return l.y >= r.minY - 1e-6 && l.y <= r.maxY + 1e-6 && Math.hypot(l.x, l.z) <= r.radius + 1e-6;
}

describe('camera monitor feed pose', () => {
  const shots: FeedShot[] = ['PAD', 'CHASE', 'TAIL', 'SEPARATION', 'ENGINE'];
  it('every shot looks at the rocket within 1 deg, whatever the rocket pose', () => {
    const rand = rng(7);
    const cam = new THREE.PerspectiveCamera();
    const fwd = new THREE.Vector3();
    const to = new THREE.Vector3();
    for (let n = 0; n < 200; n++) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.3, rand() * 6.3, rand() * 6.3));
      const pos = new THREE.Vector3((rand() - 0.5) * 2e5, (rand() - 0.5) * 2e5, (rand() - 0.5) * 2e5);
      const minY = -5 - rand() * 40;
      const r: RocketPose = { body: new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1)), minY, maxY: 2 + rand() * 10, radius: 0.6 + rand() * 3, sepY: minY + 4 + rand() * 8, mountY: 1 };
      const pad = n % 3 === 0 ? pos.clone().add(new THREE.Vector3(60, -20, 45)) : null;
      for (const shot of shots) {
        const p = feedPose(shot, r, pad);
        expect(onRocket(r, p.target), `${shot} target on the rocket`).toBe(true);
        applyFeedPose(cam, p, 256 / 192);
        cam.getWorldDirection(fwd);
        to.subVectors(p.target, cam.position).normalize();
        const deg = THREE.MathUtils.radToDeg(fwd.angleTo(to));
        expect(deg, `${shot} #${n}`).toBeLessThan(1);
        // up is never along the view (lookAt stays well defined)
        expect(Math.abs(p.up.dot(to))).toBeLessThan(0.951);
        expect(cam.fov).toBe(FEED_FOV);
        expect(cam.aspect).toBeCloseTo(256 / 192, 9);
      }
    }
  });
  it('the camera is placed from the rocket pose only: moving the rocket moves the shot with it', () => {
    const r: RocketPose = { body: new THREE.Matrix4(), minY: -20, maxY: 5, radius: 1.5, sepY: -10 };
    const a = feedPose('CHASE', r);
    const moved: RocketPose = { ...r, body: new THREE.Matrix4().makeTranslation(1000, 50, -300) };
    const b = feedPose('CHASE', moved);
    expect(b.pos.clone().sub(a.pos).toArray()).toEqual([1000, 50, -300]);
    expect(b.target.clone().sub(a.target).toArray()).toEqual([1000, 50, -300]);
  });
});
