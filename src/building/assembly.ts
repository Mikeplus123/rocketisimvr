/**
 * Hands-on assembly: pick parts up, carry them (they lag behind the view
 * like heavy objects), snap them to nodes with a hologram preview, attach
 * with a click, detach with R. Nothing builds itself.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import type { Input } from '../core/input';
import { store } from '../core/store';
import { damp, tween } from '../core/tween';
import { getDef } from '../parts/catalog';
import { makeHoloMaterial } from '../parts/hologram';
import { createGhost, setGhostOk } from '../parts/partFactory';
import type { PartDef } from '../parts/types';
import type { InteractionSystem } from '../player/interaction';
import type { PlayerController } from '../player/controller';
import { scanRing } from './effects';
import type { Placement } from './layout';
import type { PartLifecycle } from './partLifecycle';
import type { PartViews } from './partViews';
import { isEmpty, type Attach } from './rocketTree';
import { RocketView } from './rocketView';
import { findSnap, freeNodes, type SnapResult, type Vec3 } from './snapping';
import { TreeBuilder } from './treeBuilder';

export type PromptTone = 'none' | 'hover' | 'ok' | 'bad';
export interface Prompt {
  text: string;
  tone: PromptTone;
}

/** What a click would do right now. */
interface Candidate {
  ok: boolean;
  reason?: string;
  root: boolean;
  /** Per symmetric copy: where it goes. parentUid is '' for the root. */
  targets: Array<{ parentUid: string; attach: Attach | null; flipped: boolean; placement: Placement }>;
  marker: Vec3;
  markerRadius: number;
  kind: 'stack' | 'radial';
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
}

export class Assembly {
  prompt: Prompt = { text: '', tone: 'none' };
  private symIndex = 0;
  private scrollAngle = 0;
  private candidate: Candidate | null = null;
  private ghosts: THREE.Group[] = [];
  private ghostDef = '';
  private ghostOk = true;
  private ring: THREE.Mesh;
  private dot: THREE.Mesh;
  private matGood = makeHoloMaterial({ depthTest: false, intensity: 2.8 });
  private matBad = makeHoloMaterial({ depthTest: false, intensity: 2.8, color: CONFIG.colors.bad });
  private matFaint = makeHoloMaterial({ depthTest: false, intensity: 1.6, opacity: 0.55 });
  private nodeRings: THREE.Mesh[] = [];
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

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
    this.symIndex = 0;
    this.scrollAngle = 0;
    this.hidePreview();
  }

  // ------------------------------------------------------------- per frame
  update(dt: number, active: boolean): void {
    const { input, interaction } = this.d;
    const held = this.heldDef();
    if (held && this.heldUid) {
      this.moveHeld(dt, held);
      this.candidate = active ? this.findCandidate(held) : null;
      this.showPreview(held);
      if (!active) return;
      const wheel = input.consumeWheel();
      if (wheel && held.radialAttach) {
        this.scrollAngle += wheel * CONFIG.building.radialAngleStep;
        audio.tick();
      }
      if (input.wasPressed('symmetry')) {
        this.symIndex = (this.symIndex + 1) % CONFIG.building.symmetryModes.length;
        audio.click();
      }
      if (input.wasPressed('primary')) {
        if (this.candidate?.ok) this.attach(held);
        else if (this.candidate) {
          audio.error();
          bus.emit('toast', { text: this.candidate.reason ?? 'Cannot attach here', kind: 'bad' });
        }
      } else if (input.wasPressed('interact')) {
        this.drop(held);
      }
      this.prompt = this.heldPrompt(held);
      return;
    }

    // empty hands
    this.hidePreview();
    input.consumeWheel();
    const f = active ? interaction.focus : null;
    this.prompt = { text: '', tone: 'none' };
    if (!f) return;
    if (f.kind === 'object' && f.interactable) {
      this.prompt = { text: f.interactable.label(), tone: 'hover' };
      if (input.wasPressed('interact')) {
        audio.click();
        f.interactable.onInteract?.();
      }
      if (input.isDown('interact')) f.interactable.onHold?.(dt);
      return;
    }
    if (f.kind === 'part' && f.uid) {
      const item = store.state.items[f.uid];
      if (!item) return;
      const def = getDef(item.defId);
      if (store.state.rocket.nodes[f.uid]) {
        if (f.distance > CONFIG.building.reach) return;
        this.prompt = { text: `${def.name} - [R] Detach`, tone: 'hover' };
        if (input.wasPressed('detach')) this.detach(f.uid);
      } else {
        if (f.distance > CONFIG.player.interactRange) return;
        this.prompt = { text: `${def.name} - [E] Pick up`, tone: 'hover' };
        if (input.wasPressed('interact')) this.pickUp(f.uid);
      }
    }
  }

  private heldPrompt(held: PartDef): Prompt {
    const c = this.candidate;
    const sym = held.radialAttach || this.symmetry > 1 ? `  ·  [Q] Symmetry ${this.symmetry}x` : '';
    if (c?.ok) {
      const extra = c.kind === 'radial' && !c.root ? `${sym}  ·  [Scroll] Rotate` : sym;
      return { text: `${held.name} - [Click] Attach${extra}`, tone: 'ok' };
    }
    if (c) return { text: c.reason ?? 'Cannot attach here', tone: 'bad' };
    return { text: `${held.name} - [E] Put down${sym}`, tone: 'none' };
  }

  // ---------------------------------------------------------- held movement
  private moveHeld(dt: number, def: PartDef): void {
    const view = this.d.views.get(this.heldUid!);
    if (!view) return;
    const cam = this.d.camera;
    const B = CONFIG.building;
    const fwd = cam.getWorldDirection(this.tmp);
    const dist = 1.6 + def.radius * 1.6 + def.height * 0.42;
    const side = def.radius * 0.9 + 0.45;
    const target = this.tmp2.copy(cam.position).addScaledVector(fwd, dist);
    // carry it low and to the right so the crosshair stays clear
    target.x += Math.cos(this.d.player.yaw) * side;
    target.z += -Math.sin(this.d.player.yaw) * side;
    target.y -= 0.25 + def.height * 0.1;
    target.y = Math.max(target.y, def.height / 2 + 0.12);

    const g = view.group;
    const size = def.height * 0.5 + def.radius;
    const k = damp(B.holdSpring / (1 + size * B.holdSpringSizeFalloff), dt);
    const lagX = target.x - g.position.x;
    const lagZ = target.z - g.position.z;
    g.position.lerp(target, k);
    // lean into the motion a little, like a load swinging on a strap
    const cy = Math.cos(this.d.player.yaw);
    const sy = Math.sin(this.d.player.yaw);
    const localX = lagX * cy - lagZ * sy;
    const localZ = lagX * sy + lagZ * cy;
    const tiltZ = THREE.MathUtils.clamp(-localX * B.holdTilt, -0.22, 0.22);
    const tiltX = THREE.MathUtils.clamp(localZ * B.holdTilt, -0.22, 0.22);
    const kr = damp(8, dt);
    g.rotation.order = 'YXZ';
    g.rotation.x += (tiltX - g.rotation.x) * kr;
    g.rotation.z += (tiltZ - g.rotation.z) * kr;
    g.rotation.y += Math.atan2(Math.sin(this.d.player.yaw - g.rotation.y), Math.cos(this.d.player.yaw - g.rotation.y)) * kr;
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
      if (perp > CONFIG.building.mountSnapRadius) return null;
      const marker: Vec3 = [m.x - gp.x, m.y - gp.y + 0.02, m.z - gp.z];
      if (!held.nodes.length) {
        return { ok: false, reason: 'Start with a tank or an engine on the mount', root: true, targets: [], marker, markerRadius: 1.2, kind: 'stack' };
      }
      c = {
        ok: true, root: true, kind: 'stack', marker, markerRadius: held.radius,
        targets: [{ parentUid: '', attach: null, flipped: false, placement: { x: marker[0], y: marker[1] + held.height / 2, z: marker[2], rotY: 0, flipped: false } }],
      };
    } else {
      const f = this.d.interaction.focus;
      const hit = f?.kind === 'part' && f.uid && tree.nodes[f.uid] && f.distance <= CONFIG.building.reach
        ? { uid: f.uid, point: [f.point.x - gp.x, f.point.y - gp.y, f.point.z - gp.z] as Vec3 }
        : null;
      const snap: SnapResult | null = findSnap({
        tree, layout: rv.layout, getDef, held, origin, dir, hit, symmetry: this.symmetry, scrollAngle: this.scrollAngle,
      });
      if (!snap) return null;
      c = { ...snap, root: false };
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
    // ghosts
    const want = c && c.targets.length ? c.targets.length : 0;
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
      if (i < want) RocketView.applyPlacement(gh, c!.targets[i].placement);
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
    this.hidePreview();

    const s = store.state;
    const size = Math.min(1, (held.height * 0.5 + held.radius) / 6);
    const T = CONFIG.building.attachAnimTime;
    tween(0.001, () => undefined, {
      delay: T * 0.55,
      done: () => {
        audio.clunk(size);
        this.d.player.addShake(CONFIG.building.cameraShake * (0.6 + size));
      },
    });
    tween(0.001, () => undefined, {
      delay: T,
      done: () => {
        audio.scan();
        for (const uid of uids) {
          const v = this.d.views.get(uid);
          if (v && s.rocket.nodes[uid]) scanRing(v.group, Math.max(held.radius, 0.35), held.height);
        }
      },
    });
  }

  /** R: take an attached part back into the hands; its children drop to the floor. */
  detach(uid: string): void {
    const removed = this.d.life.detach(uid);
    if (!removed.length) return;
    this.scrollAngle = 0;
    audio.pickup();
    if (removed.length > 1) bus.emit('toast', { text: `${removed.length - 1} attached part${removed.length > 2 ? 's' : ''} dropped to the floor`, kind: 'info' });
  }

  /** E: put the held part down on the floor where the player is looking. */
  private drop(def: PartDef): void {
    if (!this.heldUid) return;
    const p = this.d.player;
    const ray = this.d.interaction.ray;
    const minD = def.radius + 1.4;
    let dist = def.radius + 3;
    if (ray.direction.y < -0.08) {
      const t = ray.origin.y / -ray.direction.y;
      dist = Math.hypot(ray.direction.x, ray.direction.z) * t;
    }
    dist = Math.min(10, Math.max(minD, dist));
    const spot = this.clampToFloor(p.position.x - Math.sin(p.yaw) * dist, p.position.z - Math.cos(p.yaw) * dist, def.radius);
    this.d.life.drop(spot.x, spot.z);
    this.candidate = null;
    this.hidePreview();
  }

  private clampToFloor(x: number, z: number, r: number): { x: number; z: number } {
    const H = CONFIG.world.hangar;
    const m = CONFIG.world.mount;
    x = THREE.MathUtils.clamp(x, -H.halfWidth + 1.2 + r, H.halfWidth - 1.2 - r);
    z = THREE.MathUtils.clamp(z, -H.halfLength + 1.2 + r, H.halfLength - 1.2 - r);
    // never inside the launch mount
    const half = m.size / 2 + r + 0.3;
    const dx = x - m.x;
    const dz = z - m.z;
    if (Math.abs(dx) < half && Math.abs(dz) < half) {
      if (half - Math.abs(dx) < half - Math.abs(dz)) x = m.x + Math.sign(dx || 1) * half;
      else z = m.z + Math.sign(dz || 1) * half;
    }
    return { x, z };
  }

  // ------------------------------------------------------------------ debug
  /**
   * Builds a ready-made rocket on the mount (used by the screenshot script
   * and handy for testing). Parts are added to the inventory for free.
   */
  buildSample(kind: 'small' | 'orbital' = 'orbital'): void {
    if (!isEmpty(store.state.rocket)) return;
    this.d.life.adoptRocket((newUid) => {
      const b = new TreeBuilder(getDef, newUid);
      if (kind === 'small') {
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
