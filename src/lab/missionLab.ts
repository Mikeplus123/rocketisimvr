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
import { makeHoloMaterial } from '../parts/hologram';
import type { Category, PartDef } from '../parts/types';
import { InteractionSystem } from '../player/interaction';
import type { WalkWorld } from '../player/controller';
import { LaunchConsole } from '../world/launchConsole';
import { WallDisplay } from '../ui/wallDisplay';
import { mergeStatic } from '../world/merge';
import { resolveBox, resolveCircle, type BoxCollider } from '../world/colliders';
import { launchCheck } from '../sim/launchCheck';
import type { RocketStats } from '../sim/stats';

/** Model scale on the table. */
export const LAB_SCALE = 1 / 20;
const ROOM = { x0: -7, x1: 7, z0: -5, z1: 6, h: 4 };
const TABLE = { x: 0, z: 0.6, r: 1.25, top: 0.95 };
/** Assembly hall behind the window (floor lower than the lab). */
const HALL = { x0: -32, x1: 32, z0: -78, z1: -5.3, floor: -3, h: 95 };
const MOUNT = { x: 0, z: -36, top: -3 + 1.6 };
export const LAB_SPAWN = { x: 0, z: 4.4, yaw: 0 };

const CATS: Array<{ cat: Category; label: string; color: string }> = [
  { cat: 'brain', label: 'COMPUTERS', color: '#4fc3f7' },
  { cat: 'top', label: 'CAPSULES / NOSES', color: '#e8ebee' },
  { cat: 'payload', label: 'PAYLOADS', color: '#c39cff' },
  { cat: 'tank', label: 'TANKS', color: '#ffb74d' },
  { cat: 'engine', label: 'ENGINES', color: '#ff7043' },
  { cat: 'structure', label: 'STRUCTURE', color: '#9ccc65' },
  { cat: 'control', label: 'CONTROL', color: '#ffd54f' },
];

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

    // ---- lights (3, fixed)
    this.scene.add(new THREE.HemisphereLight(0xdfe9f5, 0x3a3d42, 1.1));
    const key = (this.key = new THREE.DirectionalLight(0xfff2e0, 2.2));
    key.position.set(26, 110, 18);
    key.target.position.set(0, 0, -30);
    key.castShadow = true;
    key.shadow.autoUpdate = false;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -40; sc.right = 40; sc.top = 50; sc.bottom = -50; sc.near = 10; sc.far = 220;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.05;
    this.scene.add(key, key.target);
    const glow = new THREE.PointLight(0x7fdcff, 2.2, 5, 2);
    glow.position.set(TABLE.x, 2.2, TABLE.z);
    this.scene.add(glow);

    // ---- static room + hall (merged by material)
    const st = new THREE.Group();
    this.buildRoom(st);
    this.buildHall(st);
    this.tableTop = this.buildTable(st);
    this.buildBins(st);
    mergeStatic(st, new Set([this.tableTop]));
    this.scene.add(st);

    // ---- review screen (left wall) and launch console (right of the table)
    const outer = new THREE.Group();
    const inner = new THREE.Group();
    const d = CONFIG.world.wallDisplay;
    inner.position.set(0, -d.y, CONFIG.world.hangar.halfLength - 0.9);
    outer.add(inner);
    this.wall = new WallDisplay(inner as unknown as THREE.Scene);
    const s = 3.2 / (d.width + 1.8);
    outer.scale.setScalar(s);
    outer.position.set(ROOM.x0 + 0.12, 2.1, 1.2);
    outer.rotation.y = Math.PI / 2;
    this.scene.add(outer);
    this.console = new LaunchConsole(() => h.launch());
    this.console.group.position.set(4.6, 0, 3.2);
    this.console.group.rotation.y = -Math.PI / 2.4;
    this.scene.add(this.console.group);
    this.interaction.add(this.console.interactable);
    this.colliders.push(box(4.6, 3.2, 1.6, 1.6));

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

  // ------------------------------------------------------------------ build
  private buildRoom(g: THREE.Group): void {
    const R = ROOM;
    const floor = std(0x2a2f36, 0.85);
    const wall = std(0xc9ced4, 0.9);
    const trim = std(0x1b1f24, 0.6, 0.4);
    const panel = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xeef4ff, emissiveIntensity: 2.4 });
    const w = R.x1 - R.x0;
    const d = R.z1 - R.z0;
    add(g, new THREE.BoxGeometry(w, 0.2, d), floor, 0, -0.1, (R.z0 + R.z1) / 2);
    add(g, new THREE.BoxGeometry(w, 0.2, d), wall, 0, R.h + 0.1, (R.z0 + R.z1) / 2);
    add(g, new THREE.BoxGeometry(0.2, R.h, d), wall, R.x0 - 0.1, R.h / 2, (R.z0 + R.z1) / 2);
    add(g, new THREE.BoxGeometry(0.2, R.h, d), wall, R.x1 + 0.1, R.h / 2, (R.z0 + R.z1) / 2);
    add(g, new THREE.BoxGeometry(w, R.h, 0.2), wall, 0, R.h / 2, R.z1 + 0.1);
    // window wall: sill, header, posts, glass
    add(g, new THREE.BoxGeometry(w, 0.9, 0.3), trim, 0, 0.45, R.z0);
    add(g, new THREE.BoxGeometry(w, 0.35, 0.3), trim, 0, R.h - 0.175, R.z0);
    for (let x = R.x0; x <= R.x1 + 0.01; x += w / 4) add(g, new THREE.BoxGeometry(0.16, R.h, 0.3), trim, x, R.h / 2, R.z0);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, R.h - 1.25), new THREE.MeshStandardMaterial({ color: 0x9fc6e0, transparent: true, opacity: 0.08, roughness: 0.05, metalness: 0, depthWrite: false }));
    glass.position.set(0, 0.9 + (R.h - 1.25) / 2, R.z0);
    glass.renderOrder = 2;
    this.scene.add(glass);
    this.colliders.push({ minX: R.x0 - 1, maxX: R.x1 + 1, minZ: R.z0 - 1, maxZ: R.z0 + 0.15 });
    // ceiling light panels = the room's "baked" light
    for (const x of [-4.5, 0, 4.5]) for (const z of [-2, 1.5, 4.5]) add(g, new THREE.BoxGeometry(1.6, 0.04, 0.8), panel, x, R.h - 0.02, z);
    // skirting + floor ring around the table
    for (const [x, z, sx, sz] of [[0, R.z1 - 0.02, w, 0.04], [R.x0 + 0.02, (R.z0 + R.z1) / 2, 0.04, d], [R.x1 - 0.02, (R.z0 + R.z1) / 2, 0.04, d]] as const) add(g, new THREE.BoxGeometry(sx, 0.12, sz), trim, x, 0.06, z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.0, 48), new THREE.MeshBasicMaterial({ color: 0x2a8fc0 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(TABLE.x, 0.005, TABLE.z);
    g.add(ring);
  }

  private buildHall(g: THREE.Group): void {
    const H = HALL;
    const concrete = std(0x8a8f94, 0.92);
    const dark = std(0x3b4046, 0.8);
    const strip = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xfff1d6, emissiveIntensity: 3 });
    const yellow = std(0xe9b20a, 0.6);
    const w = H.x1 - H.x0;
    const d = H.z1 - H.z0;
    const cz = (H.z0 + H.z1) / 2;
    add(g, new THREE.BoxGeometry(w, 0.4, d), concrete, 0, H.floor - 0.2, cz);
    add(g, new THREE.BoxGeometry(0.6, H.h, d), dark, H.x0 - 0.3, H.floor + H.h / 2, cz);
    add(g, new THREE.BoxGeometry(0.6, H.h, d), dark, H.x1 + 0.3, H.floor + H.h / 2, cz);
    add(g, new THREE.BoxGeometry(w, H.h, 0.6), dark, 0, H.floor + H.h / 2, H.z0 - 0.3);
    add(g, new THREE.BoxGeometry(w, 0.6, d), dark, 0, H.floor + H.h + 0.3, cz);
    // lab wall face seen from the hall, below the window
    add(g, new THREE.BoxGeometry(w, -H.floor, 0.4), dark, 0, H.floor / 2, H.z1);
    // vertical light strips on the hall walls (emissive: they light nothing, they read as lit)
    for (let z = H.z0 + 8; z < H.z1 - 4; z += 12) {
      for (const sx of [H.x0 + 0.05, H.x1 - 0.05]) add(g, new THREE.BoxGeometry(0.08, H.h * 0.8, 0.5), strip, sx, H.floor + H.h * 0.45, z);
    }
    for (let x = H.x0 + 8; x < H.x1 - 4; x += 12) add(g, new THREE.BoxGeometry(0.5, H.h * 0.8, 0.08), strip, x, H.floor + H.h * 0.45, H.z0 + 0.05);
    // the mount: plinth, hazard ring, four clamps
    add(g, new THREE.CylinderGeometry(4.2, 4.6, MOUNT.top - H.floor, 24), dark, MOUNT.x, (MOUNT.top + H.floor) / 2, MOUNT.z);
    add(g, new THREE.CylinderGeometry(4.7, 4.7, 0.06, 24), yellow, MOUNT.x, H.floor + 0.03, MOUNT.z);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      add(g, new THREE.BoxGeometry(0.6, 2.4, 0.6), yellow, MOUNT.x + Math.cos(a) * 3.6, MOUNT.top + 1.2, MOUNT.z + Math.sin(a) * 3.6);
    }
    // service tower beside the mount
    for (const [x, z] of [[9, -40], [13, -40], [9, -44], [13, -44]]) add(g, new THREE.BoxGeometry(0.4, 80, 0.4), yellow, x, H.floor + 40, z);
    for (let y = 6; y < 80; y += 8) add(g, new THREE.BoxGeometry(4.6, 0.25, 4.6), dark, 11, H.floor + y, -42);
  }

  private buildTable(g: THREE.Group): THREE.Mesh {
    const metal = std(0x2c3238, 0.5, 0.6);
    add(g, new THREE.CylinderGeometry(TABLE.r * 0.7, TABLE.r * 0.85, TABLE.top - 0.06, 32), metal, TABLE.x, (TABLE.top - 0.06) / 2, TABLE.z);
    add(g, new THREE.CylinderGeometry(TABLE.r + 0.08, TABLE.r + 0.08, 0.06, 40), metal, TABLE.x, TABLE.top - 0.03, TABLE.z);
    const top = new THREE.Mesh(new THREE.CircleGeometry(TABLE.r, 48), makeHoloMaterial({ color: 0x4fc3f7, opacity: 0.5 }));
    top.rotation.x = -Math.PI / 2;
    top.position.set(TABLE.x, TABLE.top + 0.002, TABLE.z);
    this.scene.add(top);
    this.colliders.push(box(TABLE.x, TABLE.z, TABLE.r * 2 + 0.2, TABLE.r * 2 + 0.2));
    return top;
  }

  /** Part bins along the back and side walls: E opens the part list of that bin. */
  private buildBins(g: THREE.Group): void {
    const shelf = std(0x3a4148, 0.7, 0.3);
    const spots: Array<[number, number, number]> = [
      [-5, 5.55, Math.PI], [-2.5, 5.55, Math.PI], [0, 5.55, Math.PI], [2.5, 5.55, Math.PI], [5, 5.55, Math.PI],
      [ROOM.x1 - 0.45, 0, -Math.PI / 2], [ROOM.x1 - 0.45, -2.5, -Math.PI / 2],
    ];
    CATS.forEach((c, i) => {
      const [x, z, ry] = spots[i];
      const bin = new THREE.Group();
      bin.position.set(x, 0, z);
      bin.rotation.y = ry;
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.0, 0.8), shelf);
      body.position.y = 0.5;
      bin.add(body);
      const tub = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.35, 0.65), std(new THREE.Color(c.color).multiplyScalar(0.55).getHex(), 0.7));
      tub.position.y = 1.18;
      bin.add(tub);
      const label = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.32), labelMaterial(c.label, c.color));
      label.position.set(0, 0.72, 0.41);
      bin.add(label);
      // two sample models sticking out of the tub
      // one sample model sticking out of the tub (merged with the room)
      const p = PART_LIST.find((q) => q.category === c.cat);
      if (p) {
        const m = createPartModel(p.id);
        const s = 0.5 / Math.max(p.height, p.radius * 2, 0.1);
        m.scale.setScalar(s);
        m.position.set(0, 1.36 + (p.height * s) / 2, 0);
        m.traverse((o) => (o.castShadow = false));
        bin.add(m);
      }
      g.add(bin);
      bin.updateMatrixWorld(true);
      const hb = new THREE.Box3().setFromObject(body);
      this.colliders.push({ minX: hb.min.x, maxX: hb.max.x, minZ: hb.min.z, maxZ: hb.max.z });
      // invisible hit box (the visuals get merged)
      const hit = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.6, 0.9), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.set(x, 0.8, z);
      hit.rotation.y = ry;
      this.scene.add(hit);
      this.interaction.add({ targets: [hit], range: 2.6, label: () => `[E] ${c.label} - choose a part`, onInteract: () => this.openPicker(c.cat, c.label) });
    });
  }

  // ------------------------------------------------------------------ parts
  private openPicker(cat: Category, title: string): void {
    const parts = PART_LIST.filter((p) => p.category === cat);
    this.picker.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'lab-picker-title';
    head.textContent = `${title} - unlimited parts`;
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
function std(color: number, roughness: number, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function add(g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  return m;
}

function box(x: number, z: number, w: number, d: number): BoxCollider {
  return { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 };
}

function labelMaterial(text: string, color: string): THREE.MeshBasicMaterial {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 92;
  const x = c.getContext('2d')!;
  x.fillStyle = '#0d1217';
  x.fillRect(0, 0, 512, 92);
  x.fillStyle = color;
  x.fillRect(0, 0, 12, 92);
  x.font = "600 40px 'Segoe UI', sans-serif";
  x.textBaseline = 'middle';
  x.fillText(text, 34, 48);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: t });
}
