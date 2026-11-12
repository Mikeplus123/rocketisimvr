/**
 * Centre-screen raycast. Everything the player can use is either an
 * `Interactable` (terminal, lift buttons) or a rocket part (handled by the
 * assembly system, identified by `userData.uid` on its pick mesh).
 */
import * as THREE from 'three';
import { CONFIG } from '../config';

export interface Interactable {
  /** Meshes to raycast against. */
  targets: THREE.Object3D[];
  range: number;
  label(): string;
  /** E pressed once. */
  onInteract?(): void;
  /** Left click. Takes priority over attaching a held part. */
  onClick?(): void;
  /** True while under the crosshair and within range (set by InteractionSystem). */
  hovered?: boolean;
  /** E held down. */
  onHold?(dt: number): void;
}

export interface FocusHit {
  kind: 'object' | 'part';
  interactable?: Interactable;
  uid?: string;
  point: THREE.Vector3;
  distance: number;
}

export class InteractionSystem {
  private raycaster = new THREE.Raycaster();
  private interactables: Interactable[] = [];
  private objectTargets: THREE.Object3D[] = [];
  private center = new THREE.Vector2(0, 0);
  /** Supplies the pick meshes of all parts that can currently be targeted. */
  partTargets: () => THREE.Object3D[] = () => [];
  /** What the player is looking at this frame. */
  focus: FocusHit | null = null;
  readonly ray = new THREE.Ray();

  constructor(private camera: THREE.Camera) {}

  add(i: Interactable): void {
    this.interactables.push(i);
    for (const t of i.targets) {
      t.userData.interactable = i;
      this.objectTargets.push(t);
    }
  }

  update(): void {
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.center, this.camera);
    this.raycaster.far = CONFIG.player.interactRange + CONFIG.building.reach;
    this.ray.copy(this.raycaster.ray);
    const targets = [...this.objectTargets, ...this.partTargets()];
    // parts and the lift may have moved since the last render: use current matrices
    for (const t of targets) t.updateWorldMatrix(true, false);
    const hits = this.raycaster.intersectObjects(targets, false);
    if (this.focus?.interactable) this.focus.interactable.hovered = false;
    this.focus = null;
    for (const h of hits) {
      if (!visibleInScene(h.object)) continue;
      const i = h.object.userData.interactable as Interactable | undefined;
      if (i) {
        if (h.distance <= i.range) {
          this.focus = { kind: 'object', interactable: i, point: h.point, distance: h.distance };
          i.hovered = true;
        }
        break;
      }
      const uid = h.object.userData.uid as string | undefined;
      if (uid) {
        this.focus = { kind: 'part', uid, point: h.point, distance: h.distance };
        break;
      }
    }
  }
}

/** Hidden things (taken pickups, story props in sandbox) cannot be targeted. */
function visibleInScene(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible && p !== o) return false;
  return true;
}
