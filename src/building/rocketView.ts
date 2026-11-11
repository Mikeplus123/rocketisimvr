/**
 * Keeps the 3D rocket in sync with the rocket tree. The tree is the truth;
 * this only positions part views and animates them into place.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { store } from '../core/store';
import { ease, tween } from '../core/tween';
import { getDef } from '../parts/catalog';
import { computeLayout, layoutBounds, type Layout, type Placement } from './layout';
import { partAtNode } from './rocketTree';
import type { PartViews } from './partViews';

export class RocketView {
  /** Parent of every attached part. Its origin = centre of the root part. */
  readonly group = new THREE.Group();
  /** Where the group is heading (it eases there when the rocket is lifted). */
  readonly origin = new THREE.Vector3();
  layout: Layout = {};
  private attached = new Set<string>();

  constructor(private scene: THREE.Scene, private views: PartViews) {
    this.group.name = 'rocket';
    scene.add(this.group);
    const m = CONFIG.world.mount;
    this.origin.set(m.x, m.height, m.z);
    this.group.position.copy(this.origin);
  }

  /** World-space top centre of the launch mount. */
  mountPoint(out: THREE.Vector3): THREE.Vector3 {
    const m = CONFIG.world.mount;
    return out.set(m.x, m.height + 0.05, m.z);
  }

  static applyPlacement(obj: THREE.Object3D, pl: Placement): void {
    obj.position.set(pl.x, pl.y, pl.z);
    obj.rotation.set(pl.flipped ? Math.PI : 0, pl.rotY, 0);
  }

  /**
   * Rebuild positions from the tree.
   * @param animate uids that should fly into place from where they are now.
   */
  sync(animate: string[] = [], instant = false): void {
    const tree = store.state.rocket;
    this.layout = computeLayout(tree, getDef);
    const bounds = layoutBounds(tree, this.layout, getDef);
    const m = CONFIG.world.mount;
    // The lowest point of the rocket always rests on the mount.
    this.origin.set(m.x, m.height + 0.05 - bounds.minY, m.z);
    if (instant || this.attached.size === 0) this.group.position.copy(this.origin);

    const now = new Set<string>();
    for (const uid of Object.keys(tree.nodes)) {
      const node = tree.nodes[uid];
      const view = this.views.ensure(uid, node.defId);
      const pl = this.layout[uid];
      now.add(uid);
      if (view.shroud) view.shroud.visible = partAtNode(tree, uid, 'bottom') !== null;
      if (view.group.parent !== this.group) this.group.attach(view.group);
      view.group.visible = true;
      if (animate.includes(uid) && !instant) {
        const from = view.group.position.clone();
        const fromQ = view.group.quaternion.clone();
        const target = new THREE.Object3D();
        RocketView.applyPlacement(target, pl);
        const B = CONFIG.building;
        this.views.setAnim(uid, tween(B.attachAnimTime, (k) => {
          view.group.position.lerpVectors(from, target.position, k);
          view.group.quaternion.slerpQuaternions(fromQ, target.quaternion, Math.min(1, k));
        }, { ease: ease.outBack(B.attachOvershoot) }));
      } else {
        this.views.cancelAnim(uid);
        RocketView.applyPlacement(view.group, pl);
      }
    }
    // parts that left the rocket go back to the scene root (keeping their pose)
    for (const uid of this.attached) {
      if (now.has(uid)) continue;
      const view = this.views.get(uid);
      if (view && view.group.parent === this.group) this.scene.attach(view.group);
      if (view?.shroud) view.shroud.visible = false;
    }
    this.attached = now;
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-7 * dt);
    this.group.position.lerp(this.origin, k);
  }
}
