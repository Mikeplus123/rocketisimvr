/**
 * Part lifecycle: the ONE place where a part instance is created, bought,
 * sold, picked up, dropped, attached or detached.
 *
 * Every operation changes the game state (items / loose / rocket tree), the
 * 3D view registry and the scene graph together, so the data and the meshes
 * can never disagree. `audit()` checks that invariant (F3 overlay, debug runs).
 *
 * A part is always in exactly one of these phases:
 *   delivering - loose on a pad, crate animation still playing (not pickable)
 *   loose      - standing somewhere in the hangar (state.loose)
 *   held       - in the player's hands (heldUid; neither loose nor attached)
 *   attached   - part of the rocket tree
 * Sold parts leave the state and the registry at once; their view lives on
 * only inside the dissolve effect, which disposes it.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import type { ItemState } from '../core/state';
import { store } from '../core/store';
import { ease, tween } from '../core/tween';
import { buy as economyBuy, sell as economySell, type BuyResult } from '../economy/economy';
import { padPosition, type Delivery } from '../economy/delivery';
import { getDef } from '../parts/catalog';
import type { PartView } from '../parts/partFactory';
import type { PartDef } from '../parts/types';
import type { Placement } from './layout';
import { disposePartView, type PartViews } from './partViews';
import { attachPart, removeSubtree, setRoot, type Attach, type RocketNode, type RocketTree } from './rocketTree';
import type { RocketView } from './rocketView';
import { dissolvePart, sellFxStats } from './sellFx';

export type PartPhase = 'delivering' | 'loose' | 'held' | 'attached';

export interface AttachTarget {
  parentUid: string;
  attach: Attach | null;
  flipped: boolean;
  placement: Placement;
}

export interface PartAudit {
  /** Owned part instances in the game state. */
  items: number;
  loose: number;
  attached: number;
  held: number;
  delivering: number;
  /** Entries in the view registry. */
  views: number;
  /** Part objects actually present in the scene graph (excluding dissolving ones). */
  inScene: number;
  dissolving: number;
  problems: string[];
}

export interface LifecycleDeps {
  scene: THREE.Scene;
  views: PartViews;
  rocketView: RocketView;
  delivery: Delivery;
}

export class PartLifecycle {
  /** The part in the player's hands. */
  private held: string | null = null;
  /** Sold parts whose dissolve waits until the shop closes (so the player sees it). */
  private pendingSold: PartView[] = [];
  /** While true (shop open) sell effects are queued instead of played. */
  deferEffects = false;
  private symCounter = 0;

  constructor(private d: LifecycleDeps) {}

  get heldUid(): string | null {
    return this.held;
  }

  heldDef(): PartDef | null {
    const item = this.held ? store.state.items[this.held] : null;
    return item ? getDef(item.defId) : null;
  }

  phase(uid: string): PartPhase | null {
    const s = store.state;
    if (!s.items[uid]) return null;
    if (s.rocket.nodes[uid]) return 'attached';
    if (this.held === uid) return 'held';
    if (this.d.delivery.isDelivering(uid)) return 'delivering';
    if (s.loose[uid]) return 'loose';
    return null;
  }

  // -------------------------------------------------------------- install
  /** Rebuilds every part view from the current `store.state` (new game / load). */
  install(): void {
    const s = store.state;
    this.d.delivery.cancelAll();
    this.flushSellEffects(true);
    this.d.views.clear();
    this.held = null;
    // repair impossible states from old saves: a part both loose and attached
    for (const uid of Object.keys(s.loose)) {
      if (!s.items[uid] || s.rocket.nodes[uid]) delete s.loose[uid];
    }
    for (const [uid, l] of Object.entries(s.loose)) {
      const v = this.d.views.ensure(uid, s.items[uid].defId);
      v.group.position.set(l.x, v.def.height / 2, l.z);
      v.group.rotation.set(0, l.rotY, 0);
    }
    // items that are neither loose nor attached (e.g. saved mid-air) go to the floor
    for (const uid of Object.keys(s.items)) {
      if (s.loose[uid] || s.rocket.nodes[uid]) continue;
      const def = getDef(s.items[uid].defId);
      const spot = this.floorSpot(def.radius);
      s.loose[uid] = { x: spot.x, z: spot.z, rotY: 0, pad: -1 };
      const v = this.d.views.ensure(uid, def.id);
      v.group.position.set(spot.x, def.height / 2, spot.z);
    }
    this.d.rocketView.sync([], true);
  }

  // ------------------------------------------------------------ buy / sell
  /** Buys a part and sends it to a delivery pad. */
  buy(defId: string): BuyResult {
    const res = economyBuy(defId);
    if (res.ok) this.deliver(res.item);
    return res;
  }

  private deliver(item: ItemState): void {
    const s = store.state;
    const pad = this.d.delivery.freePad();
    const pos = pad >= 0 ? padPosition(pad) : this.floorSpot(getDef(item.defId).radius);
    s.loose[item.uid] = { x: pos.x, z: pos.z, rotY: 0, pad };
    const view = this.d.views.ensure(item.uid, item.defId);
    this.d.views.unpickable.add(item.uid);
    this.d.delivery.play(item.uid, view, pos, () => {
      if (this.d.views.get(item.uid) === view) this.d.views.unpickable.delete(item.uid);
    });
  }

  /**
   * Sells an unattached part (loose, delivering or held): refunds it, removes
   * it from the state and the registry, and dissolves its mesh.
   */
  sell(uid: string): number | null {
    const s = store.state;
    if (!s.items[uid] || s.rocket.nodes[uid]) return null;
    this.d.delivery.cancel(uid);
    if (this.held === uid) this.held = null;
    const view = this.d.views.take(uid);
    const value = economySell(uid);
    if (view) {
      if (this.deferEffects) {
        view.group.userData.dissolving = true;
        this.pendingSold.push(view);
      } else {
        dissolvePart(this.d.scene, view);
      }
    }
    return value;
  }

  /** Plays queued sell effects (call when the shop closes). `instant` just disposes. */
  flushSellEffects(instant = false): void {
    const list = this.pendingSold;
    this.pendingSold = [];
    list.forEach((v, i) => (instant ? disposePartView(v) : dissolvePart(this.d.scene, v, i * 0.08)));
  }

  // ----------------------------------------------------------------- hands
  pickUp(uid: string): boolean {
    const s = store.state;
    if (this.held || this.phase(uid) !== 'loose') return false;
    delete s.loose[uid];
    this.held = uid;
    this.d.views.cancelAnim(uid);
    this.d.views.unpickable.add(uid);
    bus.emit('inventory-changed');
    return true;
  }

  /** Puts the held part down: it settles onto the floor at (x, z). */
  drop(x: number, z: number): string | null {
    const uid = this.held;
    if (!uid) return null;
    this.held = null;
    this.placeLoose(uid, x, z, 0.4);
    bus.emit('inventory-changed');
    return uid;
  }

  /** Loose copies of a part that are free to use (not held, not still in a crate). */
  spareCopies(defId: string): string[] {
    const s = store.state;
    return Object.keys(s.loose).filter((u) => s.items[u]?.defId === defId && u !== this.held && !this.d.delivery.isDelivering(u));
  }

  /**
   * Attaches the held part (plus spare copies for symmetric placements) to
   * the rocket. Returns the attached uids in target order.
   */
  attachHeld(targets: AttachTarget[], root: boolean): string[] {
    const s = store.state;
    const held = this.held;
    if (!held || !targets.length) return [];
    const defId = s.items[held].defId;
    const uids = [held, ...this.spareCopies(defId)].slice(0, targets.length);
    if (uids.length < targets.length) return [];
    const group = targets.length > 1 ? `g${s.nextUid}-${++this.symCounter}` : undefined;
    uids.forEach((uid, i) => {
      const t = targets[i];
      if (root) setRoot(s.rocket, uid, defId, t.flipped);
      else attachPart(s.rocket, t.parentUid, uid, defId, t.attach!, t.flipped, group);
      s.items[uid].everAttached = true;
      delete s.loose[uid];
      this.d.views.cancelAnim(uid);
      this.d.views.unpickable.delete(uid);
    });
    this.held = null;
    this.d.rocketView.sync(uids);
    bus.emit('rocket-changed');
    bus.emit('inventory-changed');
    return uids;
  }

  /**
   * Takes an attached part off the rocket into the hands. Everything that was
   * attached to it falls to the floor. Returns the removed nodes (target first).
   */
  detach(uid: string): RocketNode[] {
    const s = store.state;
    if (this.held || !s.rocket.nodes[uid]) return [];
    const removed = removeSubtree(s.rocket, uid);
    removed.forEach((n) => this.d.views.cancelAnim(n.uid));
    this.d.rocketView.sync();
    this.held = uid;
    this.d.views.unpickable.add(uid);
    removed.slice(1).forEach((node, i) => {
      const def = getDef(node.defId);
      const spot = this.floorSpot(def.radius);
      this.placeLoose(node.uid, spot.x, spot.z, 0.45 + i * 0.05);
    });
    bus.emit('rocket-changed');
    bus.emit('inventory-changed');
    return removed;
  }

  /** Registers a part as loose at (x, z) and eases it down onto the floor. */
  private placeLoose(uid: string, x: number, z: number, time: number): void {
    const s = store.state;
    const def = getDef(s.items[uid].defId);
    s.loose[uid] = { x, z, rotY: 0, pad: -1 };
    const view = this.d.views.ensure(uid, def.id);
    this.d.views.unpickable.add(uid);
    const from = view.group.position.clone();
    const fromQ = view.group.quaternion.clone();
    const to = new THREE.Vector3(x, def.height / 2, z);
    const toQ = new THREE.Quaternion();
    this.d.views.setAnim(uid, tween(time, (k) => {
      view.group.position.set(
        THREE.MathUtils.lerp(from.x, to.x, k),
        THREE.MathUtils.lerp(from.y, to.y, ease.outBounce(Math.min(1, k))),
        THREE.MathUtils.lerp(from.z, to.z, k),
      );
      view.group.quaternion.slerpQuaternions(fromQ, toQ, k);
    }, {
      ease: ease.outQuad,
      done: () => {
        this.d.views.unpickable.delete(uid);
        audio.drop(Math.min(1, def.height / 8));
      },
    }));
  }

  /** A free patch of floor in front of the mount for parts that fall off. */
  floorSpot(radius: number): { x: number; z: number } {
    const m = CONFIG.world.mount;
    const term = CONFIG.world.terminal;
    const s = store.state;
    const taken = Object.entries(s.loose).map(([uid, l]) => ({ x: l.x, z: l.z, r: getDef(s.items[uid].defId).radius }));
    for (let row = 0; row < 7; row++) {
      const z = m.z + m.size / 2 + 3.2 + row * 3.4;
      for (let col = 0; col < 11; col++) {
        const x = m.x + (col % 2 === 0 ? 1 : -1) * Math.ceil(col / 2) * 2.2 - 1.0;
        if (Math.abs(x - term.x) < 2.4 && Math.abs(z - term.z) < 2.6) continue;
        if (taken.every((t) => Math.hypot(t.x - x, t.z - z) > t.r + radius + 0.35)) return { x, z };
      }
    }
    return { x: m.x + (Math.random() - 0.5) * 16, z: m.z + 12 + Math.random() * 14 };
  }

  // ----------------------------------------------------------------- debug
  /** Adds a free part straight into the player's hands (debug / screenshots). */
  giveToHands(defId: string, at: THREE.Vector3): string | null {
    if (this.held) return null;
    const s = store.state;
    const uid = `i${s.nextUid++}`;
    s.items[uid] = { uid, defId, paid: getDef(defId).cost, everAttached: false };
    const v = this.d.views.ensure(uid, defId);
    v.group.position.copy(at);
    this.held = uid;
    this.d.views.unpickable.add(uid);
    bus.emit('inventory-changed');
    return uid;
  }

  /** Installs a ready-made rocket tree (debug sample). Parts are registered as items for free. */
  adoptRocket(build: (newUid: (defId: string) => string) => RocketTree): void {
    const s = store.state;
    s.rocket = build((defId) => {
      const uid = `i${s.nextUid++}`;
      s.items[uid] = { uid, defId, paid: getDef(defId).cost, everAttached: true };
      return uid;
    });
    this.d.rocketView.sync([], true);
    bus.emit('rocket-changed');
    bus.emit('inventory-changed');
  }

  // ----------------------------------------------------------------- audit
  /** Cross-checks game state, view registry and scene graph. */
  audit(): PartAudit {
    const s = store.state;
    const { views, scene, rocketView } = this.d;
    const problems: string[] = [];
    let inScene = 0;
    let dissolving = 0;
    const seen = new Set<string>();
    scene.traverse((o) => {
      if (o.userData.dissolving) dissolving++;
      const uid = o.userData.partUid as string | undefined;
      if (!uid) return;
      inScene++;
      if (seen.has(uid)) problems.push(`${uid}: two meshes in the scene`);
      seen.add(uid);
      if (!s.items[uid]) problems.push(`${uid}: phantom mesh (not owned)`);
    });
    let loose = 0;
    let attached = 0;
    let delivering = 0;
    for (const uid of Object.keys(s.items)) {
      const inTree = !!s.rocket.nodes[uid];
      const isLoose = !!s.loose[uid];
      const isHeld = this.held === uid;
      const n = +inTree + +isLoose + +isHeld;
      if (n !== 1) problems.push(`${uid}: ${n === 0 ? 'nowhere (not loose, held or attached)' : 'in two places at once'}`);
      if (inTree) attached++;
      if (isLoose) loose++;
      if (this.d.delivery.isDelivering(uid)) delivering++;
      const v = views.get(uid);
      if (!v) problems.push(`${uid}: no mesh`);
      else if (!seen.has(uid)) problems.push(`${uid}: mesh not in the scene`);
      else if (inTree !== (v.group.parent === rocketView.group)) problems.push(`${uid}: mesh parent does not match the rocket tree`);
    }
    for (const uid of views.uids()) if (!s.items[uid]) problems.push(`${uid}: registry entry for an unowned part`);
    for (const uid of Object.keys(s.loose)) if (!s.items[uid]) problems.push(`${uid}: loose entry for an unowned part`);
    for (const uid of Object.keys(s.rocket.nodes)) if (!s.items[uid]) problems.push(`${uid}: rocket node for an unowned part`);
    if (this.held && !s.items[this.held]) problems.push(`${this.held}: held but not owned`);
    return {
      items: Object.keys(s.items).length, loose, attached, held: this.held ? 1 : 0, delivering,
      views: views.size, inScene, dissolving: Math.max(dissolving, sellFxStats.active), problems,
    };
  }
}
