/** Lab pedestals with NASA models (ISS, Orion, Hubble) and info cards on aim (0.3 s dwell). */
import * as THREE from 'three';
import { MODELS } from '../core/axes';
import { inputLock } from '../core/inputLock';
import { aimMiss, AIM_CONE } from '../interact/aim';
import { InfoCard } from '../space/infoCard';
import { nasaModel } from '../space/models';
import { NASA_OBJECTS } from '../space/nasaObjects';
import { Dwell } from '../space/spaceMath';
import type { Hand } from '../xr/hands';

/** Pedestal spots (m): a diagonal row left of the build table. */
export const EXHIBITS: Array<{ id: string; x: number; z: number }> = [
  { id: 'iss', x: -2.4, z: 2.7 },
  { id: 'orion', x: -3.3, z: 2.0 },
  { id: 'hubble', x: -4.2, z: 1.3 },
];
const TOP = 1.0;
const SIZE = 0.5;

export class Exhibits {
  readonly group = new THREE.Group();
  private card = new InfoCard(0.5);
  private dwell = new Dwell();
  private spin: THREE.Object3D[] = [];
  private _v = new THREE.Vector3();

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x39424d, roughness: 0.6, metalness: 0.4 });
    const ped = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.26, TOP, 24), mat, EXHIBITS.length);
    EXHIBITS.forEach((e, i) => {
      ped.setMatrixAt(i, new THREE.Matrix4().makeTranslation(e.x, TOP / 2, e.z));
      const key = NASA_OBJECTS[e.id].model ?? 'satellite';
      const holder = new THREE.Group();
      const model = nasaModel(key);
      model.scale.setScalar(SIZE / (MODELS[key]?.realSize ?? 10));
      holder.add(model);
      holder.position.set(e.x, TOP + SIZE * 0.6, e.z);
      this.group.add(holder);
      this.spin.push(holder);
    });
    this.group.add(ped, this.card.mesh);
  }

  update(dt: number, hands: Hand[], camera: THREE.Camera, active: boolean): void {
    for (const s of this.spin) s.rotation.y += dt * 0.25;
    let aimed: string | null = null;
    if (active && !inputLock.locked) {
      for (const h of hands) {
        if (!h.connected || h.holding) continue;
        for (const e of EXHIBITS) {
          const m = aimMiss([h.origin.x, h.origin.y, h.origin.z], [h.dir.x, h.dir.y, h.dir.z], [e.x, TOP + SIZE * 0.6, e.z], SIZE * 0.55);
          if (m.t > 0 && m.t < 7 && m.miss <= (h.xr ? AIM_CONE : 0)) aimed = e.id;
        }
      }
    }
    const show = this.dwell.update(aimed, dt);
    if (!show) {
      this.card.hide();
      return;
    }
    const e = EXHIBITS.find((x) => x.id === show)!;
    this.card.show(NASA_OBJECTS[show]);
    // in the world, above the pedestal, turned to the viewer
    this.card.mesh.position.set(e.x, TOP + SIZE * 1.2 + 0.25, e.z);
    camera.getWorldPosition(this._v);
    this.card.mesh.lookAt(this._v.x, this.card.mesh.position.y, this._v.z);
  }
}
