/**
 * Hands-on assembly: pick parts up, carry them, snap them to nodes with a
 * hologram preview, attach with a click, detach with R. Nothing builds itself.
 *
 * Feel:
 *  - the held part sits at a fixed spot in front of the camera and follows it
 *    on a critically damped spring (no wobble, no overshoot; heavier = more lag)
 *  - it is pulled closer when a wall / the rocket would be in the way and never
 *    clips into the camera
 *  - snapping follows the crosshair: the node nearest to the point you look at
 *    wins, with hysteresis so the ghost never flickers between nodes
 *
 * All state changes go through the part lifecycle.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import type { Input } from '../core/input';
import { store } from '../core/store';
import { tween } from '../core/tween';
import { getDef } from '../parts/catalog';
import { makeHoloMaterial } from '../parts/hologram';
import { createGhost, setGhostOk } from '../parts/partFactory';
import type { PartDef } from '../parts/types';
import type { InteractionSystem } from '../player/interaction';
import type { PlayerController } from '../player/controller';
import { scanRing } from './effects';
import type { Placement } from './layout';
import type { PhysicsEnv } from './loosePhysics';
import type { AttachTarget, PartLifecycle } from './partLifecycle';
import type { PartViews } from './partViews';
import { isEmpty } from './rocketTree';
import { RocketView } from './rocketView';
import { findSnap, freeNodes, type SnapMemory, type Vec3 } from './snapping';
import { TreeBuilder } from './treeBuilder';

export type PromptTone = 'none' | 'hover' | 'ok' | 'bad';

/** Story override of what E does on a loose part (null = normal pick up). */
export type PartAction = (uid: string) => { label: string; act?: () => void } | null;
export interface Prompt {
  text: string;
  tone: PromptTone;
}

/** What a click would do right now. */
export interface Candidate {
  ok: boolean;
  reason?: string;
  root: boolean;
  /** Per symmetric copy: where it goes. parentUid is '' for the root. */
  targets: AttachTarget[];
  /** Red ghost position when not ok. */
  preview?: Placement;
  marker: Vec3;
  markerRadius: number;
  kind: 'stack' | 'radial';
  memory: SnapMemory | null;
}

export interface AssemblyDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  input: Input;
  interaction: InteractionSystem;
  views: PartViews;
  rocketView: RocketView;
  player: PlayerController;
  life: PartLifecycle;
  /** Height change of the lift deck this frame. */
  liftDy: () => number;
}

/** Exact critically damped spring step for one axis (no overshoot at any dt). */
function critical(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const e = Math.exp(-omega * dt);
  const delta = x - target;
  const temp = (v + omega * delta) * dt;
  return [target + (delta + temp) * e, (v - omega * temp) * e];
}

export class Assembly {
  prompt: Prompt = { text: '', tone: 'none' };
  private symIndex = 0;
  private scrollAngle = 0;
  private candidate: Candidate | null = null;
  private snapMemory: SnapMemory | null = null;
  private ghosts: THREE.Group[] = [];
  private ghostDef = '';
  private ghostOk = true;
  private ring: THREE.Mesh;
  private dot: THREE.Mesh;
  private matGood = makeHoloMaterial({ depthTest: false, intensity: 2.8, solid: true });
  private matBad = makeHoloMaterial({ depthTest: false, intensity: 2.8, color: CONFIG.colors.bad, solid: true });
  private matFaint = makeHoloMaterial({ depthTest: false, intensity: 1.6, opacity: 0.55 });
  private nodeRings: THREE.Mesh[] = [];
  // held-part spring state
  private holdUid: string | null = null;
  private holdPos = new THREE.Vector3();
  readonly holdVel = new THREE.Vector3();
  private holdYaw = 0;
  private holdYawVel = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private holdCentre = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private euler = new THREE.Euler();

  /** Story mode hooks: custom action on loose parts, and a guard against detaching heavy parts by hand. */
  partAction: PartAction | null = null;
  detachGuard: ((uid: string) => string | null) | null = null;

  constructor(private d: AssemblyDeps) {
    const g = d.rocketView.group;
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 48).rotateX(Math.PI / 2), this.matGood);
    this.dot = new THREE.Mesh(new THREE.OctahedronGeometry(0.16), this.matGood);
    for (const m of [this.ring, this.dot]) {
      m.visible = false;
      m.renderOrder = 40;
      g.add(m);
    }
    const faint = new THREE.TorusGeometry(1, 0.018, 6, 40).rotateX(Math.PI / 2);
    for (let i = 0; i < 14; i++) {
      const r = new THREE.Mesh(faint, this.matFaint);
      r.visible = false;
      r.renderOrder = 39;
      g.add(r);
      this.nodeRings.push(r);
    }
  }

  get symmetry(): number {
    return CONFIG.building.symmetryModes[this.symIndex];
  }

  get heldUid(): string | null {
    return this.d.life.heldUid;
  }

  heldDef(): PartDef | null {
    return this.d.life.heldDef();
  }

  /** Called after a new state is installed. */
  reset(): void {
    this.candidate = null;
    this.snapMemory = null;
    this.symIndex = 0;
    this.scrollAngle = 0;
    this.holdUid = null;
    this.hidePreview();
  }

  // ------------------------------------------------------------- per frame
  update(dt: number, active: boolean): void {
    const { input, interaction } = this.d;
    const held = this.heldDef();
    const f = active ? interaction.focus : null;
    // a clickable control (lift buttons) under the crosshair beats attaching
    const control = f?.kind === 'object' && f.interactable?.onClick ? f.interactable : null;

    if (held && this.heldUid) {
      this.moveHeld(dt, held);
      this.candidate = active && !control ? this.findCandidate(held) : null;
      this.snapMemory = this.candidate?.memory ?? null;
      this.showPreview(held);
      if (!active) return;
      const wheel = input.consumeWheel();
      if (wheel && held.radialAttach) {
        const fine = input.isDown('sprint');
        this.scrollAngle += wheel * (fine ? CONFIG.building.radialFineStep : CONFIG.building.radialAngleStep);
        audio.tick(fine ? 0.5 : 1);
      }
      if (input.wasPressed('symmetry')) {
        this.symIndex = (this.symIndex + 1) % CONFIG.building.symmetryModes.length;
        audio.click();
      }
      if (control) {
        this.prompt = { text: control.label(), tone: 'hover' };
        if (input.wasPressed('primary')) control.onClick!();
        else if (input.wasPressed('interact')) this.drop();
        return;
      }
      if (input.wasPressed('primary')) {
        if (this.candidate?.ok) this.attach(held);
        else if (this.candidate) {
          audio.error();
          bus.emit('toast', { text: this.candidate.reason ?? 'Cannot attach here', kind: 'bad' });
        }
      } else if (input.wasPressed('interact')) {
        this.drop();
      }
      this.prompt = this.heldPrompt(held);
      return;
    }

    // empty hands
    this.holdUid = null;
    this.hidePreview();
    input.consumeWheel();
    this.prompt = { text: '', tone: 'none' };
    if (!f) return;
    if (f.kind === 'object' && f.interactable) {
      const it = f.interactable;
      this.prompt = { text: it.label(), tone: 'hover' };
      if (it.onClick && input.wasPressed('primary')) it.onClick();
      if (it.onInteract && input.wasPressed('interact')) {
        audio.click();
        it.onInteract();
      }
      if (input.isDown('interact')) it.onHold?.(dt);
      return;
    }
    if (f.kind === 'part' && f.uid) {
      const item = store.state.items[f.uid];
      if (!item) return;
      const def = getDef(item.defId);
      if (store.state.rocket.nodes[f.uid]) {
        if (f.distance > CONFIG.building.reach) return;
        const guard = this.detachGuard?.(f.uid) ?? null;
        this.prompt = guard ? { text: `${def.name} - ${guard}`, tone: 'hover' } : { text: `${def.name} - [R] Detach`, tone: 'hover' };
        if (!guard && input.wasPressed('detach')) this.detach(f.uid);
      } else {
        if (f.distance > CONFIG.player.interactRange) return;
        const custom = this.partAction?.(f.uid) ?? null;
        if (custom) {
          this.prompt = { text: custom.label, tone: custom.act ? 'hover' : 'bad' };
          if (custom.act && input.wasPressed('interact')) {
            audio.click();
            custom.act();
          }
          return;
        }
        this.prompt = { text: `${def.name} - [E] Pick up`, tone: 'hover' };
        if (input.wasPressed('interact')) this.pickUp(f.uid);
      }
    }
  }

  private heldPrompt(held: PartDef): Prompt {
    const c = this.candidate;
    const sym = held.radialAttach || this.symmetry > 1 ? `  ·  [Q] Symmetry ${this.symmetry}x` : '';
    if (c?.ok) {
      const extra = c.kind === 'radial' && !c.root ? `${sym}  ·  [Scroll] Rotate (Shift: fine)` : sym;
      return { text: `${held.name} - [Click] Attach${extra}`, tone: 'ok' };
    }
    if (c) return { text: c.reason ?? 'Cannot attach here', tone: 'bad' };
    return { text: `${held.name} - [E] Drop${sym}`, tone: 'none' };
  }

  // ---------------------------------------------------------- held movement
  /** Local bounding box of a part's visible meshes (cached per part type). */
  private static boxes = new Map<string, THREE.Box3>();
  private static localBox(view: { def: PartDef; group: THREE.Group; pick: THREE.Object3D }): THREE.Box3 {
    let b = Assembly.boxes.get(view.def.id);
    if (!b) {
      b = new THREE.Box3();
      view.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m === view.pick || o.userData.ownsMaterial) return;
        m.geometry.computeBoundingBox();
        b!.union(m.geometry.boundingBox!);
      });
      if (b.isEmpty()) b.set(new THREE.Vector3(-view.def.radius, -view.def.height / 2, -view.def.radius), new THREE.Vector3(view.def.radius, view.def.height / 2, view.def.radius));
      Assembly.boxes.set(view.def.id, b);
    }
    return b;
  }

  /** Side parts are carried with their outer face (+z) pointing away from the player. */
  private static yawOffset(def: PartDef): number {
    return def.size === 'radial' ? Math.PI : 0;
  }

  /** Spring stiffness: heavier parts lag a little more. */
  private static holdOmega(def: PartDef): number {
    const B = CONFIG.building;
    return B.holdOmega / (1 + B.holdMassLag * Math.log10(1 + def.dryMass / 50));
  }

  private moveHeld(dt: number, def: PartDef): void {
    const uid = this.heldUid!;
    const view = this.d.views.get(uid);
    if (!view) return;
    const g = view.group;
    if (this.holdUid !== uid) {
      // start the spring from wherever the part is now (shelf, rocket, crate)
      this.holdUid = uid;
      if (g.parent !== this.d.scene) this.d.scene.attach(g);
      // the spring tracks the centre of the part's bounding box
      Assembly.localBox(view).getCenter(this.holdCentre);
      this.holdPos.copy(this.holdCentre).applyQuaternion(g.quaternion).add(g.position);
      this.holdVel.set(0, 0, 0);
      this.euler.setFromQuaternion(g.quaternion, 'YXZ');
      this.holdYaw = this.euler.y;
      this.holdYawVel = 0;
    }
    const cam = this.d.camera;
    const box = Assembly.localBox(view);
    const half = box.getSize(this.tmp3).multiplyScalar(0.5);
    const R = Math.max(half.x, half.y, half.z);
    const r = Math.max(half.x, half.z);
    box.getCenter(this.holdCentre);
    const fwd = cam.getWorldDirection(this.tmp);
    this.right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(cam.quaternion);

    // fixed spot in camera space: ahead, right and a little down. Bigger parts go
    // further away and further to the side so the crosshair stays clear.
    const ahead = 1.3 + R * 1.15;
    const side = r + 0.25 + ahead * 0.06;
    const down = 0.25 + half.y * 0.45;
    const dir = this.tmp2.copy(fwd).multiplyScalar(ahead).addScaledVector(this.right, side).addScaledVector(this.up, -down);
    const len = dir.length();
    dir.divideScalar(len);
    const minDist = r + 0.45;
    const clear = this.clearDistance(cam.position, dir, minDist, len, r, half.y);
    const target = dir.multiplyScalar(clear.dist).add(cam.position);
    target.y = clear.y;
    // follow the head bob only partly: moves with you, does not shake
    target.addScaledVector(this.d.player.bobOffset, -(1 - CONFIG.player.feel.heldBobFollow));

    // riding the lift: the part moves with the deck exactly, like the player
    if (this.d.player.onLift) this.holdPos.y += this.d.liftDy();

    // critically damped follow
    const w = Assembly.holdOmega(def);
    const p = this.holdPos;
    const v = this.holdVel;
    [p.x, v.x] = critical(p.x, v.x, target.x, w, dt);
    [p.y, v.y] = critical(p.y, v.y, target.y, w, dt);
    [p.z, v.z] = critical(p.z, v.z, target.z, w, dt);

    // never inside the camera: keep the camera outside the part's cylinder
    const keep = r + 0.3;
    const dx = p.x - cam.position.x;
    const dz = p.z - cam.position.z;
    const hd = Math.hypot(dx, dz);
    if (hd < keep && Math.abs(cam.position.y - p.y) < half.y + 0.3) {
      const fx = hd > 1e-3 ? dx / hd : -Math.sin(this.d.player.yaw);
      const fz = hd > 1e-3 ? dz / hd : -Math.cos(this.d.player.yaw);
      p.x = cam.position.x + fx * keep;
      p.z = cam.position.z + fz * keep;
    }

    // yaw follows the view on the same kind of spring; lean slightly with the motion
    let targetYaw = this.d.player.yaw + Assembly.yawOffset(def);
    targetYaw = this.holdYaw + Math.atan2(Math.sin(targetYaw - this.holdYaw), Math.cos(targetYaw - this.holdYaw));
    [this.holdYaw, this.holdYawVel] = critical(this.holdYaw, this.holdYawVel, targetYaw, w * 0.9, dt);
    const B = CONFIG.building;
    const sy = Math.sin(this.d.player.yaw);
    const cy = Math.cos(this.d.player.yaw);
    const vFwd = -v.x * sy - v.z * cy;
    const vRight = v.x * cy - v.z * sy;
    const leanX = THREE.MathUtils.clamp(-vFwd * B.holdLean, -B.holdMaxLean, B.holdMaxLean);
    const leanZ = THREE.MathUtils.clamp(-vRight * B.holdLean, -B.holdMaxLean, B.holdMaxLean);

    g.quaternion.setFromEuler(this.euler.set(leanX, this.holdYaw, leanZ, 'YXZ'));
    // place the group so that its bounding-box centre sits on the spring point
    g.position.copy(this.holdCentre).applyQuaternion(g.quaternion).negate().add(p);
  }

  /**
   * Farthest distance along `dir` (up to `max`) where the part fits. Low
   * surfaces (mount, lift deck, crates) lift it up instead of blocking it.
   * Returns the distance and the centre height there.
   */
  private clearDistance(origin: THREE.Vector3, dir: THREE.Vector3, min: number, max: number, r: number, hy: number): { dist: number; y: number } {
    const env = this.d.life.env;
    const steps = 14;
    const surfaceBelow = origin.y - 0.15;
    let best = { dist: min, y: origin.y + dir.y * min };
    for (let i = 0; i <= steps; i++) {
      const t = min + ((max - min) * i) / steps;
      const x = origin.x + dir.x * t;
      const z = origin.z + dir.z * t;
      const y = Math.max(origin.y + dir.y * t, this.groundUnder(x, z, r, surfaceBelow) + hy + 0.03);
      if (this.blocked(env, x, y, z, r, hy)) {
        if (i === 0) best.y = y;
        break;
      }
      best = { dist: t, y };
    }
    return best;
  }

  private blocked(env: PhysicsEnv, x: number, y: number, z: number, r: number, h: number): boolean {
    const B = env.bounds;
    if (x - r < B.minX || x + r > B.maxX || z - r < B.minZ || z + r > B.maxZ) return true;
    if (y + h > CONFIG.world.hangar.height - 1) return true;
    const hit = (s: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number }) =>
      x + r > s.minX && x - r < s.maxX && z + r > s.minZ && z - r < s.maxZ && y + h > s.minY && y - h < s.maxY - 0.05;
    for (const s of env.solids) if (hit(s)) return true;
    if (env.platform) for (const s of env.platform.rails) if (hit(s)) return true;
    for (const c of env.cylinders) {
      if (Math.hypot(x - c.x, z - c.z) < r * 0.9 + c.r && y + h > c.minY && y - h < c.maxY) return true;
    }
    return false;
  }

  /** Highest surface below `limit` under a footprint of radius r at (x, z): floor, mount, lift deck, crates. */
  private groundUnder(x: number, z: number, r: number, limit: number): number {
    const env = this.d.life.env;
    let top = 0;
    const under = (s: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
      x + r > s.minX && x - r < s.maxX && z + r > s.minZ && z - r < s.maxZ;
    for (const s of env.solids) if (s.maxY < limit && under(s)) top = Math.max(top, s.maxY);
    const p = env.platform;
    if (p && p.top < limit && under(p)) top = Math.max(top, p.top);
    return top;
  }

  // ---------------------------------------------------------------- snapping
  private findCandidate(held: PartDef): Candidate | null {
    const tree = store.state.rocket;
    const rv = this.d.rocketView;
    const ray = this.d.interaction.ray;
    const gp = rv.group.position;
    const origin: Vec3 = [ray.origin.x - gp.x, ray.origin.y - gp.y, ray.origin.z - gp.z];
    const dir: Vec3 = [ray.direction.x, ray.direction.y, ray.direction.z];
    let c: Candidate | null = null;

    if (isEmpty(tree)) {
      // first part: must go on the launch mount
      const m = rv.mountPoint(this.tmp);
      const t = (m.x - ray.origin.x) * dir[0] + (m.y - ray.origin.y) * dir[1] + (m.z - ray.origin.z) * dir[2];
      if (t < 0.5 || t > CONFIG.building.reach + 8) return null;
      const perp = this.tmp2.copy(ray.direction).multiplyScalar(t).add(ray.origin).distanceTo(m);
      const keep = this.snapMemory?.key === 'mount';
      if (perp > CONFIG.building.mountSnapRadius * (keep ? 1.25 : 1)) return null;
      const marker: Vec3 = [m.x - gp.x, m.y - gp.y + 0.02, m.z - gp.z];
      const placement: Placement = { x: marker[0], y: marker[1] + held.height / 2, z: marker[2], rotY: 0, flipped: false };
      if (!held.nodes.length) {
        return {
          ok: false, reason: 'Start with a tank or an engine on the mount', root: true, targets: [], preview: placement,
          marker, markerRadius: 1.2, kind: 'stack', memory: { key: 'mount' },
        };
      }
      c = {
        ok: true, root: true, kind: 'stack', marker, markerRadius: held.radius, memory: { key: 'mount' },
        targets: [{ parentUid: '', attach: null, flipped: false, placement }],
      };
    } else {
      const f = this.d.interaction.focus;
      const hit = f?.kind === 'part' && f.uid && tree.nodes[f.uid] && f.distance <= CONFIG.building.reach
        ? { uid: f.uid, point: [f.point.x - gp.x, f.point.y - gp.y, f.point.z - gp.z] as Vec3 }
        : null;
      const snap = findSnap({
        tree, layout: rv.layout, getDef, held, origin, dir, hit, symmetry: this.symmetry,
        scrollAngle: this.scrollAngle, prev: this.snapMemory,
      });
      if (!snap) return null;
      c = {
        ok: snap.ok, reason: snap.reason, root: false, kind: snap.kind, marker: snap.marker, markerRadius: snap.markerRadius,
        targets: snap.targets, preview: snap.preview,
        memory: { key: snap.key, baseAngle: snap.baseAngle, height: snap.height },
      };
    }

    // symmetry needs enough copies of the part
    if (c.ok && c.targets.length > 1) {
      const owned = this.d.life.spareCopies(held.id).length + 1;
      if (owned < c.targets.length) {
        c.ok = false;
        c.reason = `Need ${c.targets.length}x ${held.name} - you own ${owned}`;
      }
    }
    return c;
  }

  private showPreview(held: PartDef): void {
    const c = this.candidate;
    const g = this.d.rocketView.group;
    // ghosts: blueprint blue where it will go, red where it cannot
    const places: Placement[] = c ? (c.targets.length ? c.targets.map((t) => t.placement) : c.preview ? [c.preview] : []) : [];
    const want = places.length;
    if (this.ghostDef !== held.id) {
      this.ghosts.forEach((gh) => gh.removeFromParent());
      this.ghosts = [];
      this.ghostDef = held.id;
      this.ghostOk = true;
    }
    while (this.ghosts.length < want) {
      const gh = createGhost(held.id);
      if (!this.ghostOk) setGhostOk(gh, false);
      g.add(gh);
      this.ghosts.push(gh);
    }
    if (c && want && this.ghostOk !== c.ok) {
      this.ghostOk = c.ok;
      this.ghosts.forEach((gh) => setGhostOk(gh, c.ok));
    }
    this.ghosts.forEach((gh, i) => {
      gh.visible = i < want;
      if (i < want) RocketView.applyPlacement(gh, places[i]);
    });
    // target marker
    const mat = c?.ok ? this.matGood : this.matBad;
    this.ring.visible = !!c && c.kind === 'stack';
    this.dot.visible = !!c && c.kind === 'radial';
    if (c) {
      const m = c.kind === 'stack' ? this.ring : this.dot;
      m.material = mat;
      m.position.set(c.marker[0], c.marker[1], c.marker[2]);
      if (c.kind === 'stack') m.scale.setScalar(c.markerRadius * 1.08);
      else m.rotation.y += 0.03;
    }
    // faint rings on every free node this part could use
    let n = 0;
    if (held.nodes.length && !isEmpty(store.state.rocket)) {
      for (const fn of freeNodes(store.state.rocket, this.d.rocketView.layout, getDef, held)) {
        if (!fn.compatible || n >= this.nodeRings.length) continue;
        const r = this.nodeRings[n++];
        r.visible = true;
        r.position.set(fn.pos[0], fn.pos[1], fn.pos[2]);
        r.scale.setScalar(fn.radius * 0.96);
      }
    }
    for (let i = n; i < this.nodeRings.length; i++) this.nodeRings[i].visible = false;
  }

  private hidePreview(): void {
    this.ghosts.forEach((gh) => (gh.visible = false));
    this.ring.visible = false;
    this.dot.visible = false;
    this.nodeRings.forEach((r) => (r.visible = false));
  }

  // ------------------------------------------------------------------ crane
  private craneMemory: SnapMemory | null = null;

  /**
   * Crane: where a part hanging with its centre at `centre` (world) would
   * attach. Stack parts snap by their bottom, side parts by their centre.
   */
  craneCandidate(held: PartDef, centre: THREE.Vector3, yaw: number): Candidate | null {
    const tree = store.state.rocket;
    const rv = this.d.rocketView;
    const gp = rv.group.position;
    if (isEmpty(tree)) {
      const m = rv.mountPoint(this.tmp);
      const bottom = centre.y - held.height / 2;
      const horiz = Math.hypot(centre.x - m.x, centre.z - m.z);
      if (horiz > CONFIG.building.mountSnapRadius || bottom - m.y > 3.5 || bottom < m.y - 1) return null;
      const marker: Vec3 = [m.x - gp.x, m.y - gp.y + 0.02, m.z - gp.z];
      const placement: Placement = { x: marker[0], y: marker[1] + held.height / 2, z: marker[2], rotY: 0, flipped: false };
      if (!held.nodes.length) {
        return { ok: false, reason: 'Start with a tank or an engine on the mount', root: true, targets: [], preview: placement, marker, markerRadius: 1.2, kind: 'stack', memory: { key: 'mount' } };
      }
      return { ok: true, root: true, kind: 'stack', marker, markerRadius: held.radius, memory: { key: 'mount' }, targets: [{ parentUid: '', attach: null, flipped: false, placement }] };
    }
    const local: Vec3 = held.radialAttach
      ? [centre.x - gp.x, centre.y - gp.y, centre.z - gp.z]
      : [centre.x - gp.x, centre.y - held.height / 2 - gp.y, centre.z - gp.z];
    // the attached part nearest to that point
    let best: string | null = null;
    let bestD = Infinity;
    for (const uid of Object.keys(tree.nodes)) {
      const pl = rv.layout[uid];
      if (!pl) continue;
      const d = getDef(tree.nodes[uid].defId);
      const dy = Math.max(0, Math.abs(local[1] - pl.y) - d.height / 2);
      const dist = Math.hypot(local[0] - pl.x, dy, local[2] - pl.z) - d.radius;
      if (dist < bestD) {
        bestD = dist;
        best = uid;
      }
    }
    if (!best || bestD > 4) return null;
    const snap = findSnap({
      tree, layout: rv.layout, getDef, held, origin: [local[0], local[1] + 2, local[2]], dir: [0, -1, 0],
      hit: { uid: best, point: local }, symmetry: 1, scrollAngle: yaw, prev: this.craneMemory,
    });
    if (!snap) return null;
    this.craneMemory = { key: snap.key, baseAngle: snap.baseAngle, height: snap.height };
    return {
      ok: snap.ok, reason: snap.reason, root: false, kind: snap.kind, marker: snap.marker, markerRadius: snap.markerRadius,
      targets: snap.targets.slice(0, 1), preview: snap.preview, memory: { key: snap.key, baseAngle: snap.baseAngle, height: snap.height },
    };
  }

  /** Crane: show the ghost / marker for a candidate (null hides it). */
  cranePreview(held: PartDef | null, c: Candidate | null): void {
    if (!held || !c) {
      this.hidePreview();
      this.craneMemory = null;
      return;
    }
    const keep = this.candidate;
    this.candidate = c;
    this.showPreview(held);
    this.candidate = keep;
  }

  // ----------------------------------------------------------------- actions
  pickUp(uid: string): void {
    if (!this.d.life.pickUp(uid)) return;
    this.scrollAngle = 0;
    audio.pickup();
  }

  private attach(held: PartDef): void {
    const c = this.candidate;
    if (!c?.ok || !this.heldUid) return;
    const uids = this.d.life.attachHeld(c.targets, c.root);
    if (!uids.length) return;
    this.candidate = null;
    this.snapMemory = null;
    this.holdUid = null;
    this.hidePreview();

    const s = store.state;
    const size = Math.min(1, (held.height * 0.5 + held.radius) / 6);
    const T = CONFIG.building.attachAnimTime;
    // the clunk lands with the overshoot peak of the snap animation
    tween(0.001, () => undefined, {
      delay: T * 0.6,
      done: () => {
        audio.clunk(size);
        this.d.player.addShake(CONFIG.building.cameraShake * (0.5 + size));
      },
    });
    tween(0.001, () => undefined, {
      delay: T + 0.05,
      done: () => {
        audio.scan();
        for (const uid of uids) {
          const v = this.d.views.get(uid);
          if (v && s.rocket.nodes[uid]) scanRing(v.group, Math.max(held.radius, 0.35), held.height);
        }
      },
    });
  }

  /** R: take an attached part back into the hands; its children fall off. */
  detach(uid: string): void {
    const removed = this.d.life.detach(uid);
    if (!removed.length) return;
    this.scrollAngle = 0;
    const def = getDef(removed[0].defId);
    const size = Math.min(1, (def.height * 0.5 + def.radius) / 6);
    audio.release(size);
    this.d.player.addShake(CONFIG.building.cameraShake * 0.45);
    // a quick pop as the latch lets go
    const v = this.d.views.get(uid);
    if (v) {
      const g = v.group;
      this.d.views.setAnim(uid, tween(0.16, (k) => g.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.05), { done: () => g.scale.setScalar(1) }));
    }
    if (removed.length > 1) bus.emit('toast', { text: `${removed.length - 1} attached part${removed.length > 2 ? 's' : ''} fell off`, kind: 'info' });
  }

  /** E: let go of the held part; it falls with its current momentum. */
  private drop(): void {
    if (!this.heldUid) return;
    this.d.life.drop(this.holdVel.clone().multiplyScalar(0.6));
    this.holdUid = null;
    this.candidate = null;
    this.snapMemory = null;
    this.hidePreview();
    audio.click();
  }

  // ------------------------------------------------------------------ debug
  /**
   * Builds a ready-made rocket on the mount (used by the screenshot script
   * and handy for testing). Parts are added to the inventory for free.
   */
  buildSample(kind: 'small' | 'orbital' | 'heavy' = 'orbital'): void {
    if (!isEmpty(store.state.rocket)) return;
    this.d.life.adoptRocket((newUid) => {
      const b = new TreeBuilder(getDef, newUid);
      if (kind === 'heavy') {
        // too heavy for its engine: thrust below weight (for testing the "no lift-off" case)
        const e = b.root('engine-spark');
        b.stackUp(e, ['tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'computer-basic', 'nose-s']);
      } else if (kind === 'small') {
        const e = b.root('engine-spark');
        const [tank] = b.stackUp(e, ['tank-kero-s', 'computer-basic', 'nose-s']);
        b.radial(tank, 'fin', 3, -1.1);
      } else {
        const e = b.root('engine-hammer');
        const st = b.stackUp(e, [
          'tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m',
          'computer-advanced', 'fairing-m',
        ]);
        b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
        const seps = b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2);
        seps.forEach((sp) => {
          const [th] = b.radial(sp, 'engine-thumper', 1, 0);
          b.stack(th, 'nose-s');
        });
        b.radial(st[4], 'rcs', 4, 2.4, Math.PI / 4);
        b.stack(st[6], 'sat-small');
      }
      return b.tree;
    });
  }
}
