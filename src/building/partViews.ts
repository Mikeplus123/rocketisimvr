/**
 * Registry of the 3D object for every owned part instance.
 *
 * Only the part lifecycle (`partLifecycle.ts`) should add or remove entries:
 * that is what keeps the registry, the scene graph and the game state in step.
 */
import * as THREE from 'three';
import type { TweenHandle } from '../core/tween';
import { createPartView, type PartView } from '../parts/partFactory';

/**
 * Frees what a part view owns by itself. Part geometry and materials are
 * shared per part type (see partFactory), so they must NOT be disposed here;
 * only per-instance extras (effects parented to the part, flagged with
 * `userData.ownsGeometry` / `userData.ownsMaterial`) are.
 */
export function disposePartView(view: PartView): void {
  view.group.removeFromParent();
  view.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (o.userData.ownsGeometry) m.geometry?.dispose();
    if (o.userData.ownsMaterial) {
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((mat) => mat.dispose());
    }
  });
}

export class PartViews {
  private map = new Map<string, PartView>();
  private anims = new Map<string, TweenHandle>();
  /** Parts that cannot be targeted right now (in hand, still in a crate). */
  readonly unpickable = new Set<string>();

  constructor(private scene: THREE.Scene) {}

  get size(): number {
    return this.map.size;
  }

  get(uid: string): PartView | undefined {
    return this.map.get(uid);
  }

  has(uid: string): boolean {
    return this.map.has(uid);
  }

  /** Returns the view for a part, creating it (in the scene root) if needed. */
  ensure(uid: string, defId: string): PartView {
    let v = this.map.get(uid);
    if (!v) {
      v = createPartView(uid, defId);
      v.group.userData.partUid = uid;
      this.map.set(uid, v);
      this.scene.add(v.group);
    }
    return v;
  }

  /** Remember the animation currently driving a part, cancelling the previous one. */
  setAnim(uid: string, handle: TweenHandle | null): void {
    this.anims.get(uid)?.cancel();
    if (handle) this.anims.set(uid, handle);
    else this.anims.delete(uid);
  }

  cancelAnim(uid: string): void {
    this.setAnim(uid, null);
  }

  /**
   * Removes the view from the registry but leaves it in the scene so an
   * effect can play on it; the caller becomes responsible for disposing it.
   */
  take(uid: string): PartView | undefined {
    const v = this.map.get(uid);
    if (!v) return undefined;
    this.cancelAnim(uid);
    this.map.delete(uid);
    this.unpickable.delete(uid);
    delete v.group.userData.partUid;
    v.pick.userData.uid = undefined;
    return v;
  }

  /** Removes a view from the registry and the scene for good. */
  remove(uid: string): void {
    const v = this.take(uid);
    if (v) disposePartView(v);
  }

  clear(): void {
    for (const uid of [...this.map.keys()]) this.remove(uid);
  }

  /** Raycast targets: every visible, pickable part. */
  pickTargets(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const v of this.map.values()) {
      if (!this.unpickable.has(v.uid) && v.group.visible) out.push(v.pick);
    }
    return out;
  }

  all(): IterableIterator<PartView> {
    return this.map.values();
  }

  uids(): IterableIterator<string> {
    return this.map.keys();
  }
}
