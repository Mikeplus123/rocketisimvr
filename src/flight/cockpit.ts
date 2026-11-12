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
import { makeCanvas } from '../parts/textures';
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

type Ctl = 'main' | 'pumps' | 'guide' | 'arm' | 'ignite' | 'assist' | 'monitors' | 'breaker' | 'coast' | 'cover' | 'stage' | 'sep' | 'cam';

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

const CAM_VIEWS = ['TAIL', 'ENGINE', 'TRACKING', 'SEPARATION'] as const;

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
  private camView = 0;
  // look
  private yaw = 0;
  private pitch = 0.04;
  private hover: Control | null = null;
  // meshes
  private panel: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; mesh: THREE.Mesh };
  private clip: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D };
  private mon: Record<'fuel' | 'nav' | 'guidance', { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; mesh: THREE.Mesh }>;
  private camMon: THREE.Mesh;
  private rt: THREE.WebGLRenderTarget;
  private extCam = new THREE.PerspectiveCamera(70, 4 / 3, 0.3, 4e6);
  private wheel = new THREE.Group();
  private lever = new THREE.Group();
  private light: THREE.PointLight;
  private eye = new THREE.Vector3(-0.38, -0.3, 0);
  private drawT = 0;
  private camT = 0;
  private malT = 30;
  private leakUid: string | null = null;
  private alarmT = 0;
  private ray = new THREE.Raycaster();
  private basis = new THREE.Quaternion();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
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
    this.rt = new THREE.WebGLRenderTarget(320, 240);
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.panel = { ...canvasTex(PANEL_W, PANEL_H), mesh: null as unknown as THREE.Mesh };
    this.clip = canvasTex(256, 360);
    this.mon = {
      fuel: { ...canvasTex(320, 240), mesh: null as unknown as THREE.Mesh },
      nav: { ...canvasTex(320, 240), mesh: null as unknown as THREE.Mesh },
      guidance: { ...canvasTex(320, 240), mesh: null as unknown as THREE.Mesh },
    };
    this.light = new THREE.PointLight(0xffd2a0, 0, 4, 1.5);
    this.camMon = new THREE.Mesh();
    this.build();
    fs.scene.add(this.light);
  }

  // ------------------------------------------------------------ build
  private build(): void {
    const r = this.root;
    const std = (c: number, p: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, metalness: 0.15, ...p });
    // inner shell with window cut-outs (alpha-tested canvas)
    const shellTex = canvasTex(1024, 512);
    {
      const c = shellTex.ctx;
      c.fillStyle = '#2b2e31';
      c.fillRect(0, 0, 1024, 512);
      c.strokeStyle = '#1c1e20';
      c.lineWidth = 3;
      for (let x = 0; x < 1024; x += 64) {
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, 512);
        c.stroke();
      }
      for (let y = 0; y < 512; y += 48) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(1024, y);
        c.stroke();
      }
      // windows: u = theta / 2pi (theta from +Z toward +X), centred around +X (u = 0.25)
      const vOf = (y: number) => 512 * (1 - (y + 1.25) / 2.35);
      for (const a of [-0.5, 0, 0.5]) {
        const uc = (0.25 + a / (Math.PI * 2)) * 1024;
        const yT = vOf(0.45);
        const yB = vOf(-0.1);
        const wT = 0.024 * 1024;
        const wB = 0.034 * 1024;
        c.fillStyle = '#121314';
        c.beginPath();
        c.moveTo(uc - wB - 10, yB + 10);
        c.lineTo(uc + wB + 10, yB + 10);
        c.lineTo(uc + wT + 10, yT - 10);
        c.lineTo(uc - wT - 10, yT - 10);
        c.closePath();
        c.fill();
        c.save();
        c.globalCompositeOperation = 'destination-out';
        c.beginPath();
        c.moveTo(uc - wB, yB);
        c.lineTo(uc + wB, yB);
        c.lineTo(uc + wT, yT);
        c.lineTo(uc - wT, yT);
        c.closePath();
        c.fill();
        c.restore();
      }
      shellTex.tex.needsUpdate = true;
    }
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 1.2, 2.35, 48, 1, true),
      new THREE.MeshStandardMaterial({ map: shellTex.tex, alphaTest: 0.5, side: THREE.BackSide, roughness: 0.9, metalness: 0 }),
    );
    shell.position.y = -0.075;
    r.add(shell);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 32), std(0x202224));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.24;
    r.add(floor);
    const ceil = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), std(0x202224));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = 1.09;
    r.add(ceil);

    // main panel: a console in front-below, facing the pilot
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.625), new THREE.MeshBasicMaterial({ map: this.panel.tex, toneMapped: false }));
    pm.position.set(0.42, -0.78, 0);
    pm.lookAt(this.eye);
    r.add(pm);
    this.panel.mesh = pm;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.68, 0.06), std(0x1a1c1e));
    back.position.copy(pm.position);
    back.quaternion.copy(pm.quaternion);
    back.translateZ(-0.035);
    r.add(back);

    // monitors around the panel (only installed ones show a picture)
    const monitor = (x: number, y: number, z: number, w = 0.34): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.75), new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false }));
      m.position.set(x, y, z);
      m.lookAt(this.eye);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, w * 0.75 + 0.04, 0.03), std(0x15171a));
      frame.position.copy(m.position);
      frame.quaternion.copy(m.quaternion);
      frame.translateZ(-0.02);
      r.add(m, frame);
      return m;
    };
    this.mon.fuel.mesh = monitor(0.18, -0.42, -0.66);
    this.mon.guidance.mesh = monitor(0.18, -0.42, 0.66);
    this.mon.nav.mesh = monitor(0.12, -0.02, 0.72);
    this.camMon = monitor(0.12, -0.02, -0.72);
    // checklist clipboard on the left knee
    const clip = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.28), new THREE.MeshBasicMaterial({ map: this.clip.tex, toneMapped: false }));
    clip.position.set(-0.05, -0.85, -0.42);
    clip.lookAt(this.eye);
    r.add(clip);

    // control wheel
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.014, 8, 32, Math.PI * 1.5), std(0x2b2b2b, { roughness: 0.5 }));
    rim.rotation.z = -Math.PI * 0.25;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.02), std(0x3a3a3a));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 12), std(0x8a1a12));
    hub.rotation.x = Math.PI / 2;
    this.wheel.add(rim, spoke, hub);
    this.wheel.position.set(0.02, -0.66, 0);
    this.wheel.lookAt(this.eye);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), std(0x222222));
    column.position.set(0.18, -0.82, 0);
    column.rotation.z = 1.0;
    r.add(this.wheel, column);

    // throttle lever on the left console
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.22), std(0x1f2124));
    base.position.set(-0.1, -0.86, -0.34);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.2, 0.025), std(0x6a6d70, { metalness: 0.6 }));
    arm.position.y = 0.1;
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.08), std(0x111111));
    grip.position.y = 0.2;
    this.lever.add(arm, grip);
    this.lever.position.set(-0.1, -0.83, -0.34);
    r.add(base, this.lever);

    // the seat
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 0.55), std(0x3a3d40));
    seat.position.set(-0.55, -0.85, 0);
    const back2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.55), std(0x3a3d40));
    back2.position.set(-0.85, -0.5, 0);
    r.add(seat, back2);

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
    // monitors that are not installed stay black
    const has = this.has.bind(this);
    (this.mon.fuel.mesh.material as THREE.MeshBasicMaterial).map = has('fuel') ? this.mon.fuel.tex : null;
    (this.mon.nav.mesh.material as THREE.MeshBasicMaterial).map = has('nav') ? this.mon.nav.tex : null;
    (this.mon.guidance.mesh.material as THREE.MeshBasicMaterial).map = has('guidance') ? this.mon.guidance.tex : null;
    (this.camMon.material as THREE.MeshBasicMaterial).map = has('camera') ? this.rt.texture : null;
    for (const m of [this.mon.fuel.mesh, this.mon.nav.mesh, this.mon.guidance.mesh, this.camMon]) {
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(mat.map ? 0xffffff : 0x050505);
      mat.needsUpdate = true;
    }
    this.host.keyHelp('<kbd>1</kbd>-<kbd>8</kbd> switches &nbsp; <kbd>Click</kbd> panel &nbsp; <kbd>Shift</kbd>/<kbd>Ctrl</kbd> throttle &nbsp; <kbd>A</kbd>/<kbd>D</kbd> wheel &nbsp; <kbd>G</kbd> stage cover &nbsp; <kbd>Space</kbd> stage &nbsp; <kbd>H</kbd> manual sep &nbsp; <kbd>C</kbd> coast');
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
        this.camView = (this.camView + 1) % CAM_VIEWS.length;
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
    this.host.prompt(this.hover ? `${this.hover.label}  [${this.hover.key} / Click]` : '');

    // ---- meshes follow the controls
    this.wheel.rotation.z += ((-sim.input.pitch * 0.9) - this.wheel.rotation.z) * Math.min(1, dt * 12);
    this.wheel.quaternion.multiply(this.q.identity());
    this.lever.rotation.z = THREE.MathUtils.lerp(0.55, -0.55, sim.input.throttle);
    this.light.intensity = this.bus ? (this.alarmT > 0 && Math.sin(performance.now() / 120) > 0 ? 0.8 : 1.6) : 0.15;
    this.light.color.setHex(this.alarmT > 0 ? 0xff4030 : 0xffd2a0);
    this.root.getWorldPosition(this.light.position);

    // ---- systems
    if (flying || sim.phase === 'prelaunch') this.systems(dt, sim, flying);

    // ---- displays (~10 Hz)
    this.drawT -= dt;
    if (this.drawT <= 0) {
      this.drawT = 0.1;
      this.drawPanel(sim);
      this.drawClipboard(sim);
      if (this.screens) {
        if (this.has('fuel')) this.drawFuel(sim);
        if (this.has('nav')) this.drawNav(sim);
        if (this.has('guidance')) this.drawGuidance(sim);
      } else {
        for (const k of ['fuel', 'nav', 'guidance'] as const) {
          const m = this.mon[k];
          m.ctx.fillStyle = '#000';
          m.ctx.fillRect(0, 0, 320, 240);
          m.tex.needsUpdate = true;
        }
      }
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
      this.breaker = true;
      storyAudio.breakerPop();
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
    const cam = this.fs.camera;
    this.ray.setFromCamera(new THREE.Vector2(0, 0), cam);
    const hit = this.ray.intersectObject(this.panel.mesh, false)[0];
    this.hover = null;
    if (!hit?.uv || hit.distance > 2) return;
    const px = hit.uv.x * PANEL_W;
    const py = (1 - hit.uv.y) * PANEL_H;
    for (const c of CONTROLS) if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) this.hover = c;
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

  /** External camera monitor (render target, ~10 fps). Call before the main render. */
  renderMonitors(renderer: THREE.WebGLRenderer, dt: number): void {
    const sim = this.sim;
    if (!sim || !this.has('camera') || !this.screens) return;
    this.camT -= dt;
    if (this.camT > 0) return;
    this.camT = 0.1;
    const fs = this.fs;
    const len = fs.rocketLength;
    const r = fs.mountR;
    const cam = this.extCam;
    const top = len * 0.5;
    switch (CAM_VIEWS[this.camView]) {
      case 'TAIL':
        fs.bodyPoint(-(r + 0.6), top - 1, 0, cam.position);
        fs.bodyPoint(-(r + 1.5), -len, 0, this.v);
        break;
      case 'ENGINE':
        fs.bodyPoint(-(r + 3), -len * 0.45, 4, cam.position);
        fs.bodyPoint(0, -len * 0.75, 0, this.v);
        break;
      case 'TRACKING':
        fs.bodyPoint(-len * 1.4, 0, len * 1.2, cam.position);
        fs.bodyPoint(0, 0, 0, this.v);
        break;
      default:
        fs.bodyPoint(0.3, top + 0.4, r + 0.4, cam.position);
        fs.bodyPoint(0, -len, 0, this.v);
    }
    const up = new THREE.Vector3(-1, 0, 0).transformDirection(fs.body.matrixWorld);
    cam.up.copy(up);
    cam.lookAt(this.v);
    cam.updateMatrixWorld();
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.render(fs.scene, cam);
    renderer.setRenderTarget(prev);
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
    c.fillStyle = on ? color : '#26181a';
    c.fillRect(x, y, 86, 30);
    c.strokeStyle = '#4a4e52';
    c.strokeRect(x, y, 86, 30);
    c.fillStyle = on ? '#200000' : '#5c4a4a';
    c.font = '700 11px Consolas, monospace';
    c.textAlign = 'center';
    c.fillText(label, x + 43, y + 20);
  }

  private drawPanel(sim: FlightSim): void {
    const c = this.panel.ctx;
    const on = this.bus;
    c.fillStyle = '#2a2d30';
    c.fillRect(0, 0, PANEL_W, PANEL_H);
    // panel screws + plates
    c.fillStyle = '#23262a';
    c.fillRect(8, 8, PANEL_W - 16, 196);
    c.fillRect(8, 210, 700, 140);
    c.fillRect(8, 354, PANEL_W - 16, 150);
    const dim = (k: number) => (on ? k : 0);
    // gauges
    const altKm = sim.alt / 1000;
    this.gauge(c, 80, 106, 74, dim(Math.min(1, altKm / 250)), 'ALT km', on ? altKm.toFixed(1) : '--');
    const v = sim.liftedOff ? sim.orbitalSpeed : sim.surfaceSpeed;
    this.gauge(c, 240, 106, 74, dim(v / 8000), 'VEL m/s', on ? v.toFixed(0) : '--');
    this.gauge(c, 400, 106, 74, dim(sim.gForce / 6), 'G', on ? sim.gForce.toFixed(1) : '--', sim.gForce > 5);
    // attitude: pitch from vertical, with the guidance target if aligned
    this.attitude(c, 560, 106, 78, sim, on);
    this.gauge(c, 720, 106, 74, sim.input.throttle, 'THROTTLE', `${Math.round(sim.input.throttle * 100)} %`);
    this.gauge(c, 870, 70, 56, dim(this.battery), 'BATT', on ? `${Math.round(this.battery * 100)}%` : '--', this.battery < 0.2);
    this.gauge(c, 960, 150, 50, dim(this.engineTemp), 'TEMP', '', this.engineTemp > 0.8);
    // warning lamps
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
    lamps.forEach(([l, s, col], i) => this.lamp(c, 16 + (i % 5) * 90, 222 + Math.floor(i / 5) * 40, l, s, col));
    // digital clock / countdown
    c.fillStyle = '#060807';
    c.fillRect(470, 222, 230, 70);
    c.fillStyle = on ? '#ffb020' : '#2a1a08';
    c.font = '700 30px Consolas, monospace';
    c.textAlign = 'center';
    const clock = sim.phase === 'prelaunch' ? `T-${Math.max(0, this.countdownLeft).toFixed(0).padStart(2, '0')}` : `T+${fmtMet(sim.met)}`;
    c.fillText(on ? clock : '', 585, 268);
    c.font = '600 12px Consolas, monospace';
    c.fillStyle = on ? '#8fd0a0' : '#1a2a1e';
    c.fillText(on ? (this.armed ? (sim.phase === 'prelaunch' ? 'ENGINES ARMED' : `STAGE ${sim.stats.stagesFired + 1}`) : 'SAFE') : '', 585, 286);
    c.fillStyle = '#c9c4b5';
    c.font = '600 11px Consolas, monospace';
    c.fillText(this.warp > 1 ? `COAST ${this.warp}x` : '', 585, 304);
    // switches
    for (const ctl of CONTROLS) this.drawControl(c, ctl, sim);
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

  private drawControl(c: CanvasRenderingContext2D, ctl: Control, sim: FlightSim): void {
    const hov = this.hover === ctl;
    const state: Record<Ctl, boolean> = {
      main: this.main, pumps: this.pumps, guide: this.guideAligned, arm: this.armed, ignite: this.ignited,
      assist: this.assist, monitors: this.monitors, breaker: this.breaker, coast: this.coast, cover: this.coverOpen,
      stage: false, sep: this.sepStuck, cam: false,
    };
    const on = state[ctl.id];
    c.fillStyle = hov ? '#3b4148' : '#2e3236';
    c.fillRect(ctl.x, ctl.y, ctl.w, ctl.h);
    c.strokeStyle = hov ? '#e8e3d4' : '#4a4f55';
    c.lineWidth = hov ? 3 : 1.5;
    c.strokeRect(ctl.x, ctl.y, ctl.w, ctl.h);
    const cx = ctl.x + ctl.w / 2;
    c.textAlign = 'center';
    if (ctl.id === 'ignite') {
      c.fillStyle = on ? '#ff6040' : '#a3261c';
      c.beginPath();
      c.arc(cx, ctl.y + 62, 38, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#1a1a1a';
      c.lineWidth = 4;
      c.stroke();
    } else if (ctl.id === 'stage') {
      c.fillStyle = this.coverOpen ? '#e0b030' : '#555';
      c.fillRect(ctl.x + 30, ctl.y + 12, ctl.w - 60, 30);
      if (!this.coverOpen) {
        c.fillStyle = 'rgba(200,30,20,0.85)';
        c.fillRect(ctl.x + 20, ctl.y + 6, ctl.w - 40, 42);
      }
    } else if (ctl.id === 'cover') {
      c.fillStyle = this.coverOpen ? '#7a2a20' : '#c0281c';
      c.fillRect(ctl.x + 20, ctl.y + 10, ctl.w - 40, 22);
    } else if (ctl.id === 'sep') {
      // yellow / black T-handle
      c.fillStyle = '#e0b030';
      c.fillRect(cx - 40, ctl.y + 40, 80, 18);
      c.fillRect(cx - 8, ctl.y + 58, 16, 40);
      c.fillStyle = '#111';
      for (let i = 0; i < 4; i++) c.fillRect(cx - 36 + i * 20, ctl.y + 40, 9, 18);
      if (this.sepStuck && Math.floor(performance.now() / 250) % 2 === 0) {
        c.strokeStyle = '#ff3020';
        c.lineWidth = 4;
        c.strokeRect(ctl.x + 4, ctl.y + 4, ctl.w - 8, ctl.h - 8);
      }
    } else if (ctl.id === 'coast' || ctl.id === 'cam') {
      c.fillStyle = on ? '#40d080' : '#203028';
      c.fillRect(ctl.x + 8, ctl.y + 10, 16, 16);
    } else {
      // toggle lever: up = on
      c.fillStyle = '#15171a';
      c.fillRect(cx - 14, ctl.y + 34, 28, 56);
      c.fillStyle = '#d8d2c2';
      const ly = on ? ctl.y + 22 : ctl.y + 70;
      c.fillRect(cx - 6, Math.min(ly, ctl.y + 62), 12, 30);
      c.beginPath();
      c.arc(cx, ly, 9, 0, Math.PI * 2);
      c.fill();
      // status light
      c.fillStyle = on ? (ctl.id === 'breaker' ? '#ff3020' : '#40e070') : '#1e2a22';
      c.beginPath();
      c.arc(cx, ctl.y + 14, 6, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#e8e3d4';
    c.font = '700 12px Consolas, monospace';
    c.fillText(ctl.label, cx, ctl.y + ctl.h - 26);
    c.fillStyle = '#a0a8a0';
    c.font = '600 11px Consolas, monospace';
    c.fillText(`[${ctl.key}]`, cx, ctl.y + ctl.h - 10);
    void sim;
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

  private screenBase(c: CanvasRenderingContext2D, title: string): void {
    c.fillStyle = '#010604';
    c.fillRect(0, 0, 320, 240);
    c.fillStyle = 'rgba(80,255,140,0.05)';
    for (let y = 0; y < 240; y += 3) c.fillRect(0, y, 320, 1);
    c.fillStyle = '#6ef0a0';
    c.font = '700 13px Consolas, monospace';
    c.textAlign = 'left';
    c.fillText(title, 8, 16);
  }

  private drawFuel(sim: FlightSim): void {
    const m = this.mon.fuel;
    const c = m.ctx;
    this.screenBase(c, 'FUEL / ENGINE');
    const v = sim.vehicle;
    let i = 0;
    for (const g of v.groups) {
      let f = 0;
      let attached = false;
      for (const t of g.tanks) {
        if (v.parts[t].attached) attached = true;
        f += v.parts[t].fuel;
      }
      if (!attached || i > 4) continue;
      const k = g.capacity > 0 ? f / g.capacity : 0;
      const y = 32 + i * 30;
      c.fillStyle = '#9ad8b0';
      c.font = '12px Consolas, monospace';
      c.fillText(g.label.slice(0, 14), 8, y + 12);
      c.strokeStyle = '#3a8a5a';
      c.strokeRect(120, y, 190, 16);
      c.fillStyle = k < 0.12 ? '#ff5a3a' : '#6ef0a0';
      c.fillRect(121, y + 1, 188 * k, 14);
      i++;
    }
    c.fillStyle = '#9ad8b0';
    c.fillText(`THRUST ${(sim.thrust / 1000).toFixed(0)} kN   x${sim.thrustScale.toFixed(2)}`, 8, 200);
    c.fillStyle = this.engineTemp > 0.8 ? '#ff5a3a' : '#9ad8b0';
    c.fillText(`ENGINE TEMP ${Math.round(400 + this.engineTemp * 600)} K`, 8, 220);
    if (this.leakUid) {
      c.fillStyle = '#ff5a3a';
      c.fillText('LEAK', 260, 220);
    }
    m.tex.needsUpdate = true;
  }

  private drawNav(sim: FlightSim): void {
    if (this.host.act() >= 2) {
      this.drawLunarNav(sim);
      return;
    }
    const m = this.mon.nav;
    const c = m.ctx;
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
      c.strokeStyle = '#6ef0a0';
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
    c.fillStyle = '#9ad8b0';
    c.font = '12px Consolas, monospace';
    const lines = [
      `ALT  ${(sim.alt / 1000).toFixed(1)} km`,
      `VEL  ${sim.orbitalSpeed.toFixed(0)} m/s`,
      `APO  ${isFinite(o.apoAlt) ? (o.apoAlt / 1000).toFixed(0) : '--'} km`,
      `PERI ${(o.periAlt / 1000).toFixed(0)} km`,
      sim.inOrbit ? 'ORBIT' : '',
    ];
    lines.forEach((t, i) => c.fillText(t, 205, 60 + i * 20));
    m.tex.needsUpdate = true;
  }

  /** Act 2: Earth, the Moon's orbit, the predicted coast and the closest approach. */
  private drawLunarNav(sim: FlightSim): void {
    const m = this.mon.nav;
    const c = m.ctx;
    this.screenBase(c, 'TRANS-LUNAR');
    const D = CONFIG.flight.moon.distance;
    const scale = 92 / D;
    const cx = 112;
    const cy = 124;
    c.strokeStyle = 'rgba(110,240,160,0.25)';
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
      c.strokeStyle = '#6ef0a0';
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
    c.fillStyle = '#9ad8b0';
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
    c.fillStyle = ok ? '#6ef0a0' : '#ffcf40';
    c.fillText(ok ? 'ON TARGET' : 'BURN PROGRADE', 212, 160);
    c.fillStyle = '#9ad8b0';
    c.fillText(`< ${(CONFIG.story.transmitRange / 1e6).toFixed(0)} Mm = signal`, 212, 180);
    m.tex.needsUpdate = true;
  }

  private drawGuidance(sim: FlightSim): void {
    const m = this.mon.guidance;
    const c = m.ctx;
    this.screenBase(c, 'GUIDANCE');
    c.font = '13px Consolas, monospace';
    if (!this.guideAligned) {
      c.fillStyle = Math.floor(performance.now() / 400) % 2 ? '#ff5a3a' : '#5a1a10';
      c.fillText(this.alignT > 0 ? 'ALIGNING...' : 'NOT ALIGNED [3]', 90, 120);
      m.tex.needsUpdate = true;
      return;
    }
    const tgt = sim.liftedOff ? sim.guidance() : 90;
    const act = sim.pitchDeg;
    c.fillStyle = '#9ad8b0';
    c.fillText(`PITCH TARGET ${tgt.toFixed(0)}°`, 8, 44);
    c.fillText(`PITCH ACTUAL ${act.toFixed(0)}°`, 8, 64);
    const err = act - tgt;
    c.fillStyle = Math.abs(err) < 4 ? '#6ef0a0' : '#ffcf40';
    c.fillText(Math.abs(err) < 4 ? 'ON PROFILE' : err > 0 ? 'PITCH OVER  >  (D)' : '<  (A)  PITCH UP', 8, 88);
    // bar
    c.strokeStyle = '#3a8a5a';
    c.strokeRect(20, 110, 280, 22);
    const k = THREE.MathUtils.clamp(0.5 + err / 40, 0, 1);
    c.fillStyle = '#ffcf40';
    c.fillRect(20 + 280 * k - 3, 108, 6, 26);
    c.fillStyle = '#6ef0a0';
    c.fillRect(158, 106, 4, 30);
    const qk = sim.q / CONFIG.flight.limits.maxQ;
    c.fillStyle = qk > 0.6 ? '#ff5a3a' : '#9ad8b0';
    c.fillText(`Q ${(sim.q / 1000).toFixed(1)} kPa${qk > 0.6 ? '  MAX-Q: THROTTLE DOWN' : ''}`, 8, 170);
    c.fillStyle = '#9ad8b0';
    c.fillText(`APOAPSIS ${isFinite(sim.orbit.apoAlt) ? (sim.orbit.apoAlt / 1000).toFixed(0) : '--'} km`, 8, 196);
    m.tex.needsUpdate = true;
  }
}

function fmtMet(s: number): string {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 3600)).padStart(2, '0')}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
