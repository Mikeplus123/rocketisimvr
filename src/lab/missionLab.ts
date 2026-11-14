/**
 * MISSION LAB (sandbox). One compact scene, no story: a design room with a
 * hologram build table, part bins, a mission review screen and a launch console,
 * and a long window into the assembly hall where the full-size rocket stands on
 * the mount. The player builds a 1:20 model on the table with the normal snap
 * rules (findSnap); the full-size rocket mirrors the tree in real time.
 *
 * Budget (also for Quest later): 3 lights (hemi fill, one static-shadow key,
 * one table glow), emissive panels for the "baked" look, static geometry merged
 * by material, simple standard materials.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { store } from '../core/store';
import { bus } from '../core/events';
import type { Input } from '../core/input';
import type { Surface } from '../core/storyAudio';
import { computeLayout, layoutBounds, type Layout } from '../building/layout';
import { RocketView } from '../building/rocketView';
import { attachPart, isEmpty, removeSubtree, setRoot } from '../building/rocketTree';
import { findSnap, type SnapMemory, type Vec3 } from '../building/snapping';
import { getDef, PART_LIST } from '../parts/catalog';
import { createGhost, createPartModel, setGhostOk } from '../parts/partFactory';
import type { Category, PartDef } from '../parts/types';
import { InteractionSystem } from '../player/interaction';
import type { WalkWorld } from '../player/controller';
import { LaunchConsole } from '../world/launchConsole';
import { WallDisplay } from '../ui/wallDisplay';
import { buildRoom, LAB_SPAWN, MOUNT, ROOM, TABLE } from './room';
import { resolveBox, resolveCircle, type BoxCollider } from '../world/colliders';
import { launchCheck } from '../sim/launchCheck';
import type { RocketStats } from '../sim/stats';

/** Model scale on the table. */
export const LAB_SCALE = 1 / 20;
export { LAB_SPAWN };

export interface LabHooks {
  camera: THREE.PerspectiveCamera;
  input: Input;
  environment: THREE.Texture | null;
  launch(): void;
  /** The rocket changed: recompute stats (returns them). */
  changed(): RocketStats;
  prompt(text: string): void;
  requestLock(): void;
  exitLock(): void;
}

export class MissionLab implements WalkWorld {
  readonly scene = new THREE.Scene();
  readonly interaction: InteractionSystem;
  private model = new THREE.Group();
  private full = new THREE.Group();
  private colliders: BoxCollider[] = [];
  private key: THREE.DirectionalLight;
  private wall: WallDisplay;
  private console: LaunchConsole;
  private picker: HTMLElement;
  private ray = new THREE.Raycaster();
  private held: PartDef | null = null;
  private ghosts: THREE.Group[] = [];
  private symmetry = 1;
  private scroll = 0;
  private snapMem: SnapMemory | null = null;
  private layout: Layout = {};
  private tableTop: THREE.Mesh;
  pickerOpen = false;

  constructor(private h: LabHooks) {
    this.scene.name = 'mission-lab';
    this.scene.background = new THREE.Color(0x0b0f14);
    this.scene.environment = h.environment;
    this.scene.environmentIntensity = 0.45;
    this.interaction = new InteractionSystem(h.camera);

    const room = buildRoom(this.scene);
    this.key = room.key;
    this.tableTop = room.tableTop;
    this.colliders = room.colliders;
    // interim (phase 2): any shelf opens the full part list
    for (const [x, z, w, d] of [[ROOM.x0 + 0.3, 1.15, 0.7, 7.9], [ROOM.x1 - 0.3, 1.15, 0.7, 7.9], [0, ROOM.z1 - 0.3, 11.9, 0.7]]) {
      const hit = new THREE.Mesh(new THREE.BoxGeometry(w, 2, d), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.set(x, 1, z);
      this.scene.add(hit);
      this.interaction.add({ targets: [hit], range: 3, label: () => '[E] Part shelves - choose a part', onInteract: () => this.openPicker(null, 'ALL PARTS') });
    }

    // ---- review screen (left wall) and launch console (right of the table)
    const outer = new THREE.Group();
    const inner = new THREE.Group();
    const d = CONFIG.world.wallDisplay;
    inner.position.set(0, -d.y, CONFIG.world.hangar.halfLength - 0.9);
    outer.add(inner);
    this.wall = new WallDisplay(inner as unknown as THREE.Scene);
    const s = 3.2 / (d.width + 1.8);
    outer.scale.setScalar(s);
    outer.position.set(room.checklist.x, room.checklist.y, room.checklist.z);
    outer.rotation.y = room.checklist.ry;
    outer.scale.multiplyScalar(0.42);
    outer.translateZ(0.03);
    this.scene.add(outer);
    this.console = new LaunchConsole(() => h.launch());
    this.console.group.position.set(room.console.x, 0, room.console.z);
    this.console.group.rotation.y = 0;
    this.scene.add(this.console.group);
    this.interaction.add(this.console.interactable);
    this.colliders.push(box(room.console.x, room.console.z, 1.6, 1.2));

    this.model.name = 'lab-model';
    this.model.scale.setScalar(LAB_SCALE);
    this.full.name = 'lab-full';
    this.scene.add(this.model, this.full);

    this.picker = document.createElement('div');
    this.picker.className = 'lab-picker hidden';
    document.getElementById('ui')?.appendChild(this.picker);
    window.addEventListener('keydown', (e) => {
      if (this.pickerOpen && (e.code === 'Escape' || e.code === 'KeyE')) this.closePicker(true);
    });
  }

  // ------------------------------------------------------------------ parts
  private openPicker(cat: Category | null, title: string): void {
    const parts = PART_LIST.filter((p) => !cat || p.category === cat);
    this.picker.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'lab-picker-title';
    head.textContent = title;
    this.picker.append(head);
    const grid = document.createElement('div');
    grid.className = 'lab-picker-grid';
    for (const p of parts) {
      const b = document.createElement('button');
      b.innerHTML = `<b>${p.name}</b><small>${(p.dryMass / 1000).toFixed(2)} t dry  ·  ${p.height.toFixed(1)} m tall  ·  ${(p.radius * 2).toFixed(1)} m wide</small><span>${p.description}</span>`;
      b.onclick = () => {
        this.hold(p);
        this.closePicker(true);
      };
      grid.append(b);
    }
    this.picker.append(grid);
    const close = document.createElement('button');
    close.className = 'lab-picker-close';
    close.textContent = 'Close (Esc)';
    close.onclick = () => this.closePicker(true);
    this.picker.append(close);
    this.picker.classList.remove('hidden');
    this.pickerOpen = true;
    this.h.exitLock();
  }

  private closePicker(lock: boolean): void {
    this.picker.classList.add('hidden');
    this.pickerOpen = false;
    if (lock) this.h.requestLock();
  }

  private hold(def: PartDef | null): void {
    for (const g of this.ghosts) g.removeFromParent();
    this.ghosts = [];
    this.held = def;
    this.snapMem = null;
  }

  /** Last prompt line (also for tests). */
  promptText = '';
  private say(text: string): void {
    this.promptText = text;
    this.h.prompt(text);
  }

  /** Dev / tests: hold a catalog part (null = empty hands); the current tree. */
  holdById(id: string | null): void {
    this.hold(id ? getDef(id) : null);
  }

  tree(): typeof store.state.rocket {
    return store.state.rocket;
  }

  private ghost(i: number): THREE.Group {
    while (this.ghosts.length <= i) {
      const g = createGhost(this.held!.id);
      this.model.add(g);
      this.ghosts.push(g);
    }
    return this.ghosts[i];
  }

  /** Rebuild the table model and the full-size rocket from the tree. */
  rebuild(): void {
    const tree = store.state.rocket;
    this.layout = computeLayout(tree, getDef);
    for (const grp of [this.model, this.full]) {
      for (const c of grp.children.slice()) if (!this.ghosts.includes(c as THREE.Group)) c.removeFromParent();
    }
    for (const uid of Object.keys(tree.nodes)) {
      const pl = this.layout[uid];
      if (!pl) continue;
      for (const grp of [this.model, this.full]) {
        const m = createPartModel(tree.nodes[uid].defId);
        RocketView.applyPlacement(m, pl);
        m.userData.uid = uid;
        if (grp === this.model) m.traverse((o) => (o.castShadow = false));
        grp.add(m);
      }
    }
    const minY = isEmpty(tree) ? 0 : layoutBounds(tree, this.layout, getDef).minY;
    this.model.position.set(TABLE.x, TABLE.top - minY * LAB_SCALE, TABLE.z);
    this.full.position.set(MOUNT.x, MOUNT.top - minY, MOUNT.z);
    this.key.shadow.needsUpdate = true;
    const stats = this.h.changed();
    this.wall.render(stats);
    this.console.set(launchCheck(stats));
  }

  private newUid(defId: string): string {
    const s = store.state;
    const uid = `i${s.nextUid++}`;
    s.items[uid] = { uid, defId, paid: 0, everAttached: true };
    return uid;
  }

  /** One frame. `active` = pointer locked and playing. */
  update(dt: number, active: boolean): void {
    void dt;
    const input = this.h.input;
    if (!active) {
      this.ghosts.forEach((g) => (g.visible = false));
      return;
    }
    this.interaction.update();
    const it = this.interaction.focus?.interactable;
    if (it?.onInteract && input.wasPressed('interact')) it.onInteract();
    if (input.wasPressed('symmetry')) this.symmetry = (this.symmetry % 4) + 1;
    this.scroll += input.consumeWheel() * (Math.PI / 12);

    // view ray in the model's local frame (= rocket-local, unscaled)
    const cam = this.h.camera;
    this.ray.setFromCamera(new THREE.Vector2(0, 0), cam);
    this.model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
    const o = this.ray.ray.origin.clone().applyMatrix4(inv);
    const dir = this.ray.ray.direction.clone().transformDirection(inv);
    // at 1:20 the eye is ~40 model-metres away; the snap rules expect a builder standing near the
    // rocket (reach 22 m), so the ray starts 8 m before its closest approach to the rocket axis
    {
      const t = -(o.x * dir.x + o.z * dir.z) / Math.max(1e-6, dir.x * dir.x + dir.z * dir.z);
      if (t > 8) o.addScaledVector(dir, t - 8);
    }
    const parts = this.model.children.filter((c) => c.userData.uid);
    const hits = this.ray.intersectObjects(parts, true);
    const near = hits.length && hits[0].distance < 4 ? hits[0] : null;
    let hitUid: string | null = null;
    if (near) {
      let n: THREE.Object3D | null = near.object;
      while (n && !n.userData.uid) n = n.parent;
      hitUid = n?.userData.uid ?? null;
    }
    const tree = store.state.rocket;
    const onTable = this.ray.intersectObject(this.tableTop).some((hh) => hh.distance < 4);

    if (!this.held) {
      if (it) this.say(it.label());
      else if (hitUid) this.say(`${getDef(tree.nodes[hitUid].defId).name}   [R] remove (and what hangs on it)`);
      else this.say(onTable || near ? 'Pick a part from a bin [E]' : '');
      if (hitUid && input.wasPressed('detach')) {
        for (const n of removeSubtree(tree, hitUid)) delete store.state.items[n.uid];
        this.rebuild();
      }
      return;
    }

    // ---- holding a part: preview on the model, LMB places (unlimited copies), R puts it back
    const def = this.held;
    if (input.wasPressed('detach')) {
      this.hold(null);
      return;
    }
    let ok = false;
    let place: (() => void) | null = null;
    let count = 0;
    let reason = '';
    if (isEmpty(tree)) {
      if (onTable) {
        const g = this.ghost(0);
        RocketView.applyPlacement(g, { x: 0, y: def.height / 2, z: 0, rotY: 0, flipped: false });
        ok = true;
        count = 1;
        place = () => setRoot(tree, this.newUid(def.id), def.id);
      }
    } else {
      const res = findSnap({
        tree, layout: this.layout, getDef, held: def,
        origin: o.toArray() as Vec3, dir: dir.toArray() as Vec3,
        hit: hitUid && near ? { uid: hitUid, point: near.point.clone().applyMatrix4(inv).toArray() as Vec3 } : null,
        symmetry: this.symmetry, scrollAngle: this.scroll, prev: this.snapMem,
      });
      if (res && (onTable || near || hits.length)) {
        this.snapMem = { key: res.key, baseAngle: res.baseAngle, height: res.height };
        ok = res.ok;
        reason = res.reason ?? '';
        if (res.ok) {
          res.targets.forEach((t, i) => RocketView.applyPlacement(this.ghost(i), t.placement));
          count = res.targets.length;
          const sym = res.targets.length > 1 ? `s${store.state.nextUid}` : undefined;
          place = () => {
            for (const t of res.targets) attachPart(tree, t.parentUid, this.newUid(def.id), def.id, t.attach, t.flipped, sym);
          };
        } else if (res.preview) {
          RocketView.applyPlacement(this.ghost(0), res.preview);
          count = 1;
        }
      }
    }
    this.ghosts.forEach((g, i) => {
      g.visible = i < count;
      setGhostOk(g, ok);
    });
    const symTxt = def.category === 'tank' || def.category === 'engine' || def.category === 'control' || def.category === 'structure' ? `   [Q] symmetry x${this.symmetry}   wheel: rotate` : '';
    this.say(`${def.name}: ${ok ? '[LMB] place' : reason || 'aim at the model on the table'}${symTxt}   [R] put back`);
    if (ok && place && input.wasPressed('primary')) {
      place();
      this.snapMem = null;
      this.rebuild();
      bus.emit('toast', { text: `${def.name} added`, kind: 'good' });
    }
  }

  // ------------------------------------------------------------------ WalkWorld
  groundAt(): number {
    return 0;
  }

  constrain(p: { x: number; z: number }): void {
    const r = CONFIG.player.radius;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.colliders) resolveBox(p, r, c);
      resolveCircle(p, r, { x: TABLE.x, z: TABLE.z, r: TABLE.r + 0.1 });
    }
    p.x = Math.max(ROOM.x0 + r, Math.min(ROOM.x1 - r, p.x));
    p.z = Math.max(ROOM.z0 + 0.15 + r, Math.min(ROOM.z1 - r, p.z));
  }

  rideDy(): number {
    return 0;
  }

  onPlatform(): boolean {
    return false;
  }

  surfaceAt(): Surface {
    return 'concrete';
  }
}

// ---------------------------------------------------------------- helpers
function box(x: number, z: number, w: number, d: number): BoxCollider {
  return { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 };
}

