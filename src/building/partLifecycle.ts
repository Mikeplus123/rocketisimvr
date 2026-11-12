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
 *
 * Loose parts (not delivering) are simulated by `LoosePhysics`; the lifecycle
 * copies body poses to the meshes and back into `state.loose` every frame.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import type { ItemState } from '../core/state';
import { store } from '../core/store';
import { buy as economyBuy, sell as economySell, type BuyResult } from '../economy/economy';
import { padPosition, type Delivery } from '../economy/delivery';
import { getDef } from '../parts/catalog';
import type { PartView } from '../parts/partFactory';
import type { PartDef } from '../parts/types';
import type { Placement } from './layout';
import { disposePartView, type PartViews } from './partViews';
import { attachPart, removeSubtree, setRoot, type Attach, type RocketNode, type RocketTree } from './rocketTree';
import type { RocketView } from './rocketView';
import { LoosePhysics, type Body, type Cylinder, type PhysicsEnv } from './loosePhysics';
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
  readonly physics = new LoosePhysics();
  /** Collision world for this frame (set by the game before update()). */
  env: PhysicsEnv = { solids: [], cylinders: [], platform: null, bounds: { minX: -1e3, maxX: 1e3, minZ: -1e3, maxZ: 1e3 } };
  private q = new THREE.Quaternion();
  private qt = new THREE.Quaternion();
  private e = new THREE.Euler();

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
    this.physics.clear();
    this.frozen.clear();
    this.held = null;
    // repair impossible states from old saves: a part both loose and attached
    for (const uid of Object.keys(s.loose)) {
      if (!s.items[uid] || s.rocket.nodes[uid]) delete s.loose[uid];
    }
    for (const [uid, l] of Object.entries(s.loose)) {
      const v = this.d.views.ensure(uid, s.items[uid].defId);
      this.addBody(uid, l.x, (l.y ?? 0) + v.def.height / 2, l.z, { yaw: l.rotY });
    }
    // items that are neither loose nor attached (e.g. saved mid-air) go to the floor
    for (const uid of Object.keys(s.items)) {
      if (s.loose[uid] || s.rocket.nodes[uid]) continue;
      const def = getDef(s.items[uid].defId);
      const spot = this.floorSpot(def.radius);
      s.loose[uid] = { x: spot.x, z: spot.z, rotY: 0, pad: -1 };
      this.d.views.ensure(uid, def.id);
      this.addBody(uid, spot.x, def.height / 2, spot.z);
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
      if (this.d.views.get(item.uid) !== view || !s.loose[item.uid]) return;
      this.d.views.unpickable.delete(item.uid);
      this.addBody(item.uid, pos.x, view.def.height / 2, pos.z);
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
    this.physics.remove(uid);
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
    if (this.held || this.phase(uid) !== 'loose' || this.frozen.has(uid)) return false;
    delete s.loose[uid];
    this.physics.remove(uid);
    this.held = uid;
    this.d.views.cancelAnim(uid);
    this.d.views.unpickable.add(uid);
    bus.emit('inventory-changed');
    return true;
  }

  /**
   * Lets go of the held part where it is: it falls with its current velocity,
   * bounces, settles upright and collides with the hangar, the mount, the
   * lift and other loose parts.
   */
  drop(velocity: THREE.Vector3): string | null {
    const uid = this.held;
    const view = uid ? this.d.views.get(uid) : undefined;
    if (!uid || !view) return null;
    this.held = null;
    const g = view.group.position;
    this.e.setFromQuaternion(view.group.quaternion, 'YXZ');
    store.state.loose[uid] = { x: g.x, z: g.z, y: g.y - view.def.height / 2, rotY: this.e.y, pad: -1 };
    this.addBody(uid, g.x, g.y, g.z, {
      vx: velocity.x, vy: velocity.y, vz: velocity.z, yaw: this.e.y, tiltX: this.e.x * 0.6, tiltZ: this.e.z * 0.6,
    });
    this.d.views.unpickable.delete(uid);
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
      this.physics.remove(uid);
      this.d.views.cancelAnim(uid);
      this.d.views.get(uid)?.group.scale.setScalar(1); // a cancelled pop must not leave it scaled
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
    // everything that hung on it falls off, pushed a little away from the rocket
    const axis = this.d.rocketView.group.position;
    const p = new THREE.Vector3();
    for (const node of removed.slice(1)) {
      const view = this.d.views.get(node.uid);
      if (!view) continue;
      view.group.getWorldPosition(p);
      this.e.setFromQuaternion(view.group.quaternion, 'YXZ');
      const out = new THREE.Vector3(p.x - axis.x, 0, p.z - axis.z);
      if (out.lengthSq() < 1e-4) out.set(Math.random() - 0.5, 0, 1);
      out.normalize().multiplyScalar(1.6 + Math.random() * 0.8);
      s.loose[node.uid] = { x: p.x, z: p.z, y: p.y - view.def.height / 2, rotY: this.e.y, pad: -1 };
      this.addBody(node.uid, p.x, p.y, p.z, {
        vx: out.x, vy: 1.2, vz: out.z, yaw: this.e.y,
        tiltX: (Math.random() - 0.5) * 0.4, tiltZ: (Math.random() - 0.5) * 0.4,
      });
    }
    bus.emit('rocket-changed');
    bus.emit('inventory-changed');
    return removed;
  }

  // --------------------------------------------------------------- physics
  private addBody(uid: string, x: number, y: number, z: number, extra: Partial<Body> = {}): Body {
    const def = getDef(store.state.items[uid].defId);
    return this.physics.add({ uid, x, y, z, r: bodyRadius(def), h: def.height / 2, ...extra });
  }

  /** Steps loose-part physics and syncs meshes + saved positions. */
  update(dt: number): void {
    const s = store.state;
    const landings = this.physics.step(dt, this.env);
    for (const l of landings) {
      const item = s.items[l.uid];
      if (item && l.speed > 0.8) audio.drop(Math.min(1, (getDef(item.defId).height / 8) * Math.min(1, l.speed / 6)));
    }
    for (const b of this.physics.bodies.values()) {
      const view = this.d.views.get(b.uid);
      const loose = s.loose[b.uid];
      if (!view || !loose) continue;
      view.group.position.set(b.x, b.y, b.z);
      this.q.setFromAxisAngle(Y_AXIS, b.yaw);
      this.qt.setFromEuler(this.e.set(b.tiltX, 0, b.tiltZ, 'XYZ'));
      view.group.quaternion.multiplyQuaternions(this.qt, this.q);
      loose.x = b.x;
      loose.z = b.z;
      loose.y = b.y - b.h;
      loose.rotY = b.yaw;
      if (loose.pad >= 0) {
        const pad = padPosition(loose.pad);
        if (Math.hypot(pad.x - b.x, pad.z - b.z) > 1.2) loose.pad = -1;
      }
    }
  }

  /** Loose parts the player bumps into when standing at feetY. */
  playerObstacles(feetY: number): Array<{ x: number; z: number; r: number }> {
    const out: Array<{ x: number; z: number; r: number }> = [];
    for (const b of this.physics.bodies.values()) {
      const bottom = b.y - b.h;
      if (bottom < feetY + 1.2 && b.y + b.h > feetY + 0.3) out.push({ x: b.x, z: b.z, r: Math.min(2, b.r) });
    }
    return out;
  }

  /** The rocket as cylinders (world space) for collisions. */
  rocketCylinders(): Cylinder[] {
    const tree = store.state.rocket;
    const rv = this.d.rocketView;
    const o = rv.group.position;
    const out: Cylinder[] = [];
    for (const uid of Object.keys(tree.nodes)) {
      const pl = rv.layout[uid];
      if (!pl) continue;
      const def = getDef(tree.nodes[uid].defId);
      out.push({ x: o.x + pl.x, z: o.z + pl.z, r: bodyRadius(def), minY: o.y + pl.y - def.height / 2, maxY: o.y + pl.y + def.height / 2 });
    }
    return out;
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

  // ----------------------------------------------------------------- story
  /** Creates a found-in-the-world part standing at (x, y, z) (story scavenging). */
  spawnLoose(defId: string, x: number, y: number, z: number, rotY = 0, damage = 0): string {
    const s = store.state;
    const uid = `i${s.nextUid++}`;
    const def = getDef(defId);
    s.items[uid] = { uid, defId, paid: 0, everAttached: false, damage: damage > 0 ? damage : undefined, found: false };
    s.loose[uid] = { x, z, y, rotY, pad: -1 };
    this.d.views.ensure(uid, defId);
    this.addBody(uid, x, y + def.height / 2, z, { yaw: rotY });
    bus.emit('inventory-changed');
    return uid;
  }

  /** Parts carried by a cart or the crane: out of the physics, still loose in the state. */
  private frozen = new Set<string>();

  isFrozen(uid: string): boolean {
    return this.frozen.has(uid);
  }

  freeze(uid: string): boolean {
    if (this.phase(uid) !== 'loose' || this.frozen.has(uid)) return false;
    this.physics.remove(uid);
    this.frozen.add(uid);
    this.d.views.unpickable.add(uid);
    return true;
  }

  /** Moves a frozen part: (x, y, z) = its base centre, upright with the given yaw. */
  placeFrozen(uid: string, x: number, y: number, z: number, yaw: number, tiltX = 0, tiltZ = 0): void {
    const view = this.d.views.get(uid);
    const loose = store.state.loose[uid];
    if (!view || !loose) return;
    view.group.position.set(x, y + view.def.height / 2, z);
    this.q.setFromAxisAngle(Y_AXIS, yaw);
    this.qt.setFromEuler(this.e.set(tiltX, 0, tiltZ, 'XYZ'));
    view.group.quaternion.multiplyQuaternions(this.qt, this.q);
    loose.x = x;
    loose.z = z;
    loose.y = y;
    loose.rotY = yaw;
  }

  /** Back into the physics (it falls / settles from where it is). */
  thaw(uid: string, vx = 0, vy = 0, vz = 0): void {
    if (!this.frozen.delete(uid)) return;
    const view = this.d.views.get(uid);
    const loose = store.state.loose[uid];
    if (!view || !loose) return;
    const g = view.group.position;
    this.addBody(uid, g.x, g.y, g.z, { vx, vy, vz, yaw: loose.rotY });
    this.d.views.unpickable.delete(uid);
  }

  /** The part in the hands becomes a frozen loose part where it is (crane lifts it off the rocket). */
  heldToFrozen(): string | null {
    const uid = this.held;
    const view = uid ? this.d.views.get(uid) : undefined;
    if (!uid || !view) return null;
    this.held = null;
    const g = view.group.position;
    this.e.setFromQuaternion(view.group.quaternion, 'YXZ');
    store.state.loose[uid] = { x: g.x, z: g.z, y: g.y - view.def.height / 2, rotY: this.e.y, pad: -1 };
    this.frozen.add(uid);
    bus.emit('inventory-changed');
    return uid;
  }

  /** A frozen part goes straight onto the rocket (crane release). */
  attachFrozen(uid: string, targets: AttachTarget[], root: boolean): string[] {
    if (!this.frozen.delete(uid) || this.held) return [];
    const s = store.state;
    delete s.loose[uid];
    this.held = uid;
    const out = this.attachHeld(targets.slice(0, 1), root);
    if (!out.length) {
      // could not attach: back to frozen loose
      this.held = null;
      const view = this.d.views.get(uid)!;
      const g = view.group.position;
      s.loose[uid] = { x: g.x, z: g.z, y: g.y - view.def.height / 2, rotY: 0, pad: -1 };
      this.frozen.add(uid);
    }
    return out;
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

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** Collision radius of a part (thin side parts get a small round footprint). */
export function bodyRadius(def: PartDef): number {
  if (def.size === 'radial') return Math.min(def.radius, 0.35);
  return Math.max(0.2, def.radius);
}
