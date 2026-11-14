/**
 * Story logic of the facility: the power system and its physical controls
 * (generator, battery bank, breaker panel), storm surges, the dark / lit
 * state of every area, scavenged parts, rail carts, the workbench, fuel cans,
 * batteries, notes and the power status board.
 */
import * as THREE from 'three';
import { CONFIG, type StoryDifficulty } from '../config';
import { audio } from '../core/audio';
import { storyAudio } from '../core/storyAudio';
import type { StoryState } from '../core/state';
import { store } from '../core/store';
import type { PartLifecycle } from '../building/partLifecycle';
import type { PartViews } from '../building/partViews';
import { getDef } from '../parts/catalog';
import { makeCanvas } from '../parts/textures';
import type { Interactable, InteractionSystem } from '../player/interaction';
import { PowerSystem } from '../story/power';
import type { StoryDirector } from '../story/storyDirector';
import { fmtClock } from '../ui/storyUI';
import type { World } from '../world/world';
import { POWER_ROOM, ROOMS, ROOM_LIST, STATUS_BOARD, WORKBENCH, roomAt, type RoomDef, type RoomId } from './layout';
import { RailCart } from './rooms';
import { BATTERIES, FACILITY_NOTES, FUEL_CANS, MODULE_SPOTS, PART_SPAWNS, WORKSTATION, isHeavy, rollDamage } from './scavenge';
import { MODULES, MODULE_IDS, type ModuleId } from '../flight/cockpit';
import { ZONES, type Zone } from './zones';
import type { Inventory } from '../player/inventory';
import { moduleModel, moduleRest, workstationModel, type Workstation } from '../kit/cockpitKit';
import { fuelCanModel } from '../kit/items';

export interface FacilityHost {
  story: StoryDirector;
  world: World;
  life: PartLifecycle;
  views: PartViews;
  interaction: InteractionSystem;
  camera: THREE.PerspectiveCamera;
  inventory: Inventory;
  playerPos(): THREE.Vector3;
}

interface CartState {
  room: RoomDef;
  cart: RailCart;
  load: string | null;
  /** 'home' | 'loading' | 'out' | 'back' */
  mode: 'home' | 'loading' | 'out' | 'back';
  t: number;
  from: THREE.Vector3;
}

const PANEL_LEVER_SPACING = 0.42;

export class FacilityStory {
  power: PowerSystem;
  private carts: CartState[] = [];
  private levers: Record<string, THREE.Object3D> = {};
  private mainHandle!: THREE.Object3D;
  private board: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D };
  private panelScreen: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D };
  private boardTimer = 0;
  private items = new Map<string, THREE.Object3D>();
  private surgeTimer = 200;
  private flickerT = 0;
  private vabLevel = 0;
  /** Smoothed power level 0..1 of every zone (lights, fixtures). */
  private levels: Record<string, number> = {};
  private vabStart = 0;
  private repairing = 0;
  private repairTarget: string | null = null;
  private weldTimer = 0;
  private foundTimer = 0;
  /** 0..1: how unstable the lights look right now (surges, start-up). */
  flicker = 0;
  private group = new THREE.Group();
  private progress = 0;
  private lastRoom: RoomId | null = null;
  private genVib: THREE.Object3D | null = null;
  private station!: Workstation;
  /** A module sliding into its socket: slide, then four bolts. */
  private installing: { id: ModuleId; obj: THREE.Object3D; t: number; from: THREE.Vector3; fromQ: THREE.Quaternion; toQ: THREE.Quaternion; bolts: number } | null = null;

  constructor(private h: FacilityHost) {
    const s = store.state.story;
    this.power = new PowerSystem((store.state.difficulty as StoryDifficulty) ?? 'normal', s?.power);
    h.world.rooms.group.add(this.group);
    this.buildPanel();
    this.buildGeneratorControls();
    this.board = this.buildBoard();
    this.panelScreen = this.buildPanelScreen();
    this.buildCarts();
    this.buildWorkbench();
    this.buildItems();
    this.buildModules();
  }

  get difficulty(): StoryDifficulty {
    return (store.state.difficulty as StoryDifficulty) === 'hard' ? 'hard' : 'normal';
  }

  // ------------------------------------------------------------ new run / load
  /** First entry into the facility in a new story: spawn the scavengeable parts. */
  populate(s: StoryState): void {
    if (s.flags.populated) return;
    s.flags.populated = true;
    const dmg = rollDamage(this.difficulty, Math.floor(Math.random() * 1e9));
    PART_SPAWNS.forEach((sp, i) => {
      this.h.life.spawnLoose(sp.defId, sp.x, sp.y ?? 0, sp.z, sp.rotY ?? (i * 1.7) % 6.28, dmg[i]);
    });
  }

  /** Re-reads the story state (new game / continue). */
  sync(): void {
    const s = this.h.story.s;
    this.power = new PowerSystem(this.difficulty, s?.power);
    for (const c of this.carts) {
      c.load = null;
      c.mode = 'home';
      c.cart.x = c.room.cart!.homeX;
      c.cart.group.position.x = c.cart.x;
    }
    const cans = CONFIG.story.fuelCans[this.difficulty];
    for (const [id, obj] of this.items) {
      if (id.startsWith('note:')) {
        obj.visible = true;
        continue;
      }
      const unused = id.startsWith('can:') && FUEL_CANS.findIndex((c) => c.id === id) >= cans;
      const inst = id.startsWith('mod:') && !!s?.installed.includes(id.slice(4));
      obj.visible = !!s && (inst || !s.taken.includes(id)) && !unused;
    }
    this.returnItems();
    this.installing = null;
    for (const id of MODULE_IDS) {
      const obj = this.items.get(`mod:${id}`);
      if (!obj) continue;
      const model = obj.userData.model as THREE.Object3D;
      if (s?.installed.includes(id)) this.seatModule(id, obj);
      else {
        const rest = moduleRest(id);
        model.position.set(0, rest.y, 0);
        model.rotation.set(rest.rx, 0, 0);
      }
    }
    this.refreshStation();
    this.surgeTimer = this.nextSurge();
    this.vabLevel = 0;
    for (const d of Object.values(this.h.world.rooms.doors)) {
      const open = !!s?.flags[`door:${d!.room.id}`];
      d!.open = d!.target = open ? 1 : 0;
      d!.update(0);
    }
    // hinged wing doors come back the way they were saved (arches are always open)
    const pp = this.h.playerPos();
    for (const d of this.h.world.wing.doors) {
      if (d.def.arch) continue;
      const open = !!s?.flags[`wdoor:${d.def.id}`];
      d.open = d.target = open ? 1 : 0;
      d.update(0, pp.x, pp.z, pp.y);
    }
  }

  /** Persist into the story state (before saving). */
  persist(): void {
    const s = this.h.story.s;
    if (!s) return;
    s.power = this.power.save();
    for (const d of Object.values(this.h.world.rooms.doors)) s.flags[`door:${d!.room.id}`] = d!.open > 0.5;
    for (const d of this.h.world.wing.doors) if (!d.def.arch) s.flags[`wdoor:${d.def.id}`] = d.target > 0.5;
  }

  private nextSurge(): number {
    const [a, b] = CONFIG.story.surgeInterval[this.difficulty];
    return a + Math.random() * (b - a);
  }

  // ------------------------------------------------------------ builders
  private addInteractable(obj: THREE.Object3D, it: Omit<Interactable, 'targets'>): Interactable {
    const targets: THREE.Object3D[] = [];
    obj.traverse((o) => (o as THREE.Mesh).isMesh && targets.push(o));
    const full = { ...it, targets } as Interactable;
    this.h.interaction.add(full);
    return full;
  }

  private hitBox(w: number, hgt: number, d: number, x: number, y: number, z: number): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, d), new THREE.MeshBasicMaterial({ visible: false }));
    m.position.set(x, y, z);
    this.group.add(m);
    return m;
  }

  private buildPanel(): void {
    const p = POWER_ROOM.panel;
    const std = (c: number, e = 0, ec = 0x000000) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.3, emissive: ec, emissiveIntensity: e });
    // cabinet on the far wall, facing -X (into the room)
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.6, 3.6), std(0x3c444b));
    cab.position.set(p.x - 0.15, 1.5, p.z);
    this.group.add(cab);
    const circuits = CONFIG.power.circuits;
    const z0 = p.z - ((circuits.length - 1) * PANEL_LEVER_SPACING) / 2 - 0.3;
    circuits.forEach((c, i) => {
      const z = z0 + i * PANEL_LEVER_SPACING;
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.2), std(0x1b1f22));
      base.position.set(p.x - 0.32, 1.45, z);
      this.group.add(base);
      const pivot = new THREE.Object3D();
      pivot.position.set(p.x - 0.36, 1.45, z);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.06), std(0xd8d0c0));
      handle.position.y = 0.11;
      const knob = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.08), std(0xb02a1a));
      knob.position.y = 0.22;
      pivot.add(handle, knob);
      this.group.add(pivot);
      this.levers[c.id] = pivot;
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.05), std(0x111111, 0, 0x30ff60));
      lamp.position.set(p.x - 0.33, 1.72, z);
      lamp.name = `lamp:${c.id}`;
      this.group.add(lamp);
      const hit = this.hitBox(0.25, 0.5, PANEL_LEVER_SPACING * 0.95, p.x - 0.36, 1.48, z);
      const toggle = () => {
        const on = this.power.toggle(c.id);
        storyAudio.lever(on);
      };
      this.addInteractable(hit, {
        range: 2.6,
        label: () => `${c.name}  ${c.kw} kW  -  ${this.power.switches[c.id] ? 'ON' : 'OFF'}   [E / Click] switch`,
        onInteract: toggle,
        onClick: toggle,
      });
    });
    // main breaker (big red handle)
    const mz = z0 + circuits.length * PANEL_LEVER_SPACING + 0.15;
    const main = new THREE.Object3D();
    main.position.set(p.x - 0.36, 1.4, mz);
    const mh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.42, 0.12), std(0xa81e14, 0.2, 0xff2010));
    mh.position.y = 0.2;
    main.add(mh);
    this.group.add(main);
    this.mainHandle = main;
    const mhit = this.hitBox(0.3, 0.7, 0.4, p.x - 0.36, 1.5, mz);
    const reset = () => {
      if (!this.power.tripped) {
        storyAudio.lever(false);
        return;
      }
      if (this.power.reset()) {
        storyAudio.lever(true);
        audio.liftStop();
      } else {
        storyAudio.breakerPop();
        this.h.story.say({ who: 'self', text: 'It trips again at once. Too much load - switch something off first.' });
      }
    };
    this.addInteractable(mhit, {
      range: 2.6,
      label: () => (this.power.tripped ? '[E] Reset the MAIN BREAKER' : 'Main breaker - closed'),
      onInteract: reset,
      onClick: reset,
    });
  }

  private buildPanelScreen(): { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D } {
    const p = POWER_ROOM.panel;
    const [c, ctx] = makeCanvas(512, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.75), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    m.position.set(p.x - 0.31, 2.65, p.z);
    m.rotation.y = -Math.PI / 2;
    this.group.add(m);
    return { tex, ctx };
  }

  private buildGeneratorControls(): void {
    const g = POWER_ROOM.generator;
    // start button box on the side facing the room
    const btn = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.2), new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.5 }));
    btn.position.set(g.x + 0.4, 1.25, g.z - 1.08);
    this.group.add(btn);
    const red = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 12), new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff2010, emissiveIntensity: 1.5 }));
    red.rotation.x = Math.PI / 2;
    red.position.set(g.x + 0.4, 1.25, g.z - 1.2);
    this.group.add(red);
    this.genVib = btn;
    const hit = this.hitBox(4.4, 2.2, 2.4, g.x, 1.1, g.z);
    this.addInteractable(hit, {
      range: 4.5,
      label: () => {
        const p = this.power;
        const fuel = `${p.fuel.toFixed(1)} L`;
        if (this.carryId?.startsWith('can:')) return `[E] Pour the fuel can (+${CONFIG.story.fuelCanLitres} L)  -  tank ${fuel}`;
        if (p.cranking > 0) return 'Cranking...';
        if (p.running) return `Generator running  -  ${fuel}`;
        return p.fuel > 0 ? `[E] Start the generator  -  ${fuel}` : 'Generator - tank empty. Find fuel cans.';
      },
      onInteract: () => {
        const p = this.power;
        if (this.carryId?.startsWith('can:')) {
          p.addFuel(CONFIG.story.fuelCanLitres);
          this.dropCarry(true);
          audio.burst(500, 0.6, 1.2, 0.12, 0, 'lowpass');
          audio.tone('sine', 180, 120, 0.8, 0.05, 0.2);
          return;
        }
        if (!p.running && p.cranking <= 0) {
          if (p.start()) this.crankSound();
          else storyAudio.lever(false);
        }
      },
    });
    const bt = POWER_ROOM.battery;
    const bhit = this.hitBox(4.0, 2.3, 1.0, bt.x, 1.1, bt.z);
    this.addInteractable(bhit, {
      range: 4,
      label: () => `Battery bank  ${Math.round(this.power.battery * 100)} %  -  buffers peaks, charges from spare generator power`,
    });
  }

  private crankSound(): void {
    for (let i = 0; i < 5; i++) {
      audio.tone('sawtooth', 40, 55, 0.3, 0.08, i * 0.45);
      audio.burst(300, 0.8, 0.2, 0.1, i * 0.45, 'lowpass');
    }
  }

  private buildBoard(): { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D } {
    const b = STATUS_BOARD;
    const [c, ctx] = makeCanvas(768, 480);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const group = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.3, 2.15, 0.12), new THREE.MeshStandardMaterial({ color: 0x1d2328, roughness: 0.6, metalness: 0.4 }));
    frame.position.y = 2.4;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.94), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    screen.position.set(0, 2.4, 0.065);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.4, 0.16), frame.material);
    leg.position.y = 0.7;
    group.add(frame, screen, leg);
    group.position.set(b.x, 0, b.z);
    group.rotation.y = b.yaw;
    this.group.add(group);
    this.h.world.addCollider(b.x, b.z, 0.5, 0.5);
    return { tex, ctx };
  }

  private buildCarts(): void {
    for (const r of ROOM_LIST) {
      const cart = this.h.world.rooms.carts[r.id];
      if (!cart || !r.cart) continue;
      const st: CartState = { room: r, cart, load: null, mode: 'home', t: 0, from: new THREE.Vector3() };
      this.carts.push(st);
      // console post beside the rail at home
      const px = r.cart.homeX + r.side * 2.2;
      const pz = r.doorZ - 2.2;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.2, 0.3), new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.5 }));
      post.position.set(px, 0.6, pz);
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.4), new THREE.MeshStandardMaterial({ color: 0x1a1d20, emissive: 0xffa020, emissiveIntensity: 0.6 }));
      top.position.set(px, 1.35, pz);
      this.group.add(post, top);
      this.h.world.addCollider(px, pz, 0.4, 0.4);
      const hit = this.hitBox(0.6, 1.7, 0.6, px, 0.85, pz);
      this.addInteractable(hit, {
        range: 2.6,
        label: () => {
          if (!this.power.powered(r.circuit!)) return `Cart - no power (${this.circuitName(r.circuit!)})`;
          if (st.mode !== 'home') return 'Cart is on its way';
          if (!st.load) return 'Cart - load a heavy part first (E on the part)';
          return '[E] Send the cart to the assembly floor';
        },
        onInteract: () => {
          if (!this.power.powered(r.circuit!)) {
            this.h.story.call('cartNoPower', true);
            storyAudio.lever(false);
            return;
          }
          if (st.mode === 'home' && st.load) {
            st.mode = 'out';
            storyAudio.lever(true);
            this.h.story.call('cartSent');
          }
        },
      });
    }
  }

  private circuitName(id: string): string {
    return CONFIG.power.circuits.find((c) => c.id === id)?.name ?? id;
  }

  private buildWorkbench(): void {
    const w = WORKBENCH;
    const hit = this.hitBox(1.4, 1.6, 3.6, w.x, 1.0, w.z);
    this.addInteractable(hit, {
      range: 3,
      label: () => {
        if (!this.power.powered('workbench')) return 'Workbench - no power (Workbench circuit)';
        const t = this.repairCandidate();
        if (!t) return 'Workbench - put a damaged part on the repair pad';
        const item = store.state.items[t];
        return `[Hold E] Repair ${getDef(item.defId).name}  -  ${Math.round((item.damage ?? 0) * 100)} % damaged`;
      },
      onInteract: () => {
        if (!this.power.powered('workbench')) this.h.story.call('repairNoPower', true);
      },
      onHold: (dt) => this.repair(dt),
    });
  }

  private repairCandidate(): string | null {
    const s = store.state;
    let best: string | null = null;
    let worst = 0;
    for (const [uid, l] of Object.entries(s.loose)) {
      const d = s.items[uid]?.damage ?? 0;
      if (d <= 0 || this.h.life.isFrozen(uid)) continue;
      if (Math.hypot(l.x - WORKBENCH.padX, l.z - WORKBENCH.padZ) > WORKBENCH.padR) continue;
      if (d > worst) {
        worst = d;
        best = uid;
      }
    }
    return best;
  }

  private repair(dt: number): void {
    if (!this.power.powered('workbench')) return;
    const uid = this.repairCandidate();
    if (!uid) return;
    const item = store.state.items[uid];
    item.damage = Math.max(0, (item.damage ?? 0) - dt / CONFIG.power.repairSeconds);
    this.repairing = 0.15;
    this.repairTarget = uid;
    this.progress = 1 - (item.damage ?? 0);
    this.weldTimer -= dt;
    if (this.weldTimer <= 0) {
      this.weldTimer = 0.09 + Math.random() * 0.1;
      storyAudio.weld();
    }
    if (item.damage <= 0) {
      item.damage = undefined;
      audio.clunk(0.3);
      this.h.story.say({ who: 'self', text: `${getDef(item.defId).name}: patched.` });
    }
  }

  private buildItems(): void {
    const std = (c: number, e = 0, ec = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.2, emissive: ec, emissiveIntensity: e });
    for (const c of FUEL_CANS) {
      const g = fuelCanModel();
      g.position.set(c.x, c.y, c.z);
      g.rotation.y = c.x * 0.7;
      g.userData.home = { x: c.x, y: c.y, z: c.z, ry: c.x * 0.7 };
      this.group.add(g);
      this.items.set(c.id, g);
      this.addInteractable(g, {
        range: 2.6,
        label: () => (this.h.inventory.full ? 'Hands full (Q drops the item in hand)' : `[E] Pick up the fuel can (${CONFIG.story.fuelCanLitres} L)`),
        onInteract: () => {
          if (!g.visible) return;
          this.carry(c.id, g);
        },
      });
    }
    for (const b of BATTERIES) {
      const g = new THREE.Group();
      for (let i = 0; i < 2; i++) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.065, 8), std(0x2a2a2a, 0.6, 0x402800));
        m.position.set(i * 0.04, 0.033, 0);
        g.add(m);
      }
      const hit = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.25, 0.4), new THREE.MeshBasicMaterial({ visible: false }));
      g.add(hit);
      g.position.set(b.x, b.y, b.z);
      this.group.add(g);
      this.items.set(b.id, g);
      this.addInteractable(g, {
        range: 2.6,
        label: () => '[E] Take the batteries',
        onInteract: () => {
          const s = this.h.story.s;
          if (!s || !g.visible) return;
          s.taken.push(b.id);
          g.visible = false;
          s.flashlight = Math.min(1, s.flashlight + CONFIG.story.batteryPickup);
          storyAudio.pickup();
          this.h.story.say({ who: 'self', text: 'Fresh batteries for the flashlight.' });
        },
      });
    }
    const paper = std(0xb8b2a2, 0.5, 0x181610);
    for (const n of FACILITY_NOTES) {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.28), paper);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = n.x * 0.3;
      const hit = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.25, 0.45), new THREE.MeshBasicMaterial({ visible: false }));
      g.add(m, hit);
      g.position.set(n.x, n.y + 0.005, n.z);
      this.group.add(g);
      this.items.set(n.id, g);
      this.addInteractable(g, {
        range: 2.6,
        label: () => '[E] Read the note',
        onInteract: () => {
          const s = this.h.story.s;
          if (s && !s.taken.includes(n.id)) s.taken.push(n.id);
          this.h.story.findNote(n.note);
        },
      });
    }
  }

  // ------------------------------------------------------------ cockpit modules
  private buildModules(): void {
    for (const m of MODULE_SPOTS) {
      const id = m.module as ModuleId;
      const g = new THREE.Group();
      const model = moduleModel(id);
      const rest = moduleRest(id);
      model.position.y = rest.y;
      model.rotation.x = rest.rx;
      g.add(model);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 0.3;
      g.add(hit);
      g.position.set(m.x, m.y, m.z);
      g.rotation.y = m.x * 0.4;
      g.userData.home = { x: m.x, y: m.y, z: m.z, ry: m.x * 0.4 };
      g.userData.model = model;
      this.group.add(g);
      this.items.set(m.id, g);
      this.addInteractable(g, {
        range: 2.8,
        label: () => {
          if (this.h.story.s?.installed.includes(id)) return `${MODULES[id].name} - installed`;
          return this.h.inventory.full ? 'Hands full (Q drops the item in hand)' : `[E] Pick up: ${MODULES[id].name} (cockpit module${MODULES[id].required ? ', required' : ''})`;
        },
        onInteract: () => {
          if (!g.visible || this.h.story.s?.installed.includes(id)) return;
          if (this.carry(m.id, g)) this.h.story.call('moduleFound');
        },
      });
    }
    // the workstation: a capsule mock-up frame with a labelled socket per module
    const w = WORKSTATION;
    this.station = workstationModel();
    const st = this.station.group;
    st.position.set(w.x, 0, w.z);
    st.rotation.y = w.yaw;
    this.group.add(st);
    this.h.world.addCollider(w.x - 0.1, w.z, this.station.half.z * 2 - 0.4, this.station.half.x * 2);
    const hit = this.hitBox(3.2, 2.6, 3.2, w.x, 1.4, w.z);
    this.addInteractable(hit, {
      range: 4.2,
      label: () => {
        const s = this.h.story.s;
        if (!s) return '';
        if (this.installing) return 'Installing...';
        if (this.carryId?.startsWith('mod:')) return `[E] Install the ${MODULES[this.carryId.slice(4) as ModuleId].name}`;
        const missing = MODULE_IDS.filter((m) => MODULES[m].required && !s.installed.includes(m)).map((m) => MODULES[m].name);
        const opt = MODULE_IDS.filter((m) => !MODULES[m].required && s.installed.includes(m)).length;
        return missing.length ? `Cockpit workstation - missing: ${missing.join(', ')}` : `Cockpit ready  (${opt} of 4 optional modules)`;
      },
      onInteract: () => {
        const s = this.h.story.s;
        if (!s || this.installing || !this.carryId?.startsWith('mod:')) return;
        this.beginInstall(this.carryId.slice(4) as ModuleId);
      },
    });
  }

  /** Puts a module object into its socket pose (workstation-local). */
  private seatModule(id: ModuleId, obj: THREE.Object3D): void {
    const sk = this.station.sockets[id];
    const model = obj.userData.model as THREE.Object3D;
    model.position.set(0, 0, 0);
    model.rotation.set(0, 0, 0);
    this.station.group.add(obj);
    obj.scale.setScalar(1);
    obj.position.copy(sk.pos);
    obj.rotation.copy(sk.rot);
    obj.visible = true;
  }

  private refreshStation(): void {
    const installed = this.h.story.s?.installed ?? [];
    for (const id of MODULE_IDS) this.station.sockets[id].set(installed.includes(id) && this.installing?.id !== id);
    this.station.drawChecklist(installed.filter((i) => this.installing?.id !== i), MODULES);
  }

  private beginInstall(id: ModuleId): void {
    const s = this.h.story.s!;
    const obj = this.items.get(`mod:${id}`);
    if (!obj) return;
    this.h.inventory.remove(`mod:${id}`);
    if (!s.installed.includes(id)) s.installed.push(id);
    s.taken.push(`mod:${id}`);
    this.seatModule(id, obj);
    const sk = this.station.sockets[id];
    // start: held out in front of the open side, turned a little; it slides and rotates home
    const toQ = obj.quaternion.clone();
    const from = sk.pos.clone().add(new THREE.Vector3(-0.25, 0.3, 1.5));
    const fromQ = toQ.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, 0.9, 0.2)));
    obj.position.copy(from);
    obj.quaternion.copy(fromQ);
    this.installing = { id, obj, t: 0, from, fromQ, toQ, bolts: 0 };
    audio.tone('sine', 220, 140, 0.5, 0.06);
  }

  /** Slide (1.1 s), seat with a clunk, then four bolts tightened one after another. */
  private updateInstall(dt: number): void {
    const a = this.installing;
    if (!a) return;
    const SLIDE = 1.1;
    const before = a.t;
    a.t += dt;
    const sk = this.station.sockets[a.id];
    if (before < SLIDE) {
      const k = Math.min(1, a.t / SLIDE);
      const e = k * k * (3 - 2 * k);
      a.obj.position.lerpVectors(a.from, sk.pos, e);
      a.obj.position.y += Math.sin(e * Math.PI) * 0.12;
      a.obj.quaternion.slerpQuaternions(a.fromQ, a.toQ, e);
      if (a.t >= SLIDE) {
        a.obj.position.copy(sk.pos);
        a.obj.quaternion.copy(a.toQ);
        audio.clunk(0.5);
        audio.burst(900, 2, 0.08, 0.2);
      }
      return;
    }
    // bolts: a ratchet burst every 0.42 s, the module settles a hair with each
    const n = Math.floor((a.t - SLIDE - 0.15) / 0.42) + 1;
    while (a.bolts < Math.min(4, n)) {
      a.bolts++;
      for (let i = 0; i < 5; i++) audio.burst(2600 + i * 120, 6, 0.03, 0.16, i * 0.05);
      audio.tone('square', 190, 150, 0.05, 0.05, 0.27);
      a.obj.position.copy(sk.pos).add(new THREE.Vector3(0, -0.004 * (4 - a.bolts) * 0, 0));
    }
    if (a.bolts >= 4 && a.t > SLIDE + 0.15 + 0.42 * 3 + 0.35) {
      this.installing = null;
      audio.tone('sine', 660, 880, 0.14, 0.1);
      this.refreshStation();
      const s = this.h.story.s!;
      this.h.story.call('moduleInstalled');
      if (MODULE_IDS.every((m) => !MODULES[m].required || s.installed.includes(m))) this.h.story.call('cockpitReady');
    }
  }

  /** Are all required cockpit modules installed? */
  cockpitReady(): boolean {
    const s = this.h.story.s;
    return !!s && MODULE_IDS.every((m) => !MODULES[m].required || s.installed.includes(m));
  }

  // ------------------------------------------------------------ carrying (fuel cans, modules)
  /** The can / module in the player's hand (null when the hand holds something else). */
  private get carryId(): string | null {
    const h = this.h.inventory.held;
    return h && (h.startsWith('can:') || h.startsWith('mod:')) ? h : null;
  }

  /** Into the inventory: the world object disappears, the viewmodel shows it in the hand. */
  private carry(id: string, obj: THREE.Object3D): boolean {
    if (!this.h.inventory.add(id)) {
      this.h.story.say({ who: 'self', text: 'My hands are full.' });
      return false;
    }
    storyAudio.pickup();
    obj.visible = false;
    return true;
  }

  get hands(): string | null {
    return this.carryId;
  }

  /** Model for the viewmodel (modules are shown as themselves). */
  viewModel(id: string): THREE.Object3D | null {
    return this.items.get(id) ?? null;
  }

  /** Drop the item in hand at the feet (or consume it when poured / installed). */
  dropCarry(consumed: boolean): void {
    const id = this.carryId;
    const obj = id ? this.items.get(id) : null;
    if (!obj || !id) return;
    this.h.inventory.remove(id);
    this.group.add(obj);
    obj.scale.setScalar(1);
    if (consumed) {
      obj.visible = false;
      this.h.story.s?.taken.push(id);
      return;
    }
    const p = this.h.playerPos();
    const yaw = this.h.camera.rotation.y;
    obj.position.set(p.x - Math.sin(yaw) * 0.7, p.y, p.z - Math.cos(yaw) * 0.7);
    obj.rotation.set(0, yaw + 0.3, 0);
    obj.visible = true;
    audio.drop(0.1);
  }

  /** New game / load: every carried item goes back to where it lies in the world. */
  private returnItems(): void {
    for (const [id, obj] of this.items) {
      if (!id.startsWith('can:') && !id.startsWith('mod:')) continue;
      this.h.inventory.remove(id);
      const home = obj.userData.home as { x: number; y: number; z: number; ry: number } | undefined;
      if (obj.parent !== this.group) this.group.add(obj);
      obj.scale.setScalar(1);
      if (home) {
        obj.position.set(home.x, home.y, home.z);
        obj.rotation.set(0, home.ry, 0);
      }
    }
  }

  // ------------------------------------------------------------ heavy parts + carts
  /**
   * What E does on a loose part in story mode (null = normal pick up).
   * Heavy parts can only go on a cart (or, later, the crane).
   */
  partAction(uid: string): { label: string; act?: () => void } | null {
    const s = store.state;
    const item = s.items[uid];
    if (!item) return null;
    if (item.found === false) item.found = true;
    const def = getDef(item.defId);
    const dmg = item.damage ? `  (damaged ${Math.round(item.damage * 100)} %)` : '';
    if (!isHeavy(def)) return item.damage ? { label: `${def.name}${dmg} - [E] Pick up`, act: () => this.h.life.pickUp(uid) && this.pickedUp(uid) } : null;
    const l = s.loose[uid];
    const room = l ? roomAt(l.x, l.z) : null;
    const cs = room ? this.carts.find((c) => c.room.id === room.id) : null;
    if (cs && cs.mode === 'home' && !cs.load) {
      return {
        label: `${def.name}${dmg} - [E] Load onto the cart`,
        act: () => this.loadCart(cs, uid),
      };
    }
    if (cs && cs.load) return { label: `${def.name}${dmg} - the cart is already loaded` };
    return { label: `${def.name}${dmg} - too heavy to carry (use the crane)` };
  }

  /** The assembly picked a part up through partAction. */
  private pickedUp(uid: string): void {
    const item = store.state.items[uid];
    if (item?.damage) this.h.story.call('damagedPart');
  }

  private loadCart(cs: CartState, uid: string): void {
    if (!this.h.life.freeze(uid)) return;
    cs.load = uid;
    cs.mode = 'loading';
    cs.t = 0;
    const l = store.state.loose[uid];
    cs.from.set(l.x, l.y ?? 0, l.z);
    audio.tone('sine', 90, 60, 0.5, 0.2);
    const item = store.state.items[uid];
    if (item.damage) this.h.story.call('damagedPart');
  }

  private updateCarts(dt: number): void {
    let moving = 0;
    for (const cs of this.carts) {
      const r = cs.room;
      const cart = cs.cart;
      const powered = this.power.powered(r.circuit!);
      const speed = 2.0;
      if (cs.mode === 'loading' && cs.load) {
        cs.t = Math.min(1, cs.t + dt / 1.1);
        const k = cs.t * cs.t * (3 - 2 * cs.t);
        const l = store.state.loose[cs.load];
        const x = cs.from.x + (cart.x - cs.from.x) * k;
        const z = cs.from.z + (r.doorZ - cs.from.z) * k;
        const y = cs.from.y + (RailCart.bedY - cs.from.y) * k + Math.sin(k * Math.PI) * 0.6;
        this.h.life.placeFrozen(cs.load, x, y, z, l.rotY);
        if (cs.t >= 1) {
          cs.mode = 'home';
          audio.drop(0.6);
        }
      } else if (cs.mode === 'out' || cs.mode === 'back') {
        const target = cs.mode === 'out' ? r.cart!.bayX : r.cart!.homeX;
        if (powered) {
          const dir = Math.sign(target - cart.x);
          cart.x += dir * Math.min(Math.abs(target - cart.x), speed * dt);
          moving++;
          if (Math.abs(target - cart.x) < 1e-3) {
            if (cs.mode === 'out') {
              // unload beside the rail end, on the VAB floor
              if (cs.load) {
                const uid = cs.load;
                const l = store.state.loose[uid];
                this.h.life.placeFrozen(uid, cart.x, RailCart.bedY, r.doorZ, l.rotY);
                this.h.life.thaw(uid, -r.side * 2.4, 1.2, 0);
                const item = store.state.items[uid];
                if (item) item.found = true;
                cs.load = null;
                audio.liftStop();
              }
              cs.mode = 'back';
            } else {
              cs.mode = 'home';
              audio.liftStop();
            }
          }
        }
        cart.group.position.x = cart.x;
        if (cs.load) {
          const l = store.state.loose[cs.load];
          this.h.life.placeFrozen(cs.load, cart.x, RailCart.bedY, r.doorZ, l.rotY);
        }
      }
    }
    this.power.extra.cart = moving * CONFIG.power.extra.cartMoving;
    storyAudio.setMotor(moving ? 0.5 : 0);
  }

  // ------------------------------------------------------------ frame
  update(dt: number, time: number, active: boolean): void {
    const s = this.h.story.s;
    if (!s) return;
    const P = this.power;
    const wasLive = P.live;
    if (active) P.tick(dt);
    this.repairing -= dt;
    P.extra.repair = this.repairing > 0 && P.powered('workbench') ? CONFIG.power.extra.repairing : 0;
    for (const ev of P.drainEvents()) this.onPower(ev);
    if (!wasLive && P.live && P.started) this.vabStart = 1.3;

    // surges
    if (active && P.started) {
      this.surgeTimer -= dt;
      if (this.surgeTimer <= 0) {
        this.surgeTimer = this.nextSurge();
        this.surge();
      }
    }
    this.flickerT = Math.max(0, this.flickerT - dt);
    this.vabStart = Math.max(0, this.vabStart - dt);
    this.flicker = Math.max(this.flickerT > 0 ? 1 : 0, this.vabStart > 0 ? 0.8 : 0);

    // VAB lights with a fluorescent start-up flicker
    const vabOn = P.powered('vabLights');
    let target = vabOn ? 1 : 0;
    if (vabOn && this.flicker > 0 && Math.random() < 0.35 * this.flicker) target = Math.random() * 0.3;
    this.vabLevel += (target - this.vabLevel) * Math.min(1, dt * (target > this.vabLevel ? 18 : 10));
    this.h.world.setVabPower(this.vabLevel);
    if (vabOn && !s.flags.firstLight) {
      s.flags.firstLight = true;
      this.h.story.call('firstPower');
    }

    // zone power levels with a fluorescent start-up flicker; the light rig reads them
    const rooms = this.h.world.rooms;
    this.levels.vab = this.vabLevel;
    for (const z of ZONES) {
      if (z.id === 'vab') continue;
      const on = this.zoneOn(z);
      let want = on ? 1 : 0;
      if (on && this.flicker > 0 && Math.random() < 0.3) want = 0.2;
      const cur = this.levels[z.id] ?? 0;
      this.levels[z.id] = cur + (want - cur) * Math.min(1, dt * (want > cur ? 14 : 9));
    }
    for (const r of ROOM_LIST) {
      const on = r.circuit ? P.powered(r.circuit) : P.live && P.running;
      const door = rooms.doors[r.id];
      if (door) {
        // the door motor needs power; without it the door stays where it is
        if (on) door.target = 1;
        else door.target = door.open;
        door.setLamp(on ? this.lampGreen : this.lampRed);
      }
    }
    this.h.world.updateLights(dt, time, this.h.playerPos(), (z) => this.levels[z.id] ?? 0, (id) => (P.powered(id) ? 1 : 0));

    // panel levers + lamps
    for (const c of CONFIG.power.circuits) {
      const lever = this.levers[c.id];
      const want = P.switches[c.id] ? -0.6 : 0.6;
      lever.rotation.z += (want - lever.rotation.z) * Math.min(1, dt * 20);
      const lamp = this.group.getObjectByName(`lamp:${c.id}`) as THREE.Mesh | undefined;
      if (lamp) (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = P.powered(c.id) ? 2.5 : 0;
    }
    const mainWant = P.tripped ? 0.9 : -0.5;
    this.mainHandle.rotation.z += (mainWant - this.mainHandle.rotation.z) * Math.min(1, dt * 16);

    this.updateCarts(active ? dt : 0);
    this.updateInstall(active ? dt : 0);
    const bench = P.powered('workbench') ? 1 : 0;
    if (rooms.workbenchBulb) rooms.workbenchBulb.emissiveIntensity = bench * 5;

    // sounds: generator drone + vibration, hum near powered equipment
    const pp = this.h.playerPos();
    const g = POWER_ROOM.generator;
    const dg = Math.hypot(pp.x - g.x, pp.z - g.z);
    const inside = pp.x > 30;
    storyAudio.setGenerator(P.running ? Math.max(0.12, 1 - dg / 30) * (inside ? 1 : 0.45) : P.cranking > 0 ? 0.5 : 0);
    if (this.genVib && P.running) this.genVib.position.y = 1.25 + Math.sin(time * 60) * 0.004;
    const pnl = POWER_ROOM.panel;
    const dp = Math.hypot(pp.x - pnl.x, pp.z - pnl.z);
    storyAudio.setBuzz(P.live ? Math.max(0, 1 - dp / 8) + (vabOn ? 0.25 : 0) : 0);
    storyAudio.setWind(pp.z > 40 ? 0.5 : 0.18);

    // parts the player walks near are "found"; rooms the player cannot see into are hidden
    {
      const st = store.state;
      const vis: Partial<Record<RoomId, boolean>> = {};
      for (const r of ROOM_LIST) {
        vis[r.id] = rooms.roomVisible(r, pp.x, pp.z) || this.h.world.visibleIds.has(r.id);
        const g = rooms.interiors[r.id];
        if (g) g.visible = !!vis[r.id];
      }
      for (const [uid, l] of Object.entries(st.loose)) {
        const v = this.h.views.get(uid);
        if (!v) continue;
        const r = this.h.life.isFrozen(uid) ? null : roomAt(l.x, l.z);
        v.group.visible = r ? !!vis[r.id] : true;
      }
      this.foundTimer -= dt;
      if (this.foundTimer <= 0) {
        this.foundTimer = 0.5;
        for (const [uid, l] of Object.entries(st.loose)) {
          const it = st.items[uid];
          if (it && it.found === false && Math.hypot(l.x - pp.x, l.z - pp.z) < 7) it.found = true;
        }
      }
      const room = roomAt(pp.x, pp.z);
      if (room && room.id !== this.lastRoom) {
        this.lastRoom = room.id;
        if (room.id === 'power') this.h.story.setFlag('visitedPower');
      } else if (!room) this.lastRoom = null;
    }

    // displays
    this.boardTimer -= dt;
    if (this.boardTimer <= 0) {
      this.boardTimer = 0.4;
      this.drawBoard(s);
      this.drawPanelScreen();
    }
  }

  /** Is this zone's lighting circuit live? */
  private zoneOn(z: Zone): boolean {
    const P = this.power;
    if (z.power === 'none') return false;
    if (z.power === 'gen') return P.live && P.running;
    return P.powered(z.power);
  }

  private lampGreenMat: THREE.Material | null = null;
  private lampRedMat: THREE.Material | null = null;
  private get lampGreen(): THREE.Material {
    return (this.lampGreenMat ??= new THREE.MeshStandardMaterial({ color: 0x002000, emissive: 0x30ff60, emissiveIntensity: 2.4 }));
  }
  private get lampRed(): THREE.Material {
    return (this.lampRedMat ??= new THREE.MeshStandardMaterial({ color: 0x200000, emissive: 0xff2010, emissiveIntensity: 2.4 }));
  }

  /** Repair progress 0..1 while the workbench is in use (null when idle). */
  get repairProgress(): number | null {
    return this.repairing > 0 && this.repairTarget ? this.progress : null;
  }

  private onPower(ev: string): void {
    const story = this.h.story;
    if (ev === 'trip') {
      storyAudio.breakerPop();
      storyAudio.stinger();
      this.flickerT = 0.6;
      if (this.surgeCause) story.call('surge', !story.flag('said:surge'));
      else story.call('overload', true);
      this.surgeCause = false;
    } else if (ev === 'started') {
      story.call('generatorOn');
    } else if (ev === 'dry') {
      story.call('generatorDry', true);
      storyAudio.stinger();
    }
  }

  private surgeCause = false;

  /** A storm surge: lights flicker, or the main breaker trips (more on Hard). */
  surge(forceTrip = false): void {
    const trip = forceTrip || Math.random() < (this.difficulty === 'hard' ? 0.6 : 0.42);
    this.power.sag = 0.7;
    this.flickerT = 1.6;
    storyAudio.sparks(0.6);
    storyAudio.groan(1);
    if (trip && this.power.live) {
      this.surgeCause = true;
      this.power.trip();
    } else {
      this.h.story.call('surgeFlicker');
    }
  }

  // ------------------------------------------------------------ displays
  private drawBoard(s: StoryState): void {
    const { ctx, tex } = this.board;
    const P = this.power;
    const W = 768;
    const H = 480;
    const live = P.live;
    ctx.fillStyle = '#020608';
    ctx.fillRect(0, 0, W, H);
    const blue = live ? '#4fc3f7' : '#2a4a5a';
    ctx.strokeStyle = blue;
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, W - 16, H - 16);
    ctx.font = '700 34px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = blue;
    ctx.fillText('FACILITY POWER', 30, 56);
    ctx.font = '400 22px Consolas, monospace';
    ctx.fillStyle = s.timeLeft < 300 ? '#ff5a4f' : '#ffd166';
    ctx.textAlign = 'right';
    ctx.fillText(`STORM WAVE  ${fmtClock(s.timeLeft)}`, W - 30, 54);
    ctx.textAlign = 'left';
    const row = (label: string, value: string, y: number, color = '#d8f1ff') => {
      ctx.fillStyle = '#8fb3c4';
      ctx.font = '400 22px "Segoe UI", Arial, sans-serif';
      ctx.fillText(label, 30, y);
      ctx.fillStyle = color;
      ctx.font = '600 26px Consolas, monospace';
      ctx.fillText(value, 250, y);
    };
    const load = P.loadKW();
    const cap = P.capacityKW();
    row('GENERATOR', P.running ? `${P.genKW} kW  RUNNING` : P.cranking > 0 ? 'CRANKING' : 'STOPPED', 110, P.running ? '#6ee7a0' : '#ff5a4f');
    row('LOAD', `${load.toFixed(0)} kW / ${cap.toFixed(0)} kW`, 150, load > P.genAvailable() ? '#ffd166' : '#d8f1ff');
    row('DIESEL', `${P.fuel.toFixed(1)} L`, 190, P.fuel < 5 ? '#ff5a4f' : '#d8f1ff');
    row('BATTERY', `${Math.round(P.battery * 100)} %`, 230, P.battery < 0.2 ? '#ff5a4f' : '#d8f1ff');
    row('MAIN BREAKER', P.tripped ? 'TRIPPED - RESET AT PANEL' : 'CLOSED', 270, P.tripped ? '#ff5a4f' : '#6ee7a0');
    // load bar
    const bx = 30;
    const bw = W - 60;
    ctx.fillStyle = 'rgba(79,195,247,0.12)';
    ctx.fillRect(bx, 296, bw, 18);
    ctx.fillStyle = load > cap ? '#ff5a4f' : load > P.genAvailable() ? '#ffd166' : '#4fc3f7';
    ctx.fillRect(bx, 296, bw * Math.min(1, load / Math.max(1, P.genKW + CONFIG.power.batteryMaxKW)), 18);
    ctx.fillStyle = '#d8f1ff';
    ctx.fillRect(bx + bw * (P.genKW / (P.genKW + CONFIG.power.batteryMaxKW)), 290, 2, 30);
    // circuits
    ctx.font = '400 19px "Segoe UI", Arial, sans-serif';
    CONFIG.power.circuits.forEach((c, i) => {
      const x = 30 + (i % 2) * 360;
      const y = 352 + Math.floor(i / 2) * 32;
      const on = P.powered(c.id);
      ctx.fillStyle = on ? '#6ee7a0' : P.switches[c.id] ? '#ff5a4f' : '#55707e';
      ctx.fillRect(x, y - 14, 14, 14);
      ctx.fillStyle = '#c8dce6';
      ctx.fillText(`${c.name}  ${c.kw} kW`, x + 24, y);
    });
    tex.needsUpdate = true;
  }

  private drawPanelScreen(): void {
    const { ctx, tex } = this.panelScreen;
    const P = this.power;
    ctx.fillStyle = '#020608';
    ctx.fillRect(0, 0, 512, 256);
    ctx.font = '600 30px Consolas, monospace';
    ctx.fillStyle = P.tripped ? '#ff5a4f' : '#6ee7a0';
    ctx.fillText(P.tripped ? 'MAIN BREAKER OPEN' : 'MAIN BREAKER CLOSED', 20, 50);
    ctx.fillStyle = '#d8f1ff';
    ctx.font = '400 26px Consolas, monospace';
    ctx.fillText(`LOAD  ${P.loadKW().toFixed(0)} / ${P.capacityKW().toFixed(0)} kW`, 20, 110);
    ctx.fillText(`GEN   ${P.running ? P.genKW + ' kW' : 'OFF'}   ${P.fuel.toFixed(1)} L`, 20, 160);
    ctx.fillText(`BATT  ${Math.round(P.battery * 100)} %`, 20, 210);
    tex.needsUpdate = true;
  }

  /** Debug / tests: everything on without the walk. */
  debugPowerUp(): void {
    this.power.fuel = Math.max(this.power.fuel, 60);
    this.power.running = true;
    this.power.tripped = false;
    for (const id of ['vabLights', 'warehouse', 'bunker']) this.power.switches[id] = true;
    (this.power as unknown as { everStarted: boolean }).everStarted = true;
  }

  get roomsById(): typeof ROOMS {
    return ROOMS;
  }

  /** Story props are only there (and targetable) in story mode. */
  setActive(on: boolean): void {
    this.group.visible = on;
    if (!on) {
      this.returnItems();
      this.power = new PowerSystem('normal');
    }
  }
}
