/**
 * MISSION LAB: the compact hangar where the player builds a 1:20 model rocket by hand
 * on the hologram table. The full-size rocket in the hall mirrors the tree; stats are
 * real scale. Everything is driven by input-agnostic hands (grab / release / press /
 * twist), so VR controllers and the desktop centre dot share one code path.
 *
 * EASY: release near a node = attached, fuel connects itself, a ghost of a suggested
 * rocket can be shown. HARD: twist each part to lock it (unlocked parts fall off at
 * launch) and plug a fuel hose from a tank to every liquid engine.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import { store } from '../core/store';
import { tween, ease } from '../core/tween';
import type { Surface } from '../core/storyAudio';
import { scanRing } from '../building/effects';
import { computeLayout, layoutBounds, type Layout } from '../building/layout';
import { RocketView } from '../building/rocketView';
import { cloneTree, createTree, isEmpty, removeSubtree, type RocketTree } from '../building/rocketTree';
import { deadEngine, getDef, PART_LIST } from '../parts/catalog';
import { createGhost, createPartModel, setGhostOk } from '../parts/partFactory';
import { makeHoloMaterial } from '../parts/hologram';
import type { PartDef } from '../parts/types';
import type { WalkWorld } from '../player/controller';
import { LaunchConsole } from '../world/launchConsole';
import { mergeStatic } from '../world/merge';
import { resolveBox, resolveCircle, type BoxCollider } from '../world/colliders';
import { launchCheck } from '../sim/launchCheck';
import type { RocketStats } from '../sim/stats';
import type { Hand } from '../xr/hands';
import { PhysWorld, RAPIER, FIXED_DT, type Body } from '../phys/physics';
import { ThrowTracker, driveAngular, driveLinear } from '../interact/motion';
import { AIM_CONE, AIM_KEEP, NEAR_GRAB } from '../interact/aim';
import { PokeLatch } from '../interact/controls';
import { shouldDetach } from '../building/snapRules';
import { findSnap, graft, partPose, qY, renameTree, validNodes, type Pose, type SnapGroup, type SnapResult } from '../interact/snap';
import { inputLock } from '../core/inputLock';
import { LIFT_LEVER, STAND } from './labLayout';
import { Exhibits, EXHIBITS } from './exhibits';
import { progress } from '../core/progress';
import { FlightFSM } from '../flight2/fsm';
import { MISSION_TITLE, objectivesFor, type ObjectiveFlags } from '../flight2/objectives';
import { ObjectivesScreen } from '../flight2/screens';
import { REQUIRES, MISSIONS } from './missions';
import { buildRecipe as recipeTree } from './recipes';
import { buildRoom, LAB_SPAWN, MOUNT, ROOM, TABLE, type LabRoom, type Slot } from './room';
import { Panel } from './panel';
import { buildRecipe } from './recipes';
import { Shop } from './shop';
import { Boards, type Paper } from './boards';
import { missionOf } from './missions';
import { DEBRIEF, DEBRIEF_BUTTONS, DebriefBoard, FlightReplay } from './debrief';
import type { FlightReport } from '../sim/flight/failure';

/** Model scale on the table. */
export const LAB_SCALE = 1 / 20;
export { LAB_SPAWN };
const S = LAB_SCALE;
const CAT_ORDER = ['engine', 'tank', 'structure', 'control', 'brain', 'top', 'payload'];
const LOCK_ANGLE = (Math.PI * 2) / 3;
/** Largest side of a shelf preview / of any part while it is carried (m). */
const PREVIEW_SIZE = 0.3;
/** A held part within this distance (m) of a valid node shows the ghost and is pulled in. */
/** Lift lever post next to the table: handle travel y0..y1. */
const LEVER = LIFT_LEVER;
const LIFT_MAX = 0.45;
const UP = new THREE.Vector3(0, 1, 0);
/** Snap-group id of the rocket on the stand (or of the empty assembly mount). */
const ROCKET = '@rocket';
/** Most free nodes pulsing at once while a part is held. */
const MAX_DOTS = 64;

const boxCache = new Map<string, THREE.Box3>();
/** Real bounding box of a part model (unscaled, part-local). */
function partBox(defId: string): THREE.Box3 {
  let b = boxCache.get(defId);
  if (!b) boxCache.set(defId, (b = new THREE.Box3().setFromObject(createPartModel(defId))));
  return b;
}

function maxSide(defId: string): number {
  const s = partBox(defId).getSize(new THREE.Vector3());
  return Math.max(s.x, s.y, s.z, 0.05);
}

export interface LabHooks {
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  environment: THREE.Texture | null;
  launch(): void;
  /** The rocket changed: recompute stats (returns them). */
  changed(): RocketStats;
  /** Desktop centre-dot label. */
  prompt(text: string): void;
  /** Step inside the crew modules (preview). */
  inside(): void;
  /** Debrief board: fly again (straight to the countdown). */
  retry(): void;
  /** Put the player somewhere in the lab (debrief buttons). */
  moveTo(x: number, z: number, yaw: number): void;
}

/** A loose group of joined parts (often just one): one Rapier body with a collider per part. */
interface Loose {
  /** Group id = uid of its root part. */
  uid: string;
  /** The parts of the group; the root part's centre is the group origin. */
  tree: RocketTree;
  layout: Layout;
  /** Root part (labels, refund pad). */
  def: PartDef;
  /** World pose of the group origin, scale S; the part models are its children. */
  obj: THREE.Group;
  vy: number;
  rest: boolean;
  body: Body | null;
  /** Speed last frame (impact sounds). */
  speed: number;
}

interface Held {
  loose: Loose;
  offP: THREE.Vector3;
  offQ: THREE.Quaternion;
  ghosts: THREE.Group[];
  /** Where it would go if let go now (null = it just drops). */
  res: SnapResult | null;
  key: string;
  place: (() => void) | null;
  /** Seconds to the next proximity haptic pulse. */
  hap: number;
  /** Pose the body is driven toward (world). */
  target: THREE.Vector3;
  targetQ: THREE.Quaternion;
  track: ThrowTracker;
  /** Extra yaw from wheel / Q / E. */
  turn: number;
  /** Second hand on a large part. */
  second: { hand: Hand; a0: THREE.Vector3; b0: THREE.Vector3; p0: THREE.Vector3; q0: THREE.Quaternion } | null;
}

/** Something a hand can press (pedestal button, lever, console...). */
export interface Pressable {
  pos: THREE.Vector3;
  r: number;
  label(): string;
  press(hand: Hand): void;
}

type Hover =
  | { kind: 'press'; t: number; p: Pressable }
  | { kind: 'wrist'; t: number; id: string | null }
  | { kind: 'board'; t: number; id: string | null }
  | { kind: 'paper'; t: number; paper: Paper }
  | { kind: 'loose'; t: number; l: Loose }
  | { kind: 'port'; t: number; uid: string; engine: boolean }
  | { kind: 'part'; t: number; uid: string; point: THREE.Vector3 };

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class MissionLab implements WalkWorld {
  readonly scene = new THREE.Scene();
  readonly room: LabRoom;
  /** Pedestal of every catalog part (shop). */
  readonly pedestals: Array<{ def: PartDef; slot: Slot; button: THREE.Vector3 }> = [];
  readonly presses: Pressable[] = [];
  /** Extra boards that take presses (checklist, guides...): ray-tested like the wrist menu. */
  symmetry = 1;
  promptText = '';
  stats: RocketStats | null = null;
  private model = new THREE.Group();
  /** Turntable angle (rad) and model lift (m), both set by hand. */
  spin = 0;
  lift = 0;
  /** Snaps so far (tests). */
  snaps = 0;
  /** Proximity haptic pulses sent by the snap magnet and the last strength (tests). */
  hapPulses = 0;
  hapLast = 0;
  private rim = new THREE.Group();
  private leverHandle: THREE.Mesh;
  private turning = new Map<Hand, { a: number; acc: number; touch: boolean }>();
  private lifting = new Map<Hand, { touch: boolean; last: number }>();
  private burst: THREE.Points;
  /** Free nodes the held part fits: they pulse while it is carried. */
  private dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0x6dffa0, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }), MAX_DOTS);
  private dotN = 0;
  /** Desktop X pressed since the last frame (cycles the symmetry). */
  private symKey = false;
  private burstVel = new Float32Array(64 * 3);
  private burstT = 9;
  private pulseT = 0;
  private minY = 0;
  private modelH = 0;
  private sugY = TABLE.top;
  /** Flight debrief board, hologram replay over the table, red glow on the responsible part. */
  readonly debrief = new DebriefBoard();
  readonly replay = new FlightReplay();
  private redMark = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xff2414, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }));
  redUid: string | null = null;
  private clock = 0;
  private modelParts = new THREE.Group();
  private full = new THREE.Group();
  private mergedGeos: THREE.BufferGeometry[] = [];
  private layout: Layout = {};
  private colliders: BoxCollider[];
  private loose = new Map<string, Loose>();
  /** Rapier world of the lab: loose parts are dynamic bodies, room / table / shelves fixed, the rocket kinematic. */
  private phys = new PhysWorld();
  private assembly: Body | null = null;
  private pulling = new Map<Hand, { uid: string; start: THREE.Vector3 }>();
  private pokes = new PokeLatch();
  /** NASA model pedestals with info cards. */
  readonly exhibits = new Exhibits();
  /** Mission board: the objectives of the chosen mission, ticked from the flight state machine. */
  private objBoard = new ObjectivesScreen();
  /** Guided build: hologram arrows over the next part and over the node it goes on. */
  private guide = new THREE.InstancedMesh(new THREE.ConeGeometry(0.04, 0.1, 12).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0x7fe9ff, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }), 2);
  private guidePart: THREE.Vector3 | null = null;
  private guideNode = new THREE.Vector3();
  private aimKey = new Map<Hand, string>();
  private aimMark = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1, 1)), new THREE.LineBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.7, depthWrite: false }));
  private held = new Map<Hand, Held>();
  private hose = new Map<Hand, string>();
  private lockAcc = new Map<string, number>();
  private prevQ = new Map<Hand, THREE.Quaternion>();
  private flash = new Map<Hand, { text: string; t: number }>();
  private undoStack: string[] = [];
  private console: LaunchConsole;
  private wrist: Panel;
  private wristOpen = false;
  private suggestion = new THREE.Group();
  private rings: THREE.InstancedMesh;
  private ports: THREE.InstancedMesh;
  private portList: Array<{ uid: string; engine: boolean; pos: THREE.Vector3 }> = [];
  private hoseLines: THREE.LineSegments;
  private buttons: THREE.InstancedMesh;
  private buttonFlash = new Map<number, number>();
  readonly shop: Shop;
  readonly boards: Boards;
  private paperHeld = new Map<Hand, Paper>();
  /** Called after every rebuild (boards refresh). */
  onRebuild: (stats: RocketStats) => void = () => {};
  /** Shop rules (phase 4): may the player take this part? Returns the price paid or null. */
  pay: (def: PartDef) => number | null = () => 0;

  constructor(private h: LabHooks) {
    this.scene.name = 'mission-lab';
    this.scene.background = new THREE.Color(0xcfd8e2);
    this.scene.environment = h.environment;
    this.scene.environmentIntensity = 0.5;
    const room = (this.room = buildRoom(this.scene));
    this.colliders = room.colliders;

    this.console = new LaunchConsole(() => h.launch());
    this.console.group.position.set(room.console.x, 0, room.console.z);
    this.scene.add(this.console.group);
    this.colliders.push({ minX: room.console.x - 0.8, maxX: room.console.x + 0.8, minZ: room.console.z - 0.6, maxZ: room.console.z + 0.6 });
    this.presses.push({
      pos: new THREE.Vector3(room.console.x, 1.14, room.console.z + 0.13),
      r: 0.2,
      label: () => this.console.interactable.label().replace('[E]', 'press:'),
      press: () => h.launch(),
    });

    // sign next to the console: step inside the crew modules
    const sign = new Panel(0.56, 0.3, 560, 300);
    sign.redraw((c) => {
      c.fillStyle = '#0c1620';
      c.fillRect(0, 0, 560, 300);
      c.strokeStyle = '#7fdcff';
      c.lineWidth = 8;
      c.strokeRect(8, 8, 544, 284);
      c.fillStyle = '#7fdcff';
      c.textAlign = 'center';
      c.font = "700 52px 'Segoe UI', sans-serif";
      c.fillText('LOOK INSIDE', 280, 120);
      c.fillStyle = '#dff4ff';
      c.font = "500 34px 'Segoe UI', sans-serif";
      c.fillText('your crew modules', 280, 180);
      c.fillStyle = '#ffb347';
      c.fillText('press here', 280, 244);
    });
    sign.mesh.position.set(room.console.x + 1.3, 1.3, room.console.z + 0.2);
    sign.mesh.rotation.y = -0.35;
    this.scene.add(sign.mesh);
    this.presses.push({ pos: sign.mesh.position, r: 0.26, label: () => 'Look inside your crew modules - press', press: () => h.inside() });

    this.model.name = 'lab-model';
    this.model.scale.setScalar(S);
    this.model.add(this.modelParts);
    this.full.name = 'lab-full';
    this.scene.add(this.model, this.full, this.suggestion);

    // unlocked-part markers, hose ports and hoses (HARD) live in model space
    this.rings = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.06, 6, 24).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffb020 }), 64);
    this.ports = new THREE.InstancedMesh(new THREE.SphereGeometry(0.32, 10, 8), new THREE.MeshBasicMaterial(), 48);
    this.ports.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(48 * 3), 3);
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(20 * 12 * 2 * 3), 3));
    this.hoseLines = new THREE.LineSegments(hg, new THREE.LineBasicMaterial({ color: 0xff7a1a }));
    for (const o of [this.rings, this.ports, this.hoseLines]) {
      o.frustumCulled = false;
      this.model.add(o);
    }
    this.rings.count = this.ports.count = 0;

    // turntable rim: grab it and walk your hand round the table to turn the model
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xa9b6c2, metalness: 0.6, roughness: 0.35 });
    this.rim.add(new THREE.Mesh(new THREE.TorusGeometry(STAND.r, 0.024, 8, 48).rotateX(Math.PI / 2), rimMat));
    const knobs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.024, 0.05, 10), new THREE.MeshStandardMaterial({ color: 0xffa726, roughness: 0.5 }), 12);
    for (let i = 0; i < 12; i++) knobs.setMatrixAt(i, new THREE.Matrix4().makeTranslation(Math.sin((i * Math.PI) / 6) * (STAND.r), 0.02, Math.cos((i * Math.PI) / 6) * (STAND.r)));
    this.rim.add(knobs);
    this.rim.position.set(STAND.x, STAND.top + 0.012, STAND.z);
    // lift lever: raises / lowers the model so every node comes to hand height
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, LEVER.y1 + 0.08, 0.07), new THREE.MeshStandardMaterial({ color: 0x33414f, metalness: 0.5, roughness: 0.5 }));
    post.position.set(LEVER.x, (LEVER.y1 + 0.08) / 2, LEVER.z);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.014, LEVER.y1 - LEVER.y0 + 0.06, 0.075), new THREE.MeshBasicMaterial({ color: 0x35d0ff, toneMapped: false }));
    slot.position.set(-0.03, (LEVER.y0 + LEVER.y1) / 2 - post.position.y, 0);
    post.add(slot);
    this.leverHandle = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.4 }));
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 8).rotateZ(Math.PI / 2), rimMat);
    stem.position.x = 0.05;
    this.leverHandle.add(stem);
    this.leverHandle.position.set(LEVER.x - 0.1, LEVER.y0, LEVER.z);
    this.scene.add(this.rim, post, this.leverHandle);
    this.colliders.push({ minX: LEVER.x - 0.05, maxX: LEVER.x + 0.05, minZ: LEVER.z - 0.05, maxZ: LEVER.z + 0.05 });
    this.buildPhysics();
    this.scene.add(this.exhibits.group);
    const ma = this.room.missions;
    const ob = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.435), new THREE.MeshBasicMaterial({ map: this.objBoard.tex, toneMapped: false }));
    ob.position.set(ma.x, ma.y + 0.95, ma.z);
    ob.rotation.y = ma.ry;
    this.guide.visible = false;
    this.guide.frustumCulled = false;
    this.scene.add(ob, this.guide);
    for (const e of EXHIBITS) this.colliders.push({ minX: e.x - 0.25, maxX: e.x + 0.25, minZ: e.z - 0.25, maxZ: e.z + 0.25 });
    this.aimMark.visible = false;
    this.scene.add(this.aimMark);
    // flight debrief: board with three buttons, replay over the table, red glow on the model
    this.scene.add(this.debrief.group, this.replay.group);
    this.redMark.visible = false;
    this.redMark.renderOrder = 6;
    this.model.add(this.redMark);
    this.colliders.push({ minX: DEBRIEF.x - 0.75, maxX: DEBRIEF.x + 0.75, minZ: DEBRIEF.z - 0.5, maxZ: DEBRIEF.z + 0.5 });
    const m = room.missions;
    const how: Record<string, string> = { retry: 'RETRY FLIGHT - press: fly this rocket again', fix: 'FIX IN LAB - press: go to the build table', mission: 'CHOOSE MISSION - press: go to the mission cards' };
    for (const id of DEBRIEF_BUTTONS) {
      this.presses.push({
        pos: this.debrief.buttons[id],
        r: 0.1,
        label: () => how[id],
        press: (hand) => {
          audio.click();
          hand.thump();
          this.debrief.press(id);
          if (id === 'retry') h.retry();
          else if (id === 'fix') h.moveTo(TABLE.x, TABLE.z + 1.4, 0);
          else h.moveTo(m.x + Math.sin(m.ry) * 0.95, m.z + Math.cos(m.ry) * 0.95, m.ry);
        },
      });
    }
    // hologram particle burst for a snap (one draw call, reused)
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    this.burst = new THREE.Points(bg, new THREE.PointsMaterial({ color: 0x9fecff, size: 0.014, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.burst.frustumCulled = false;
    this.burst.visible = false;
    this.scene.add(this.burst);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 7;
    this.scene.add(this.dots);
    // desktop: X cycles the symmetry 1x..4x
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.code === 'KeyX' && !e.repeat) this.symKey = true;
      });
    }

    // wrist menu
    this.wrist = new Panel(0.3, 0.24, 600, 480);
    this.wrist.mesh.visible = false;
    this.wrist.mesh.renderOrder = 40;
    this.scene.add(this.wrist.mesh);

    this.buttons = this.buildPedestals();
    this.shop = new Shop(this);
    this.boards = new Boards(this.scene, room, () => this.setSuggestion());
    bus.on('credits-changed', () => this.stats && this.boards.refresh(this.stats));
  }

  // ---------------------------------------------------------------- pedestals
  /** Every catalog part gets a shelf place with a display model and a button. */
  private buildPedestals(): THREE.InstancedMesh {
    const slots = this.room.slots;
    const half = slots.length / 2;
    const order: Slot[] = [];
    for (let i = 0; i < half; i++) order.push(slots[i], slots[i + half]);
    const parts = PART_LIST.filter((p) => !p.id.includes('#')).sort((a, b) => CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category));
    // one merged group per wall, so shelves behind the player are frustum-culled; no decals (draw calls)
    const show = new Map<number, THREE.Group>();
    const buttons = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.04, 0.03, 16), new THREE.MeshBasicMaterial(), parts.length);
    buttons.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(parts.length * 3), 3);
    // a small tray in front of every preview: bought parts appear here
    const trays = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.085, 0.095, 0.012, 20), new THREE.MeshStandardMaterial({ color: 0x2a8fc0, roughness: 0.5 }), parts.length);
    const m = new THREE.Matrix4();
    parts.forEach((def, i) => {
      const slot = order[i];
      if (!slot) return;
      const fx = Math.sin(slot.ry);
      const fz = Math.cos(slot.ry);
      // preview: every model fits the pedestal (largest side 0.3 m), centred, standing on the board
      const model = createPartModel(def.id);
      const box = partBox(def.id);
      const k = PREVIEW_SIZE / maxSide(def.id);
      const c = box.getCenter(new THREE.Vector3()).multiplyScalar(k).applyAxisAngle(new THREE.Vector3(0, 1, 0), slot.ry);
      model.scale.setScalar(k);
      model.rotation.y = slot.ry;
      model.position.set(slot.x - fx * 0.13 - c.x, slot.y - box.min.y * k, slot.z - fz * 0.13 - c.z);
      for (const c of model.children.slice()) if (!c.castShadow) c.removeFromParent();
      model.traverse((o) => (o.castShadow = false));
      if (!show.has(slot.ry)) show.set(slot.ry, new THREE.Group());
      show.get(slot.ry)!.add(model);
      const button = new THREE.Vector3(slot.x + fx * 0.2 + fz * 0.27, slot.y + 0.015, slot.z + fz * 0.2 - fx * 0.27);
      trays.setMatrixAt(i, m.makeTranslation(slot.x + fx * 0.17, slot.y + 0.006, slot.z + fz * 0.17));
      buttons.setMatrixAt(i, m.makeTranslation(button.x, button.y, button.z));
      buttons.setColorAt(i, new THREE.Color(0x1fa86b));
      const idx = this.pedestals.length;
      this.pedestals.push({ def, slot, button });
      this.presses.push({ pos: button, r: 0.09, label: () => this.pedestalLabel(def), press: (hand) => this.take(idx, hand) });
    });
    for (const grp of show.values()) {
      mergeStatic(grp);
      this.scene.add(grp);
    }
    this.scene.add(buttons, trays);
    return buttons;
  }

  /** Label under the centre dot / at the hand (phase 4 adds the price). */
  pedestalLabel: (def: PartDef) => string = (def) => `${def.name} - press to take`;

  /** Pedestal button: the part materialises on the shelf in front of its display. */
  private take(index: number, hand: Hand): void {
    const { def, slot } = this.pedestals[index];
    const paid = this.pay(def);
    if (paid === null) {
      audio.error();
      this.buttonFlash.set(index, 0.6);
      this.say(hand, 'Not enough money');
      return;
    }
    this.snapshot();
    const uid = this.newItem(def, paid, false);
    const l = this.addLoose(uid, def);
    l.obj.position.set(slot.x + Math.sin(slot.ry) * 0.17, slot.y + 0.012 + (def.height * S) / 2, slot.z + Math.cos(slot.ry) * 0.17);
    this.materialize(l);
    this.persist(l);
    this.refreshGuide();
    audio.buy();
    hand.thump();
    bus.emit('credits-changed');
  }

  /** Hologram build-up: the part scans in from nothing. */
  private materialize(l: Loose): void {
    l.obj.scale.setScalar(0.001);
    scanRing(l.obj, l.def.radius, l.def.height, 0.5);
    tween(0.4, (k) => l.obj.scale.setScalar(Math.max(0.001, S * k)), { ease: ease.outCubic });
  }

  // ---------------------------------------------------------------- state
  private newItem(def: PartDef, paid: number, attached: boolean): string {
    const s = store.state;
    const uid = `i${s.nextUid++}`;
    s.items[uid] = { uid, defId: def.id, paid, everAttached: attached };
    return uid;
  }

  private get hard(): boolean {
    return store.state.difficulty === 'hard';
  }

  /** A single loose part (a group of one). */
  private addLoose(uid: string, def: PartDef): Loose {
    const tree = createTree();
    tree.rootUid = uid;
    tree.nodes[uid] = { uid, defId: def.id, parent: null, attach: null, flipped: false, children: [] };
    return this.addGroup(tree);
  }

  /** A loose group of joined parts (root part centre = group origin). */
  private addGroup(tree: RocketTree): Loose {
    const obj = new THREE.Group();
    obj.scale.setScalar(S);
    this.scene.add(obj);
    const uid = tree.rootUid!;
    const l: Loose = { uid, tree, layout: {}, def: getDef(tree.nodes[uid].defId), obj, vy: 0, rest: true, body: null, speed: 0 };
    this.fillGroup(l);
    this.loose.set(uid, l);
    return l;
  }

  /** (Re)build the part models of a loose group from its tree. */
  private fillGroup(l: Loose): void {
    l.obj.clear();
    l.layout = computeLayout(l.tree, getDef);
    for (const uid of Object.keys(l.tree.nodes)) {
      const m = createPartModel(l.tree.nodes[uid].defId);
      m.traverse((o) => (o.castShadow = false));
      RocketView.applyPlacement(m, l.layout[uid]);
      l.obj.add(m);
    }
  }

  private partCount(l: Loose): number {
    return Object.keys(l.tree.nodes).length;
  }

  /** World centre of one part of a loose group. */
  private partCentre(l: Loose, uid: string, out: THREE.Vector3): THREE.Vector3 {
    const pl = l.layout[uid];
    return out.set(pl.x * S, pl.y * S, pl.z * S).applyQuaternion(l.obj.quaternion).add(l.obj.position);
  }

  private removeLoose(l: Loose): void {
    this.dropBody(l);
    l.obj.removeFromParent();
    this.loose.delete(l.uid);
    delete store.state.loose[l.uid];
  }

  private persist(l: Loose): void {
    const p = l.obj.position;
    const q = l.obj.quaternion;
    const ls: (typeof store.state.loose)[string] = { x: p.x, z: p.z, y: p.y, rotY: 0, pad: -1, q: [q.x, q.y, q.z, q.w] };
    if (this.partCount(l) > 1) ls.parts = cloneTree(l.tree);
    store.state.loose[l.uid] = ls;
  }

  /** Undo point: the whole build state (small JSON). */
  private snapshot(): void {
    const s = store.state;
    this.undoStack.push(JSON.stringify({ rocket: s.rocket, items: s.items, loose: s.loose, credits: s.credits, nextUid: s.nextUid, hoses: s.hoses ?? {} }));
    if (this.undoStack.length > 30) this.undoStack.shift();
  }

  undo(): boolean {
    const raw = this.undoStack.pop();
    if (!raw) return false;
    Object.assign(store.state, JSON.parse(raw));
    this.load(false);
    bus.emit('credits-changed');
    return true;
  }

  /** A new state was installed: rebuild every object from it. */
  load(clearUndo = true): void {
    if (clearUndo) this.undoStack = [];
    for (const [hand, held] of this.held) {
      held.ghosts.forEach((g) => g.removeFromParent());
      hand.holding = false;
    }
    this.held.clear();
    for (const hand of this.hose.keys()) hand.holding = false;
    this.hose.clear();
    for (const [hand, pa] of this.paperHeld) {
      hand.holding = false;
      pa.obj.position.copy(pa.home);
      pa.obj.quaternion.copy(pa.homeQ);
    }
    this.paperHeld.clear();
    this.boards.choose(missionOf(store.state).id);
    for (const l of [...this.loose.values()]) {
      this.dropBody(l);
      l.obj.removeFromParent();
    }
    for (const hand of this.pulling.keys()) hand.holding = false;
    this.pulling.clear();
    this.loose.clear();
    const s = store.state;
    for (const [uid, ls] of Object.entries(s.loose)) {
      const item = s.items[uid];
      if (!item) continue;
      const parts = ls.parts && ls.parts.rootUid === uid && Object.keys(ls.parts.nodes).every((u) => s.items[u]) ? cloneTree(ls.parts) : null;
      const l = parts ? this.addGroup(parts) : this.addLoose(uid, getDef(item.defId));
      l.obj.position.set(ls.x, ls.y ?? 1, ls.z);
      if (ls.q) l.obj.quaternion.set(ls.q[0], ls.q[1], ls.q[2], ls.q[3]);
      l.rest = false;
    }
    this.setSuggestion();
    this.rebuild();
  }

  /** The suggested-rocket ghost for the chosen mission (EASY, toggle on the wrist menu). */
  setSuggestion(): void {
    const g = this.suggestion;
    for (const c of g.children.slice()) {
      (c as THREE.Mesh).geometry?.dispose();
      c.removeFromParent();
    }
    g.visible = !this.hard && store.state.ghostOn !== false;
    if (!g.visible) return;
    let tree: RocketTree;
    try {
      tree = buildRecipe(missionOf(store.state).recipe);
    } catch {
      return;
    }
    const layout = computeLayout(tree, getDef);
    const mat = makeHoloMaterial({ color: 0x9fe4ff, opacity: 0.1 });
    const tmp = new THREE.Group();
    for (const uid of Object.keys(tree.nodes)) {
      const m = createPartModel(tree.nodes[uid].defId);
      RocketView.applyPlacement(m, layout[uid]);
      m.traverse((o) => {
        const me = o as THREE.Mesh;
        if (me.isMesh) me.material = mat;
      });
      tmp.add(m);
    }
    mergeStatic(tmp);
    const minY = layoutBounds(tree, layout, getDef).minY;
    tmp.traverse((o) => ((o as THREE.Mesh).isMesh ? (o.renderOrder = 5) : 0));
    g.add(tmp);
    g.scale.setScalar(S);
    this.sugY = TABLE.top - minY * S;
    this.placeModel();
  }

  /** After a flight: the verdict on the board, the path over the table, the responsible part glowing red. */
  showDebrief(report: FlightReport | null, samples: Array<[number, number, number]> = []): void {
    this.debrief.show(report);
    if (report) this.replay.show(samples, report.failT);
    else this.replay.hide();
    this.redUid = report?.partUid ?? null;
    this.placeRed();
  }

  private placeRed(): void {
    const uid = this.redUid;
    const pl = uid ? this.layout[uid] : null;
    const node = uid ? store.state.rocket.nodes[uid] : null;
    this.redMark.visible = !!pl && !!node;
    if (!pl || !node) return;
    const def = getDef(node.defId);
    this.redMark.position.set(pl.x, pl.y, pl.z);
    this.redMark.scale.set(Math.max(0.4, def.radius) * 1.25, def.height * 1.08, Math.max(0.4, def.radius) * 1.25);
  }

  /** Lowest lift: the top of the model stays 0.3 m above the table. */
  private get liftMin(): number {
    return Math.min(0, 0.3 - this.modelH * S);
  }

  /** Lever handle height that gives this lift (tests). */
  leverY(lift: number): number {
    return LEVER.y0 + ((lift - this.liftMin) / (LIFT_MAX - this.liftMin)) * (LEVER.y1 - LEVER.y0);
  }

  /** Model, suggestion ghost, rim and lever handle from spin / lift. The table itself never moves. */
  private placeModel(): void {
    this.lift = THREE.MathUtils.clamp(this.lift, this.liftMin, LIFT_MAX);
    this.model.position.set(STAND.x, STAND.top - this.minY * S + this.lift, STAND.z);
    this.model.rotation.y = this.spin;
    this.suggestion.position.set(STAND.x, this.sugY + this.lift, STAND.z);
    this.suggestion.rotation.y = this.spin;
    this.rim.rotation.y = this.spin;
    this.leverHandle.position.y = this.leverY(this.lift);
    this.moveAssembly();
  }

  /** Rebuild the table model and the full-size rocket (both merged by material) from the tree. */
  rebuild(): void {
    const tree = store.state.rocket;
    this.layout = computeLayout(tree, getDef);
    this.syncAssembly();
    this.mergedGeos.forEach((g) => g.dispose());
    this.mergedGeos = [];
    this.modelParts.clear();
    this.full.clear();
    const tmp = new THREE.Group();
    for (const uid of Object.keys(tree.nodes)) {
      const pl = this.layout[uid];
      if (!pl) continue;
      const m = createPartModel(tree.nodes[uid].defId);
      RocketView.applyPlacement(m, pl);
      tmp.add(m);
    }
    mergeStatic(tmp);
    tmp.updateMatrixWorld(true);
    tmp.traverse((o) => {
      const me = o as THREE.Mesh;
      if (!me.isMesh) return;
      if (me.name.startsWith('merged:')) this.mergedGeos.push(me.geometry);
      for (const grp of [this.modelParts, this.full]) {
        if (grp === this.modelParts && !me.castShadow) continue; // no decals on the 1:20 model
        const c = new THREE.Mesh(me.geometry, me.material);
        c.matrixAutoUpdate = false;
        c.matrix.copy(me.matrixWorld);
        c.castShadow = grp === this.full;
        c.receiveShadow = grp === this.full;
        grp.add(c);
      }
    });
    const bounds = layoutBounds(tree, this.layout, getDef);
    const minY = isEmpty(tree) ? 0 : bounds.minY;
    this.minY = minY;
    this.modelH = isEmpty(tree) ? 0 : bounds.maxY - bounds.minY;
    this.placeModel();
    this.placeRed();
    this.full.position.set(MOUNT.x, MOUNT.top - minY, MOUNT.z);
    this.room.key.shadow.needsUpdate = true;
    this.h.renderer.shadowMap.needsUpdate = true;
    this.refreshMarks();
    const stats = (this.stats = this.h.changed());
    this.console.set(launchCheck(stats));
    if (this.wristOpen) this.drawWrist();
    this.boards.refresh(stats);
    this.onRebuild(stats);
    this.refreshGuide();
    if (!this.objShown) this.showObjectives();
  }

  /** Lock rings, hose ports and hoses (HARD). */
  private refreshMarks(): void {
    const tree = store.state.rocket;
    const s = store.state;
    const m = new THREE.Matrix4();
    let n = 0;
    this.portList = [];
    if (this.hard) {
      for (const uid of Object.keys(tree.nodes)) {
        const pl = this.layout[uid];
        const def = getDef(tree.nodes[uid].defId);
        if (s.items[uid]?.locked === false && n < 64) {
          const r = Math.max(def.radius, 0.3) + 0.25;
          this.rings.setMatrixAt(n++, m.compose(_a.set(pl.x, pl.y, pl.z), _q.identity(), _b.set(r, r, r)));
        }
        const liquid = def.engine && def.engine.fuelType !== 'solid';
        if ((def.tank || liquid) && this.portList.length < 48) {
          const off = Math.hypot(pl.x, pl.z);
          const dx = off > 0.1 ? pl.x / off : 1;
          const dz = off > 0.1 ? pl.z / off : 0;
          const r = def.radius + 0.2;
          this.portList.push({ uid, engine: !!liquid, pos: new THREE.Vector3(pl.x + dx * r, pl.y + (liquid ? def.height * 0.25 : 0), pl.z + dz * r) });
        }
      }
    }
    this.rings.count = n;
    this.rings.instanceMatrix.needsUpdate = true;
    const hoses = s.hoses ?? {};
    this.portList.forEach((p, i) => {
      this.ports.setMatrixAt(i, m.makeTranslation(p.pos.x, p.pos.y, p.pos.z));
      const ok = p.engine ? !!hoses[p.uid] : true;
      this.ports.setColorAt(i, new THREE.Color(p.engine ? (ok ? 0x4be08a : 0xff5040) : 0x4fc3f7));
    });
    this.ports.count = this.portList.length;
    this.ports.instanceMatrix.needsUpdate = true;
    if (this.ports.instanceColor) this.ports.instanceColor.needsUpdate = true;
    this.drawHoses();
  }

  private portOf(uid: string): THREE.Vector3 | null {
    return this.portList.find((p) => p.uid === uid)?.pos ?? null;
  }

  private drawHoses(): void {
    const pos = this.hoseLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    let n = 0;
    const curve = (a: THREE.Vector3, b: THREE.Vector3) => {
      if (n >= 20 * 24) return;
      const sag = Math.min(1.2, a.distanceTo(b) * 0.25);
      let px = a.x, py = a.y, pz = a.z;
      for (let i = 1; i <= 12; i++) {
        const t = i / 12;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * sag;
        const z = a.z + (b.z - a.z) * t;
        pos.setXYZ(n++, px, py, pz);
        pos.setXYZ(n++, x, y, z);
        px = x; py = y; pz = z;
      }
    };
    for (const [eng, tank] of Object.entries(store.state.hoses ?? {})) {
      const a = this.portOf(tank);
      const b = this.portOf(eng);
      if (a && b) curve(a, b);
    }
    for (const [hand, tank] of this.hose) {
      const a = this.portOf(tank);
      if (a) curve(a, this.toModel(_b.copy(hand.pos)));
    }
    pos.needsUpdate = true;
    this.hoseLines.geometry.setDrawRange(0, n);
  }

  /** The tree that actually flies: HARD drops unlocked parts and starves hose-less engines. */
  flightTree(): { tree: RocketTree; fell: number; dry: number; fellList: Array<{ uid: string; name: string }>; dryList: Array<{ uid: string; name: string }> } {
    const s = store.state;
    const tree = cloneTree(s.rocket);
    let fell = 0;
    let dry = 0;
    const fellList: Array<{ uid: string; name: string }> = [];
    const dryList: Array<{ uid: string; name: string }> = [];
    if (this.hard) {
      for (const uid of Object.keys(s.rocket.nodes)) {
        if (uid !== tree.rootUid && tree.nodes[uid] && s.items[uid]?.locked === false) {
          fellList.push({ uid, name: getDef(tree.nodes[uid].defId).name });
          fell += removeSubtree(tree, uid).length;
        }
      }
      for (const n of Object.values(tree.nodes)) {
        const e = getDef(n.defId).engine;
        const tank = s.hoses?.[n.uid];
        if (e && e.fuelType !== 'solid' && (!tank || !tree.nodes[tank])) {
          dryList.push({ uid: n.uid, name: getDef(n.defId).name });
          n.defId = deadEngine(n.defId);
          dry++;
        }
      }
    }
    return { tree, fell, dry, fellList, dryList };
  }

  /** HARD problems for the checklist: [unlocked parts, liquid engines without a hose]. */
  hardIssues(): { unlocked: number; noHose: number } {
    const s = store.state;
    if (!this.hard) return { unlocked: 0, noHose: 0 };
    let unlocked = 0;
    let noHose = 0;
    for (const n of Object.values(s.rocket.nodes)) {
      if (s.items[n.uid]?.locked === false) unlocked++;
      const e = getDef(n.defId).engine;
      if (e && e.fuelType !== 'solid' && !s.hoses?.[n.uid]) noHose++;
    }
    return { unlocked, noHose };
  }

  // ---------------------------------------------------------------- geometry helpers
  private toModel(v: THREE.Vector3): THREE.Vector3 {
    return v.sub(this.model.position).applyAxisAngle(UP, -this.spin).multiplyScalar(1 / S);
  }

  private toWorld(v: THREE.Vector3): THREE.Vector3 {
    return v.multiplyScalar(S).applyAxisAngle(UP, this.spin).add(this.model.position);
  }

  /** Ray (model space) against the attached parts (as cylinders). */
  private rayParts(o: THREE.Vector3, d: THREE.Vector3): { uid: string; point: THREE.Vector3; t: number } | null {
    const tree = store.state.rocket;
    let best: { uid: string; t: number } | null = null;
    for (const uid of Object.keys(tree.nodes)) {
      const pl = this.layout[uid];
      if (!pl) continue;
      const def = getDef(tree.nodes[uid].defId);
      const r = Math.max(def.radius, 0.3);
      const y0 = pl.y - def.height / 2;
      const y1 = pl.y + def.height / 2;
      const ox = o.x - pl.x;
      const oz = o.z - pl.z;
      const a = d.x * d.x + d.z * d.z;
      let t = Infinity;
      if (a > 1e-9) {
        const b = 2 * (ox * d.x + oz * d.z);
        const disc = b * b - 4 * a * (ox * ox + oz * oz - r * r);
        if (disc >= 0) {
          const ts = (-b - Math.sqrt(disc)) / (2 * a);
          const y = o.y + d.y * ts;
          if (ts > 0 && y >= y0 && y <= y1) t = ts;
        }
      }
      if (Math.abs(d.y) > 1e-6) {
        for (const yc of [y0, y1]) {
          const tc = (yc - o.y) / d.y;
          const x = ox + d.x * tc;
          const z = oz + d.z * tc;
          if (tc > 0 && tc < t && x * x + z * z <= r * r) t = tc;
        }
      }
      if (t < (best?.t ?? Infinity)) best = { uid, t };
    }
    return best ? { uid: best.uid, t: best.t, point: o.clone().addScaledVector(d, best.t) } : null;
  }

  /** Closest attached part to a point (model space). */
  private nearPart(p: THREE.Vector3): { uid: string; point: THREE.Vector3; dist: number } | null {
    const tree = store.state.rocket;
    let best: { uid: string; point: THREE.Vector3; dist: number } | null = null;
    for (const uid of Object.keys(tree.nodes)) {
      const pl = this.layout[uid];
      if (!pl) continue;
      const def = getDef(tree.nodes[uid].defId);
      const r = Math.max(def.radius, 0.3);
      const dx = p.x - pl.x;
      const dz = p.z - pl.z;
      const rad = Math.hypot(dx, dz);
      const k = rad > r ? r / rad : 1;
      const point = new THREE.Vector3(pl.x + dx * k, THREE.MathUtils.clamp(p.y, pl.y - def.height / 2, pl.y + def.height / 2), pl.z + dz * k);
      const dist = point.distanceTo(p);
      if (!best || dist < best.dist) best = { uid, point, dist };
    }
    return best;
  }

  private raySphere(hand: Hand, c: THREE.Vector3, r: number, reach: number, key?: string): number {
    // VR: touching counts (grabbables: 10 cm near-grab sphere, the nearest wins)
    if (hand.xr) {
      const d = hand.pos.distanceTo(c) - r;
      if (key ? d < NEAR_GRAB : d < 0.04) return key ? 1e-3 * Math.max(0, d + r) : 0;
    }
    _a.copy(c).sub(hand.origin);
    const t = _a.dot(hand.dir);
    if (t < 0 || t > reach) return Infinity;
    // cone cast: 3 deg tolerance, the current target is kept until 5 deg off
    const tol = hand.xr ? t * Math.tan(key && key === this.aimKey.get(hand) ? AIM_KEEP : AIM_CONE) : 0;
    return _a.addScaledVector(hand.dir, -t).length() < r + tol ? t : Infinity;
  }

  /** What an empty hand points at / touches. */
  private hover(hand: Hand): Hover | null {
    const reach = hand.xr ? 5 : 3.4;
    let best: Hover | null = null;
    const take = (h: Hover) => {
      if (h.t < (best?.t ?? Infinity)) best = h;
    };
    if (this.wristOpen && (!hand.xr || hand.id === 'right')) {
      const w = this.wrist.hit(hand.origin, hand.dir, reach);
      if (w) return { kind: 'wrist', t: w.t, id: w.id };
    }
    const mb = this.boards.missions.hit(hand.origin, hand.dir, reach);
    if (mb) take({ kind: 'board', t: mb.t, id: mb.id });
    for (const pa of this.boards.papers) {
      if ([...this.paperHeld.values()].includes(pa)) continue;
      const t = this.raySphere(hand, pa.obj.position, 0.14, reach);
      if (t < Infinity) take({ kind: 'paper', t, paper: pa });
    }
    for (let i = 0; i < this.presses.length; i++) {
      const p = this.presses[i];
      const t = this.raySphere(hand, p.pos, p.r, reach, hand.xr ? undefined : 'p' + i);
      if (t < Infinity) take({ kind: 'press', t, p });
    }
    // any part of a loose group grabs the whole group
    const c = new THREE.Vector3();
    for (const l of this.loose.values()) {
      for (const uid of Object.keys(l.tree.nodes)) {
        const def = getDef(l.tree.nodes[uid].defId);
        const r = Math.max(0.05, Math.max(def.height, def.radius * 2) * S * 0.55);
        const t = this.raySphere(hand, this.partCentre(l, uid, c), r, reach, l.uid);
        if (t < Infinity) take({ kind: 'loose', t, l });
      }
    }
    for (const p of this.portList) {
      const t = this.raySphere(hand, this.toWorld(_b.copy(p.pos)), 0.03, reach);
      if (t < Infinity) take({ kind: 'port', t: t - 0.02, uid: p.uid, engine: p.engine });
    }
    if (!isEmpty(store.state.rocket)) {
      if (hand.xr) {
        const near = this.nearPart(this.toModel(_a.copy(hand.pos)));
        if (near && near.dist < 1.4) take({ kind: 'part', t: 0.001, uid: near.uid, point: near.point });
      }
      const o = this.toModel(hand.origin.clone());
      const hit = this.rayParts(o, hand.dir.clone().applyAxisAngle(UP, -this.spin));
      if (hit && hit.t * S < reach) take({ kind: 'part', t: hit.t * S, uid: hit.uid, point: hit.point });
    }
    return best;
  }

  // ---------------------------------------------------------------- frame
  /** One frame. `active` = playing with live input. */
  update(dt: number, active: boolean, hands: Hand[]): void {
    this.physics(dt);
    this.shop.update(dt);
    this.clock += dt;
    this.debrief.update(dt, this.clock);
    this.replay.update(dt);
    if (this.redMark.visible) (this.redMark.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.3 * Math.sin(this.clock * 6);
    if (this.burstT < 0.55) {
      this.burstT += dt;
      const pos = this.burst.geometry.getAttribute('position') as THREE.BufferAttribute;
      const a = pos.array as Float32Array;
      for (let i = 0; i < a.length; i++) a[i] += this.burstVel[i] * dt;
      pos.needsUpdate = true;
      (this.burst.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - this.burstT / 0.55);
      this.burst.visible = this.burstT < 0.55;
    }
    if (this.pulseT > 0) {
      this.pulseT = Math.max(0, this.pulseT - dt);
      this.model.scale.setScalar(S * (1 + 0.06 * Math.sin((Math.PI * this.pulseT) / 0.25)));
    }
    for (const [i, t] of this.buttonFlash) {
      const left = t - dt;
      this.buttons.setColorAt(i, new THREE.Color(left > 0 && Math.sin(left * 40) > 0 ? 0xff3020 : 0x1fa86b));
      if (left <= 0) this.buttonFlash.delete(i);
      else this.buttonFlash.set(i, left);
      this.buttons.instanceColor!.needsUpdate = true;
    }
    this.aimMark.visible = false;
    this.exhibits.update(dt, hands, this.h.camera, active);
    if (this.guide.visible) {
      const bob = 0.03 * Math.sin(this.clock * 4);
      const p = this.guidePart;
      this.guide.setMatrixAt(0, new THREE.Matrix4().makeTranslation(p ? p.x : 0, p ? p.y + 0.22 + bob : -5, p ? p.z : 0));
      this.guide.setMatrixAt(1, new THREE.Matrix4().makeTranslation(this.guideNode.x, this.guideNode.y + this.lift + bob, this.guideNode.z));
      this.guide.instanceMatrix.needsUpdate = true;
    }
    this.dotN = 0;
    if (!active || inputLock.locked) {
      this.symKey = false;
      this.dots.count = 0;
      for (const held of this.held.values()) held.ghosts.forEach((g) => (g.visible = false));
      if (inputLock.locked) {
        for (const hand of hands) {
          hand.label = '';
          hand.laser = 0;
        }
        this.h.prompt('');
      }
      return;
    }
    for (const hand of hands) {
      if (!hand.connected) continue;
      hand.laser = 0;
      hand.captureStick = false;
      let label = '';
      if (hand.menuDown && (!hand.xr || hand.id === 'left')) this.toggleWrist(hand);
      if (this.symKey && !hand.xr) {
        this.symmetry = (this.symmetry % 4) + 1;
        audio.click();
        hand.tick();
        this.flash.set(hand, { text: `Symmetry ${this.symmetry}x (copies around the rocket)`, t: 1.2 });
        if (this.wristOpen) this.drawWrist();
      }
      const held = this.held.get(hand);
      // controller tip pokes buttons (buy, launch, undo...)
      if (hand.xr && !hand.holding) {
        for (let i = 0; i < this.presses.length; i++) {
          const pr = this.presses[i];
          if (this.pokes.test(hand.id + i, hand.origin.distanceTo(pr.pos), Math.max(0.02, pr.r * 0.6))) pr.press(hand);
        }
      }
      const pull = this.pulling.get(hand);
      if (pull) label = this.updatePull(hand, pull);
      else if ([...this.held.values()].some((h) => h.second?.hand === hand)) label = '';
      else if (this.turning.has(hand)) label = this.updateTurn(hand);
      else if (this.lifting.has(hand)) label = this.updateLift(hand);
      else if (held) label = this.updateHeld(dt, hand, held);
      else if (this.hose.has(hand)) label = this.updateHose(hand);
      else if (this.paperHeld.has(hand)) label = this.updatePaper(hand);
      else label = this.updateEmpty(hand);
      const f = this.flash.get(hand);
      if (f) {
        f.t -= dt;
        label = f.text;
        if (f.t <= 0) this.flash.delete(hand);
      }
      hand.label = label;
      if (!hand.xr) {
        this.promptText = label;
        this.h.prompt(label);
      }
      const pq = this.prevQ.get(hand) ?? new THREE.Quaternion();
      this.prevQ.set(hand, pq.copy(hand.quat));
    }
    this.symKey = false;
    this.dots.count = this.dotN;
    this.dots.instanceMatrix.needsUpdate = true;
    if (this.hose.size) this.drawHoses();
    this.placeWrist(hands);
  }

  private say(hand: Hand, text: string): void {
    this.flash.set(hand, { text, t: 2.2 });
    bus.emit('toast', { text, kind: 'bad' });
  }

  /** Wrist roll this frame about the pointing axis (VR), rad. */
  private roll(hand: Hand): number {
    const pq = this.prevQ.get(hand);
    if (!pq || !hand.xr) return 0;
    _q.copy(pq).invert().premultiply(hand.quat);
    return 2 * Math.atan2(_a.set(_q.x, _q.y, _q.z).dot(hand.dir), _q.w);
  }

  /** Angle of the hand round the table (touching the rim) or of the point its ray hits on the table plane. */
  private rimAngle(hand: Hand, touch: boolean): { a: number; rad: number; t: number } | null {
    if (touch) return { a: Math.atan2(hand.pos.x - STAND.x, hand.pos.z - STAND.z), rad: Math.hypot(hand.pos.x - STAND.x, hand.pos.z - STAND.z), t: 0 };
    if (Math.abs(hand.dir.y) < 1e-4) return null;
    const t = (STAND.top - hand.origin.y) / hand.dir.y;
    if (t <= 0) return null;
    const x = hand.origin.x + hand.dir.x * t - STAND.x;
    const z = hand.origin.z + hand.dir.z * t - STAND.z;
    return { a: Math.atan2(x, z), rad: Math.hypot(x, z), t };
  }

  /** Turntable rim or lift lever under an empty hand. */
  private tableCtl(hand: Hand, reach: number): { kind: 'rim' | 'lever'; t: number; touch: boolean } | null {
    const R = STAND.r;
    const lt = this.raySphere(hand, this.leverHandle.position, 0.07, reach);
    if (lt < Infinity) return { kind: 'lever', t: lt, touch: lt === 0 };
    if (hand.xr) {
      const ra = this.rimAngle(hand, true)!;
      if (Math.abs(ra.rad - R) < 0.07 && Math.abs(hand.pos.y - STAND.top) < 0.09) return { kind: 'rim', t: 0, touch: true };
    }
    const ra = this.rimAngle(hand, false);
    if (ra && ra.t < reach && ra.rad > R - 0.07 && ra.rad < R + 0.07) return { kind: 'rim', t: ra.t, touch: false };
    return null;
  }

  private updateTurn(hand: Hand): string {
    const st = this.turning.get(hand)!;
    if (hand.grabUp) {
      this.turning.delete(hand);
      hand.holding = false;
      audio.release(0.1);
      return '';
    }
    const ra = this.rimAngle(hand, st.touch);
    if (ra && ra.rad > 0.08) {
      let d = ra.a - st.a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      st.a = ra.a;
      this.spin += d;
      st.acc += Math.abs(d);
      if (st.acc > Math.PI / 12) {
        st.acc = 0;
        hand.tick();
        audio.tick(0.8);
      }
      this.placeModel();
    }
    if (hand.xr) hand.laser = st.touch ? 0 : ra?.t ?? 0;
    return `Turntable - move round the table to turn the rocket${hand.xr ? '' : '   release: let go'}`;
  }

  private updateLift(hand: Hand): string {
    const st = this.lifting.get(hand)!;
    if (hand.grabUp) {
      this.lifting.delete(hand);
      hand.holding = false;
      audio.release(0.1);
      return '';
    }
    let y = hand.pos.y;
    if (!st.touch) {
      const hd = Math.hypot(LEVER.x - 0.1 - hand.origin.x, LEVER.z - hand.origin.z);
      y = hand.origin.y + (hand.dir.y / Math.max(0.05, Math.hypot(hand.dir.x, hand.dir.z))) * hd;
    }
    const k = THREE.MathUtils.clamp((y - LEVER.y0) / (LEVER.y1 - LEVER.y0), 0, 1);
    this.lift = this.liftMin + k * (LIFT_MAX - this.liftMin);
    if (Math.abs(y - st.last) > 0.025) {
      st.last = y;
      hand.tick();
      audio.tick(0.7);
    }
    this.placeModel();
    return `Lift lever - up / down moves the rocket${hand.xr ? '' : '   release: let go'}`;
  }

  private updateEmpty(hand: Hand): string {
    const hv = this.hover(hand);
    // target change: tiny haptic tick; outline on what the hand would grab / press
    const aim = !hv ? '' : hv.kind === 'loose' ? hv.l.uid : hv.kind === 'press' ? 'p' + this.presses.indexOf(hv.p) : hv.kind === 'part' ? hv.uid : hv.kind;
    if (aim !== (this.aimKey.get(hand) ?? '')) {
      this.aimKey.set(hand, aim);
      if (aim && hand.xr) hand.pulse(0.15, 10);
    }
    if (hv && (hv.kind === 'loose' || hv.kind === 'press')) {
      this.aimMark.visible = true;
      this.aimMark.position.copy(hv.kind === 'loose' ? hv.l.obj.position : hv.p.pos);
      this.aimMark.scale.setScalar(hv.kind === 'loose' ? Math.max(0.05, Math.max(hv.l.def.height, hv.l.def.radius * 2) * S * 0.6) : hv.p.r);
    }
    const ctl = this.tableCtl(hand, hand.xr ? 5 : 3.4);
    if (ctl && (!hv || ctl.t <= hv.t || (ctl.touch && hv.kind === 'part'))) {
      if (hand.xr && ctl.t > 0.05) hand.laser = ctl.t;
      if (hand.grabDown) {
        if (ctl.kind === 'rim') this.turning.set(hand, { a: this.rimAngle(hand, ctl.touch)!.a, acc: 0, touch: ctl.touch });
        else this.lifting.set(hand, { touch: ctl.touch, last: hand.pos.y });
        hand.holding = true;
        audio.pickup();
        hand.thump();
      }
      const how = hand.xr ? 'grip' : 'hold click';
      return ctl.kind === 'rim' ? `Turntable - ${how}: grab the rim and turn the rocket` : `Lift lever - ${how}: grab, move up / down`;
    }
    if (!hv) return '';
    if (hand.xr && hv.t > 0.05) hand.laser = hv.t;
    const tree = store.state.rocket;
    switch (hv.kind) {
      case 'wrist':
        if (hand.pressDown && hv.id) this.wristPress(hv.id, hand);
        return '';
      case 'board':
        if (hand.pressDown && hv.id) {
          audio.click();
          hand.thump();
          if (REQUIRES[hv.id] && !progress.done(REQUIRES[hv.id])) {
            this.say(hand, `Fly ${MISSIONS.find((m) => m.id === REQUIRES[hv.id!])?.name ?? 'the first mission'} first`);
            audio.error();
            return '';
          }
          this.boards.choose(hv.id);
          this.showObjectives();
          this.refreshGuide();
        }
        return this.boards.missionLabel(hv.id);
      case 'paper':
        if (hand.grabDown) {
          this.paperHeld.set(hand, hv.paper);
          hand.holding = true;
          audio.pickup();
          hand.tick();
        }
        return `Guide: ${hv.paper.title} - ${hand.xr ? 'grip' : 'hold click'}: pick up and read`;
      case 'press':
        if (hand.pressDown || (hand.xr && hand.grabDown && hv.t === 0)) hv.p.press(hand);
        return hv.p.label();
      case 'loose':
        if (hand.grabDown) this.grab(hand, hv.l, hv.t > 0.05);
        return `${hv.l.def.name} - ${hand.xr ? 'grip' : 'hold click'}: grab`;
      case 'port': {
        const def = getDef(tree.nodes[hv.uid].defId);
        if (hv.engine) return store.state.hoses?.[hv.uid] ? `${def.name}: fuel hose connected` : `${def.name}: needs a fuel hose from a tank`;
        if (hand.grabDown) {
          this.hose.set(hand, hv.uid);
          hand.holding = true;
          audio.pickup();
          hand.tick();
        }
        return `${def.name} fuel port - ${hand.xr ? 'grip' : 'hold click'}: pull a hose`;
      }
      case 'part': {
        const def = getDef(tree.nodes[hv.uid].defId);
        const item = store.state.items[hv.uid];
        if (this.hard && item?.locked === false) {
          hand.captureStick = true;
          const turn = Math.abs(hand.twist) + (hand.xr && hand.press ? Math.abs(this.roll(hand)) : 0);
          if (turn > 0) {
            const before = this.lockAcc.get(hv.uid) ?? 0;
            const now = before + turn;
            this.lockAcc.set(hv.uid, now);
            if (Math.floor(now / (Math.PI / 6)) > Math.floor(before / (Math.PI / 6))) {
              audio.tick(1.2);
              hand.tick();
            }
            if (now >= LOCK_ANGLE) {
              item.locked = true;
              this.lockAcc.delete(hv.uid);
              audio.clunk(0.4);
              hand.thump();
              this.rebuild();
            }
          }
          if (hand.grabDown) this.startPull(hand, hv.uid);
          const pct = Math.round((100 * (this.lockAcc.get(hv.uid) ?? 0)) / LOCK_ANGLE);
          return `${def.name} is LOOSE (${pct}%) - ${hand.xr ? 'hold trigger and twist your wrist' : 'hold R + move mouse, or wheel'} to lock`;
        }
        if (hand.grabDown) this.startPull(hand, hv.uid);
        return `${def.name} - ${hand.xr ? 'grip' : 'hold click'} and pull to take off`;
      }
    }
  }

  /** Grip frame: the controller in VR, the camera's yaw on desktop (parts stay upright). */
  private gripQ(hand: Hand, out: THREE.Quaternion): THREE.Quaternion {
    return hand.xr ? out.copy(hand.quat) : out.setFromAxisAngle(UP, Math.atan2(-hand.dir.x, -hand.dir.z));
  }

  private grab(hand: Hand, l: Loose, far: boolean): void {
    for (const [other, h] of this.held) {
      if (h.loose !== l) continue;
      // second hand on a large part: two-hand carry
      if (hand.xr && other.xr && other !== hand && !h.second && this.groupSize(l) > 0.2) {
        h.second = { hand, a0: other.pos.clone(), b0: hand.pos.clone(), p0: l.obj.position.clone(), q0: l.obj.quaternion.clone() };
        hand.holding = true;
        hand.tick();
        return;
      }
      this.release(other, h, false);
    }
    // keep the grab offset (6DoF); a part taken from afar comes to the fist
    const inv = this.gripQ(hand, new THREE.Quaternion()).invert();
    const offP = hand.xr && !far ? l.obj.position.clone().sub(hand.pos).applyQuaternion(inv) : new THREE.Vector3(0, hand.xr ? 0.02 : 0, hand.xr ? -0.11 : 0);
    const offQ = inv.multiply(l.obj.quaternion);
    this.held.set(hand, {
      loose: l, offP, offQ, ghosts: [], res: null, key: '', place: null, hap: 0,
      target: l.obj.position.clone(), targetQ: l.obj.quaternion.clone(), track: new ThrowTracker(), turn: 0, second: null,
    });
    hand.holding = true;
    l.rest = false;
    audio.play('part_grab', { at: l.obj.position });
    hand.tick();
  }

  /** Largest extent of a loose group in the world (m). */
  private groupSize(l: Loose): number {
    if (this.partCount(l) === 1) return maxSide(l.def.id) * S;
    const b = layoutBounds(l.tree, l.layout, getDef);
    return Math.max(b.maxY - b.minY, b.maxR * 2) * S;
  }

  /** An attached part is gripped: it comes off once the hand has pulled 8 cm. */
  private startPull(hand: Hand, uid: string): void {
    this.pulling.set(hand, { uid, start: hand.pos.clone() });
    hand.holding = true;
    hand.tick();
  }

  private updatePull(hand: Hand, pull: { uid: string; start: THREE.Vector3 }): string {
    const node = store.state.rocket.nodes[pull.uid];
    if (hand.grabUp || !node) {
      this.pulling.delete(hand);
      hand.holding = false;
      return '';
    }
    if (shouldDetach(hand.pos.distanceTo(pull.start))) {
      this.pulling.delete(hand);
      hand.holding = false;
      this.detach(hand, pull.uid);
      return '';
    }
    return `${getDef(node.defId).name}: pull to take it off`;
  }

  /** Pull an attached part off: it comes away with everything attached to it, as one group in the hand. */
  private detach(hand: Hand, uid: string): void {
    const s = store.state;
    const pl = this.layout[uid];
    if (!pl || !s.rocket.nodes[uid]) return;
    this.snapshot();
    const removed = removeSubtree(s.rocket, uid);
    const tree: RocketTree = { rootUid: uid, nodes: {} };
    for (const n of removed) {
      tree.nodes[n.uid] = n;
      if (s.items[n.uid]) delete s.items[n.uid].locked;
      for (const [eng, tank] of Object.entries(s.hoses ?? {})) if (eng === n.uid || tank === n.uid) delete s.hoses![eng];
    }
    const root = tree.nodes[uid];
    root.parent = null;
    root.attach = null;
    delete root.symGroup;
    const l = this.addGroup(tree);
    // same place and turn it had on the rocket
    this.toWorld(l.obj.position.set(pl.x, pl.y, pl.z));
    l.obj.quaternion.setFromAxisAngle(UP, this.spin + pl.rotY);
    l.rest = false;
    this.persist(l);
    audio.release(0.4);
    hand.pulse(0.6, 40);
    this.rebuild();
    bus.emit('rocket-changed');
    this.grab(hand, l, hand.xr && hand.pos.distanceTo(l.obj.position) > 0.15);
  }

  /** Ghost i of the held group (world space), rebuilt when the part it shows changes. */
  private ghost(held: Held, i: number, defId: string): THREE.Group {
    let g: THREE.Group | undefined = held.ghosts[i];
    if (g && g.name !== `ghost:${defId}`) {
      g.removeFromParent();
      g = undefined;
    }
    if (!g) {
      g = createGhost(defId);
      g.scale.setScalar(S);
      setGhostOk(g, true);
      this.scene.add(g);
      held.ghosts[i] = g;
    }
    return g;
  }

  // ---------------------------------------------------------------- snap groups (input of findSnap)
  private poseOf(obj: THREE.Object3D): Pose {
    const p = obj.position;
    const q = obj.quaternion;
    return { pos: [p.x, p.y, p.z], quat: [q.x, q.y, q.z, q.w] };
  }

  private snapGroupOf(l: Loose): SnapGroup {
    return { id: l.uid, tree: l.tree, pose: this.poseOf(l.obj), scale: S };
  }

  /** Every group a held part could join: the rocket on the stand (or the empty mount) and every loose group. */
  private snapGroups(): SnapGroup[] {
    const tree = store.state.rocket;
    const p = this.model.position;
    const pose: Pose = { pos: [p.x, p.y, p.z], quat: qY(this.spin) };
    // empty: the model origin is the top centre of the mount
    const out: SnapGroup[] = [isEmpty(tree) ? { id: ROCKET, tree: createTree(), pose, scale: S, mount: true } : { id: ROCKET, tree, pose, scale: S }];
    for (const l of this.loose.values()) out.push(this.snapGroupOf(l));
    return out;
  }

  private updateHeld(dt: number, hand: Hand, held: Held): string {
    const l = held.loose;
    const def = l.def;
    const obj = l.obj;
    // ---- where the hand wants the part: full 6DoF, keeping the grab offset (the body is driven there in physics())
    const target = held.target;
    const targetQ = held.targetQ;
    const sec = held.second;
    if (sec && (!sec.hand.connected || sec.hand.grabUp)) {
      sec.hand.holding = false;
      held.second = null;
      // re-anchor on the first hand
      const inv = this.gripQ(hand, new THREE.Quaternion()).invert();
      held.offP.copy(obj.position).sub(hand.pos).applyQuaternion(inv);
      held.offQ.copy(inv.multiply(obj.quaternion));
    }
    if (held.second) {
      const s2 = held.second;
      const r = _q.setFromUnitVectors(_a.copy(s2.b0).sub(s2.a0).normalize(), _b.copy(s2.hand.pos).sub(hand.pos).normalize());
      const mid0 = _a.copy(s2.a0).add(s2.b0).multiplyScalar(0.5);
      target.copy(s2.p0).sub(mid0).applyQuaternion(r).add(_b.copy(hand.pos).add(s2.hand.pos).multiplyScalar(0.5));
      targetQ.copy(r).multiply(s2.q0);
    } else {
      const gq = this.gripQ(hand, _q);
      target.copy(held.offP).applyQuaternion(gq).add(hand.pos);
      targetQ.copy(gq).multiply(held.offQ);
    }
    held.turn += hand.twist;
    if (held.turn) targetQ.premultiply(_q.setFromAxisAngle(UP, held.turn));
    held.track.push([hand.pos.x, hand.pos.y, hand.pos.z], [hand.quat.x, hand.quat.y, hand.quat.z, hand.quat.w], dt);

    // ---- where would it go? Judged from where the group really is (it collides), never from afar
    const me = this.snapGroupOf(l);
    const groups = this.snapGroups();
    const res = findSnap(me, me.pose, groups, { symmetry: this.symmetry });
    held.res = res;
    // every free node it fits pulses
    const m = new THREE.Matrix4();
    const pulse = 0.011 * (1 + 0.35 * Math.sin(this.clock * 9));
    for (const p of validNodes(me, me.pose, groups)) {
      if (this.dotN >= MAX_DOTS) break;
      this.dots.setMatrixAt(this.dotN++, m.compose(_a.fromArray(p), _q.identity(), _b.setScalar(pulse)));
    }
    // the best match shows as a green ghost (the whole group, and every symmetric copy)
    const ghosts = res?.ghosts ?? [];
    ghosts.forEach((gh, i) => {
      const g = this.ghost(held, i, gh.defId);
      g.position.fromArray(gh.pose.pos);
      g.quaternion.fromArray(gh.pose.quat);
    });
    held.ghosts.forEach((g, i) => (g.visible = i < ghosts.length));
    const key = res ? `${res.target}|${res.kind}|${res.host}|${JSON.stringify(res.attach)}|${res.copies.length}` : '';
    if (key !== held.key) {
      held.key = key;
      if (key) hand.tick();
    }
    // haptics ramp up as the part closes in
    if (res) {
      held.hap -= dt;
      if (held.hap <= 0) {
        const st = res.strength;
        held.hap = 0.12 - 0.08 * st;
        this.hapPulses++;
        this.hapLast = 0.1 + 0.6 * st;
        hand.pulse(this.hapLast, 25);
      }
    } else held.hap = 0;
    held.place = res ? () => this.join(hand, held, res) : null;
    // ---- desktop: right click throws
    if (hand.throwDown) {
      this.release(hand, held, true, true);
      return '';
    }
    // ---- release = attach (or drop / throw with normal physics)
    if (hand.grabUp) {
      if (held.place) {
        this.snapshot();
        held.place();
      } else this.release(hand, held, true);
      return '';
    }
    const n = this.partCount(l);
    const name = n > 1 ? `${def.name} + ${n - 1}` : def.name;
    if (res) {
      const sym = res.kind === 'surface' && this.symmetry > 1 && res.copies.length + 1 === this.symmetry ? `   x${this.symmetry}` : '';
      return hand.xr ? `${name}: let go to attach${sym}` : `Release to attach${sym}`;
    }
    const surf = Object.values(l.tree.nodes).some((x) => getDef(x.defId).radialAttach) ? ' or a tank side' : '';
    return hand.xr
      ? `${name}: bring it to a green node${surf}`
      : `${name}: bring it to a green node${surf}   wheel / Q / E: turn   X: symmetry ${this.symmetry}x   right click: throw`;
  }

  /** Let go on a match: the held group joins the target (rocket or loose group); symmetric copies are bought. */
  private join(hand: Hand, held: Held, res: SnapResult): void {
    const s = store.state;
    const copies: RocketTree[] = [];
    for (let i = 0; i < res.copies.length; i++) {
      const map = new Map<string, string>();
      for (const n of Object.values(res.piece.nodes)) {
        const def = getDef(n.defId);
        const paid = this.pay(def);
        if (paid === null) {
          // back to the state before the release (the undo point was taken just before)
          this.undo();
          this.say(hand, `Not enough money for ${res.copies.length + 1} copies`);
          audio.error();
          return;
        }
        map.set(n.uid, this.newItem(def, paid, false));
      }
      copies.push(renameTree(res.piece, (u) => map.get(u)!, String(i + 1)));
    }
    const sym = copies.length ? `s${s.nextUid}` : undefined;
    const added = [...Object.keys(res.piece.nodes), ...copies.flatMap((c) => Object.keys(c.nodes))];
    if (res.target === ROCKET) {
      if (res.kind === 'mount') {
        s.rocket.rootUid = res.piece.rootUid;
        s.rocket.nodes = res.piece.nodes;
      } else {
        graft(s.rocket, res.piece, res.host!, res.attach!, sym);
        copies.forEach((c, i) => graft(s.rocket, c, res.host!, res.copies[i], sym));
      }
      this.finishAttach(hand, held, added);
      return;
    }
    // loose + loose: one bigger loose group (one body); it keeps its pose
    const t = this.loose.get(res.target);
    if (!t) return;
    graft(t.tree, res.piece, res.host!, res.attach!, sym);
    copies.forEach((c, i) => graft(t.tree, c, res.host!, res.copies[i], sym));
    held.ghosts.forEach((g) => g.removeFromParent());
    if (held.second) held.second.hand.holding = false;
    this.removeLoose(held.loose);
    this.held.delete(hand);
    hand.holding = false;
    this.fillGroup(t);
    this.dropBody(t); // rebuilt next step with a collider per part
    t.rest = false;
    this.persist(t);
    audio.play('snap_click', { at: hand.pos });
    hand.pulse(1, 140);
    this.snapFx(added.map((uid) => {
      const def = getDef(t.tree.nodes[uid].defId);
      return { c: this.partCentre(t, uid, new THREE.Vector3()), r: Math.max(0.6, def.radius) * S, h: def.height * S };
    }));
    this.refreshGuide();
    bus.emit('credits-changed');
  }

  private finishAttach(hand: Hand, held: Held, uids: string[]): void {
    const s = store.state;
    const root = s.rocket.rootUid;
    for (const uid of uids) {
      s.items[uid].everAttached = true;
      if (this.hard && uid !== root) s.items[uid].locked = false;
      else delete s.items[uid].locked;
    }
    held.ghosts.forEach((g) => g.removeFromParent());
    if (held.second) held.second.hand.holding = false;
    this.removeLoose(held.loose);
    this.held.delete(hand);
    hand.holding = false;
    audio.play('snap_click', { at: hand.pos });
    hand.pulse(1, 140);
    this.rebuild();
    this.snapFx(uids.filter((uid) => this.layout[uid]).map((uid) => {
      const pl = this.layout[uid];
      const def = getDef(s.rocket.nodes[uid].defId);
      return { c: this.toWorld(new THREE.Vector3(pl.x, pl.y, pl.z)), r: Math.max(0.6, def.radius) * S, h: def.height * S };
    }));
    bus.emit('credits-changed');
    bus.emit('rocket-changed');
  }

  /** Snap feedback: hologram particle burst round every new part (world centre, radius, height) and a quick pulse of the model. */
  private snapFx(parts: Array<{ c: THREE.Vector3; r: number; h: number }>): void {
    this.snaps++;
    this.pulseT = 0.25;
    if (!parts.length) return;
    this.burstT = 0;
    const pos = this.burst.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < 64; i++) {
      const p = parts[i % parts.length];
      const a = (i / 64) * Math.PI * 2 * parts.length + Math.random() * 0.3;
      const h = (Math.random() - 0.5) * p.h;
      _a.set(p.c.x + Math.cos(a) * p.r, p.c.y + h, p.c.z + Math.sin(a) * p.r);
      pos.setXYZ(i, _a.x, _a.y, _a.z);
      _a.sub(_b.set(p.c.x, p.c.y + h, p.c.z)).normalize().multiplyScalar(0.25 + Math.random() * 0.35);
      this.burstVel[i * 3] = _a.x;
      this.burstVel[i * 3 + 1] = _a.y + 0.12;
      this.burstVel[i * 3 + 2] = _a.z;
    }
    pos.needsUpdate = true;
  }

  /** Let go: the part keeps its angle and flies with the hand's velocity (last 5 frames, x1.2). */
  private release(hand: Hand, held: Held, sound: boolean, thrown = false): void {
    held.ghosts.forEach((g) => g.removeFromParent());
    this.held.delete(hand);
    hand.holding = false;
    const l = held.loose;
    l.rest = false;
    const second = held.second?.hand;
    if (second) {
      // the other hand keeps it
      second.holding = false;
      this.grab(second, l, false);
      return;
    }
    const b = l.body;
    if (b) {
      const v = held.track.velocity();
      if (thrown) v.lin = [hand.dir.x * 4.5, hand.dir.y * 4.5 + 0.8, hand.dir.z * 4.5];
      b.setGravityScale(1, true);
      b.setLinvel({ x: v.lin[0], y: v.lin[1], z: v.lin[2] }, true);
      b.setAngvel({ x: v.ang[0], y: v.ang[1], z: v.ang[2] }, true);
      if (Math.hypot(v.lin[0], v.lin[1], v.lin[2]) > 1.5) audio.play('throw_whoosh', { at: l.obj.position });
    }
    if (sound) audio.release(0.2);
  }

  /** A guide sheet in the hand: held up to read; letting go puts it back on the desk. */
  private updatePaper(hand: Hand): string {
    const pa = this.paperHeld.get(hand)!;
    if (hand.grabUp) {
      this.paperHeld.delete(hand);
      hand.holding = false;
      pa.obj.position.copy(pa.home);
      pa.obj.quaternion.copy(pa.homeQ);
      audio.release(0.1);
      return '';
    }
    if (hand.xr) {
      pa.obj.quaternion.copy(hand.quat).multiply(_q.setFromAxisAngle(_a.set(1, 0, 0), -0.7));
      pa.obj.position.copy(hand.pos).add(_a.set(0, 0.16, -0.05).applyQuaternion(hand.quat));
    } else {
      pa.obj.position.copy(hand.origin).addScaledVector(hand.dir, 0.36);
      pa.obj.lookAt(hand.origin);
    }
    return hand.xr ? '' : 'E: put the guide back';
  }

  private updateHose(hand: Hand): string {
    const tankUid = this.hose.get(hand)!;
    const tree = store.state.rocket;
    if (!tree.nodes[tankUid]) {
      this.hose.delete(hand);
      hand.holding = false;
      return '';
    }
    let target: string | null = null;
    for (const p of this.portList) {
      if (!p.engine) continue;
      if (this.raySphere(hand, this.toWorld(_b.copy(p.pos)), 0.05, hand.xr ? 0.02 : 3.4) < Infinity) target = p.uid;
    }
    if (hand.grabUp) {
      this.hose.delete(hand);
      hand.holding = false;
      if (target) {
        const tank = getDef(tree.nodes[tankUid].defId).tank!;
        const eng = getDef(tree.nodes[target].defId);
        if (tank.fuelType !== eng.engine!.fuelType) {
          this.say(hand, `Wrong fuel: ${eng.name} burns ${eng.engine!.fuelType}`);
          audio.error();
        } else {
          this.snapshot();
          (store.state.hoses ??= {})[target] = tankUid;
          audio.clunk(0.3);
          hand.thump();
          this.rebuild();
        }
      }
      this.drawHoses();
      return '';
    }
    return target ? `${hand.xr ? 'Let go' : 'E'}: plug the hose in` : 'Bring the hose to an engine port';
  }

  /** Loose parts fall onto whatever is below them (floor, table, shelf, refund pad). */
  private dropBody(l: Loose): void {
    if (l.body) this.phys.remove(l.body);
    l.body = null;
  }

  /** Fixed colliders: floor, walls, table, shelves, refund pad, lever post. */
  private buildPhysics(): void {
    const w = this.phys;
    const cx = (ROOM.x0 + ROOM.x1) / 2;
    const cz = (ROOM.z0 + ROOM.z1) / 2;
    const hx = (ROOM.x1 - ROOM.x0) / 2;
    const hz = (ROOM.z1 - ROOM.z0) / 2;
    w.fixedBox(cx, -0.1, cz, hx + 1, 0.1, hz + 1);
    w.fixedBox(ROOM.x0 - 0.1, ROOM.h / 2, cz, 0.1, ROOM.h, hz + 1);
    w.fixedBox(ROOM.x1 + 0.1, ROOM.h / 2, cz, 0.1, ROOM.h, hz + 1);
    w.fixedBox(cx, ROOM.h / 2, ROOM.z0 - 0.1, hx + 1, ROOM.h, 0.1);
    w.fixedBox(cx, ROOM.h / 2, ROOM.z1 + 0.1, hx + 1, ROOM.h, 0.1);
    w.fixedCylinder(TABLE.x, TABLE.top / 2, TABLE.z, TABLE.top / 2, TABLE.r + 0.06);
    for (const top of [0.72, 1.5]) {
      w.fixedBox(ROOM.x0 + 0.3, top - 0.02, cz, 0.3, 0.02, hz);
      w.fixedBox(ROOM.x1 - 0.3, top - 0.02, cz, 0.3, 0.02, hz);
      w.fixedBox(cx, top - 0.02, ROOM.z1 - 0.3, hx, 0.02, 0.3);
    }
    const r = this.room.refund;
    w.fixedCylinder(r.x, 0.04, r.z, 0.04, 0.78);
    w.fixedBox(LEVER.x, LEVER.y1 / 2, LEVER.z, 0.035, LEVER.y1 / 2, 0.035);
    for (const e of EXHIBITS) w.fixedCylinder(e.x, 0.5, e.z, 0.5, 0.26);
  }

  /** Attached parts = colliders of the rocket's assembly body (kinematic: it turns and lifts with the stand). */
  private syncAssembly(): void {
    if (this.assembly) this.phys.remove(this.assembly);
    this.assembly = this.phys.kinematic();
    const nodes = store.state.rocket.nodes;
    for (const [uid, pl] of Object.entries(this.layout)) {
      if (!nodes[uid]) continue;
      const def = getDef(nodes[uid].defId);
      this.phys.world.createCollider(RAPIER.ColliderDesc.cylinder((def.height * S) / 2, Math.max(0.005, def.radius * S)).setTranslation(pl.x * S, pl.y * S, pl.z * S).setFriction(0.8), this.assembly);
    }
    this.moveAssembly(true);
  }

  private moveAssembly(jump = false): void {
    const b = this.assembly;
    if (!b) return;
    const p = this.model.position;
    const q = _q.setFromAxisAngle(UP, this.spin);
    if (jump) {
      b.setTranslation({ x: STAND.x, y: p.y || STAND.top, z: STAND.z }, true);
      b.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    } else {
      b.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
      b.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
  }

  private objShown = false;

  /** Mission board: fresh list for the chosen mission, or the ticks of the flight just flown. */
  showObjectives(fsm: FlightFSM | null = null, flags: ObjectiveFlags = { switches: false, ignited: false }): void {
    const goal = missionOf(store.state).far ? 'moon' : 'orbit';
    this.objShown = true;
    this.objBoard.set(MISSION_TITLE[goal], objectivesFor(goal, fsm ?? new FlightFSM(goal), flags));
  }

  /** Guided build (easy): arrow 1 over the next part of the suggested rocket, arrow 2 over the node it goes on. */
  private refreshGuide(): void {
    this.guide.visible = false;
    this.guidePart = null;
    if (this.hard || store.state.ghostOn === false) return;
    let tree: RocketTree;
    try {
      tree = recipeTree(missionOf(store.state).recipe);
    } catch {
      return;
    }
    const have = new Map<string, number>();
    for (const n of Object.values(store.state.rocket.nodes)) have.set(n.defId, (have.get(n.defId) ?? 0) + 1);
    const need = new Map<string, number>();
    let next: string | null = null;
    for (const n of Object.values(tree.nodes)) {
      const c = (need.get(n.defId) ?? 0) + 1;
      need.set(n.defId, c);
      if (c > (have.get(n.defId) ?? 0)) {
        next = n.defId;
        break;
      }
    }
    if (!next) return;
    const loose = [...this.loose.values()].find((l) => l.def.id === next);
    const ped = this.pedestals.find((p) => p.def.id === next);
    // the loose part is followed live (same vector object); else the pedestal it is bought from
    this.guidePart = loose ? loose.obj.position : ped ? new THREE.Vector3(ped.slot.x, ped.slot.y + 0.1, ped.slot.z) : null;
    this.guideNode.set(STAND.x, STAND.top + this.modelH * S + 0.14, STAND.z);
    this.guide.visible = true;
  }

  /** Rapier step (fixed 60 Hz): held parts are driven by velocity toward the hand, so they still collide. */
  private physics(dt: number): void {
    for (const l of this.loose.values()) if (!l.body) l.body = this.groupBody(l);
    for (const held of this.held.values()) {
      const b = held.loose.body!;
      if (b.gravityScale() !== 0) b.setGravityScale(0, true);
      const t = b.translation();
      const r = b.rotation();
      const lv = driveLinear([t.x, t.y, t.z], [held.target.x, held.target.y, held.target.z], FIXED_DT, 0.45);
      const av = driveAngular([r.x, r.y, r.z, r.w], [held.targetQ.x, held.targetQ.y, held.targetQ.z, held.targetQ.w], FIXED_DT, 0.45);
      b.setLinvel({ x: lv[0], y: lv[1], z: lv[2] }, true);
      b.setAngvel({ x: av[0], y: av[1], z: av[2] }, true);
    }
    if (this.phys.step(dt) === 0) return;
    const split: Loose[] = [];
    for (const l of this.loose.values()) {
      const b = l.body!;
      PhysWorld.sync(b, l.obj);
      if (l.obj.position.y < -1) {
        // fell out of the world: back onto the stand
        b.setTranslation({ x: STAND.x, y: STAND.top + 0.6, z: STAND.z }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
      const sp = PhysWorld.speed(b);
      // sudden stop = impact (velocity scaled)
      if (l.speed - sp > 0.7) audio.play('part_impact', { at: l.obj.position, volume: Math.min(1, (l.speed - sp) / 5) });
      l.speed = sp;
      const asleep = b.isSleeping();
      if (asleep && !l.rest) this.persist(l);
      if (asleep && !l.rest && this.partCount(l) > 1 && this.onPad(l)) split.push(l);
      l.rest = asleep;
    }
    split.forEach((l) => this.split(l));
  }

  /** One dynamic body per loose group: a cylinder collider per part (root part at the body origin). */
  private groupBody(l: Loose): Body {
    const b = this.phys.dynamicCylinder(l.obj.position, l.obj.quaternion, Math.max(0.008, (l.def.height * S) / 2), Math.max(0.008, l.def.radius * S));
    for (const uid of Object.keys(l.tree.nodes)) {
      if (uid === l.uid) continue;
      const def = getDef(l.tree.nodes[uid].defId);
      const pl = l.layout[uid];
      const desc = RAPIER.ColliderDesc.cylinder(Math.max(0.008, (def.height * S) / 2), Math.max(0.008, def.radius * S));
      this.phys.world.createCollider(desc.setTranslation(pl.x * S, pl.y * S, pl.z * S).setDensity(400).setFriction(0.7).setRestitution(0.15), b);
    }
    return b;
  }

  private onPad(l: Loose): boolean {
    const r = this.room.refund;
    return Math.hypot(l.obj.position.x - r.x, l.obj.position.z - r.z) < 0.8 && l.obj.position.y < 0.6;
  }

  /** A joined group left on the refund pad falls apart into single parts (each is refunded on its own). */
  private split(l: Loose): void {
    const parts = Object.values(l.tree.nodes).map((n) => {
      const pose = partPose(this.snapGroupOf(l), l.layout[n.uid]);
      return { uid: n.uid, def: getDef(n.defId), pose };
    });
    this.removeLoose(l);
    for (const p of parts) {
      const one = this.addLoose(p.uid, p.def);
      one.obj.position.fromArray(p.pose.pos);
      one.obj.quaternion.fromArray(p.pose.quat);
      one.rest = false;
      this.persist(one);
    }
    audio.release(0.3);
  }

  /** Loose parts standing on the refund pad. */
  onRefundPad(): Loose[] {
    return [...this.loose.values()].filter((l) => l.rest && this.partCount(l) === 1 && this.onPad(l) && ![...this.held.values()].some((h) => h.loose === l));
  }

  /** Remove a loose part for good (refund); returns its model for the dissolve effect. */
  takeLoose(l: Loose): THREE.Group {
    this.dropBody(l);
    this.loose.delete(l.uid);
    delete store.state.loose[l.uid];
    delete store.state.items[l.uid];
    return l.obj;
  }

  // ---------------------------------------------------------------- wrist menu
  private toggleWrist(hand: Hand): void {
    this.wristOpen = !this.wristOpen;
    this.wrist.mesh.visible = this.wristOpen;
    audio.click();
    if (this.wristOpen) {
      this.drawWrist();
      if (!hand.xr) {
        this.wrist.mesh.scale.setScalar(0.75);
        this.wrist.mesh.position.copy(hand.origin).addScaledVector(hand.dir, 0.55).addScaledVector(_a.set(0, 1, 0).cross(hand.dir), 0.16);
        this.wrist.mesh.lookAt(hand.origin);
      }
    }
  }

  private placeWrist(hands: Hand[]): void {
    const left = hands.find((h) => h.xr && h.id === 'left');
    if (!this.wristOpen || !left) return;
    this.wrist.mesh.scale.setScalar(1);
    this.wrist.mesh.position.copy(left.pos).add(_a.set(0, 0.2, 0));
    this.wrist.mesh.lookAt(this.h.camera.getWorldPosition(_a));
  }

  private drawWrist(): void {
    const st = this.stats;
    const hi = this.hardIssues();
    this.wrist.redraw((c, p) => {
      c.fillStyle = '#0c1620';
      c.beginPath();
      c.roundRect(0, 0, 600, 480, 28);
      c.fill();
      c.fillStyle = '#7fdcff';
      c.font = "700 30px 'Segoe UI', sans-serif";
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.fillText('BUILD MENU', 28, 46);
      c.fillStyle = '#9db4c4';
      c.font = "600 22px 'Segoe UI', sans-serif";
      c.fillText('COPIES AROUND THE ROCKET', 28, 86);
      for (let n = 1; n <= 4; n++) p.button(`sym${n}`, 28 + (n - 1) * 138, 98, 126, 66, `${n}x`, this.symmetry === n);
      p.button('undo', 28, 180, 264, 66, 'UNDO', false, this.undoStack.length ? '#1d6f9c' : '#33414f');
      if (!this.hard) p.button('ghost', 304, 180, 264, 66, store.state.ghostOn === false ? 'GHOST: OFF' : 'GHOST: ON', store.state.ghostOn !== false);
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.font = "600 24px 'Segoe UI', sans-serif";
      const rows: Array<[string, boolean]> = st && st.partCount
        ? [
            [`Range ${(st.totalDeltaV / 1000).toFixed(1)} km/s (orbit needs ${(CONFIG.physics.targets[1].dv / 1000).toFixed(1)})`, st.totalDeltaV >= CONFIG.physics.targets[1].dv],
            [`Lift-off push ${st.twr.toFixed(2)} x weight`, st.twr >= CONFIG.physics.twrYellow],
            [st.stable || st.gimbalAssist ? 'Balance: flies straight' : 'Balance: will tumble (add fins low)', st.stable || st.gimbalAssist],
          ]
        : [['Put the first part on the table', false]];
      if (this.hard) rows.push([hi.unlocked ? `${hi.unlocked} part(s) not locked` : 'All parts locked', !hi.unlocked], [hi.noHose ? `${hi.noHose} engine(s) without fuel hose` : 'Fuel hoses connected', !hi.noHose]);
      rows.forEach(([text, ok], i) => {
        c.fillStyle = ok ? '#58e08a' : '#ffb347';
        c.fillText(`${ok ? '✔' : '!'}  ${text}`, 28, 296 + i * 36);
      });
    });
  }

  private wristPress(id: string, hand: Hand): void {
    audio.click();
    hand.thump();
    if (id.startsWith('sym')) this.symmetry = Number(id.slice(3));
    else if (id === 'undo') {
      if (!this.undo()) audio.error();
    } else if (id === 'ghost') {
      store.state.ghostOn = store.state.ghostOn === false;
      this.setSuggestion();
    }
    this.drawWrist();
  }

  // ---------------------------------------------------------------- tests / debug
  /** Debug: put a catalog part into the hand (free). */
  holdById(id: string, hand: Hand): void {
    const def = getDef(id);
    const l = this.addLoose(this.newItem(def, 0, false), def);
    l.obj.position.copy(hand.pos);
    this.grab(hand, l, false);
  }

  tree(): RocketTree {
    return store.state.rocket;
  }

  // ---------------------------------------------------------------- WalkWorld
  groundAt(): number {
    return 0;
  }

  constrain(p: { x: number; z: number }): void {
    const r = CONFIG.player.radius;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.colliders) resolveBox(p, r, c);
      resolveCircle(p, r, { x: TABLE.x, z: TABLE.z, r: TABLE.r + 0.05 });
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
