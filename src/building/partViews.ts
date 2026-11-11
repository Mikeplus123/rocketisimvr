/** Registry of the 3D object for every owned part instance. */
import * as THREE from 'three';
import { createPartView, type PartView } from '../parts/partFactory';

export class PartViews {
  private map = new Map<string, PartView>();
  /** Parts that cannot be targeted right now (in hand, still in a crate). */
  readonly unpickable = new Set<string>();

  constructor(private scene: THREE.Scene) {}

  get(uid: string): PartView | undefined {
    return this.map.get(uid);
  }

  /** Returns the view for a part, creating it (in the scene root) if needed. */
  ensure(uid: string, defId: string): PartView {
    let v = this.map.get(uid);
    if (!v) {
      v = createPartView(uid, defId);
      this.map.set(uid, v);
      this.scene.add(v.group);
    }
    return v;
  }

  remove(uid: string): void {
    const v = this.map.get(uid);
    if (!v) return;
    v.group.removeFromParent();
    this.map.delete(uid);
    this.unpickable.delete(uid);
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
}
