/**
 * Footstep surfaces: meshes tagged with `userData.surface` are found with a
 * short downward raycast; anything else uses the area's default surface.
 */
import * as THREE from 'three';
import type { Surface } from '../core/storyAudio';

export class SurfaceProbe {
  private targets: THREE.Object3D[] = [];
  private ray = new THREE.Raycaster();
  private origin = new THREE.Vector3();
  private down = new THREE.Vector3(0, -1, 0);

  /** Tag a mesh (or every mesh below an object) with a surface type. */
  tag(obj: THREE.Object3D, surface: Surface): void {
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.userData.surface = surface;
        this.targets.push(o);
      }
    });
  }

  at(p: THREE.Vector3, fallback: Surface): Surface {
    if (!this.targets.length) return fallback;
    this.origin.set(p.x, p.y + 0.6, p.z);
    this.ray.set(this.origin, this.down);
    this.ray.far = 1.2;
    for (const t of this.targets) t.updateWorldMatrix(true, false);
    const hit = this.ray.intersectObjects(this.targets, false)[0];
    return (hit?.object.userData.surface as Surface | undefined) ?? fallback;
  }
}
