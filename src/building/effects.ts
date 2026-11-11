/** Small hologram effects used when parts attach or arrive. */
import * as THREE from 'three';
import { ease, tween } from '../core/tween';
import { makeHoloMaterial } from '../parts/hologram';

const ringGeo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true);

/**
 * A hologram ring that sweeps up over a part (the "scan" after attaching).
 * `parent` is usually the part's own group so the ring follows it.
 */
export function scanRing(parent: THREE.Object3D, radius: number, height: number, duration = 0.6): void {
  const mat = makeHoloMaterial({ opacity: 1, intensity: 2.6 });
  const ring = new THREE.Mesh(ringGeo, mat);
  const r = radius * 1.12 + 0.06;
  ring.scale.set(r, Math.max(0.12, height * 0.07), r);
  ring.renderOrder = 30;
  ring.userData.ownsMaterial = true;
  parent.add(ring);
  tween(duration, (k) => {
    ring.position.y = -height / 2 + height * k;
    mat.uniforms.uOpacity.value = Math.sin(Math.min(1, k) * Math.PI) * 1.2;
  }, {
    ease: ease.inOutCubic,
    done: () => {
      ring.removeFromParent();
      mat.dispose();
    },
  });
}

/** Expanding flat pulse on the floor (delivery landing). */
export function floorPulse(scene: THREE.Object3D, x: number, z: number, radius: number): void {
  const mat = makeHoloMaterial({ opacity: 1, intensity: 2.2 });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), mat);
  mesh.position.set(x, 0.03, z);
  scene.add(mesh);
  tween(0.7, (k) => {
    const s = radius * (0.4 + k * 1.1);
    mesh.scale.set(s, 1, s);
    mat.uniforms.uOpacity.value = (1 - k) * 1.4;
  }, {
    ease: ease.outCubic,
    done: () => {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mat.dispose();
    },
  });
}
