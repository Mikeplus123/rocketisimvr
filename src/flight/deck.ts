/**
 * FLIGHT DECK: the movie-style capsule cockpit every flight is flown from.
 * The player sits upright; the big front window is straight ahead and looks along
 * the rocket's nose (as if lying on their back like real astronauts). A curved
 * console wraps around the seat, every control is a physical object used with the
 * input-agnostic hands (VR controllers or the desktop centre dot + keys):
 * control wheel, 3-detent thrust lever, five toggle switches with lamps, guarded
 * IGNITION, STAGE, BOOST, SEAT RELEASE, plus a mission clock, a radio subtitle strip
 * and a hologram globe. The flight physics is untouched: the deck only writes
 * `sim.input` and calls `sim.ignite()` / `sim.stage()`.
 *
 * Budget: cabin = 3 draw calls (lit, glow, glass), ~12 for controls and displays,
 * 3 per crew figure. No lights of its own: the cabin material glows by itself.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { addSeat, makeAstronaut, type Figure } from '../crew/figure';
import { VBatch } from '../crew/vbatch';
import { Panel } from '../lab/panel';
import { predictPath } from '../sim/flight/orbit';
import type { FlightSim } from '../sim/flight/flightSim';
import type { Hand } from '../xr/hands';
import type { XRSystem } from '../xr/xr';
import type { FlightScene } from './flightScene';
import { CameraFeeds } from './feeds';
import { screenMaterial, type ScreenMat } from './screens';
import { wrapText } from '../lab/panel';
import type { Card } from './callouts';

export interface DeckHost {
  xr: XRSystem;
  hands(): Hand[];
  /** The lab camera goes back into the rig when the flight ends. */
  labCamera: THREE.PerspectiveCamera;
  /** Desktop centre-dot label. */
  prompt(text: string): void;
  keyHelp(html: string | null): void;
  /** Pulled the seat release: true if the player may leave the seat now. */
  seatRelease(): boolean;
  ruiz(text: string): void;
  self(text: string): void;
}

export const SWITCHES = ['MAIN POWER', 'FUEL PUMPS', 'GUIDANCE', 'COMMS', 'ENGINES ARM'] as const;
export const DETENTS = [0.4, 0.7, 1.0];
const DETENT_NAMES = ['LOW', 'CRUISE', 'FULL'];
/** Cabin layer: outside (feed) cameras do not draw it. */
export const CABIN_LAYER = 3;
const EYE = new THREE.Vector3(0, 1.14, 0.1);
const R_CON = 0.66;
const WHITE = 0xeef0f3;
const GREY = 0xb9c0c8;
const DARK = 0x262c34;
const TARGET_ALT = 180_000;

type CtlId = `sw${number}` | 'guard' | 'ignite' | 'stage' | 'boost' | 'yoke' | 'lever' | 'seat';
interface Ctl {
  id: CtlId;
  pos: THREE.Vector3;
  r: number;
  label(): string;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

/** Frame of a console panel at angle `deg` (0 = straight ahead), facing the pilot's eye. */
function frame(deg: number, y: number, r = R_CON, tilt = -0.6): THREE.Matrix4 {
  const t = THREE.MathUtils.degToRad(deg);
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt, -t, 0, 'YXZ')).setPosition(Math.sin(t) * r, y, EYE.z - Math.cos(t) * r);
}

export class Deck {
  readonly root = new THREE.Group();
  /** Switch states in panel order. */
  sw = [false, false, false, false, false];
  guardOpen = false;
  ignited = false;
  /** Set by the flight mode: seconds left on the countdown clock. */
  countdownLeft = 60;
  holding = false;
  warp = 1;
  noMalfunctions = true;
  /** Thrust lever detent 0..2 and the continuous lever value. */
  detent = 2;
  boosting = false;
  /** Steering from the wheel, -1 .. 1. */
  steer = 0;
  /** 0..1 stress glow of the cabin (set by the flight mode). */
  stress = 0;
  /** Engines cut by guidance: BOOST restarts them. */
  coast = false;
  stageGlow = false;
  boostHere = false;
  /** BOOST does nothing (the path is closed / nothing to burn for). */
  boostBlocked = false;
  /** BOOST held for 2.5 s locks on; pressing it again stops it. */
  boostLatch = false;
  private boostRaw = false;
  private boostHoldT = 0;
  private latchOff = false;
  /** Crew brace 0..1 (engine start, high g). */
  brace = 0;
  private sim: FlightSim | null = null;
  private fs: FlightScene;
  private ctls: Ctl[] = [];
  private yaw = 0;
  private pitch = 0;
  private figures: Figure[] = [];
  private cabinMat: THREE.MeshStandardMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private glowU = { value: new THREE.Color(0.5, 0.5, 0.5) };
  private toggles: THREE.InstancedMesh;
  private toggleK = [0, 0, 0, 0, 0];
  private toggleFrames: THREE.Matrix4[] = [];
  private lamps: THREE.InstancedMesh;
  private lampPos: THREE.Matrix4[] = [];
  private buttons: THREE.InstancedMesh;
  private buttonFrames: THREE.Matrix4[] = [];
  private buttonK = [0, 0, 0];
  private guard: THREE.Group;
  private guardK = 0;
  private yoke: THREE.Group;
  private lever: THREE.Group;
  private leverAng = -0.5;
  private seatHandle: THREE.Mesh;
  private seatPull = 0;
  private clock: Panel;
  private subs: Panel;
  readonly globe: Panel;
  private clockText = '';
  private subText = '';
  private subT = 0;
  private globeT = 0;
  private grabYoke = new Map<Hand, number>();
  private grabLever: Hand | null = null;
  private grabSeat: Hand | null = null;
  private dragYoke = false;
  private dragLever = false;
  private touchT = new Map<string, number>();
  private crew = new THREE.Group();
  private time = 0;
  /** Phase E hooks: the switch that should be flipped next (pulses), -1 = none. */
  nextSwitch = -1;
  onSwitch: (i: number, on: boolean) => void = () => {};
  readonly feeds: CameraFeeds;
  private monitor: THREE.Mesh;
  private screen: ScreenMat;
  private tubes: THREE.InstancedMesh;
  private tubeFrames: THREE.Matrix4[] = [];
  private fuel: number[] = [];
  private rings: THREE.InstancedMesh;
  private nose: THREE.Mesh;
  private corridor: number[] | null = null;
  private notes: Panel;
  private noteT = 0;

  get countdownGo(): boolean {
    return this.sw.every(Boolean);
  }

  get throttle(): number {
    return 0.675 - this.leverAng * 0.59;
  }

  constructor(fs: FlightScene, private host: DeckHost) {
    this.fs = fs;
    this.root.name = 'flight-deck';
    // ---- materials: the cabin lights itself (no extra lights); the glow tint carries the stress colour
    this.cabinMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide });
    this.cabinMat.onBeforeCompile = (sh) => {
      sh.uniforms.uCabinGlow = this.glowU;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uCabinGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uCabinGlow;');
    };
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const lit = new VBatch();
    const glow = new VBatch();
    this.buildCabin(lit, glow);

    // ---- console panels, controls, labels
    const labels: Array<{ text: string; m: THREE.Matrix4; w: number; x: number; y: number; size?: number }> = [];
    // five chunky toggles on the left arc
    const toggleGeo = new THREE.CylinderGeometry(0.011, 0.016, 0.06, 10).translate(0, 0.03, 0);
    this.toggles = new THREE.InstancedMesh(toggleGeo, new THREE.MeshStandardMaterial({ color: 0xdfe3e8, roughness: 0.35, metalness: 0.6, emissive: 0x30343a }), 5);
    this.lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.011, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), 8);
    this.lamps.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(8 * 3), 3);
    SWITCHES.forEach((name, i) => {
      const f = frame(-76 + i * 9.5, 0.86);
      lit.add(new THREE.BoxGeometry(0.085, 0.16, 0.012), DARK, 0, 0, 0).applyLast(f);
      lit.add(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 14), GREY, 0, 0.005, 0.008, Math.PI / 2).applyLast(f);
      if (i === 4) {
        // side guards on ENGINES ARM
        for (const sx of [-1, 1]) lit.add(new THREE.BoxGeometry(0.006, 0.07, 0.05), 0xd9342b, sx * 0.03, 0.005, 0.03).applyLast(f);
      }
      this.toggleFrames.push(f.clone().multiply(_m.makeTranslation(0, 0.005, 0.012).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))));
      this.lampPos.push(f.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.058, 0.012)));
      labels.push({ text: name, m: f, w: 0.082, x: 0, y: -0.056, size: 30 });
      this.ctls.push({ id: `sw${i}`, pos: new THREE.Vector3(0, 0.005, 0.04).applyMatrix4(f), r: 0.04, label: () => `${name}: ${this.sw[i] ? 'ON' : 'OFF'}` });
    });
    // centre: IGNITION under a flip-up guard, STAGE and BOOST to its right
    const btnGeo = new THREE.CylinderGeometry(1, 1.06, 0.022, 20).rotateX(Math.PI / 2);
    this.buttons = new THREE.InstancedMesh(btnGeo, new THREE.MeshBasicMaterial({ toneMapped: false }), 3);
    this.buttons.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(9), 3);
    const fC = frame(0, 0.8);
    lit.add(new THREE.BoxGeometry(0.2, 0.2, 0.012), DARK).applyLast(fC);
    lit.add(new THREE.BoxGeometry(0.15, 0.15, 0.008), 0xe0a100, 0, 0, 0.006).applyLast(fC);
    lit.add(new THREE.BoxGeometry(0.11, 0.11, 0.01), DARK, 0, 0, 0.008).applyLast(fC);
    this.buttonFrames.push(fC.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.022).scale(new THREE.Vector3(0.045, 0.045, 1))));
    labels.push({ text: 'IGNITION', m: fC, w: 0.16, x: 0, y: -0.125, size: 40 });
    this.ctls.push({ id: 'ignite', pos: new THREE.Vector3(0, 0, 0.03).applyMatrix4(fC), r: 0.05, label: () => (this.ignited ? 'IGNITION: engines running' : 'IGNITION - press') });
    this.ctls.push({ id: 'guard', pos: new THREE.Vector3(0, 0.03, 0.08).applyMatrix4(fC), r: 0.07, label: () => (this.guardOpen ? 'Ignition guard: open' : 'Ignition guard - press to flip up') });
    this.guard = new THREE.Group();
    const gb = new VBatch();
    gb.box(0.14, 0.14, 0.006, 0xd9342b, 0, -0.07, 0.05);
    for (const sx of [-1, 1]) gb.box(0.006, 0.14, 0.05, 0xd9342b, sx * 0.07, -0.07, 0.025);
    for (let i = 0; i < 3; i++) gb.box(0.14, 0.014, 0.007, 0x1a1d22, 0, -0.03 - i * 0.04, 0.052);
    this.guard.add(this.layer(gb.mesh(this.cabinMat)));
    const gp = new THREE.Group();
    gp.applyMatrix4(fC.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.07, 0.006)));
    gp.add(this.guard);
    this.root.add(gp);
    ['STAGE', 'BOOST'].forEach((name, k) => {
      const f = frame(17 + k * 11, 0.82);
      lit.add(new THREE.BoxGeometry(0.1, 0.13, 0.012), DARK).applyLast(f);
      lit.add(new THREE.CylinderGeometry(0.042, 0.042, 0.012, 18), GREY, 0, 0.01, 0.008, Math.PI / 2).applyLast(f);
      this.buttonFrames.push(f.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.01, 0.022).scale(new THREE.Vector3(0.034, 0.034, 1))));
      labels.push({ text: name, m: f, w: 0.095, x: 0, y: -0.05, size: 44 });
      const id = k === 0 ? 'stage' : 'boost';
      this.ctls.push({ id, pos: new THREE.Vector3(0, 0.01, 0.03).applyMatrix4(f), r: 0.045, label: () => (k === 0 ? 'STAGE - drop the empty stage' : 'BOOST - hold to burn') });
    });

    // control wheel on a column between the knees
    this.yoke = new THREE.Group();
    this.yoke.position.set(0, 0.7, EYE.z - 0.42);
    this.yoke.rotation.x = -0.35;
    const yb = new VBatch();
    yb.add(new THREE.TorusGeometry(0.13, 0.016, 8, 20, Math.PI * 1.25), 0x1c2026, 0, 0, 0, 0, 0, -Math.PI * 0.125 + Math.PI);
    yb.box(0.24, 0.035, 0.02, 0x2b3038, 0, 0, 0);
    yb.cyl(0.03, 0.03, 0xe0a100, 0, 0, 0.012, Math.PI / 2);
    for (const sx of [-1, 1]) yb.pill(0.022, 0.07, 0x15181c, sx * 0.125, 0.005, 0);
    this.yoke.add(this.layer(yb.mesh(this.cabinMat)));
    this.root.add(this.yoke);
    lit.cyl(0.025, 0.72, GREY, 0, 0.36, EYE.z - 0.5, 0.3);
    this.ctls.push({ id: 'yoke', pos: this.yoke.position.clone(), r: 0.16, label: () => 'Control wheel - grab and tilt (A / D)' });

    // thrust lever on a pedestal at the right hand
    const lp = new THREE.Vector3(0.36, 0.56, EYE.z - 0.3);
    lit.box(0.12, 0.56, 0.3, GREY, lp.x, 0.28, lp.z);
    lit.box(0.13, 0.02, 0.32, DARK, lp.x, 0.565, lp.z);
    this.lever = new THREE.Group();
    this.lever.position.copy(lp);
    const lb = new VBatch();
    lb.box(0.02, 0.19, 0.03, 0xc9ced4, 0, 0.095, 0);
    lb.pill(0.028, 0.07, 0xd9342b, 0, 0.2, 0, 0, 0, Math.PI / 2);
    this.lever.add(this.layer(lb.mesh(this.cabinMat)));
    this.root.add(this.lever);
    this.ctls.push({ id: 'lever', pos: lp.clone().add(new THREE.Vector3(0, 0.2, 0)), r: 0.07, label: () => `Thrust lever: ${DETENT_NAMES[this.detent]} - grab and drag (Shift / Ctrl)` });
    DETENT_NAMES.forEach((n, i) => {
      const a = [0.5, 0, -0.5][i];
      labels.push({ text: n, m: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(lp.x - 0.063, 0.5, lp.z + Math.sin(a) * 0.2), w: 0.09, x: 0, y: 0, size: 44 });
    });
    labels.push({ text: 'THRUST', m: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(lp.x, 0.577, lp.z + 0.13), w: 0.1, x: 0, y: 0, size: 40 });

    // seat release handle, left of the seat
    const sp = new THREE.Vector3(-0.36, 0.5, EYE.z - 0.12);
    lit.box(0.1, 0.5, 0.14, GREY, sp.x, 0.25, sp.z);
    const sb = new VBatch();
    sb.box(0.02, 0.1, 0.02, 0x1a1d22, 0, 0.05, 0);
    sb.pill(0.02, 0.1, 0xf2b705, 0, 0.11, 0, Math.PI / 2);
    this.seatHandle = this.layer(sb.mesh(this.cabinMat));
    this.seatHandle.position.copy(sp);
    this.root.add(this.seatHandle);
    labels.push({ text: 'SEAT RELEASE', m: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(sp.x + 0.053, 0.4, sp.z), w: 0.13, x: 0, y: 0, size: 30 });
    this.ctls.push({ id: 'seat', pos: sp.clone().add(new THREE.Vector3(0, 0.11, 0)), r: 0.07, label: () => 'SEAT RELEASE - pull (only in orbit)' });

    // ---- displays: mission clock over the ignition, radio subtitles on the sill, globe on the right
    this.clock = new Panel(0.2, 0.066, 384, 128);
    this.clock.mesh.applyMatrix4(frame(0, 0.975, R_CON + 0.05, -0.5));
    this.subs = new Panel(0.78, 0.085, 1024, 112, false, true);
    this.subs.mesh.applyMatrix4(frame(0, 1.065, R_CON + 0.2, -0.35));
    this.globe = new Panel(0.27, 0.27, 320, 320);
    this.globe.mesh.applyMatrix4(frame(46, 0.87, R_CON, -0.55));
    lit.add(new THREE.BoxGeometry(0.3, 0.3, 0.012), DARK, 0, 0, -0.008).applyLast(frame(46, 0.87, R_CON, -0.55));
    for (const p of [this.clock, this.subs, this.globe]) this.root.add(this.layer(p.mesh));
    // external camera monitor, left of centre
    this.feeds = new CameraFeeds(fs);
    this.screen = screenMaterial(this.feeds.overlay);
    const fM = frame(-30, 0.9, R_CON, -0.55);
    this.monitor = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.225), this.screen.mat);
    this.monitor.applyMatrix4(fM);
    lit.add(new THREE.BoxGeometry(0.33, 0.255, 0.012), DARK, 0, 0, -0.008).applyLast(fM);
    labels.push({ text: 'CAMERA', m: fM, w: 0.1, x: 0, y: -0.14, size: 40 });
    this.root.add(this.layer(this.monitor));
    // fuel tubes on the right wall, one per stage
    this.tubes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 10).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), 4);
    this.tubes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(12), 3);
    const fT = frame(74, 0.98, R_CON + 0.12, -0.25);
    lit.add(new THREE.BoxGeometry(0.3, 0.34, 0.012), DARK, 0, 0, -0.01).applyLast(fT);
    for (let i = 0; i < 4; i++) {
      lit.add(new THREE.CylinderGeometry(0.024, 0.024, 0.27, 10, 1, true), 0x4a5560, -0.105 + i * 0.07, 0.01, 0.012).applyLast(fT);
      this.tubeFrames.push(fT.clone().multiply(new THREE.Matrix4().makeTranslation(-0.105 + i * 0.07, -0.12, 0.012)));
    }
    labels.push({ text: 'FUEL', m: fT, w: 0.1, x: 0, y: -0.2, size: 44 });
    this.root.add(this.layer(this.tubes));
    // flight corridor rings + the nose marker, drawn over the window
    const ringMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false });
    this.rings = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.035, 6, 40), ringMat, 6);
    this.rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(18), 3);
    this.rings.renderOrder = 6;
    this.rings.count = 0;
    this.nose = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.13, 4), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, depthTest: false, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    this.nose.position.set(0, EYE.y, EYE.z - 8);
    this.nose.rotation.z = Math.PI / 4;
    this.nose.renderOrder = 7;
    this.nose.visible = false;
    this.root.add(this.layer(this.rings), this.layer(this.nose));
    // learning note card, above the switches
    this.notes = new Panel(0.4, 0.26, 640, 416);
    this.notes.mesh.applyMatrix4(frame(-62, 1.22, R_CON + 0.3, -0.12));
    this.notes.mesh.visible = false;
    this.root.add(this.layer(this.notes.mesh));

    const cabin = this.layer(lit.mesh(this.cabinMat));
    const glowMesh = this.layer(glow.mesh(this.glowMat));
    this.root.add(cabin, glowMesh, this.layer(this.toggles), this.layer(this.lamps), this.layer(this.buttons), this.layer(this.labelMesh(labels)), this.crew);
    // big front window: slightly tinted glass
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.95), new THREE.MeshBasicMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.06, depthWrite: false }));
    glass.position.set(0, 1.44, EYE.z - 1.12);
    glass.renderOrder = 4;
    this.root.add(this.layer(glass));
    this.root.visible = false;
    this.refreshControls(1);
    this.drawSubs();
  }

  private layer<T extends THREE.Object3D>(o: T): T {
    o.traverse((c) => c.layers.set(CABIN_LAYER));
    o.frustumCulled = false;
    return o;
  }

  /** Shell, window wall, curved console body, seats, LED strips. */
  private buildCabin(lit: VBatch, glow: VBatch): void {
    const z0 = EYE.z - 1.14;
    const z1 = EYE.z + 1.5;
    const zc = (z0 + z1) / 2;
    lit.box(3.0, 0.05, z1 - z0, 0x7d8894, 0, -0.025, zc);
    lit.add(new THREE.CylinderGeometry(1.5, 1.5, z1 - z0, 26, 1, true), WHITE, 0, 1.0, zc, Math.PI / 2);
    for (let z = z0 + 0.3; z < z1; z += 0.66) lit.add(new THREE.TorusGeometry(1.49, 0.015, 4, 26), GREY, 0, 1.0, z);
    lit.add(new THREE.CircleGeometry(1.5, 26), GREY, 0, 1.0, z1);
    for (const x of [-0.8, 0, 0.8]) lit.box(0.7, 1.5, 0.3, WHITE, x, 0.8, z1 - 0.16);
    // window wall: sill below, slim header above, slim pillars at the sides, two thin mullions
    lit.box(3.0, 0.97, 0.06, GREY, 0, 0.485, z0);
    lit.box(3.0, 0.6, 0.06, GREY, 0, 2.2, z0);
    for (const sx of [-1, 1]) lit.box(0.4, 0.95, 0.06, GREY, sx * 1.35, 1.44, z0);
    for (const sx of [-1, 1]) lit.box(0.025, 0.95, 0.05, DARK, sx * 0.58, 1.44, z0 + 0.01);
    // window frame light: this is what glows orange / red under stress
    glow.box(2.34, 0.02, 0.02, 0xffffff, 0, 1.925, z0 + 0.04);
    for (const sx of [-1, 1]) glow.box(0.02, 0.95, 0.02, 0xffffff, sx * 1.16, 1.44, z0 + 0.04);
    for (const sx of [-1, 1]) glow.box(0.04, 0.03, z1 - z0 - 0.4, 0xffffff, sx * 0.95, 2.14, zc);
    // curved console: panels on an arc around the pilot + dark glare shield up to the sill
    for (let d = -88; d <= 88; d += 16) {
      lit.add(new THREE.BoxGeometry(0.2, 0.36, 0.03), 0xd7dce2, 0, 0, -0.03).applyLast(frame(d, 0.84));
      lit.add(new THREE.BoxGeometry(0.21, 0.66, 0.05), GREY, 0, 0, 0).applyLast(frame(d, 0.34, R_CON - 0.02, 0));
      lit.add(new THREE.BoxGeometry(0.25, 0.02, 0.36), DARK, 0, 0, 0).applyLast(frame(d, 0.985, R_CON + 0.27, 0));
    }
    // seats: pilot + up to three crew
    addSeat(lit);
  }

  /** One mesh with every backlit label (one canvas). */
  private labelMesh(labels: Array<{ text: string; m: THREE.Matrix4; w: number; x: number; y: number; size?: number }>): THREE.Mesh {
    const cols = 4;
    const cw = 256;
    const ch = 64;
    const rows = Math.ceil(labels.length / cols);
    const cv = document.createElement('canvas');
    cv.width = cols * cw;
    cv.height = rows * ch;
    const c = cv.getContext('2d')!;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    labels.forEach((l, i) => {
      const cx = (i % cols) * cw;
      const cy = Math.floor(i / cols) * ch;
      c.fillStyle = '#10151b';
      c.fillRect(cx, cy, cw, ch);
      c.fillStyle = '#eaf6ff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      let size = l.size ?? 34;
      do c.font = `700 ${size}px 'Segoe UI', sans-serif`;
      while (c.measureText(l.text).width > cw - 14 && (size -= 2) > 12);
      c.fillText(l.text, cx + cw / 2, cy + ch / 2 + 2);
      const h = (l.w * ch) / cw;
      const u0 = cx / cv.width, u1 = (cx + cw) / cv.width, v1 = 1 - cy / cv.height, v0 = 1 - (cy + ch) / cv.height;
      const b = pos.length / 3;
      for (const [sx, sy, uu, vv] of [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]] as const) {
        _a.set(l.x + (sx * l.w) / 2, l.y + (sy * h) / 2, 0.016).applyMatrix4(l.m);
        pos.push(_a.x, _a.y, _a.z);
        uv.push(uu, vv);
      }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    });
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }));
  }

  // ---------------------------------------------------------------- life cycle
  /** Sit down: the cabin goes into the crew capsule, the flight camera into the player rig. */
  begin(sim: FlightSim, capsuleUid: string | null, seats = 1): void {
    this.sim = sim;
    this.sw = [false, false, false, false, false];
    this.guardOpen = this.ignited = this.boosting = this.coast = this.holding = false;
    this.stageGlow = this.boostHere = false;
    this.boostBlocked = this.boostLatch = this.boostRaw = this.latchOff = false;
    this.boostHoldT = this.brace = 0;
    this.detent = 2;
    this.leverAng = -0.5;
    this.steer = 0;
    this.stress = 0;
    this.seatPull = 0;
    this.yaw = this.pitch = 0;
    this.grabYoke.clear();
    this.grabLever = this.grabSeat = null;
    sim.input.throttle = 0;
    sim.input.sas = 'hold';
    const g = capsuleUid ? this.fs.partGroup(capsuleUid) : null;
    (g ?? this.fs.body).add(this.root);
    // seat space -> capsule: forward (-z) = the nose (+Y), up (+y) = away from the tilt side (-X)
    this.root.quaternion.setFromRotationMatrix(_m.makeBasis(_a.set(0, 0, 1), _b.set(-1, 0, 0), _c.set(0, -1, 0)));
    this.root.position.set(EYE.y, EYE.z, 0);
    this.root.visible = true;
    // crew in the other seats
    this.crew.clear();
    this.figures = [];
    const spots: Array<[number, number]> = [[0.95, 0.35], [-0.95, 0.35], [0.5, 1.15]];
    const sb = new VBatch();
    for (let i = 0; i < Math.min(3, seats - 1); i++) {
      sb.push(spots[i][0], 0, EYE.z + spots[i][1] - 0.1);
      addSeat(sb);
      sb.pop();
      const f = makeAstronaut(i + 1, this.cabinMat);
      f.group.position.set(spots[i][0], 0, EYE.z + spots[i][1] - 0.1);
      this.crew.add(f.group);
      this.figures.push(f);
    }
    if (!sb.empty) this.crew.add(sb.mesh(this.cabinMat));
    this.layer(this.crew);
    const cam = this.fs.camera;
    const xr = this.host.xr;
    xr.useCamera(cam);
    this.root.add(xr.rig);
    xr.rig.position.set(0, 0, 0);
    xr.rig.rotation.set(0, 0, 0);
    if (xr.presenting) xr.sit(EYE, 0);
    cam.layers.enable(CABIN_LAYER);
    if (cam.near !== 0.03) {
      cam.near = 0.03;
      cam.fov = 72;
      cam.updateProjectionMatrix();
    }
    this.fuel = [];
    this.corridor = null;
    this.notes.mesh.visible = false;
    this.feeds.select(3);
    const u = this.screen.u;
    u.uFeed.value = 1;
    u.uOn.value = 1;
    u.uOverlay.value = this.feeds.overlay;
    this.say('Strap in. Switches on, left to right.');
    this.refreshControls(1);
  }

  end(): void {
    if (!this.root.visible && !this.sim) return;
    this.root.visible = false;
    this.sim = null;
    const xr = this.host.xr;
    this.root.remove(xr.rig);
    xr.sit(null);
    xr.rig.position.set(0, 0, 0);
    xr.rig.rotation.set(0, 0, 0);
    xr.extraVignette = 0;
    // back into the free scene: outside cameras (chase, debrief) place the camera in world space
    const cam = this.fs.camera;
    this.fs.scene.add(xr.rig);
    cam.position.set(0, 0, 0);
    cam.quaternion.identity();
    cam.layers.disable(CABIN_LAYER);
    this.root.removeFromParent();
    this.host.prompt('');
  }

  /** Radio / crew line on the console strip (never head-locked). */
  say(text: string): void {
    this.subText = text;
    this.subT = 6;
    this.drawSubs();
  }

  // ---------------------------------------------------------------- frame
  update(dt: number, controls: boolean, input: Input, look: { x: number; y: number }, flying: boolean): void {
    const sim = this.sim;
    if (!sim) return;
    this.time += dt;
    const hands = this.host.hands();
    this.root.updateWorldMatrix(true, false);
    const inv = _m.copy(this.root.matrixWorld).invert();
    let prompt = '';
    let desktopDrag = false;

    for (const hand of hands) {
      if (!hand.connected) continue;
      hand.laser = 0;
      const o = _a.copy(hand.origin).applyMatrix4(inv);
      const d = _b.copy(hand.dir).transformDirection(inv);
      const p = _c.copy(hand.pos).applyMatrix4(inv);
      // ---- things being held
      if (this.grabYoke.has(hand)) {
        if (hand.grabUp || !controls) this.grabYoke.delete(hand);
        continue;
      }
      if (this.grabLever === hand) {
        const lp = this.lever.position;
        this.leverAng = THREE.MathUtils.clamp(Math.atan2(p.z - lp.z, Math.max(0.02, p.y - lp.y)), -0.55, 0.55);
        this.snapDetent(hand, false);
        if (hand.grabUp || !controls) {
          this.grabLever = null;
          this.snapDetent(hand, true);
        }
        continue;
      }
      if (this.grabSeat === hand) {
        this.seatPull = THREE.MathUtils.clamp(p.y - 0.61, 0, 0.12);
        if (this.seatPull >= 0.1) {
          this.grabSeat = null;
          this.pullSeat(hand);
        } else if (hand.grabUp) this.grabSeat = null;
        continue;
      }
      if (!controls) continue;
      // ---- hover: touching (VR) or pointing
      let best: Ctl | null = null;
      let bt = hand.xr ? 1.0 : 1.5;
      for (const c of this.ctls) {
        if (c.id === 'ignite' && !this.guardOpen) continue;
        let t = Infinity;
        if (hand.xr && p.distanceTo(c.pos) < c.r + 0.02) t = 0;
        else {
          const v = c.pos.clone().sub(o);
          const tt = v.dot(d);
          if (tt > 0 && v.addScaledVector(d, -tt).length() < c.r) t = tt;
        }
        if (t < bt) {
          bt = t;
          best = c;
        }
      }
      hand.label = best ? best.label() : '';
      if (!hand.xr) prompt = hand.label;
      if (!best) continue;
      if (hand.xr && bt > 0.04) hand.laser = bt;
      const id = best.id;
      // a poke with the fist also presses buttons and switches (debounced)
      const key = `${hand.id}:${id}`;
      const touching = hand.xr && bt === 0;
      const poke = touching && !this.touchT.has(key);
      if (touching) this.touchT.set(key, 0.4);
      const press = hand.pressDown || (poke && id !== 'yoke' && id !== 'lever' && id !== 'seat');
      if (id === 'yoke') {
        if (hand.grabDown || (hand.xr && hand.pressDown)) {
          this.grabYoke.set(hand, Math.atan2(p.y - this.yoke.position.y, p.x) + this.steer * 0.7);
          hand.tick();
        } else if (!hand.xr && hand.press) desktopDrag = this.dragYoke = true;
      } else if (id === 'lever') {
        if (hand.xr && (hand.grabDown || hand.pressDown)) {
          this.grabLever = hand;
          hand.tick();
        } else if (!hand.xr && hand.press) desktopDrag = this.dragLever = true;
      } else if (id === 'seat') {
        if (hand.xr && (hand.grabDown || hand.pressDown)) this.grabSeat = hand;
        else if (!hand.xr && (hand.pressDown || hand.grabDown)) this.pullSeat(hand);
      } else if (id === 'boost') {
        this.boosting = this.boosting || hand.press || touching;
        if (press) hand.thump();
      } else if (press) this.pressCtl(id, hand);
    }
    for (const [k, t] of this.touchT) {
      if (t - dt <= 0) this.touchT.delete(k);
      else this.touchT.set(k, t - dt);
    }
    const desk = hands.find((h) => !h.xr);
    if (desk) {
      this.host.prompt(prompt);
      if (!desk.press) this.dragYoke = this.dragLever = false;
    }

    // ---- wheel: two / one hands on it (VR), drag or A / D (desktop)
    let want = 0;
    if (this.grabYoke.size) {
      let sum = 0;
      for (const [hand, a0] of this.grabYoke) {
        const p = _c.copy(hand.pos).applyMatrix4(inv);
        sum += THREE.MathUtils.clamp(Math.atan2(Math.sin(a0 - Math.atan2(p.y - this.yoke.position.y, p.x)), Math.cos(a0 - Math.atan2(p.y - this.yoke.position.y, p.x))) / 0.7, -1, 1);
      }
      want = sum / this.grabYoke.size;
      this.steer += (want - this.steer) * Math.min(1, dt * 14);
    } else if (this.dragYoke && controls) {
      this.steer = THREE.MathUtils.clamp(this.steer + look.x * 0.004, -1, 1);
    } else {
      if (controls) want = (input.isDown('pitchEast') ? 1 : 0) - (input.isDown('pitchWest') ? 1 : 0);
      this.steer += (want - this.steer) * Math.min(1, dt * (want === 0 ? 7 : 3.2));
      if (Math.abs(this.steer) < 0.02 && want === 0) this.steer = 0;
    }
    // ---- lever: drag or detent keys
    if (this.dragLever && controls) {
      this.leverAng = THREE.MathUtils.clamp(this.leverAng + look.y * 0.004, -0.55, 0.55);
      this.snapDetent(desk!, false);
    } else if (!this.grabLever) {
      if (controls && input.wasPressed('throttleUp')) this.setDetent(Math.min(2, this.detent + 1), desk);
      if (controls && input.wasPressed('throttleDown')) this.setDetent(Math.max(0, this.detent - 1), desk);
      if (controls && input.wasPressed('throttleFull')) this.setDetent(2, desk);
      const target = [0.5, 0, -0.5][this.detent];
      this.leverAng += (target - this.leverAng) * Math.min(1, dt * 16);
    }
    // ---- keys
    if (controls) {
      SWITCHES.forEach((_, i) => input.wasPressed(`sw${i + 1}` as 'sw1') && this.pressCtl(`sw${i}`, desk));
      if (input.wasPressed('cover')) this.pressCtl('guard', desk);
      if (input.wasPressed('stage')) this.pressCtl(flying ? 'stage' : 'ignite', desk);
      if (input.isDown('boost')) this.boosting = true;
    }
    // ---- desktop look (not while dragging a control)
    if (!this.host.xr.presenting && controls && !desktopDrag && !this.dragYoke && !this.dragLever && !input.isDown('detach')) {
      const s = CONFIG.player.mouseSensitivity;
      this.yaw = THREE.MathUtils.clamp(this.yaw - look.x * s, -2.0, 2.0);
      this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * s, -1.1, 1.25);
    }

    // ---- into the sim
    // gentler wheel in thick air, where a hard turn breaks the rocket
    sim.input.pitch = this.steer * (sim.q > 4000 ? 0.5 : 1);
    // BOOST: hold it; after 2.5 s it locks on (press again to stop) so nobody has to hold a button for minutes
    const raw = this.boosting;
    if (raw && !this.boostRaw && this.boostLatch) {
      this.boostLatch = false;
      this.latchOff = true;
      audio.click();
    }
    if (!raw) this.latchOff = false;
    this.boostHoldT = raw && !this.latchOff && this.coast && !this.boostBlocked ? this.boostHoldT + dt : 0;
    if (this.boostHoldT > 2.5 && !this.boostLatch) {
      this.boostLatch = true;
      audio.click();
      this.say('BOOST is locked on. Press it again to stop.');
    }
    if (this.boostBlocked) this.boostLatch = false;
    this.boostRaw = raw;
    const boosting = !this.boostBlocked && ((raw && !this.latchOff) || this.boostLatch);
    const burn = this.ignited && (!this.coast || boosting);
    sim.input.throttle = burn ? (this.coast ? 1 : this.throttle) : 0;
    this.boostWas = boosting;
    this.boosting = false;
    const braceWant = this.ignited && (!sim.liftedOff || sim.gForce > 2.2) ? 1 : 0;
    this.brace += (braceWant - this.brace) * Math.min(1, dt * 3);

    this.nextSwitch = sim.phase === 'prelaunch' ? this.sw.indexOf(false) : -1;
    this.animate(dt, flying);
  }

  /** Fuel left per stage, 0..1 (first = the stage that burns now). */
  setFuel(fracs: number[]): void {
    this.fuel = fracs;
  }

  /** Corridor: pitch error (deg, + = tilt more) at six points ahead; null hides the rings. */
  setCorridor(errs: number[] | null): void {
    this.corridor = errs;
  }

  /** Short learning note with the real science and a NASA example. */
  note(card: Card): void {
    this.noteT = 16;
    this.notes.mesh.visible = true;
    this.notes.redraw((c) => {
      c.fillStyle = '#f7f2e4';
      c.fillRect(0, 0, 640, 416);
      c.fillStyle = '#1f3a5f';
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.font = "700 40px 'Segoe UI', sans-serif";
      c.fillText(card.title, 24, 56);
      c.fillStyle = '#2b2b33';
      c.font = "500 26px 'Segoe UI', sans-serif";
      const y = wrapText(c, card.body, 24, 104, 592, 33, 6);
      c.fillStyle = '#1565c0';
      c.font = "italic 500 24px 'Segoe UI', sans-serif";
      wrapText(c, card.nasa, 24, Math.max(y + 14, 300), 592, 30, 4);
    });
  }

  /** External camera feed (one 256 px target, 10 fps): only while the monitor is in view. Call before the main render. */
  renderMonitors(renderer: THREE.WebGLRenderer, dt: number): void {
    const sim = this.sim;
    if (!sim || !this.root.visible) return;
    const cam = this.fs.camera;
    this.monitor.getWorldPosition(_a).sub(cam.getWorldPosition(_b)).normalize();
    if (cam.getWorldDirection(_c).dot(_a) < 0.35) return;
    this.feeds.render(renderer, dt, sim);
    const u = this.screen.u;
    u.uMap.value = this.feeds.texture(0);
    u.uTime.value = this.time;
    u.uGain.value = 1.4 + 2.6 * (1 - this.fs.sunLevel);
  }

  private boostWas = false;
  /** Seconds the separation camera stays on the monitor. */
  sepT = 0;
  get boostHeld(): boolean {
    return this.boostWas;
  }
  private buzzT = 0;

  private pressCtl(id: CtlId, hand: Hand | undefined | null): void {
    const sim = this.sim;
    if (!sim) return;
    if (id.startsWith('sw')) {
      const i = Number(id.slice(2));
      const next = this.sw.indexOf(false);
      if (!this.sw[i] && i !== next) {
        audio.error();
        hand?.tick();
        this.say(`In order: ${SWITCHES[next]} first.`);
        return;
      }
      this.sw[i] = !this.sw[i];
      audio.tick(1.4);
      audio.click();
      hand?.thump();
      this.onSwitch(i, this.sw[i]);
    } else if (id === 'guard') {
      this.guardOpen = !this.guardOpen;
      audio.release(0.3);
      hand?.tick();
    } else if (id === 'ignite') {
      if (!this.guardOpen) {
        this.say('Flip the red guard up first.');
        audio.error();
      } else if (!this.countdownGo) {
        this.say('Not yet: all five switches must be on.');
        audio.error();
      } else if (this.countdownLeft > 10.5) {
        this.say('Not yet: ignition is armed at T-10.');
        audio.error();
      } else if (!this.ignited && sim.phase === 'prelaunch') {
        this.ignited = true;
        this.buttonK[0] = 1;
        sim.input.throttle = this.throttle;
        sim.ignite();
        audio.clunk(1);
        hand?.pulse(1, 300);
      }
    } else if (id === 'stage') {
      this.buttonK[1] = 1;
      hand?.thump();
      if (sim.phase === 'prelaunch') audio.error();
      else if (sim.stage()) {
        this.coast = false;
        this.stageGlow = false;
        audio.clunk(0.8);
      } else audio.error();
    }
  }

  private pullSeat(hand: Hand): void {
    hand.thump();
    audio.release(0.6);
    if (!this.host.seatRelease()) {
      audio.error();
      this.say('Seat release is locked until you are safely in orbit.');
    }
  }

  private setDetent(i: number, hand: Hand | undefined | null): void {
    if (i === this.detent) return;
    this.detent = i;
    audio.tick(1.2);
    hand?.thump();
  }

  /** While dragging: click when passing a detent; on release: fall into the nearest one. */
  private snapDetent(hand: Hand, release: boolean): void {
    const near = this.leverAng > 0.25 ? 0 : this.leverAng < -0.25 ? 2 : 1;
    this.setDetent(near, hand);
    if (release) this.leverAng = [0.5, 0, -0.5][near];
  }

  /** Animations, lamps, displays. */
  private animate(dt: number, flying: boolean): void {
    const sim = this.sim!;
    for (const f of this.figures) f.update(this.time, this.brace);
    this.yoke.rotation.z = -this.steer * 0.7;
    this.lever.rotation.x = this.leverAng;
    this.guardK += ((this.guardOpen ? 1 : 0) - this.guardK) * Math.min(1, dt * 12);
    this.guard.rotation.x = -this.guardK * 1.9;
    this.seatHandle.position.y = 0.5 + this.seatPull;
    if (!this.grabSeat) this.seatPull *= Math.exp(-dt * 10);
    this.refreshControls(dt);

    // stress: cabin light and window frame go orange, then red
    const s = THREE.MathUtils.clamp(this.stress, 0, 1);
    const base = 0.5;
    this.glowU.value.setRGB(base + s * 0.5, base - s * 0.3, base - s * 0.42);
    this.glowMat.color.setRGB(1, 1 - s * 0.6, 1 - s * 0.85);

    // clock
    const c = this.countdownLeft;
    const txt = !flying && sim.phase === 'prelaunch'
      ? `T-${String(Math.floor(c / 60)).padStart(2, '0')}:${String(Math.floor(c % 60)).padStart(2, '0')}${this.holding ? ' H' : ''}`
      : `T+${String(Math.floor(sim.met / 60)).padStart(2, '0')}:${String(Math.floor(sim.met % 60)).padStart(2, '0')}`;
    if (txt !== this.clockText) {
      this.clockText = txt;
      this.clock.redraw((x) => {
        x.fillStyle = '#05090d';
        x.fillRect(0, 0, 384, 128);
        x.fillStyle = this.holding ? '#ffb347' : '#7dffb0';
        x.font = '700 92px Consolas, monospace';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.fillText(txt.replace(' H', ''), 192, 68);
      });
    }
    if (this.subT > 0) {
      this.subT -= dt;
      if (this.subT <= 0) {
        this.subText = '';
        this.drawSubs();
      }
    }
    if (this.noteT > 0 && (this.noteT -= dt) <= 0) this.notes.mesh.visible = false;
    // camera: tower -> engine close-up -> tail camera down the body -> separation camera at staging
    this.sepT = Math.max(0, this.sepT - dt);
    // tower -> chase -> tail camera down the body -> separation camera at staging
    const feed = this.sepT > 0 ? 2 : !sim.liftedOff || sim.alt < 150 ? 3 : sim.alt < 12_000 ? 5 : 0;
    if (feed !== this.feeds.selected) this.feeds.select(feed);
    // fuel tubes
    const col = new THREE.Color();
    for (let i = 0; i < 4; i++) {
      const f = this.fuel[i];
      const k = f === undefined ? 0.0001 : Math.max(0.0001, f) * 0.27;
      this.tubes.setMatrixAt(i, _m.copy(this.tubeFrames[i]).multiply(new THREE.Matrix4().makeScale(1, k, 1)));
      this.tubes.setColorAt(i, f !== undefined && f < 0.15 ? col.setRGB(1, 0.3, 0.15) : col.setRGB(1, 0.72, 0.2));
    }
    this.tubes.instanceMatrix.needsUpdate = true;
    this.tubes.instanceColor!.needsUpdate = true;
    // corridor rings: gold when the nose is on the ideal path
    const errs = this.corridor;
    this.rings.count = errs ? errs.length : 0;
    this.nose.visible = !!errs;
    if (errs) {
      const on = Math.abs(errs[0]) < 4;
      errs.forEach((e, i) => {
        const d = 14 + i * 13;
        const y = EYE.y - Math.tan(THREE.MathUtils.degToRad(THREE.MathUtils.clamp(e, -40, 40))) * d;
        const s = 2.3 - i * 0.1;
        this.rings.setMatrixAt(i, _m.makeScale(s, s, s).setPosition(0, y, EYE.z - d));
        const fade = 1 - i * 0.12;
        this.rings.setColorAt(i, on ? col.setRGB(1 * fade, 0.82 * fade, 0.2 * fade) : col.setRGB(0.3 * fade, 0.85 * fade, 1 * fade));
      });
      this.rings.instanceMatrix.needsUpdate = true;
      this.rings.instanceColor!.needsUpdate = true;
    }
    this.globeT -= dt;
    if (this.globeT <= 0) {
      this.globeT = 0.25;
      this.drawGlobe(sim);
    }
  }

  /** Toggle levers, lamps and button colours. */
  private refreshControls(dt: number): void {
    const col = new THREE.Color();
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
    for (let i = 0; i < 5; i++) {
      const target = this.sw[i] ? 1 : 0;
      this.toggleK[i] += (target - this.toggleK[i]) * Math.min(1, dt * 18);
      this.toggles.setMatrixAt(i, _m.copy(this.toggleFrames[i]).multiply(new THREE.Matrix4().makeRotationX(0.55 - this.toggleK[i] * 1.1)));
      this.lamps.setMatrixAt(i, this.lampPos[i]);
      if (this.sw[i]) col.setRGB(0.2, 1, 0.45);
      else if (i === this.nextSwitch) col.setRGB(0.4 + 0.6 * pulse, 0.3 + 0.45 * pulse, 0.05);
      else col.setRGB(0.25, 0.05, 0.04);
      this.lamps.setColorAt(i, col);
    }
    this.lamps.count = 5;
    this.toggles.instanceMatrix.needsUpdate = true;
    this.lamps.instanceMatrix.needsUpdate = true;
    this.lamps.instanceColor!.needsUpdate = true;
    const ready = this.countdownGo && this.guardOpen && !this.ignited;
    const colors: Array<[number, number, number]> = [
      this.ignited ? [0.3, 1, 0.45] : ready ? [1, 0.15 + 0.5 * pulse, 0.1] : [0.5, 0.06, 0.05],
      this.stageGlow ? [1, 0.6 + 0.4 * pulse, 0.1 + 0.3 * pulse] : [0.45, 0.3, 0.05],
      this.boostWas ? [0.4, 0.9, 1] : this.boostHere ? [0.2 + 0.5 * pulse, 0.5 + 0.5 * pulse, 1] : [0.08, 0.22, 0.4],
    ];
    for (let i = 0; i < 3; i++) {
      this.buttonK[i] = Math.max(i === 2 && this.boostWas ? 1 : 0, this.buttonK[i] - dt * 5);
      this.buttons.setMatrixAt(i, _m.copy(this.buttonFrames[i]).multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.008 * this.buttonK[i])));
      this.buttons.setColorAt(i, col.setRGB(...colors[i]));
    }
    this.buttons.instanceMatrix.needsUpdate = true;
    this.buttons.instanceColor!.needsUpdate = true;
  }

  private drawSubs(): void {
    this.subs.redraw((c) => {
      c.clearRect(0, 0, 1024, 112);
      if (!this.subText) return;
      c.fillStyle = 'rgba(4,10,16,0.82)';
      c.beginPath();
      c.roundRect(0, 0, 1024, 112, 20);
      c.fill();
      c.fillStyle = '#e8f6ff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      let size = 46;
      do c.font = `600 ${size}px 'Segoe UI', sans-serif`;
      while (c.measureText(this.subText).width > 990 && (size -= 2) > 22);
      c.fillText(this.subText, 512, 58);
    });
  }

  /** Hologram globe: Earth, the path ahead, the target orbit ring, "BOOST HERE" at the top of the arc. */
  private drawGlobe(sim: FlightSim): void {
    const E = CONFIG.flight.earth;
    const R = E.radius;
    const k = 14; // altitude exaggeration so a 180 km orbit is visible
    const sc = 92 / R;
    const rot = sim.theta - Math.PI / 2;
    const map = (x: number, y: number): [number, number] => {
      const r = Math.hypot(x, y);
      const a = Math.atan2(y, x) - rot;
      const rr = (R + (r - R) * k) * sc;
      return [160 + Math.cos(a) * rr, 172 - Math.sin(a) * rr];
    };
    this.globe.redraw((c) => {
      c.fillStyle = '#03080d';
      c.fillRect(0, 0, 320, 320);
      const g = c.createRadialGradient(140, 150, 10, 160, 172, 92);
      g.addColorStop(0, '#3fa7e6');
      g.addColorStop(1, '#0d3d66');
      c.fillStyle = g;
      c.beginPath();
      c.arc(160, 172, 92, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(127,220,255,0.35)';
      c.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        c.beginPath();
        c.ellipse(160, 172, 92, 92 * (i / 4), 0, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.ellipse(160, 172, 92 * (i / 4), 92, 0, 0, Math.PI * 2);
        c.stroke();
      }
      // target orbit ring
      const tr = (R + TARGET_ALT * k) * sc;
      c.setLineDash([8, 7]);
      c.strokeStyle = sim.inOrbit ? '#ffd23f' : '#58e08a';
      c.lineWidth = 2.5;
      c.beginPath();
      c.arc(160, 172, tr, 0, Math.PI * 2);
      c.stroke();
      c.setLineDash([]);
      // predicted path
      if (sim.liftedOff && sim.orbit) {
        const { path } = predictPath(sim.orbit, E.mu, R, 90);
        c.strokeStyle = sim.inOrbit ? '#ffd23f' : '#ffffff';
        c.lineWidth = 3;
        c.beginPath();
        for (let i = 0; i < path.length; i += 2) {
          const [px, py] = map(path[i], path[i + 1]);
          if (i) c.lineTo(px, py);
          else c.moveTo(px, py);
        }
        c.stroke();
        if (this.boostHere || (this.coast && !sim.inOrbit)) {
          // top of the arc: opposite the lowest point
          const a = sim.orbit.argPe + Math.PI;
          const [bx, by] = map(Math.cos(a) * sim.orbit.ra, Math.sin(a) * sim.orbit.ra);
          c.fillStyle = '#4fd8ff';
          c.beginPath();
          c.arc(bx, by, 7 + 3 * Math.sin(this.time * 6), 0, Math.PI * 2);
          c.fill();
          c.font = "700 20px 'Segoe UI', sans-serif";
          c.textAlign = 'center';
          c.fillText('BOOST HERE', THREE.MathUtils.clamp(bx, 70, 250), by - 14);
        }
      }
      const [rx, ry] = map(sim.x, sim.y);
      c.fillStyle = '#ff7043';
      c.beginPath();
      c.moveTo(rx, ry - 9);
      c.lineTo(rx + 6, ry + 6);
      c.lineTo(rx - 6, ry + 6);
      c.fill();
      c.fillStyle = '#9fe4ff';
      c.font = "600 19px 'Segoe UI', sans-serif";
      c.textAlign = 'left';
      c.fillText(`ALT ${(sim.alt / 1000).toFixed(0)} km`, 10, 24);
      c.textAlign = 'right';
      c.fillText(`${(sim.orbitalSpeed / 1000).toFixed(2)} km/s`, 310, 24);
    });
  }

  /** Desktop: the head turns in the seat. VR: the rig is pinned to the seat, the headset does the rest. */
  placeCamera(cam: THREE.PerspectiveCamera, shake: number, time: number): void {
    const xr = this.host.xr;
    if (!xr.presenting) {
      cam.position.copy(EYE);
      cam.quaternion.setFromEuler(_e.set(this.pitch, this.yaw, 0, 'YXZ'));
      if (shake > 0.001) {
        const a = shake * 0.006;
        cam.quaternion.multiply(_q.setFromEuler(_e.set(Math.sin(time * 67) * a, Math.sin(time * 53 + 1) * a, Math.sin(time * 41) * a * 0.5)));
      }
    } else {
      // VR: the view never shakes; the rumble goes into the controllers instead
      this.buzzT -= 1;
      if (shake > 0.15 && this.buzzT <= 0) {
        this.buzzT = 6;
        for (const h of this.host.hands()) h.pulse(Math.min(0.8, shake * 0.4), 60);
      }
    }
    this.root.updateWorldMatrix(true, true);
  }
}
