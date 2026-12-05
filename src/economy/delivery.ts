/**
 * Delivery bay: a bought part is lowered by the ceiling crane in a crate,
 * the crate unfolds and the part stands on its pad ready to pick up.
 * Visuals only - the part lifecycle owns the state.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { store } from '../core/store';
import { ease, tween, type TweenHandle } from '../core/tween';
import { floorPulse, scanRing } from '../building/effects';
import type { PartView } from '../parts/partFactory';
import type { Crane } from '../world/hangar';

export function padPosition(index: number): { x: number; z: number } {
  const p = CONFIG.world.pads;
  const col = index % p.cols;
  const row = Math.floor(index / p.cols);
  return { x: p.x0 + col * p.dx, z: p.z0 + (p.rows - 1 - row) * p.dz };
}

export class Delivery {
  private size = new THREE.Vector3();
  /** uid -> cancel function of the crate animation in flight. */
  private active = new Map<string, () => void>();
  private box = new THREE.Box3();

  constructor(
    private scene: THREE.Scene,
    private crane: Crane,
    private onLanded: (strength: number) => void,
  ) {}

  /** First pad with no loose part on it (-1 if none). */
  freePad(): number {
    const used = new Set(Object.values(store.state.loose).map((l) => l.pad));
    const total = CONFIG.world.pads.cols * CONFIG.world.pads.rows;
    for (let i = 0; i < total; i++) if (!used.has(i)) return i;
    return -1;
  }

  /**
   * Plays the crane + crate animation for a part that the lifecycle has
   * already registered as loose on `pos`. `onDone` runs when it can be picked up.
   */
  play(uid: string, view: PartView, pos: { x: number; z: number }, onDone: () => void): void {
    this.cancel(uid);
    const def = view.def;
    const restY = def.height / 2;
    this.box.setFromObject(view.group).getSize(this.size);
    const w = Math.max(0.9, this.size.x + 0.3);
    const d = Math.max(0.9, this.size.z + 0.3);
    const h = def.height + 0.25;

    // --- crate: four folding sides + lid
    const mat = new THREE.MeshStandardMaterial({ color: 0x9da6ae, roughness: 0.6, metalness: 0.35, transparent: true });
    const edge = new THREE.MeshStandardMaterial({ color: 0x2c3138, roughness: 0.5, metalness: 0.6, transparent: true });
    const crate = new THREE.Group();
    const sides: THREE.Group[] = [];
    const mkSide = (sw: number, x: number, z: number, ry: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0, z);
      pivot.rotation.y = ry;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(sw, h, 0.06), mat);
      panel.position.y = h / 2;
      panel.castShadow = true;
      const hinge = new THREE.Group();
      hinge.add(panel);
      for (const sx of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.1, h, 0.08), edge);
        strip.position.set((sx * sw) / 2, h / 2, 0);
        hinge.add(strip);
      }
      const band = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.12, 0.08), edge);
      band.position.y = h - 0.06;
      hinge.add(band);
      pivot.add(hinge);
      crate.add(pivot);
      sides.push(hinge);
    };
    mkSide(w, 0, d / 2, 0);
    mkSide(w, 0, -d / 2, Math.PI);
    mkSide(d, w / 2, 0, Math.PI / 2);
    mkSide(d, -w / 2, 0, -Math.PI / 2);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.08, d + 0.1), edge);
    lid.position.y = h + 0.04;
    crate.add(lid);
    this.scene.add(crate);

    let alive = true;
    const handles: TweenHandle[] = [];
    const disposeCrate = () => {
      crate.removeFromParent();
      crate.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      mat.dispose();
      edge.dispose();
    };
    this.active.set(uid, () => {
      alive = false;
      handles.forEach((h) => h.cancel());
      disposeCrate();
      this.crane.retract();
    });

    const T = CONFIG.economy.deliveryTime;
    const dropFrom = Math.min(16, 6 + h);
    const setY = (y: number) => {
      crate.position.set(pos.x, y, pos.z);
      view.group.position.set(pos.x, y + restY, pos.z);
      view.group.rotation.set(0, 0, 0);
      this.crane.moveTo(pos.x, pos.z, y + h + 0.5);
    };
    setY(dropFrom);

    // 1) lower the crate
    handles.push(tween(T * 0.6, (k) => setY(dropFrom * (1 - k)), {
      ease: ease.outBounce,
      done: () => {
        if (!alive) return;
        audio.deliver();
        this.onLanded(Math.min(1, def.height / 8));
        floorPulse(this.scene, pos.x, pos.z, Math.max(w, d) * 0.8);
        this.crane.retract();
        // 2) unfold and fade
        handles.push(tween(T * 0.4, (k) => {
          for (const sd of sides) sd.rotation.x = k * 1.5;
          lid.position.y = h + 0.04 + k * 1.2;
          mat.opacity = edge.opacity = 1 - k;
        }, {
          ease: ease.outCubic,
          done: () => {
            this.active.delete(uid);
            disposeCrate();
            if (view.group.parent) scanRing(view.group, Math.max(def.radius, 0.4), def.height);
            onDone();
          },
        }));
      },
    }));
  }

  /** Stops a delivery in progress (part sold mid-flight, new game loaded). */
  cancel(uid: string): void {
    const stop = this.active.get(uid);
    if (!stop) return;
    this.active.delete(uid);
    stop();
  }

  cancelAll(): void {
    for (const uid of [...this.active.keys()]) this.cancel(uid);
  }

  isDelivering(uid: string): boolean {
    return this.active.has(uid);
  }
}
