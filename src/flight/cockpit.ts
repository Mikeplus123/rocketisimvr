/**
 * Story cockpit: the player sits in the crew capsule for the whole flight.
 *
 * - Cabin interior inside the capsule (a dark padded shell with trapezoid
 *   window cut-outs: the windows show the REAL flight scene outside).
 * - Main panel (one canvas texture): analog gauges, warning lamps, digital
 *   clock and the switches. Click a switch with the centre dot, or use its key.
 * - Control wheel (A / D, it turns) and throttle lever (Shift / Ctrl, detents
 *   at 0 / 70 / 100 %) as 3D meshes.
 * - Optional monitors (installed cockpit modules): external cameras (render
 *   target, 10 fps), fuel & engine, navigation (orbit diagram), guidance.
 * - Pre-launch checklist on a clipboard, with real consequences for skipped
 *   steps; the countdown starts when the engines are armed.
 * - Malfunctions (storm surges, overheating, stuck separators, fuel leaks from
 *   damaged tanks); more on Hard and with damaged parts.
 * - No autopilot: the player flies the gravity turn, Max-Q, staging and burns.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { storyAudio } from '../core/storyAudio';
import { Kit } from '../kit/kit';
import { bevelBox, lathe, rawBox } from '../parts/geo';
import { makeCanvas } from '../parts/textures';
import { LIB, drawEmblem } from '../world/materials';
import { CameraFeeds, FEEDS } from './feeds';
import { screenMaterial, type ScreenMat } from './screens';
import { moonPosition, type FlightSim } from '../sim/flight/flightSim';
import type { FlightScene } from './flightScene';

export type ModuleId = 'seat' | 'wheel' | 'throttle' | 'switches' | 'camera' | 'fuel' | 'nav' | 'guidance';

export const MODULES: Record<ModuleId, { name: string; required: boolean; drain: number }> = {
  seat: { name: 'Pilot seat', required: true, drain: 0 },
  wheel: { name: 'Control wheel', required: true, drain: 0 },
  throttle: { name: 'Throttle lever', required: true, drain: 0 },
  switches: { name: 'Main switch panel', required: true, drain: 0 },
  camera: { name: 'External camera monitor', required: false, drain: 0.6 },
  fuel: { name: 'Fuel & engine monitor', required: false, drain: 0.3 },
  nav: { name: 'Orbit / navigation monitor', required: false, drain: 0.4 },
  guidance: { name: 'Guidance computer', required: false, drain: 0.5 },
};
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];

export interface CockpitHost {
  /** Story act (2 = trans-lunar). */
  act(): number;
  modules(): string[];
  difficulty(): 'normal' | 'hard';
  /** Damage 0..1 of a part instance (story items). */
  damage(uid: string): number;
  /** Scripted Dr. Ruiz call (once per key). */
  call(key: string): void;
  /** Free line from Dr. Ruiz / the player's own thought. */
  ruiz(text: string): void;
  self(text: string): void;
  prompt(text: string): void;
  keyHelp(html: string | null): void;
}

type Ctl = 'main' | 'pumps' | 'guide' | 'arm' | 'ignite' | 'assist' | 'monitors' | 'breaker' | 'coast' | 'cover' | 'stage' | 'sep' | 'cam' | 'cam0' | 'cam1' | 'cam2' | 'cam3' | 'cam4' | 'camq';

interface Control {
  id: Ctl;
  label: string;
  key: string;
  /** Rect on the panel canvas (px). */
  x: number;
  y: number;
  w: number;
  h: number;
}

const PANEL_W = 1024;
const PANEL_H = 512;
const DEG = Math.PI / 180;

const CONTROLS: Control[] = [
  { id: 'main', label: 'MAIN POWER', key: '1', x: 18, y: 360, w: 104, h: 136 },
  { id: 'pumps', label: 'FUEL PUMPS', key: '2', x: 126, y: 360, w: 104, h: 136 },
  { id: 'guide', label: 'GUIDANCE ALIGN', key: '3', x: 234, y: 360, w: 104, h: 136 },
  { id: 'arm', label: 'ENGINE ARM', key: '4', x: 342, y: 360, w: 104, h: 136 },
  { id: 'ignite', label: 'IGNITION', key: '5', x: 452, y: 356, w: 118, h: 142 },
  { id: 'assist', label: 'STAB ASSIST', key: '6', x: 578, y: 360, w: 96, h: 136 },
  { id: 'monitors', label: 'MONITOR PWR', key: '7', x: 678, y: 360, w: 96, h: 136 },
  { id: 'breaker', label: 'BREAKER RESET', key: '8', x: 778, y: 360, w: 96, h: 136 },
  { id: 'coast', label: 'COAST', key: 'C', x: 878, y: 360, w: 128, h: 66 },
  { id: 'cam', label: 'CAM VIEW', key: 'V', x: 878, y: 430, w: 128, h: 66 },
  { id: 'cover', label: 'STAGE COVER', key: 'G', x: 870, y: 214, w: 140, h: 62 },
  { id: 'stage', label: 'STAGE', key: 'Space', x: 870, y: 278, w: 140, h: 72 },
  { id: 'sep', label: 'MANUAL SEP', key: 'H', x: 724, y: 214, w: 140, h: 136 },
];

/** Buttons under the CAMERAS display (rects on its 512 x 64 canvas). */
const CAM_BUTTONS: Control[] = [
  ...FEEDS.map((f, i) => ({ id: `cam${i}` as Ctl, label: `CAMERA ${i + 1} - ${f}`, key: '', x: 4 + i * 85, y: 4, w: 81, h: 56 })),
  { id: 'camq', label: 'ALL CAMERAS', key: '', x: 429, y: 4, w: 79, h: 56 },
];

function canvasTex(w: number, h: number): { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D } {
  const [c, ctx] = makeCanvas(w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, ctx };
}

export class Cockpit {
  readonly root = new THREE.Group();
  private sim: FlightSim | null = null;
  private fs: FlightScene;
  // switches
  main = false;
  pumps = false;
  guideAligned = false;
  armed = false;
  ignited = false;
  assist = true;
  monitors = true;
  coast = false;
  coverOpen = false;
  /** Main breaker of the capsule bus tripped by a surge: monitors dark until reset. */
  breaker = false;
  sepStuck = false;
  battery = 1;
  engineTemp = 0;
  /** Radiation dose from the Van Allen belts (units, see CONFIG.story.radiation). */
  dose = 0;
  /** Current dose rate (units / hour). */
  doseRate = 0;
  private lastSimTime = 0;
  private predT = 0;
  /** Latest coasting prediction (act 2): closest approach to the Moon. */
  prediction: ReturnType<FlightSim['predictMoon']> | null = null;
  private overT = 0;
  /** Overheat malfunction: extra heating that fades over ~40 s. */
  private heatBoost = 0;
  private alignT = 0;
  // look
  private yaw = 0;
  private pitch = 0.04;
  private hover: Control | null = null;
  // meshes
  private panel: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; mesh: THREE.Mesh };
  private clip: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D };
  /** The three displays: CAMERAS, FLIGHT, MISSION MAP (canvas pages behind the screen shader). */
  private disp = {} as Record<'cam' | 'flight' | 'map', { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; mesh: THREE.Mesh; s: ScreenMat }>;
  private camBar: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; mesh: THREE.Mesh };
  /** External cameras (render targets shown on the CAMERAS display). */
  readonly feeds: CameraFeeds;
  private ledMat: THREE.MeshStandardMaterial;
  /** Physical controls on the console: a small spring per control animates the click. */
  private sw: Partial<Record<Ctl, { obj: THREE.Object3D; pos: number; vel: number; kind: 'toggle' | 'push' | 'guard' | 'pull'; z0: number }>> = {};
  private kick: Partial<Record<Ctl, number>> = {};
  /** Storm interference on the displays 0..1; a surge glitches them before the breaker trips. */
  private glitch = 0;
  private surgeT = 0;
  private glitchT = 6;
  private glitchPulse = 0;
  /** Flown path for the mission map: [downrange km, altitude km]. */
  private trail: Array<[number, number]> = [];
  private trailT = 0;
  private time = 0;
  private wheel = new THREE.Group();
  private lever = new THREE.Group();
  private light: THREE.PointLight;
  private eye = new THREE.Vector3(-0.38, -0.3, 0);
  private drawT = 0;
  private malT = 30;
  private leakUid: string | null = null;
  private alarmT = 0;
  private ray = new THREE.Raycaster();
  private basis = new THREE.Quaternion();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private said = new Set<string>();
  /** Time warp wanted by the COAST switch. */
  warp = 1;
  /** Set by the flight mode while the debug autopilot flies. */
  noMalfunctions = false;
  /** The pre-launch countdown may run (engines armed). */
  get countdownGo(): boolean {
    return this.armed;
  }

  constructor(fs: FlightScene, private host: CockpitHost) {
    this.fs = fs;
    this.panel = { ...canvasTex(PANEL_W, PANEL_H), mesh: null as unknown as THREE.Mesh };
    this.clip = canvasTex(256, 360);
    this.camBar = { ...canvasTex(512, 64), mesh: null as unknown as THREE.Mesh };
    this.feeds = new CameraFeeds(fs);
    // cabin LEDs follow the bus power, so they need their own (single, shared) instance
    this.ledMat = (LIB().ledStrip as THREE.MeshStandardMaterial).clone();
    this.light = new THREE.PointLight(0xdfeaff, 0, 4, 1.5);
    this.ray.layers.enable(1);
    this.build();
    fs.scene.add(this.light);
  }

  // ------------------------------------------------------------ build
  /** Inner wall radius of the capsule at height y (a cone, like the hull). */
  private wallR(y: number): number {
    return 1.2 - 0.78 * ((y + 1.25) / 2.35);
  }

  /**
   * The cabin, built with the model kit: white curved panels, a wide window of
   * three large panes, a dashboard with three displays, the switch console,
   * wheel, throttle and the edges of the seat. Capsule frame: +Y = nose,
   * +X = the window side.
   */
  private build(): void {
    const r = this.root;
    const L = LIB();
    const R = (y: number): number => this.wallR(y);
    const YS = -0.4; // window sill
    const YH = 0.52; // window header
    const WA = 1.0; // half angle of the window
    const X = Math.PI / 2; // lathe angle of the capsule's +X
    const k = new Kit();
    // ---- shell (profiles run top-down = facing inward), with the window opening
    k.add('cabinGray', lathe([[R(-0.78), -0.78], [1.2, -1.25]], { segments: 48, uvScale: 2 }));
    k.add('cabinWhite', lathe([[R(YS), YS], [R(-0.78), -0.78]], { segments: 48, uvScale: 2 }));
    k.add('cabinWhite', lathe([[R(YH), YH], [R(YS), YS]], { segments: 36, uvScale: 2, arc: Math.PI * 2 - 2 * WA, arcStart: X + WA }));
    k.add('cabinWhite', lathe([[0.42, 1.1], [R(YH), YH]], { segments: 48, uvScale: 2 }));
    k.add('graphite', new THREE.CircleGeometry(1.2, 40), { rx: -Math.PI / 2, y: -1.24 });
    k.add('cabinGray', new THREE.CircleGeometry(0.42, 24), { rx: Math.PI / 2, y: 1.09 });
    k.add('graphite', lathe([[R(-0.78) - 0.01, -0.76], [R(-0.78) - 0.01, -0.8]], { segments: 48 }));
    // slim window frame: sill, header, two end posts and two mullions = three large panes
    for (const y of [YS, YH]) {
      k.add('graphite', lathe([[R(y) - 0.025, y + 0.035], [R(y) - 0.025, y - 0.035]], { segments: 30, arc: 2 * WA + 0.08, arcStart: X - WA - 0.04 }));
    }
    const tilt = -Math.atan2(R(YS) - R(YH), YH - YS);
    const postLen = Math.hypot(R(YS) - R(YH), YH - YS) + 0.05;
    const rm = (R(YS) + R(YH)) / 2 - 0.02;
    for (const [th, w] of [[X - WA, 0.07], [X + WA, 0.07], [X - WA / 3, 0.028], [X + WA / 3, 0.028]]) {
      k.add('graphite', rawBox(w, postLen, 0.05), { x: Math.sin(th) * rm, y: (YS + YH) / 2, z: Math.cos(th) * rm, ry: th, rx: tilt });
    }
    // ---- dashboard under the sill: glare shield + a face that wraps around the pilot
    const rs = R(YS);
    k.add('graphite', lathe(
      [[rs - 0.01, YS - 0.03], [rs - 0.15, YS - 0.04], [rs - 0.19, YS - 0.09], [rs - 0.2, -0.92], [rs - 0.12, -1.24]],
      { segments: 30, arc: 2.6, arcStart: X - 1.3, sharp: 0.6 },
    ));
    // side consoles and the seat (only its edges are in view)
    for (const sz of [-1, 1]) {
      k.t('trimGraphite', 'panel', 0.62, 0.44, 0.2, -0.05, -1.0, sz * 0.46).b('graphite', 0.66, 0.03, 0.24, -0.05, -0.775, sz * 0.46);
      k.b('fabric', 0.46, 0.05, 0.08, -0.42, -0.72, sz * 0.3).b('graphite', 0.05, 0.2, 0.05, -0.3, -0.83, sz * 0.3);
    }
    k.b('fabric', 0.5, 0.1, 0.48, -0.5, -0.92, 0).b('fabric', 0.12, 0.85, 0.48, -0.82, -0.5, 0, { rz: -0.12 }).b('fabric', 0.1, 0.22, 0.3, -0.74, 0.02, 0);
    k.b('graphite', 0.2, 0.08, 0.14, -0.1, -0.74, 0.46).raw('accentBlue', 0.12, 0.01, 0.08, -0.1, -0.698, 0.46);
    // bezels behind the displays and the switch panel
    const place = (o: THREE.Object3D, x: number, y: number, z: number): void => {
      o.position.set(x, y, z);
      o.lookAt(this.eye);
      o.updateMatrix();
    };
    const tmp = new THREE.Object3D();
    const bezel = (x: number, y: number, z: number, w: number, h: number): void => {
      place(tmp, x, y, z);
      tmp.translateZ(-0.02);
      tmp.updateMatrix();
      k.add('graphite', bevelBox(w + 0.05, h + 0.05, 0.034, 0.016).applyMatrix4(tmp.matrix));
    };
    const D: Record<'cam' | 'flight' | 'map', [number, number, number, number]> = {
      flight: [0.57, -0.645, 0, 0.42], cam: [0.36, -0.645, -0.4, 0.36], map: [0.36, -0.645, 0.4, 0.36],
    };
    for (const [x, y, z, w] of Object.values(D)) bezel(x, y, z, w, w * 0.75);
    bezel(0.2, -1.0, 0, 0.9, 0.45);
    const cabin = k.done('cabin');
    cabin.traverse((o) => {
      o.castShadow = false;
      o.receiveShadow = false;
    });
    r.add(cabin);

    // ---- soft LED strips (own material: they follow the bus power)
    const led = (g: THREE.BufferGeometry): void => void r.add(new THREE.Mesh(g, this.ledMat));
    led(lathe([[R(YH + 0.09) - 0.012, YH + 0.1], [R(YH + 0.09) - 0.012, YH + 0.075]], { segments: 30, arc: 2 * WA, arcStart: X - WA }));
    led(lathe([[rs - 0.165, YS - 0.052], [rs - 0.177, YS - 0.062]], { segments: 30, arc: 2.2, arcStart: X - 1.1 }));
    led(new THREE.TorusGeometry(0.37, 0.008, 6, 40).rotateX(Math.PI / 2).translate(0, 1.07, 0));

    // ---- three displays in a row: CAMERAS, FLIGHT, MISSION MAP
    for (const key of ['cam', 'flight', 'map'] as const) {
      const [x, y, z, w] = D[key];
      const t = canvasTex(512, 384);
      const s = screenMaterial(t.tex);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.75), s.mat);
      place(m, x, y, z);
      r.add(m);
      this.disp[key] = { ...t, mesh: m, s };
    }
    // camera select buttons under the CAMERAS display
    const cm = this.disp.cam.mesh;
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.045), new THREE.MeshBasicMaterial({ map: this.camBar.tex, toneMapped: false }));
    bar.position.copy(cm.position);
    bar.quaternion.copy(cm.quaternion);
    bar.translateY(-0.17);
    bar.translateZ(0.012);
    r.add(bar);
    this.camBar.mesh = bar;

    // ---- centre console: the switch panel (canvas, backlit labels) with physical controls on it
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.45), new THREE.MeshBasicMaterial({ map: this.panel.tex, toneMapped: false }));
    place(pm, 0.2, -1.0, 0);
    r.add(pm);
    this.panel.mesh = pm;
    const at = (c: Control, dy = 0): [number, number] => [((c.x + c.w / 2) / PANEL_W - 0.5) * 0.9, (0.5 - (c.y + c.h / 2 + dy) / PANEL_H) * 0.45];
    const zc = (rad: number, h: number, seg = 16): THREE.BufferGeometry => new THREE.CylinderGeometry(rad, rad, h, seg).rotateX(Math.PI / 2);
    for (const c of CONTROLS) {
      let obj: THREE.Object3D;
      let kind: 'toggle' | 'push' | 'guard' | 'pull' = 'push';
      if (c.id === 'ignite') {
        const [x, y] = at(c, -8);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.004, 6, 24), L.safetyYellow);
        ring.position.set(x, y, 0.003);
        pm.add(ring);
        obj = new THREE.Mesh(zc(0.029, 0.016, 24), L.emergencyRed);
        obj.position.set(x, y, 0.011);
      } else if (c.id === 'stage') {
        const [x, y] = at(c, -14);
        obj = new THREE.Mesh(bevelBox(0.05, 0.03, 0.014, 0.004), L.safetyYellow);
        obj.position.set(x, y, 0.009);
      } else if (c.id === 'cover') {
        // the red guard over the STAGE button, hinged at its top edge
        const [x, y] = at(CONTROLS.find((q) => q.id === 'stage')!, -14);
        kind = 'guard';
        obj = new THREE.Group();
        obj.position.set(x, y + 0.024, 0.006);
        const lid = new THREE.Mesh(bevelBox(0.066, 0.046, 0.024, 0.005), L.emergencyRed);
        lid.position.set(0, -0.024, 0.012);
        obj.add(lid);
      } else if (c.id === 'sep') {
        const [x, y] = at(c, -14);
        kind = 'pull';
        obj = new THREE.Group();
        obj.position.set(x, y, 0.012);
        const handle = new THREE.Mesh(bevelBox(0.07, 0.016, 0.016, 0.004), L.safetyYellow);
        handle.position.z = 0.014;
        obj.add(handle, new THREE.Mesh(zc(0.006, 0.028, 8), L.brushedSteel));
      } else if (c.id === 'coast' || c.id === 'cam') {
        const [x, y] = at(c);
        obj = new THREE.Mesh(bevelBox(0.03, 0.02, 0.01, 0.003), L.paintGray);
        obj.position.set(x + 0.03, y, 0.007);
      } else {
        const [x, y] = at(c, -12);
        kind = 'toggle';
        const nut = new THREE.Mesh(zc(0.011, 0.006, 6), L.brushedSteel);
        nut.position.set(x, y, 0.003);
        pm.add(nut);
        obj = new THREE.Group();
        obj.position.set(x, y, 0.004);
        obj.add(new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.005, 0.036, 8).rotateX(Math.PI / 2).translate(0, 0, 0.02), L.brushedSteel));
        obj.add(new THREE.Mesh(new THREE.SphereGeometry(0.0055, 10, 8).translate(0, 0, 0.038), L.brushedSteel));
      }
      pm.add(obj);
      this.sw[c.id] = { obj, pos: 0, vel: 0, kind, z0: obj.position.z };
    }
    // checklist clipboard on the left console
    const clip = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.224), new THREE.MeshBasicMaterial({ map: this.clip.tex, color: 0x8f8f88, toneMapped: false }));
    place(clip, 0.0, -0.72, -0.54);
    r.add(clip);

    // ---- control wheel on its column
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.014, 8, 32, Math.PI * 1.5), L.rubber);
    rim.rotation.z = -Math.PI * 0.25;
    const spoke = new THREE.Mesh(bevelBox(0.26, 0.03, 0.02, 0.006), L.brushedSteel);
    const hub = new THREE.Mesh(zc(0.032, 0.04, 16), L.graphite);
    const boss = new THREE.Mesh(zc(0.012, 0.045, 10), L.accentBlue);
    this.wheel.add(rim, spoke, hub, boss);
    const mount = new THREE.Group();
    place(mount, 0.02, -0.76, 0);
    mount.add(this.wheel);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.42, 10), L.graphite);
    column.position.set(0.16, -0.93, 0);
    column.rotation.z = 0.9;
    r.add(mount, column);

    // ---- throttle lever on the left console
    const base = new THREE.Mesh(bevelBox(0.18, 0.05, 0.1, 0.01), L.graphite);
    base.position.set(-0.22, -0.74, -0.46);
    const arm = new THREE.Mesh(bevelBox(0.02, 0.18, 0.02, 0.004), L.brushedSteel);
    arm.position.y = 0.09;
    const grip = new THREE.Mesh(bevelBox(0.05, 0.045, 0.085, 0.012), L.safetyOrange);
    grip.position.y = 0.19;
    this.lever.add(arm, grip);
    this.lever.position.set(-0.22, -0.73, -0.46);
    r.add(base, this.lever);

    // the cabin lives on layer 1: the external feed cameras only see layer 0
    r.traverse((o) => o.layers.set(1));
    this.light.position.set(0, 0.4, 0);
  }

  // ------------------------------------------------------------ lifecycle
  /** A new flight: sit in the capsule of this rocket. */
  begin(sim: FlightSim, capsuleUid: string | null): void {
    this.sim = sim;
    this.main = this.pumps = this.guideAligned = this.armed = this.ignited = false;
    this.assist = true;
    this.monitors = true;
    this.coast = false;
    this.coverOpen = false;
    this.breaker = false;
    this.sepStuck = false;
    this.battery = 1;
    this.engineTemp = 0;
    this.dose = 0;
    this.doseRate = 0;
    this.lastSimTime = sim.time;
    this.prediction = null;
    this.predT = 0;
    this.overT = 0;
    this.heatBoost = 0;
    this.alignT = 0;
    this.yaw = 0;
    this.pitch = 0.04;
    this.malT = this.nextMalfunction();
    this.said.clear();
    this.warp = 1;
    this.leakUid = null;
    sim.thrustScale = this.damagedThrust();
    sim.input.throttle = 0;
    sim.input.sas = 'hold';
    const g = capsuleUid ? this.fs.partGroup(capsuleUid) : null;
    if (g) g.add(this.root);
    else this.fs.body.add(this.root);
    this.root.visible = true;
    this.fs.camera.layers.enable(1);
    this.trail = [];
    this.trailT = sim.time;
    this.glitch = this.glitchPulse = this.surgeT = 0;
    this.feeds.select(0);
    for (const s of Object.values(this.sw)) {
      if (!s) continue;
      s.pos = 0;
      s.vel = 0;
    }
    this.host.keyHelp('<kbd>1</kbd>-<kbd>8</kbd> switches &nbsp; <kbd>Click</kbd> panel &nbsp; <kbd>Shift</kbd>/<kbd>Ctrl</kbd> throttle &nbsp; <kbd>A</kbd>/<kbd>D</kbd> wheel &nbsp; <kbd>G</kbd> stage cover &nbsp; <kbd>Space</kbd> stage &nbsp; <kbd>H</kbd> manual sep &nbsp; <kbd>C</kbd> coast &nbsp; <kbd>V</kbd> cameras');
    this.host.call('cockpitIn');
  }

  end(): void {
    this.root.removeFromParent();
    this.light.intensity = 0;
    this.host.keyHelp(null);
    this.host.prompt('');
    storyAudio.setMotor(0);
  }

  has(m: ModuleId): boolean {
    return this.host.modules().includes(m);
  }

  private nextMalfunction(): number {
    const rate = CONFIG.story.malfunctionsPerMinute[this.host.difficulty()];
    return (60 / Math.max(0.05, rate)) * (0.5 + Math.random());
  }

  /** Damaged engines push less (average damage of the engines that will burn). */
  private damagedThrust(): number {
    const sim = this.sim!;
    let d = 0;
    let n = 0;
    for (const p of sim.vehicle.list) {
      if (!p.def.engine) continue;
      d += this.host.damage(p.uid);
      n++;
    }
    return n ? 1 - 0.3 * (d / n) : 1;
  }

  /** Bus power: main switch on and battery left. */
  private get bus(): boolean {
    return this.main && this.battery > 0;
  }

  private get screens(): boolean {
    return this.bus && this.monitors && !this.breaker;
  }

  // ------------------------------------------------------------ controls
  private press(id: Ctl): void {
    const sim = this.sim!;
    this.kick[id] = 0.16;
    if (id !== 'main' && !this.bus && id !== 'sep') {
      audio.tick(0.4);
      this.once('dead', () => this.host.self('Nothing. Main power first.'));
      return;
    }
    switch (id) {
      case 'main':
        this.main = !this.main;
        storyAudio.lever(this.main);
        if (this.main) audio.scan();
        break;
      case 'pumps':
        this.pumps = !this.pumps;
        storyAudio.lever(this.pumps);
        if (this.pumps) audio.burst(400, 0.7, 1.2, 0.1, 0, 'lowpass');
        break;
      case 'guide':
        if (!this.has('guidance')) {
          this.host.self('No guidance computer installed. That switch does nothing.');
          audio.tick(0.5);
          break;
        }
        storyAudio.lever(true);
        if (!this.guideAligned) this.alignT = 3;
        break;
      case 'arm':
        this.armed = !this.armed;
        storyAudio.lever(this.armed);
        if (this.armed && sim.phase === 'prelaunch') {
          this.host.call('armed');
          if (!this.pumps) this.once('armNoPumps', () => this.host.self('Armed. Fuel pumps... are they on?'));
        }
        break;
      case 'ignite':
        this.ignite();
        break;
      case 'assist':
        this.assist = !this.assist;
        storyAudio.lever(this.assist);
        break;
      case 'monitors':
        this.monitors = !this.monitors;
        storyAudio.lever(this.monitors);
        break;
      case 'breaker':
        storyAudio.lever(true);
        if (this.breaker) {
          this.breaker = false;
          audio.scan();
        }
        break;
      case 'coast':
        this.coast = !this.coast;
        storyAudio.lever(this.coast);
        break;
      case 'cam':
        this.feeds.next();
        audio.tick(1);
        break;
      case 'cam0':
      case 'cam1':
      case 'cam2':
      case 'cam3':
      case 'cam4':
        this.feeds.select(Number(id.slice(3)));
        audio.tick(1);
        break;
      case 'camq':
        this.feeds.quad = !this.feeds.quad;
        audio.tick(1);
        break;
      case 'cover':
        this.coverOpen = !this.coverOpen;
        audio.release(0.2);
        break;
      case 'stage':
        this.stage();
        break;
      case 'sep':
        if (this.sepStuck) {
          this.sepStuck = false;
          audio.bang(0.4, 0.3);
          if (sim.stage()) this.host.ruiz('Manual separation - good. It\'s gone.');
        } else audio.tick(0.5);
        break;
    }
  }

  /** IGNITION: the engines light only with armed engines and running fuel pumps. */
  private ignite(): void {
    const sim = this.sim!;
    audio.click();
    if (sim.phase !== 'prelaunch' || this.ignited) return;
    if (!this.armed) {
      this.host.self('The engines are not armed.');
      return;
    }
    if (!this.pumps) {
      audio.error();
      this.host.call('noPumps');
      return;
    }
    if (this.countdownLeft > 3.2) {
      this.host.self('Not yet. Ignition at T-3.');
      return;
    }
    this.ignited = true;
    sim.ignite();
    if (sim.input.throttle < 0.5) this.host.call('lowThrottle');
  }

  /** Seconds left on the countdown (set by the flight mode). */
  countdownLeft = 10;

  private stage(): void {
    const sim = this.sim!;
    if (!this.coverOpen) {
      this.host.self('The stage switch is under its guard. Lift the cover first (G).');
      audio.tick(0.5);
      return;
    }
    if (sim.phase !== 'flight' || !sim.vehicle.hasNextStage) {
      audio.error();
      return;
    }
    // stuck separators: likelier on Hard and with damaged separators
    const chance = (this.host.difficulty() === 'hard' ? 0.18 : 0.08) + this.sepDamage() * 0.5;
    if (!this.sepStuck && Math.random() < chance) {
      this.sepStuck = true;
      storyAudio.alarm(1);
      this.host.call('sepStuck');
      return;
    }
    if (sim.stage()) {
      this.coverOpen = false;
      sim.thrustScale = this.damagedThrust();
    }
  }

  private sepDamage(): number {
    const sim = this.sim!;
    let d = 0;
    for (const p of sim.vehicle.list) if (p.def.structure?.separator && p.attached) d = Math.max(d, this.host.damage(p.uid));
    return d;
  }

  private once(key: string, fn: () => void): void {
    if (this.said.has(key)) return;
    this.said.add(key);
    fn();
  }

  // ------------------------------------------------------------ frame
  /**
   * @param controls the player may act (pointer captured, no menu)
   * @param look mouse movement since last frame
   */
  update(dt: number, controls: boolean, input: Input, look: { x: number; y: number }, flying: boolean): void {
    const sim = this.sim;
    if (!sim) return;
    // ---- look around the cabin (limited)
    this.yaw = THREE.MathUtils.clamp(this.yaw - look.x * 0.0022, -1.35, 1.35);
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * 0.0022, -1.0, 1.05);

    // ---- keys
    if (controls) {
      const keys: Array<[Parameters<Input['wasPressed']>[0], Ctl]> = [
        ['sw1', 'main'], ['sw2', 'pumps'], ['sw3', 'guide'], ['sw4', 'arm'], ['sw5', 'ignite'],
        ['sw6', 'assist'], ['sw7', 'monitors'], ['sw8', 'breaker'], ['camera', 'coast'], ['extCam', 'cam'],
        ['cover', 'cover'], ['stage', 'stage'], ['manualSep', 'sep'],
      ];
      for (const [a, c] of keys) if (input.wasPressed(a)) this.press(c);
      // throttle lever with detents
      const t0 = sim.input.throttle;
      // the lever is mechanical: it works without bus power
      if (input.isDown('throttleUp')) sim.input.throttle = Math.min(1, sim.input.throttle + dt * 0.5);
      if (input.isDown('throttleDown')) sim.input.throttle = Math.max(0, sim.input.throttle - dt * 0.5);
      if (input.wasPressed('throttleFull')) sim.input.throttle = 1;
      if (input.wasPressed('throttleCut')) sim.input.throttle = 0;
      for (const d of [0, 0.7, 1]) {
        if ((t0 - d) * (sim.input.throttle - d) < 0 || (sim.input.throttle === d && t0 !== d)) audio.tick(1);
      }
      // the wheel: pitch
      const want = flying ? (input.isDown('pitchEast') ? 1 : 0) - (input.isDown('pitchWest') ? 1 : 0) : 0;
      sim.input.pitch += (want - sim.input.pitch) * Math.min(1, dt * (want === 0 ? 7 : 3.2));
      if (Math.abs(sim.input.pitch) < 0.02) sim.input.pitch = 0;
      // clicking the panel
      this.updateHover();
      if (this.hover && (input.wasPressed('primary') || input.wasPressed('interact'))) this.press(this.hover.id);
    } else {
      this.hover = null;
    }
    // COAST with the guidance computer: hold the nose on the direction of travel
    const pro = this.coast && this.has('guidance') && this.guideAligned && this.bus;
    sim.progradeAllowed = pro;
    sim.input.sas = pro ? 'prograde' : 'hold';
    sim.setAssist(this.assist && this.bus);
    this.host.prompt(this.hover ? `${this.hover.label}  [${this.hover.key ? `${this.hover.key} / ` : ''}Click]` : '');

    // ---- meshes follow the controls
    this.time += dt;
    this.wheel.rotation.z += ((-sim.input.pitch * 0.9) - this.wheel.rotation.z) * Math.min(1, dt * 12);
    this.lever.rotation.z = THREE.MathUtils.lerp(0.55, -0.55, sim.input.throttle);
    const alarm = this.alarmT > 0;
    this.light.intensity = this.bus ? (alarm && Math.sin(performance.now() / 120) > 0 ? 0.25 : 0.45) : 0.06;
    this.light.color.setHex(alarm ? 0xff4030 : 0xdfeaff);
    this.root.getWorldPosition(this.light.position);
    this.ledMat.emissiveIntensity = this.bus ? 1.1 : 0.03;
    this.ledMat.emissive.setHex(alarm ? 0xff5040 : 0xdfeeff);
    this.animateSwitches(Math.min(dt, 0.033));

    // ---- systems
    if (flying || sim.phase === 'prelaunch') this.systems(dt, sim, flying);

    // ---- storm interference on the displays: short random glitches, a hard one before a surge trips the bus
    this.glitchPulse = Math.max(0, this.glitchPulse - dt * 3);
    this.glitchT -= dt;
    if (this.glitchT <= 0) {
      this.glitchT = 5 + Math.random() * 9;
      this.glitchPulse = 0.5 + Math.random() * 0.4;
    }
    this.glitch = Math.max(this.surgeT > 0 ? 1 : 0, this.glitchPulse);
    const onK = this.screens ? 1 : 0;
    for (const key of ['cam', 'flight', 'map'] as const) {
      const u = this.disp[key].s.u;
      u.uTime.value = this.time;
      u.uGlitch.value = this.glitch;
      u.uOn.value += (onK - u.uOn.value) * Math.min(1, dt * 10);
    }
    // flown path for the mission map (sim time, so time warp counts)
    if (sim.liftedOff && sim.time - this.trailT > 2) {
      this.trailT = sim.time;
      this.trail.push([this.downrange(sim), sim.alt / 1000]);
      if (this.trail.length > 400) this.trail.shift();
    }

    // ---- displays (~10 Hz)
    this.drawT -= dt;
    if (this.drawT <= 0) {
      this.drawT = 0.1;
      this.drawPanel(sim);
      this.drawClipboard(sim);
      this.drawCamBar();
      if (this.screens) {
        this.drawFlight(sim);
        this.drawMap(sim);
        this.syncCamDisplay(sim);
      }
    }
  }

  /** Levers flip, buttons sink, the guard swings: a small spring per control gives the click a little overshoot. */
  private animateSwitches(dt: number): void {
    const held: Partial<Record<Ctl, boolean>> = {
      main: this.main, pumps: this.pumps, guide: this.guideAligned || this.alignT > 0, arm: this.armed,
      assist: this.assist, monitors: this.monitors, cover: this.coverOpen,
    };
    for (const id of Object.keys(this.sw) as Ctl[]) {
      const s = this.sw[id]!;
      const kick = this.kick[id] ?? 0;
      if (kick > 0) this.kick[id] = Math.max(0, kick - dt);
      let target = id in held ? (held[id] ? 1 : 0) : kick > 0 ? 1 : 0;
      if (id === 'ignite' && this.ignited) target = Math.max(target, 0.6);
      s.vel += ((target - s.pos) * 700 - s.vel * 30) * dt;
      s.pos += s.vel * dt;
      if (s.kind === 'toggle') s.obj.rotation.x = 0.55 - 1.1 * s.pos;
      else if (s.kind === 'push') s.obj.position.z = s.z0 - 0.006 * s.pos;
      else if (s.kind === 'guard') s.obj.rotation.x = -1.9 * s.pos;
      else s.obj.position.z = s.z0 + 0.018 * s.pos;
    }
  }

  private systems(dt: number, sim: FlightSim, flying: boolean): void {
    // battery: bus + monitors (real time; the capsule battery is small)
    if (this.main) {
      // ~55 min on the bus alone, ~16 min with every monitor on (real time)
      let drain = 0.0003;
      if (this.screens) for (const m of MODULE_IDS) if (this.has(m)) drain += MODULES[m].drain * 0.0004;
      this.battery = Math.max(0, this.battery - drain * dt);
      if (this.battery < 0.2) this.once('lowBatt', () => this.host.call('lowBattery'));
    }
    if (this.alignT > 0 && this.bus) {
      this.alignT -= dt;
      if (this.alignT <= 0) {
        this.guideAligned = true;
        audio.callout('good');
      }
    }
    this.alarmT = Math.max(0, this.alarmT - dt);
    // a storm surge: the displays tear and roll for a moment, then the bus breaker trips
    if (this.surgeT > 0) {
      this.surgeT -= dt;
      if (this.surgeT <= 0) {
        this.breaker = true;
        storyAudio.breakerPop();
      }
    }
    // radiation: the dose grows with the time spent inside the belts (sim time, so warp counts)
    const simDt = Math.max(0, sim.time - this.lastSimTime);
    this.lastSimTime = sim.time;
    this.doseRate = 0;
    for (const b of CONFIG.story.radiation.bands) {
      if (sim.alt > b.from && sim.alt < b.to) {
        const mid = (b.from + b.to) / 2;
        const k = 1 - Math.abs(sim.alt - mid) / ((b.to - b.from) / 2);
        this.doseRate = b.rate * (0.4 + 0.6 * k);
      }
    }
    this.dose += (this.doseRate * simDt) / 3600;
    if (this.doseRate > 0) this.once('belts', () => this.host.call('belts'));
    if (this.dose > CONFIG.story.radiation.limit * 0.6) this.once('doseHigh', () => this.host.call('doseHigh'));
    // act 2: refresh the lunar prediction now and then
    this.predT -= dt;
    if (this.host.act() >= 2 && this.predT <= 0 && sim.altCom > CONFIG.flight.earth.atmosphereTop) {
      this.predT = 1.2;
      this.prediction = sim.predictMoon(7);
    }
    // engine temperature: damaged engines (or an overheat malfunction) heat up above
    // ~60 % throttle; healthy engines at full throttle stay cool. Throttling down cools.
    const dmg = Math.max(0, (1 - sim.thrustScale) / 0.3);
    this.heatBoost = Math.max(0, this.heatBoost - dt / 40);
    const heating = (dmg * 0.6 + this.heatBoost) * (this.host.difficulty() === 'hard' ? 1.3 : 1);
    const hot = sim.thrust > 0 ? Math.max(0, sim.throttle - 0.6) * heating * 0.09 : 0;
    const cool = sim.thrust > 0 ? (sim.throttle < 0.7 ? 0.06 : 0.004) : 0.08;
    this.engineTemp = Math.max(0, this.engineTemp + (hot - cool) * dt);
    if (this.engineTemp > 0.8) {
      this.once(`hot-${sim.stats.stagesFired}`, () => {
        storyAudio.alarm(2);
        this.host.call('overheat');
      });
      this.alarmT = 1;
    }
    if (this.engineTemp > 1) {
      this.overT += dt;
      sim.thrustScale = Math.min(sim.thrustScale, 0.7);
      if (this.overT > 6) {
        // an engine fails
        const p = sim.vehicle.list.find((q) => q.def.engine && q.attached && q.ignited && !q.dead);
        if (p) {
          p.dead = true;
          this.host.ruiz('We lost an engine to the heat. Keep going on what you have.');
          audio.bang(0.5, 0.2);
        }
        this.engineTemp = 0.6;
        this.overT = 0;
      }
    } else this.overT = Math.max(0, this.overT - dt);
    // fuel leak from a damaged tank
    if (this.leakUid) {
      const p = sim.vehicle.parts[this.leakUid];
      if (p && p.attached && p.fuel > 0) p.fuel = Math.max(0, p.fuel - p.fuel * 0.004 * dt - 2 * dt);
      else this.leakUid = null;
    }
    if (!flying) return;
    // Max-Q / stress lamps
    if (sim.stress > 0.85) this.alarmT = Math.max(this.alarmT, 0.3);
    // random malfunctions (none while the debug autopilot flies: tests must be repeatable)
    if (!this.noMalfunctions) this.malT -= dt;
    if (this.malT <= 0) {
      this.malT = this.nextMalfunction();
      this.malfunction(sim);
    }
    // coast switch -> time warp (space only, engines off)
    const levels = CONFIG.flight.warpLevels;
    this.warp = this.coast ? levels[levels.length - 1] : 1;
    if (this.coast && (sim.burning > 0 || sim.altCom < CONFIG.flight.earth.atmosphereTop)) {
      this.warp = 1;
      this.once('coastAir', () => this.host.self('COAST only works in space with the engines off.'));
    }
  }

  private malfunction(sim: FlightSim): void {
    const roll = Math.random();
    // a damaged tank leaks first
    const leaky = sim.vehicle.list.find((p) => p.def.tank && p.attached && p.fuel > 0 && this.host.damage(p.uid) > 0);
    if (leaky && !this.leakUid && roll < 0.35) {
      this.leakUid = leaky.uid;
      storyAudio.alarm(1);
      this.host.call('leak');
      return;
    }
    if (roll < 0.65) {
      // storm surge: the capsule bus breaker trips, monitors go dark
      this.surgeT = 1.1;
      this.alarmT = 2;
      this.host.call('flightSurge');
      return;
    }
    if (sim.thrust > 0) {
      this.heatBoost = 1;
      this.engineTemp = Math.max(this.engineTemp, 0.7);
      storyAudio.alarm(1);
      this.host.call('overheat');
    }
  }

  private updateHover(): void {
    this.ray.setFromCamera(new THREE.Vector2(0, 0), this.fs.camera);
    this.hover = null;
    const targets: Array<[THREE.Mesh, Control[], number, number]> = [[this.panel.mesh, CONTROLS, PANEL_W, PANEL_H], [this.camBar.mesh, CAM_BUTTONS, 512, 64]];
    for (const [mesh, list, w, h] of targets) {
      const hit = this.ray.intersectObject(mesh, false)[0];
      if (!hit?.uv || hit.distance > 2) continue;
      const px = hit.uv.x * w;
      const py = (1 - hit.uv.y) * h;
      for (const c of list) if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) this.hover = c;
    }
  }

  // ------------------------------------------------------------ camera
  /** Places the flight camera at the pilot's eye (call after the scene update). */
  placeCamera(cam: THREE.PerspectiveCamera, shake: number, time: number): void {
    this.root.updateWorldMatrix(true, false);
    cam.position.copy(this.eye).applyMatrix4(this.root.matrixWorld);
    // basis: camera -Z = capsule +X (out of the windows), camera +Y = capsule +Y (the nose)
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
    this.basis.setFromRotationMatrix(m);
    this.root.getWorldQuaternion(this.q);
    this.q.multiply(this.basis);
    this.q.multiply(new THREE.Quaternion().setFromEuler(this.e.set(this.pitch, this.yaw, 0, 'YXZ')));
    if (shake > 0.001) {
      const a = shake * 0.006;
      this.q.multiply(new THREE.Quaternion().setFromEuler(this.e.set(Math.sin(time * 67) * a, Math.sin(time * 53 + 1) * a, Math.sin(time * 41) * a * 0.5)));
    }
    cam.quaternion.copy(this.q);
    if (cam.near !== 0.03) {
      cam.near = 0.03;
      cam.fov = 70;
      cam.updateProjectionMatrix();
    }
  }

  /** External camera feeds (512 px render targets, ~14 fps in total). Call BEFORE the main render. */
  renderMonitors(renderer: THREE.WebGLRenderer, dt: number): void {
    const sim = this.sim;
    if (!sim || !this.has('camera') || !this.screens) return;
    this.feeds.render(renderer, dt, sim);
  }

  /** Points the CAMERAS display at the feed(s) that are selected. */
  private syncCamDisplay(sim: FlightSim): void {
    const d = this.disp.cam;
    const u = d.s.u;
    if (!this.has('camera')) {
      this.page(d.ctx, 'CAMERAS', sim);
      d.ctx.fillStyle = '#5f7f92';
      d.ctx.font = '700 20px Consolas, monospace';
      d.ctx.textAlign = 'center';
      d.ctx.fillText('NO CAMERA MODULE', 256, 200);
      d.tex.needsUpdate = true;
      u.uFeed.value = 0;
      u.uMap.value = d.tex;
      return;
    }
    const f = this.feeds;
    u.uFeed.value = f.quad ? 2 : 1;
    u.uMap.value = f.texture(0);
    u.uMap1.value = f.texture(1);
    u.uMap2.value = f.texture(2);
    u.uMap3.value = f.texture(3);
    u.uOverlay.value = f.overlay;
    // camera auto gain: wide open at night, stopped down in sunlight
    u.uGain.value = 1.4 + 2.6 * (1 - this.fs.sunLevel);
  }

  private drawCamBar(): void {
    const c = this.camBar.ctx;
    const on = this.screens && this.has('camera');
    const names = ['TAIL', 'ENG', 'INTER', 'PAD', 'FWD', 'ALL'];
    c.fillStyle = '#14171a';
    c.fillRect(0, 0, 512, 64);
    CAM_BUTTONS.forEach((b, i) => {
      const sel = on && (i === 5 ? this.feeds.quad : !this.feeds.quad && this.feeds.selected === i);
      c.fillStyle = sel ? '#1c4f6e' : this.hover === b ? '#30363d' : '#22262b';
      c.fillRect(b.x, b.y, b.w, b.h);
      c.strokeStyle = sel ? '#4fc3f7' : '#3a4048';
      c.lineWidth = 2;
      c.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
      c.fillStyle = on ? (sel ? '#eaf6ff' : '#8fd4f5') : '#4a5056';
      c.font = '700 20px Consolas, monospace';
      c.textAlign = 'center';
      c.fillText(names[i], b.x + b.w / 2, b.y + 38);
    });
    this.camBar.tex.needsUpdate = true;
  }

  // ------------------------------------------------------------ drawing
  private gauge(c: CanvasRenderingContext2D, x: number, y: number, r: number, k: number, label: string, value: string, warn = false): void {
    c.fillStyle = '#0d0f10';
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#5a6066';
    c.lineWidth = 3;
    c.stroke();
    // scale
    c.strokeStyle = '#c9c4b5';
    c.lineWidth = 2;
    for (let i = 0; i <= 10; i++) {
      const a = (-225 + i * 27) * DEG;
      c.beginPath();
      c.moveTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78);
      c.lineTo(x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.9);
      c.stroke();
    }
    // red zone
    c.strokeStyle = '#a3261c';
    c.lineWidth = 5;
    c.beginPath();
    c.arc(x, y, r * 0.84, (-225 + 230) * DEG, (-225 + 270) * DEG);
    c.stroke();
    // needle
    const a = (-225 + Math.max(0, Math.min(1.02, k)) * 270) * DEG;
    c.strokeStyle = warn ? '#ff5a3a' : '#f2efe6';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.82);
    c.stroke();
    c.fillStyle = '#c9c4b5';
    c.font = '600 13px Consolas, monospace';
    c.textAlign = 'center';
    c.fillText(label, x, y + r * 0.42);
    c.fillStyle = warn ? '#ff7a5a' : '#e8e3d4';
    c.font = '600 15px Consolas, monospace';
    c.fillText(value, x, y + r * 0.72);
  }

  private lamp(c: CanvasRenderingContext2D, x: number, y: number, label: string, on: boolean, color = '#ff3a2a'): void {
    c.fillStyle = on ? color : '#221a1b';
    c.fillRect(x, y, 104, 34);
    c.strokeStyle = '#4a4e52';
    c.lineWidth = 1.5;
    c.strokeRect(x, y, 104, 34);
    c.fillStyle = on ? '#200000' : '#5c4a4a';
    c.font = '700 12px Consolas, monospace';
    c.textAlign = 'center';
    c.fillText(label, x + 52, y + 22);
  }

  /** Backlit label: glows blueprint-blue while the bus is powered. */
  private lit(c: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, on: boolean, align: CanvasTextAlign = 'center'): void {
    c.font = `700 ${px}px Consolas, monospace`;
    c.textAlign = align;
    c.shadowColor = on ? '#4fc3f7' : 'transparent';
    c.shadowBlur = on ? 9 : 0;
    c.fillStyle = on ? '#d9f1ff' : '#6b7178';
    c.fillText(text, x, y);
    c.shadowBlur = 0;
  }

  private bar(c: CanvasRenderingContext2D, x: number, y: number, w: number, label: string, k: number, on: boolean, warn: boolean): void {
    this.lit(c, label, x, y + 14, 13, on, 'left');
    this.lit(c, on ? `${Math.round(k * 100)}%` : '--', x + w, y + 14, 13, on, 'right');
    c.fillStyle = '#0a0c0e';
    c.fillRect(x, y + 24, w, 22);
    c.strokeStyle = '#3a4048';
    c.lineWidth = 1.5;
    c.strokeRect(x, y + 24, w, 22);
    if (on) {
      c.fillStyle = warn ? '#ff5a3a' : '#4fc3f7';
      c.fillRect(x + 2, y + 26, (w - 4) * Math.min(1, Math.max(0, k)), 18);
    }
  }

  private drawPanel(sim: FlightSim): void {
    const c = this.panel.ctx;
    const on = this.bus;
    c.shadowBlur = 0;
    c.fillStyle = '#16191c';
    c.fillRect(0, 0, PANEL_W, PANEL_H);
    for (const [x, y, w, h] of [[8, 8, 1008, 92], [8, 106, 1008, 100], [8, 212, 704, 140], [718, 212, 298, 140], [8, 356, 1008, 148]]) {
      c.fillStyle = '#20242a';
      c.fillRect(x, y, w, h);
      c.fillStyle = '#0c0e10';
      for (const [sx, sy] of [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]]) {
        c.beginPath();
        c.arc(sx, sy, 3, 0, Math.PI * 2);
        c.fill();
      }
    }
    // caution / warning lamps
    this.lit(c, 'CAUTION / WARNING', 28, 32, 12, on, 'left');
    const lamps: Array<[string, boolean, string?]> = [
      ['MASTER ALM', on && this.alarmT > 0 && Math.floor(performance.now() / 300) % 2 === 0],
      ['OVERHEAT', on && this.engineTemp > 0.8],
      ['STRESS', on && sim.stress > 0.75],
      ['MAX-Q', on && sim.q > 25_000, '#ffb020'],
      ['LOW FUEL', on && sim.liftedOff && this.stageFuel(sim) < 0.12],
      ['LOW BATT', on && this.battery < 0.2],
      ['BUS TRIP', on && this.breaker],
      ['SEP FAIL', on && this.sepStuck],
      ['RADIATION', on && this.doseRate > 0, '#ffb020'],
    ];
    lamps.forEach(([l, s, col], i) => this.lamp(c, 20 + i * 110, 46, l, s, col));
    // mission clock
    c.fillStyle = '#050607';
    c.fillRect(22, 118, 280, 76);
    c.fillStyle = on ? '#ffb020' : '#2a1a08';
    c.font = '700 34px Consolas, monospace';
    c.textAlign = 'center';
    const clock = sim.phase === 'prelaunch' ? `T-${Math.max(0, this.countdownLeft).toFixed(0).padStart(2, '0')}` : `T+${fmtMet(sim.met)}`;
    c.fillText(on ? clock : '', 162, 160);
    c.font = '600 13px Consolas, monospace';
    c.fillStyle = on ? '#8fd4f5' : '#1a2630';
    c.fillText(on ? (this.armed ? (sim.phase === 'prelaunch' ? 'ENGINES ARMED' : `STAGE ${sim.stats.stagesFired + 1}`) : 'SAFE') : '', 162, 184);
    this.bar(c, 330, 122, 210, 'BUS BATTERY', this.battery, on, this.battery < 0.2);
    this.bar(c, 566, 122, 210, 'ENGINE TEMP', Math.min(1, this.engineTemp), on, this.engineTemp > 0.8);
    this.bar(c, 802, 122, 198, 'THROTTLE', sim.input.throttle, true, false);
    // attitude ball, g meter, name plate
    this.attitude(c, 86, 282, 60, sim, on);
    this.gauge(c, 224, 282, 58, on ? sim.gForce / 6 : 0, 'G', on ? sim.gForce.toFixed(1) : '--', sim.gForce > 5);
    drawEmblem(c, 332, 250, 18, on ? '#8fd4f5' : '#4a5056');
    this.lit(c, 'MERIDIAN CREW VEHICLE', 362, 248, 16, on, 'left');
    this.lit(c, 'PANEL A  -  PN 0417-C', 362, 270, 12, false, 'left');
    if (this.warp > 1) this.lit(c, `COAST ${this.warp}x`, 362, 302, 14, on, 'left');
    if (this.dose > 0.05) this.lit(c, `DOSE ${this.dose.toFixed(1)}`, 362, 328, 13, on, 'left');
    for (const ctl of CONTROLS) this.drawControl(c, ctl);
    this.panel.tex.needsUpdate = true;
  }

  private attitude(c: CanvasRenderingContext2D, x: number, y: number, r: number, sim: FlightSim, on: boolean): void {
    c.save();
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.clip();
    // ball: sky / ground split by the pitch angle
    const p = on ? sim.pitchDeg : 90;
    const off = ((90 - p) / 90) * r * 0.9;
    c.fillStyle = '#2d4a66';
    c.fillRect(x - r, y - r, r * 2, r * 2);
    c.fillStyle = '#5a4430';
    c.fillRect(x - r, y + r * 0.0 + off - r, r * 2, r * 2);
    c.restore();
    c.strokeStyle = '#5a6066';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = '#ffcf40';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x - 30, y);
    c.lineTo(x - 10, y);
    c.lineTo(x, y + 8);
    c.lineTo(x + 10, y);
    c.lineTo(x + 30, y);
    c.stroke();
    c.fillStyle = '#e8e3d4';
    c.font = '600 14px Consolas, monospace';
    c.textAlign = 'center';
    c.fillText(on ? `PITCH ${p.toFixed(0)}°` : 'PITCH --', x, y + r * 0.78);
    // guidance needle (only with the guidance computer aligned)
    if (on && this.has('guidance') && this.guideAligned && sim.liftedOff) {
      const tgt = sim.guidance();
      const toff = ((90 - tgt) / 90) * r * 0.9 - off;
      c.strokeStyle = '#ff40c0';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x - r * 0.6, y + toff);
      c.lineTo(x + r * 0.6, y + toff);
      c.stroke();
    }
  }

  private drawControl(c: CanvasRenderingContext2D, ctl: Control): void {
    const hov = this.hover === ctl;
    const bus = this.bus;
    const state: Partial<Record<Ctl, boolean>> = {
      main: this.main, pumps: this.pumps, guide: this.guideAligned, arm: this.armed, ignite: this.ignited,
      assist: this.assist, monitors: this.monitors, breaker: this.breaker, coast: this.coast, cover: this.coverOpen, sep: this.sepStuck,
    };
    const on = !!state[ctl.id];
    c.fillStyle = hov ? '#2c333a' : '#1a1d21';
    c.fillRect(ctl.x, ctl.y, ctl.w, ctl.h);
    c.strokeStyle = hov ? '#d9f1ff' : '#343a41';
    c.lineWidth = hov ? 3 : 1.5;
    c.strokeRect(ctl.x + 1, ctl.y + 1, ctl.w - 2, ctl.h - 2);
    const cx = ctl.x + ctl.w / 2;
    if (!['ignite', 'stage', 'cover', 'sep', 'coast', 'cam'].includes(ctl.id)) {
      // recess under the lever and a status light above it
      c.fillStyle = '#0a0c0e';
      c.beginPath();
      c.arc(cx, ctl.y + ctl.h / 2 - 12, 17, 0, Math.PI * 2);
      c.fill();
      const lamp = on && (bus || ctl.id === 'main');
      const col = lamp ? (ctl.id === 'breaker' ? '#ff3020' : '#6ee7a0') : '#1c2420';
      c.fillStyle = col;
      c.shadowColor = lamp ? col : 'transparent';
      c.shadowBlur = lamp ? 10 : 0;
      c.beginPath();
      c.arc(cx, ctl.y + 16, 6, 0, Math.PI * 2);
      c.fill();
      c.shadowBlur = 0;
    } else if (ctl.id === 'coast' || ctl.id === 'cam') {
      c.fillStyle = on && bus ? '#6ee7a0' : '#1c2420';
      c.fillRect(ctl.x + 10, ctl.y + 12, 12, 12);
    } else if (ctl.id === 'sep' && this.sepStuck && Math.floor(performance.now() / 250) % 2 === 0) {
      c.strokeStyle = '#ff3020';
      c.lineWidth = 4;
      c.strokeRect(ctl.x + 4, ctl.y + 4, ctl.w - 8, ctl.h - 8);
    }
    const name = ctl.id === 'cover' ? (this.coverOpen ? 'GUARD OPEN' : 'STAGE GUARD') : ctl.label;
    this.lit(c, name, cx, ctl.y + ctl.h - 26, 12, bus || ctl.id === 'main' || ctl.id === 'sep');
    c.fillStyle = '#7d858d';
    c.font = '600 11px Consolas, monospace';
    c.textAlign = 'center';
    c.fillText(`[${ctl.key}]`, cx, ctl.y + ctl.h - 9);
  }

  private drawClipboard(sim: FlightSim): void {
    const c = this.clip.ctx;
    c.fillStyle = '#d8d0bc';
    c.fillRect(0, 0, 256, 360);
    c.fillStyle = '#6a5a40';
    c.fillRect(88, 0, 80, 18);
    c.fillStyle = '#2a2620';
    c.font = '700 18px "Courier New", monospace';
    c.textAlign = 'left';
    c.fillText('PRE-LAUNCH', 18, 44);
    const steps: Array<[string, boolean, boolean?]> = [
      ['1 MAIN POWER', this.main],
      ['2 FUEL PUMPS', this.pumps],
      [this.has('guidance') ? '3 GUIDANCE ALIGN' : '3 (no guidance)', this.guideAligned || !this.has('guidance')],
      ['4 ENGINE ARM', this.armed],
      ['  THROTTLE UP', sim.input.throttle >= 0.7],
      ['5 IGNITION T-3', this.ignited],
    ];
    c.font = '600 15px "Courier New", monospace';
    steps.forEach(([t, ok], i) => {
      const y = 82 + i * 40;
      c.strokeStyle = '#2a2620';
      c.lineWidth = 2;
      c.strokeRect(16, y - 14, 16, 16);
      if (ok) {
        c.strokeStyle = '#1c6a2c';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(18, y - 6);
        c.lineTo(24, y);
        c.lineTo(34, y - 16);
        c.stroke();
      }
      c.fillStyle = '#2a2620';
      c.fillText(t, 42, y);
    });
    c.font = '600 12px "Courier New", monospace';
    c.fillText('Countdown starts at ARM.', 16, 330);
    this.clip.tex.needsUpdate = true;
  }

  private stageFuel(sim: FlightSim): number {
    const v = sim.vehicle;
    for (const g of v.groups) {
      let f = 0;
      for (const t of g.tanks) if (v.parts[t].attached) f += v.parts[t].fuel;
      if (f > 0 && g.capacity > 0) return f / g.capacity;
    }
    return 0;
  }

  /** Page of the old 320 x 240 layout (drawn scaled up on the mission map). */
  private screenBase(c: CanvasRenderingContext2D, title: string): void {
    c.fillStyle = '#03080c';
    c.fillRect(0, 0, 320, 240);
    c.fillStyle = '#4fc3f7';
    c.font = '700 12px Consolas, monospace';
    c.textAlign = 'left';
    c.fillText(title, 9, 17);
  }

  /** Common look of the 512 x 384 instrument pages: title, mission clock, header line. */
  private page(c: CanvasRenderingContext2D, title: string, sim: FlightSim): void {
    c.shadowBlur = 0;
    c.setLineDash([]);
    c.fillStyle = '#03080c';
    c.fillRect(0, 0, 512, 384);
    c.fillStyle = '#4fc3f7';
    c.font = '700 18px Consolas, monospace';
    c.textAlign = 'left';
    c.fillText(title, 14, 26);
    c.textAlign = 'right';
    c.fillStyle = '#bfe9ff';
    c.fillText(sim.phase === 'prelaunch' ? `T-${Math.max(0, this.countdownLeft).toFixed(0).padStart(2, '0')}` : `T+${fmtMet(sim.met)}`, 498, 26);
    c.strokeStyle = 'rgba(79,195,247,0.5)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(12, 36);
    c.lineTo(500, 36);
    c.stroke();
  }

  /** FLIGHT display: altitude, speed, throttle, Q, heat, fuel per stage, guidance corridor. */
  private drawFlight(sim: FlightSim): void {
    const d = this.disp.flight;
    const c = d.ctx;
    this.page(c, 'FLIGHT', sim);
    const B = '#4fc3f7';
    const T = '#dff3ff';
    const DIM = '#5f7f92';
    const WARN = '#ffb020';
    const BAD = '#ff5a3a';
    const OK = '#6ee7a0';
    const num = (label: string, value: string, unit: string, y: number, col = T): void => {
      c.textAlign = 'left';
      c.fillStyle = DIM;
      c.font = '600 13px Consolas, monospace';
      c.fillText(label, 14, y);
      c.fillStyle = col;
      c.font = '700 34px Consolas, monospace';
      c.fillText(value, 14, y + 34);
      const w = c.measureText(value).width;
      c.fillStyle = DIM;
      c.font = '600 13px Consolas, monospace';
      c.fillText(unit, 20 + w, y + 34);
    };
    const altKm = sim.alt / 1000;
    const v = sim.liftedOff ? sim.orbitalSpeed : sim.surfaceSpeed;
    num('ALTITUDE', altKm < 100 ? altKm.toFixed(1) : altKm.toFixed(0), 'km', 58);
    num('SPEED', v.toFixed(0), 'm/s', 122);
    num('VERTICAL', sim.vVert.toFixed(0), 'm/s', 186, sim.vVert < -5 && sim.liftedOff ? WARN : T);
    num('LOAD', sim.gForce.toFixed(1), 'g', 250, sim.gForce > 5 ? BAD : T);
    const vbar = (x: number, label: string, k: number, col: string, mark: number, text: string): void => {
      const y0 = 62;
      const h = 216;
      const kk = Math.min(1, Math.max(0, k));
      c.strokeStyle = 'rgba(79,195,247,0.55)';
      c.lineWidth = 1.5;
      c.strokeRect(x, y0, 26, h);
      c.fillStyle = col;
      c.fillRect(x + 3, y0 + 3 + (h - 6) * (1 - kk), 20, (h - 6) * kk);
      c.strokeStyle = WARN;
      c.beginPath();
      c.moveTo(x - 4, y0 + h * (1 - mark));
      c.lineTo(x + 30, y0 + h * (1 - mark));
      c.stroke();
      c.textAlign = 'center';
      c.fillStyle = DIM;
      c.font = '600 12px Consolas, monospace';
      c.fillText(label, x + 13, y0 + h + 16);
      c.fillStyle = T;
      c.font = '700 13px Consolas, monospace';
      c.fillText(text, x + 13, y0 - 7);
    };
    const qk = sim.q / CONFIG.flight.limits.maxQ;
    vbar(196, 'THR', sim.input.throttle, B, 0.7, `${Math.round(sim.input.throttle * 100)}`);
    vbar(240, 'Q', qk, qk > 0.6 ? BAD : B, 0.6, `${(sim.q / 1000).toFixed(0)}k`);
    vbar(284, 'HEAT', sim.heat, sim.heat > 0.6 ? BAD : B, 0.6, `${Math.round(sim.heat * 100)}`);
    // fuel per stage
    c.textAlign = 'left';
    c.fillStyle = DIM;
    c.font = '600 13px Consolas, monospace';
    c.fillText('FUEL / STAGE', 336, 58);
    if (this.has('fuel')) {
      const vh = sim.vehicle;
      let i = 0;
      for (const g of vh.groups) {
        let f = 0;
        let attached = false;
        for (const t of g.tanks) {
          if (vh.parts[t].attached) attached = true;
          f += vh.parts[t].fuel;
        }
        if (!attached || i > 3) continue;
        const k = g.capacity > 0 ? f / g.capacity : 0;
        const y = 68 + i * 44;
        c.fillStyle = T;
        c.font = '12px Consolas, monospace';
        c.fillText(g.label.slice(0, 20), 336, y + 12);
        c.strokeStyle = 'rgba(79,195,247,0.55)';
        c.strokeRect(336, y + 18, 160, 14);
        c.fillStyle = k < 0.12 ? BAD : B;
        c.fillRect(338, y + 20, 156 * k, 10);
        i++;
      }
      c.font = '12px Consolas, monospace';
      c.fillStyle = T;
      c.fillText(`THRUST ${(sim.thrust / 1000).toFixed(0)} kN  x${sim.thrustScale.toFixed(2)}`, 336, 262);
      c.fillStyle = this.engineTemp > 0.8 ? BAD : T;
      c.fillText(`ENGINE ${Math.round(400 + this.engineTemp * 600)} K`, 336, 280);
      if (this.leakUid) {
        c.fillStyle = BAD;
        c.fillText('LEAK', 462, 280);
      }
    } else {
      c.fillText('NO FUEL MONITOR', 336, 90);
    }
    // guidance corridor: the marker has to stay inside the green band
    const gy = 318;
    c.textAlign = 'left';
    c.font = '600 13px Consolas, monospace';
    c.strokeStyle = 'rgba(79,195,247,0.55)';
    c.strokeRect(14, gy, 484, 34);
    if (!this.has('guidance') || !this.guideAligned) {
      const blink = Math.floor(performance.now() / 400) % 2 === 0;
      c.fillStyle = this.has('guidance') && blink ? WARN : DIM;
      c.fillText(!this.has('guidance') ? 'NO GUIDANCE COMPUTER' : this.alignT > 0 ? 'GUIDANCE ALIGNING...' : 'GUIDANCE NOT ALIGNED  [3]', 150, gy + 22);
    } else {
      const tgt = sim.liftedOff ? sim.guidance() : 90;
      const err = sim.pitchDeg - tgt;
      const ok = Math.abs(err) < 4;
      c.fillStyle = 'rgba(110,231,160,0.25)';
      c.fillRect(256 - 48, gy + 2, 96, 30);
      c.fillStyle = OK;
      c.fillRect(255, gy - 3, 2, 40);
      c.fillStyle = ok ? OK : WARN;
      c.fillRect(252 + THREE.MathUtils.clamp(err, -19.5, 19.5) * 12, gy - 4, 8, 42);
      c.fillStyle = T;
      c.fillText(`PITCH ${sim.pitchDeg.toFixed(0)}°  TARGET ${tgt.toFixed(0)}°`, 14, gy - 8);
      c.textAlign = 'right';
      c.fillStyle = ok ? OK : WARN;
      c.fillText(ok ? 'IN CORRIDOR' : err > 0 ? 'PITCH OVER  (D) >' : '< (A)  PITCH UP', 498, gy - 8);
    }
    c.textAlign = 'left';
    c.fillStyle = DIM;
    c.font = '600 12px Consolas, monospace';
    c.fillText(`APO ${isFinite(sim.orbit.apoAlt) ? (sim.orbit.apoAlt / 1000).toFixed(0) : '--'} km    PERI ${(sim.orbit.periAlt / 1000).toFixed(0)} km`, 14, 374);
    d.tex.needsUpdate = true;
  }

  /** Distance flown over the ground from the pad (km, east positive). */
  private downrange(sim: FlightSim): number {
    const d = Math.atan2(sim.y, sim.x) - sim.padTheta();
    return (Math.atan2(Math.sin(d), Math.cos(d)) * CONFIG.flight.earth.radius) / 1000;
  }

  /** MISSION MAP display: trajectory, target and a phase bar. */
  private drawMap(sim: FlightSim): void {
    const d = this.disp.map;
    const c = d.ctx;
    if (!this.has('nav')) {
      this.page(c, 'MISSION MAP', sim);
      c.fillStyle = '#5f7f92';
      c.font = '700 20px Consolas, monospace';
      c.textAlign = 'center';
      c.fillText('NO NAVIGATION MODULE', 256, 200);
      d.tex.needsUpdate = true;
      return;
    }
    const dr = this.downrange(sim);
    const altKm = sim.alt / 1000;
    const act2 = this.host.act() >= 2;
    if (act2 || sim.inOrbit || Math.abs(dr) > 2600 || altKm > 420) {
      // far from the pad: the whole Earth (or the way to the Moon)
      c.save();
      c.scale(1.6, 1.6);
      if (act2) this.drawLunarNav(sim, c);
      else this.drawNav(sim, c);
      c.restore();
    } else this.drawAscent(sim, c, dr, altKm);
    this.phaseBar(c, sim);
    d.tex.needsUpdate = true;
  }

  /** Ascent profile: altitude over downrange, flown path, predicted path, edge of space, target orbit. */
  private drawAscent(sim: FlightSim, c: CanvasRenderingContext2D, dr: number, altKm: number): void {
    this.page(c, 'MISSION MAP', sim);
    const x0 = 44;
    const y0 = 316;
    const w = 452;
    const h = 262;
    const xMax = Math.max(300, Math.ceil((Math.max(dr, 0) * 1.7) / 100) * 100);
    const yMax = Math.max(220, Math.ceil((altKm * 1.35) / 20) * 20);
    const X = (km: number): number => x0 + (Math.max(0, km) / xMax) * w;
    const Y = (km: number): number => y0 - (Math.max(0, km) / yMax) * h;
    c.font = '600 11px Consolas, monospace';
    c.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      c.strokeStyle = 'rgba(79,195,247,0.16)';
      c.beginPath();
      c.moveTo(x0 + (w * i) / 4, y0);
      c.lineTo(x0 + (w * i) / 4, y0 - h);
      c.moveTo(x0, y0 - (h * i) / 4);
      c.lineTo(x0 + w, y0 - (h * i) / 4);
      c.stroke();
      c.fillStyle = '#5f7f92';
      c.textAlign = 'center';
      c.fillText(`${Math.round((xMax * i) / 4)}`, x0 + (w * i) / 4, y0 + 14);
      c.textAlign = 'right';
      if (i > 0) c.fillText(`${Math.round((yMax * i) / 4)}`, x0 - 5, y0 - (h * i) / 4 + 4);
    }
    const level = (km: number, col: string, text: string): void => {
      if (km > yMax) return;
      c.setLineDash([7, 6]);
      c.strokeStyle = col;
      c.beginPath();
      c.moveTo(x0, Y(km));
      c.lineTo(x0 + w, Y(km));
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = col;
      c.textAlign = 'right';
      c.fillText(text, x0 + w - 4, Y(km) - 5);
    };
    level(100, 'rgba(191,233,255,0.6)', 'SPACE 100 km');
    level(170, '#6ee7a0', 'TARGET ORBIT 170 km');
    c.strokeStyle = '#4fc3f7';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x0 + w, y0);
    c.stroke();
    // flown path
    if (this.trail.length > 1) {
      c.strokeStyle = '#dff3ff';
      c.beginPath();
      this.trail.forEach(([tx, ty], i) => (i ? c.lineTo(X(tx), Y(ty)) : c.moveTo(X(tx), Y(ty))));
      c.lineTo(X(dr), Y(altKm));
      c.stroke();
    }
    // predicted path (the orbit conic, no air drag)
    const o = sim.orbit;
    if (sim.liftedOff && o.a > 0 && o.e < 1) {
      const R = CONFIG.flight.earth.radius;
      const th = Math.atan2(sim.y, sim.x);
      const p = o.a * (1 - o.e * o.e);
      c.setLineDash([6, 5]);
      c.strokeStyle = '#4fc3f7';
      c.beginPath();
      c.moveTo(X(dr), Y(altKm));
      for (let k = 1; k <= 110; k++) {
        const rr = p / (1 + o.e * Math.cos(th + k * 0.012 - o.argPe));
        const ak = (rr - R) / 1000;
        const dk = dr + (k * 0.012 * R) / 1000;
        if (ak < 0 || dk > xMax || ak > yMax) break;
        c.lineTo(X(dk), Y(ak));
      }
      c.stroke();
      c.setLineDash([]);
    }
    c.fillStyle = '#ffb020';
    c.beginPath();
    c.arc(X(dr), Y(altKm), 5, 0, Math.PI * 2);
    c.fill();
    c.textAlign = 'left';
    c.fillStyle = '#dff3ff';
    c.font = '600 13px Consolas, monospace';
    c.fillText(`DOWNRANGE ${dr.toFixed(0)} km   ALT ${altKm.toFixed(1)} km`, x0 + 6, y0 - h + 16);
  }

  private phaseBar(c: CanvasRenderingContext2D, sim: FlightSim): void {
    const act2 = this.host.act() >= 2;
    const names = act2 ? ['ORBIT', 'TLI BURN', 'COAST', 'BELTS', 'MOON'] : ['PAD', 'LIFT-OFF', 'MAX-Q', 'STAGING', 'SPACE', 'ORBIT'];
    let idx: number;
    if (act2) idx = sim.moonDistance < CONFIG.story.transmitRange * 2 ? 4 : this.doseRate > 0 ? 3 : sim.alt > 2_000_000 ? 2 : sim.burning > 0 ? 1 : 0;
    else idx = !sim.liftedOff ? 0 : sim.inOrbit ? 5 : sim.alt > 100_000 ? 4 : sim.stats.stagesFired > 0 ? 3 : sim.q > 20_000 ? 2 : 1;
    const w = 488 / names.length;
    c.font = '700 12px Consolas, monospace';
    c.textAlign = 'center';
    names.forEach((n, i) => {
      const x = 12 + i * w;
      c.fillStyle = i < idx ? 'rgba(79,195,247,0.35)' : i === idx ? '#4fc3f7' : '#0a1218';
      c.fillRect(x + 1, 344, w - 2, 30);
      c.fillStyle = i === idx ? '#03080c' : i < idx ? '#dff3ff' : '#5f7f92';
      c.fillText(n, x + w / 2, 364);
    });
  }

  private drawNav(sim: FlightSim, c: CanvasRenderingContext2D): void {
    this.screenBase(c, 'NAVIGATION');
    const R = CONFIG.flight.earth.radius;
    const o = sim.orbit;
    const scale = 70 / R;
    const cx = 110;
    const cy = 130;
    c.fillStyle = '#0d2a40';
    c.beginPath();
    c.arc(cx, cy, R * scale, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#2a6a90';
    c.stroke();
    // predicted path (conic)
    if (o.a > 0 && o.e < 1 && sim.liftedOff) {
      c.strokeStyle = '#4fc3f7';
      c.beginPath();
      for (let k = 0; k <= 64; k++) {
        const nu = (k / 64) * Math.PI * 2;
        const rr = (o.a * (1 - o.e * o.e)) / (1 + o.e * Math.cos(nu));
        const ang = nu + o.argPe;
        const px = cx + Math.cos(ang) * rr * scale;
        const py = cy - Math.sin(ang) * rr * scale;
        if (k === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.stroke();
    }
    // the craft
    const px = cx + sim.x * scale;
    const py = cy - sim.y * scale;
    c.fillStyle = '#ffcf40';
    c.fillRect(px - 2, py - 2, 5, 5);
    c.fillStyle = '#bfe9ff';
    c.font = '12px Consolas, monospace';
    const lines = [
      `ALT  ${(sim.alt / 1000).toFixed(1)} km`,
      `VEL  ${sim.orbitalSpeed.toFixed(0)} m/s`,
      `APO  ${isFinite(o.apoAlt) ? (o.apoAlt / 1000).toFixed(0) : '--'} km`,
      `PERI ${(o.periAlt / 1000).toFixed(0)} km`,
      sim.inOrbit ? 'ORBIT' : '',
    ];
    lines.forEach((t, i) => c.fillText(t, 205, 60 + i * 20));
  }

  /** Act 2: Earth, the Moon's orbit, the predicted coast and the closest approach. */
  private drawLunarNav(sim: FlightSim, c: CanvasRenderingContext2D): void {
    this.screenBase(c, 'TRANS-LUNAR');
    const D = CONFIG.flight.moon.distance;
    const scale = 92 / D;
    const cx = 112;
    const cy = 124;
    c.strokeStyle = 'rgba(79,195,247,0.3)';
    c.beginPath();
    c.arc(cx, cy, D * scale, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = '#2a6a90';
    c.beginPath();
    c.arc(cx, cy, 4, 0, Math.PI * 2);
    c.fill();
    const [mx, my] = moonPosition(sim.time);
    c.fillStyle = '#c8c4b8';
    c.beginPath();
    c.arc(cx + mx * scale, cy - my * scale, 3.5, 0, Math.PI * 2);
    c.fill();
    const p = this.prediction;
    if (p) {
      c.strokeStyle = '#4fc3f7';
      c.beginPath();
      p.path.forEach(([x, y], i) => (i ? c.lineTo(cx + x * scale, cy - y * scale) : c.moveTo(cx + x * scale, cy - y * scale)));
      c.stroke();
      // where the Moon will be at the closest approach
      c.strokeStyle = '#ffcf40';
      c.beginPath();
      c.arc(cx + p.moonAt[0] * scale, cy - p.moonAt[1] * scale, 6, 0, Math.PI * 2);
      c.stroke();
    }
    c.fillStyle = '#ffcf40';
    c.fillRect(cx + sim.x * scale - 2, cy - sim.y * scale - 2, 4, 4);
    c.fillStyle = '#bfe9ff';
    c.font = '12px Consolas, monospace';
    const close = p ? p.minDist : Infinity;
    const ok = close < CONFIG.story.transmitRange;
    const lines = [
      `ALT  ${(sim.alt / 1000).toFixed(0)} km`,
      `MOON ${(sim.moonDistance / 1e6).toFixed(1)} Mm`,
      `CLOSEST ${isFinite(close) ? (close / 1e6).toFixed(1) + ' Mm' : '--'}`,
      p && isFinite(close) ? `IN ${((p.tMin - sim.time) / 3600).toFixed(0)} h` : '',
      `DOSE ${this.dose.toFixed(1)} / ${CONFIG.story.radiation.limit}`,
    ];
    lines.forEach((t, i) => c.fillText(t, 212, 50 + i * 20));
    c.fillStyle = ok ? '#4fc3f7' : '#ffcf40';
    c.fillText(ok ? 'ON TARGET' : 'BURN PROGRADE', 212, 160);
    c.fillStyle = '#bfe9ff';
    c.fillText(`< ${(CONFIG.story.transmitRange / 1e6).toFixed(0)} Mm = signal`, 212, 180);
  }

}

function fmtMet(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 3600)).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
