import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Dwell, modelFade, orbiterPosition, relKm, siteEast, sitePoint, sky } from './spaceMath';
import { cardLines, NASA_OBJECTS, ORBITERS } from './nasaObjects';
import { MODELS, prepareModel } from '../core/axes';

const MU = 3.986004418e14;
const R = 6_371_000;

describe('floating origin', () => {
  it('keeps metre precision next to the ship at lunar distance', () => {
    // ship 384,400 km out; an object 12.5 m away must come out as 0.0125 km, not float32 noise
    const p = relKm(3.844e8, 1.0e7, 3.844e8 + 12.5, 1.0e7 - 3);
    expect(p[0]).toBeCloseTo(0.0125, 9);
    expect(p[1]).toBeCloseTo(-0.003, 9);
    expect(new Float32Array([p[0]])[0]).toBeCloseTo(0.0125, 6);
  });
  it('Earth centre is one radius below the ship on the pad', () => {
    const c = relKm(0, R, 0, 0);
    expect(c[1]).toBeCloseTo(-6371, 6);
  });
});

describe('sky', () => {
  it('is blue on the ground, black with stars in space, dark at night', () => {
    const ground = sky(0);
    expect(ground.b).toBeGreaterThan(0.8);
    expect(ground.stars).toBe(0);
    const high = sky(100_000);
    expect(high.b).toBeLessThan(0.01);
    expect(high.stars).toBeGreaterThan(0.95);
    expect(sky(0, 0).b).toBe(0);
    let last = 1;
    for (let a = 0; a <= 120_000; a += 5000) {
      expect(sky(a).b).toBeLessThanOrEqual(last + 1e-12);
      last = sky(a).b;
    }
  });
});

describe('NASA objects', () => {
  it('ISS at ~400 km flies ~7.67 km/s with a ~92 min period (from Earth GM)', () => {
    const o = orbiterPosition(NASA_OBJECTS.iss.orbitKm!, 0, 0, MU, R);
    expect(o.speed).toBeGreaterThan(7600);
    expect(o.speed).toBeLessThan(7720);
    expect(o.period / 60).toBeGreaterThan(91);
    expect(o.period / 60).toBeLessThan(93.5);
    expect(Math.hypot(o.x, o.y)).toBeCloseTo(R + 400_000, 3);
  });
  it('orbiters: ISS ~400 km, Hubble ~540 km, plus one more satellite', () => {
    expect(ORBITERS.map((o) => o.id)).toEqual(['iss', 'hubble', 'landsat9']);
    expect(NASA_OBJECTS.hubble.orbitKm).toBe(540);
  });
  it('every card has a NASA source URL and never prints an empty value', () => {
    for (const o of Object.values(NASA_OBJECTS)) {
      expect(o.source).toMatch(/^https:\/\/(www\.|science\.)?nasa\.gov\//);
      const lines = cardLines(o);
      expect(lines.length).toBeGreaterThanOrEqual(2);
      for (const l of lines) expect(l).not.toMatch(/null|undefined/);
    }
  });
  it('dot far away, model within 5 km', () => {
    expect(modelFade(5.01)).toBe(0);
    expect(modelFade(3.4)).toBe(1);
    expect(modelFade(4.25)).toBeCloseTo(0.5, 5);
  });
  it('info card needs a 0.3 s dwell', () => {
    const d = new Dwell();
    expect(d.update('iss', 0.1)).toBeNull();
    expect(d.update('iss', 0.1)).toBeNull();
    expect(d.update('iss', 0.11)).toBe('iss');
    expect(d.update(null, 0.2)).toBe('iss'); // short grace
    expect(d.update(null, 0.3)).toBeNull();
    expect(d.update('hubble', 0.2)).toBeNull();
  });
});

describe('Earth orientation + models', () => {
  it('site point / east follow the sphere UV mapping', () => {
    expect(sitePoint(0, 0)).toEqual([1, 0, -0]);
    const p = new THREE.Vector3(...sitePoint(-80.649, 28.573));
    const e = new THREE.Vector3(...siteEast(-80.649));
    expect(p.length()).toBeCloseTo(1);
    expect(p.dot(e)).toBeCloseTo(0);
    // north = up x east points to +Y of the sphere model
    expect(new THREE.Vector3().crossVectors(p, e).y).toBeGreaterThan(0.8);
  });
  it('prepareModel recentres, turns to Y up and scales to real size', () => {
    const src = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 20));
    src.position.set(7, -3, 50);
    const out = prepareModel(src, { upAxis: '+z', forwardAxis: '+x', realSize: 109 });
    out.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(out);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    expect(size.y).toBeCloseTo(109, 3); // the long (model Z = up) side is now Y
    expect(c.length()).toBeLessThan(1e-3);
    expect(MODELS.iss.realSize).toBe(109);
  });
});
