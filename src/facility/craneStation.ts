/**
 * Assembly crane (story): a glass control booth by the launch mount and the
 * overhead gantry crane, driven in first person from the booth seat.
 *
 *   WASD   move the trolley / bridge (relative to the booth's view)
 *   R / F  hoist up / down        Q / E  rotate the hook
 *   Space  grab / release         Tab    stand up
 *
 * Moving too fast makes the load swing (a damped 2D pendulum driven by the
 * trolley's acceleration) - controlling it is the skill. Near a free node the
 * existing ghost + snap system takes over; releasing attaches with a clunk.
 * Every move uses power: without the crane circuit the crane stops and holds.
 * A low-resolution hook camera (render target, ~15 fps) feeds the booth monitor.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { storyAudio } from '../core/storyAudio';
import { store } from '../core/store';
import { tween } from '../core/tween';
import type { Assembly, Candidate } from '../building/assembly';
import type { PartLifecycle } from '../building/partLifecycle';
import type { PartViews } from '../building/partViews';
import type { RocketView } from '../building/rocketView';
import { getDef } from '../parts/catalog';
import { makeCanvas } from '../parts/textures';
import type { PartDef } from '../parts/types';
import type { Interactable, InteractionSystem } from '../player/interaction';
import type { PlayerController, Seat } from '../player/controller';
import type { Crane } from '../world/hangar';

export const BOOTH = { x: 7.6, z: -3.2, w: 3.6, d: 3.2, floor: 0.15 };

const C = {
  maxSpeed: 2.6,
  accel: 1.4,
  hoistSpeed: 1.8,
  minHook: 1.6,
  maxHook: 44,
  rangeX: 26,
  rangeZ: 44,
  damping: 0.18,
  grabRadius: 1.5,
  rotateSpeed: 0.9,
};

export interface CraneDeps {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  crane: Crane;
  input: Input;
  player: PlayerController;
  interaction: InteractionSystem;
  life: PartLifecycle;
  views: PartViews;
  rocketView: RocketView;
  assembly: Assembly;
  /** Is the Assembly Crane circuit powered? */
  powered(): boolean;
  /** Extra load while moving (kW). */
  setLoad(kw: number): void;
  say(text: string): void;
  call(key: string): void;
}

export class CraneStation {
  readonly group = new THREE.Group();
  seated = false;
  // crane state
  private x: number;
  private z: number;
  private hy = 30;
  private vx = 0;
  private vz = 0;
  private vh = 0;
  /** Swing angles (rad) about the trolley, and rates. */
  private ax = 0;
  private az = 0;
  private wx = 0;
  private wz = 0;
  private yaw = 0;
  private load: string | null = null;
  private loadDef: PartDef | null = null;
  private candidate: Candidate | null = null;
  // hook camera
  private rt: THREE.WebGLRenderTarget;
  private hookCam: THREE.PerspectiveCamera;
  private camTimer = 0;
  private overlay: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D };
  private overlayTimer = 0;
  private stick: THREE.Object3D;
  private seat: Seat;
  private tmp = new THREE.Vector3();
  prompt = '';
  private motorLevel = 0;
  private wasPowered = true;

  constructor(private d: CraneDeps) {
    this.x = d.crane.trolleyX;
    this.z = d.crane.bridgeZ;
    this.hy = d.crane.hookY;
    this.rt = new THREE.WebGLRenderTarget(320, 240, { type: THREE.UnsignedByteType });
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.hookCam = new THREE.PerspectiveCamera(58, 320 / 240, 0.3, 120);
    this.overlay = this.makeOverlay();
    this.stick = new THREE.Object3D();
    this.seat = { eye: new THREE.Vector3(), yaw: 0, pitch: 0.18, yawRange: 1.5, pitchMin: -0.7, pitchMax: 1.35 };
    this.build();
    this.group.updateMatrixWorld(true);
    this.seat.yaw = this.yawBooth;
    this.seat.eye.copy(this.seatLocal).applyMatrix4(this.group.matrixWorld);
  }

  /** Booth colliders (walls; the back is open): small boxes along the rotated walls. */
  colliders(): Array<{ x: number; z: number; w: number; d: number }> {
    const b = BOOTH;
    const out: Array<{ x: number; z: number; w: number; d: number }> = [];
    const pts: Array<[number, number]> = [];
    for (let t = -b.w / 2; t <= b.w / 2 + 1e-6; t += 0.45) pts.push([t, -b.d / 2]);
    for (let t = -b.d / 2; t <= b.d / 2 - 0.6; t += 0.45) pts.push([-b.w / 2, t], [b.w / 2, t]);
    for (let t = -0.8; t <= 0.8; t += 0.4) pts.push([t, -b.d / 2 + 0.55]);
    const c = Math.cos(this.yawBooth);
    const s = Math.sin(this.yawBooth);
    for (const [lx, lz] of pts) out.push({ x: b.x + lx * c + lz * s, z: b.z - lx * s + lz * c, w: 0.42, d: 0.42 });
    return out;
  }

  /** The booth faces the launch mount. */
  private get yawBooth(): number {
    return Math.atan2(BOOTH.x, BOOTH.z + 14);
  }

  private build(): void {
    const b = BOOTH;
    this.group.position.set(b.x, 0, b.z);
    this.group.rotation.y = this.yawBooth;
    const g = new THREE.Group();
    this.group.add(g);
    const std = (c: number, p: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.3, ...p });
    const dark = std(0x2a3036);
    const frame = std(0xc9a227, { metalness: 0.4 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x9ab8c8, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = m !== glass;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    const F = b.floor;
    // floor platform + step at the open back
    add(new THREE.BoxGeometry(b.w, F, b.d), dark, 0, F / 2, 0);
    // corner posts and a high roof
    const H = 3.1;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(new THREE.BoxGeometry(0.1, H, 0.1), frame, sx * b.w / 2, F + H / 2, sz * b.d / 2);
    add(new THREE.BoxGeometry(b.w + 0.2, 0.08, b.d + 0.2), frame, 0, F + H, 0);
    // glass on three sides, low dark panels under it
    const glassH = H - 0.8;
    add(new THREE.PlaneGeometry(b.w, glassH), glass, 0, F + 0.8 + glassH / 2, -b.d / 2);
    add(new THREE.BoxGeometry(b.w, 0.8, 0.06), dark, 0, F + 0.4, -b.d / 2);
    for (const sx of [-1, 1]) {
      const pl = add(new THREE.PlaneGeometry(b.d - 0.6, glassH), glass, sx * b.w / 2, F + 0.8 + glassH / 2, -0.3);
      pl.rotation.y = Math.PI / 2;
      add(new THREE.BoxGeometry(0.06, 0.8, b.d - 0.6), dark, sx * b.w / 2, F + 0.4, -0.3);
    }
    // console desk across the front, sloping toward the window
    const desk = add(new THREE.BoxGeometry(2.0, 0.08, 0.62), std(0x3a4148), 0, F + 0.92, -b.d / 2 + 0.5);
    desk.rotation.x = 0.22;
    add(new THREE.BoxGeometry(2.0, 0.85, 0.42), dark, 0, F + 0.42, -b.d / 2 + 0.42);
    // joystick (right hand)
    this.stick.position.set(0.45, F + 0.99, -b.d / 2 + 0.62);
    const stickMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.2, 8), std(0x111111));
    stickMesh.position.y = 0.1;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), std(0xb02a1a));
    knob.position.y = 0.21;
    this.stick.add(stickMesh, knob);
    g.add(this.stick);
    // grab (green) + hoist (yellow) buttons (left hand)
    for (const [i, c] of [[0, 0x30c060], [1, 0xd0a020], [2, 0xd0a020]] as const) {
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 10), std(c, { emissive: c, emissiveIntensity: 0.5 }));
      btn.position.set(-0.55 + i * 0.12, F + 0.985, -b.d / 2 + 0.6);
      btn.rotation.x = 0.22;
      g.add(btn);
    }
    // hook camera monitor: on the desk, left of the view, turned toward the seat
    const mon = new THREE.Group();
    mon.position.set(-0.62, F + 1.24, -b.d / 2 + 0.42);
    mon.rotation.set(-0.12, 0.42, 0);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.54, 0.05), dark);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.495), new THREE.MeshBasicMaterial({ map: this.rt.texture, toneMapped: false }));
    screen.position.z = 0.028;
    const over = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.495), new THREE.MeshBasicMaterial({ map: this.overlay.tex, transparent: true, toneMapped: false, depthWrite: false }));
    over.position.z = 0.031;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.06), dark);
    post.position.y = -0.4;
    mon.add(box, screen, over, post);
    g.add(mon);
    // chair
    const ch = this.seatLocal;
    add(new THREE.BoxGeometry(0.5, 0.08, 0.5), std(0x1c1c1c), ch.x, F + 0.5, ch.z + 0.15);
    add(new THREE.BoxGeometry(0.5, 0.6, 0.08), std(0x1c1c1c), ch.x, F + 0.85, ch.z + 0.42);
    add(new THREE.CylinderGeometry(0.04, 0.04, 0.45, 8), dark, ch.x, F + 0.25, ch.z + 0.15);
    this.inner = g;
  }

  /** Seat position in booth space (eye). */
  private get seatLocal(): THREE.Vector3 {
    return new THREE.Vector3(0, BOOTH.floor + 1.24, -BOOTH.d / 2 + 1.3);
  }

  private inner: THREE.Group | null = null;

  /** The chair: sit down to use the crane. */
  seatInteractable(): Interactable {
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.4, 1.0), new THREE.MeshBasicMaterial({ visible: false }));
    const sl = this.seatLocal;
    hit.position.set(sl.x, BOOTH.floor + 0.7, sl.z + 0.2);
    this.inner!.add(hit);
    return {
      targets: [hit],
      range: 2.8,
      label: () => (this.d.powered() ? '[E] Sit at the crane controls' : '[E] Sit at the crane controls (no power)'),
      onInteract: () => this.sit(),
    };
  }

  sit(): void {
    if (this.d.life.heldUid) {
      this.d.say('My hands are full.');
      return;
    }
    this.seated = true;
    this.d.player.sit(this.seat);
    this.d.call('craneIntro');
    if (!this.d.powered()) this.d.call('craneNoPower');
  }

  standUp(): void {
    if (!this.seated) return;
    this.seated = false;
    this.d.player.sit(null);
    const out = new THREE.Vector3(0, 0, BOOTH.d / 2 + 0.9).applyMatrix4(this.group.matrixWorld);
    this.d.player.setPose(out.x, out.z, this.seat.yaw + Math.PI, 0, 0);
    this.d.assembly.cranePreview(null, null);
    storyAudio.setMotor(0);
    this.d.setLoad(0);
  }

  private makeOverlay(): { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D } {
    const [c, ctx] = makeCanvas(320, 240);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, ctx };
  }

  private drawOverlay(powered: boolean): void {
    const { ctx, tex } = this.overlay;
    ctx.clearRect(0, 0, 320, 240);
    if (!powered) {
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = '#ff5a4f';
      ctx.font = '700 22px Consolas, monospace';
      ctx.fillText('NO POWER', 105, 110);
      ctx.font = '400 13px Consolas, monospace';
      ctx.fillText('ASSEMBLY CRANE CIRCUIT', 78, 135);
      tex.needsUpdate = true;
      return;
    }
    // scanlines + crosshair
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    for (let y = 0; y < 240; y += 3) ctx.fillRect(0, y, 320, 1);
    ctx.strokeStyle = 'rgba(120,255,160,0.8)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(160, 100);
    ctx.lineTo(160, 140);
    ctx.moveTo(140, 120);
    ctx.lineTo(180, 120);
    ctx.stroke();
    ctx.strokeRect(150, 110, 20, 20);
    ctx.fillStyle = 'rgba(120,255,160,0.95)';
    ctx.font = '400 12px Consolas, monospace';
    ctx.fillText(`HOOK CAM   H ${this.hy.toFixed(1)} m`, 8, 16);
    const sw = Math.hypot(this.ax, this.az) * (180 / Math.PI);
    ctx.fillStyle = sw > 6 ? '#ffd166' : 'rgba(120,255,160,0.95)';
    ctx.fillText(`SWING ${sw.toFixed(1)} deg`, 8, 32);
    ctx.fillStyle = 'rgba(120,255,160,0.95)';
    ctx.fillText(this.loadDef ? `LOAD ${this.loadDef.name.slice(0, 26)}` : 'LOAD none', 8, 230);
    if (this.candidate) {
      ctx.fillStyle = this.candidate.ok ? '#6ee7a0' : '#ff5a4f';
      ctx.fillText(this.candidate.ok ? 'ALIGNED - RELEASE TO ATTACH' : (this.candidate.reason ?? 'CANNOT ATTACH').slice(0, 40), 8, 212);
    }
    tex.needsUpdate = true;
  }

  /** Renders the hook camera (call before the main render). */
  renderHookCam(dt: number): void {
    if (!this.seated) return;
    this.camTimer -= dt;
    if (this.camTimer > 0) return;
    this.camTimer = 1 / 15;
    const r = this.d.renderer;
    const hook = this.d.crane.hookWorld(this.tmp);
    this.hookCam.position.set(this.x, this.d.crane.railY - 1.2, this.z);
    this.hookCam.up.set(0, 0, -1);
    this.hookCam.lookAt(hook.x, hook.y - 6, hook.z);
    this.hookCam.updateMatrixWorld();
    const prev = r.getRenderTarget();
    const shadowAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.render(this.d.scene, this.hookCam);
    r.setRenderTarget(prev);
    r.shadowMap.autoUpdate = shadowAuto;
  }

  update(dt: number, active: boolean): void {
    const powered = this.d.powered();
    const inp = this.d.input;
    const seated = this.seated && active;
    if (this.seated && inp.wasPressed('close')) {
      this.standUp();
      return;
    }
    // input -> wanted velocity (relative to the booth's view direction)
    let ix = 0;
    let iz = 0;
    let ih = 0;
    let ir = 0;
    if (seated && powered) {
      const a = inp.moveAxis();
      const fx = -Math.sin(this.seat.yaw);
      const fz = -Math.cos(this.seat.yaw);
      const rx = Math.cos(this.seat.yaw);
      const rz = -Math.sin(this.seat.yaw);
      ix = fx * a.y + rx * a.x;
      iz = fz * a.y + rz * a.x;
      const l = Math.hypot(ix, iz);
      if (l > 1) {
        ix /= l;
        iz /= l;
      }
      ih = (inp.isDown('detach') ? 1 : 0) - (inp.isDown('flashlight') ? 1 : 0);
      ir = (inp.isDown('interact') ? 1 : 0) - (inp.isDown('symmetry') ? 1 : 0);
    }
    if (powered !== this.wasPowered) {
      this.wasPowered = powered;
      if (!powered) storyAudio.breakerPop();
    }
    // without power the brakes hold: the crane stops dead (the load keeps swinging)
    const step = (v: number, want: number) => {
      if (!powered) return 0;
      const dv = want - v;
      const m = C.accel * dt;
      return v + Math.max(-m, Math.min(m, dv));
    };
    const vx0 = this.vx;
    const vz0 = this.vz;
    this.vx = step(this.vx, ix * C.maxSpeed);
    this.vz = step(this.vz, iz * C.maxSpeed);
    this.vh = powered ? ih * C.hoistSpeed : 0;
    this.x = Math.max(-C.rangeX, Math.min(C.rangeX, this.x + this.vx * dt));
    this.z = Math.max(-C.rangeZ, Math.min(C.rangeZ, this.z + this.vz * dt));
    if (Math.abs(this.x) >= C.rangeX) this.vx = 0;
    if (Math.abs(this.z) >= C.rangeZ) this.vz = 0;
    const minHook = C.minHook + (this.loadDef ? this.loadDef.height + 0.35 : 0);
    this.hy = Math.max(minHook, Math.min(C.maxHook, this.hy + this.vh * dt));
    this.yaw += ir * C.rotateSpeed * dt;

    // pendulum: theta'' = -(g/L) sin(theta) - (a/L) cos(theta) - c theta'
    const ax = dt > 0 ? (this.vx - vx0) / dt : 0;
    const az = dt > 0 ? (this.vz - vz0) / dt : 0;
    const L = Math.max(1.5, this.d.crane.railY - this.hy + (this.loadDef ? this.loadDef.height * 0.5 : 0));
    const g = 9.81;
    const sub = 4;
    const h = dt / sub;
    for (let i = 0; i < sub; i++) {
      this.wx += (-(g / L) * Math.sin(this.ax) - (ax / L) * Math.cos(this.ax) - C.damping * this.wx) * h;
      this.wz += (-(g / L) * Math.sin(this.az) - (az / L) * Math.cos(this.az) - C.damping * this.wz) * h;
      this.ax += this.wx * h;
      this.az += this.wz * h;
    }
    const cableL = this.d.crane.railY - this.hy;
    const sx = Math.sin(this.ax) * cableL;
    const sz = Math.sin(this.az) * cableL;
    this.d.crane.setManual(this.x, this.z, this.hy, sx, sz, this.yaw);

    // moving costs power; motor sound + the joystick leans
    const moving = Math.hypot(this.vx, this.vz) / C.maxSpeed + Math.abs(this.vh) / C.hoistSpeed;
    this.motorLevel += (Math.min(1, moving) - this.motorLevel) * Math.min(1, dt * 6);
    this.d.setLoad(moving > 0.02 ? CONFIG.power.extra.craneMoving : 0);
    if (this.seated) storyAudio.setMotor(this.motorLevel);
    const ma = seated ? inp.moveAxis() : { x: 0, y: 0 };
    this.stick.rotation.set(-0.35 * ma.y, 0, -0.35 * ma.x);

    // the load hangs under the hook
    const hook = this.d.crane.hookWorld(this.tmp);
    if (this.load && this.loadDef) {
      const top = hook.y - 0.35;
      this.d.life.placeFrozen(this.load, hook.x, top - this.loadDef.height, hook.z, this.yaw, this.az * 0.6, -this.ax * 0.6);
    }

    // snapping preview
    if (this.load && this.loadDef && this.seated) {
      const centre = new THREE.Vector3(hook.x, hook.y - 0.35 - this.loadDef.height / 2, hook.z);
      this.candidate = this.d.assembly.craneCandidate(this.loadDef, centre, this.yaw);
      this.d.assembly.cranePreview(this.loadDef, this.candidate);
    } else {
      this.candidate = null;
      if (this.seated) this.d.assembly.cranePreview(null, null);
    }

    // grab / release
    if (seated && inp.wasPressed('stage')) {
      if (!powered) storyAudio.lever(false);
      else if (this.load) this.release();
      else this.grab(hook);
    }
    this.prompt = this.seated ? this.makePrompt(powered, hook) : '';
    this.overlayTimer -= dt;
    if (this.seated && this.overlayTimer <= 0) {
      this.overlayTimer = 0.1;
      this.drawOverlay(powered);
    }
  }

  private nearestGrab(hook: THREE.Vector3): { uid: string; attached: boolean } | null {
    const s = store.state;
    const bottom = hook.y - 0.35;
    let best: { uid: string; attached: boolean } | null = null;
    let bestD = Infinity;
    for (const [uid, l] of Object.entries(s.loose)) {
      if (this.d.life.isFrozen(uid)) continue;
      const def = getDef(s.items[uid].defId);
      const top = (l.y ?? 0) + def.height;
      const dh = Math.hypot(l.x - hook.x, l.z - hook.z);
      const dv = Math.abs(top - bottom);
      if (dh < C.grabRadius && dv < 1.4 && dh + dv < bestD) {
        bestD = dh + dv;
        best = { uid, attached: false };
      }
    }
    // a part on top of the rocket (nothing attached above it) can be lifted off again
    const rv = this.d.rocketView;
    const gp = rv.group.position;
    for (const [uid, node] of Object.entries(s.rocket.nodes)) {
      if (Object.values(s.rocket.nodes).some((n) => n.parent === uid)) continue;
      const pl = rv.layout[uid];
      if (!pl) continue;
      const def = getDef(node.defId);
      const top = gp.y + pl.y + def.height / 2;
      const dh = Math.hypot(gp.x + pl.x - hook.x, gp.z + pl.z - hook.z);
      const dv = Math.abs(top - bottom);
      if (dh < C.grabRadius && dv < 1.4 && dh + dv < bestD) {
        bestD = dh + dv;
        best = { uid, attached: true };
      }
    }
    return best;
  }

  private grab(hook: THREE.Vector3): void {
    const t = this.nearestGrab(hook);
    if (!t) {
      audio.error();
      return;
    }
    if (t.attached) {
      if (!this.d.life.detach(t.uid).length) return;
      this.d.life.heldToFrozen();
    } else if (!this.d.life.freeze(t.uid)) return;
    this.load = t.uid;
    this.loadDef = getDef(store.state.items[t.uid].defId);
    const l = store.state.loose[t.uid];
    this.yaw = l?.rotY ?? 0;
    audio.release(0.6);
    audio.tone('sine', 90, 60, 0.4, 0.25);
    const item = store.state.items[t.uid];
    if (item) item.found = true;
  }

  private release(): void {
    const uid = this.load!;
    const def = this.loadDef!;
    const c = this.candidate;
    if (c?.ok) {
      const out = this.d.life.attachFrozen(uid, c.targets, c.root);
      if (!out.length) return;
      this.load = null;
      this.loadDef = null;
      this.d.assembly.cranePreview(null, null);
      const size = Math.min(1, (def.height * 0.5 + def.radius) / 6);
      tween(0.001, () => undefined, {
        delay: CONFIG.building.attachAnimTime * 0.6,
        done: () => {
          audio.clunk(size);
          this.d.player.addShake(CONFIG.building.cameraShake * (0.5 + size));
        },
      });
      return;
    }
    // no node: set it down - only when it is (almost) on the ground
    const l = store.state.loose[uid];
    if ((l?.y ?? 0) > 1.4) {
      audio.error();
      this.d.say(c ? (c.reason ?? 'It does not fit there.') : 'Lower it to the floor first.');
      return;
    }
    this.d.life.thaw(uid, 0, 0, 0);
    this.load = null;
    this.loadDef = null;
    audio.drop(Math.min(1, def.height / 8));
  }

  private makePrompt(powered: boolean, hook: THREE.Vector3): string {
    if (!powered) return 'CRANE: NO POWER (Assembly crane circuit)';
    const keys = '';
    if (this.load && this.loadDef) {
      const c = this.candidate;
      const st = c ? (c.ok ? 'aligned - [Space] attach' : c.reason ?? 'cannot attach here') : '[Space] set down (near the floor)';
      return `${this.loadDef.name}: ${st}${keys}`;
    }
    const t = this.nearestGrab(hook);
    if (t) return `[Space] hook ${getDef(store.state.items[t.uid].defId).name}${keys}`;
    return '';
  }

  /** Story reset: crane parked, nothing on the hook. */
  reset(): void {
    if (this.seated) this.standUp();
    this.load = null;
    this.loadDef = null;
    this.vx = this.vz = this.vh = 0;
    this.ax = this.az = this.wx = this.wz = 0;
    this.x = 14;
    this.z = 2;
    this.hy = 30;
    this.d.crane.setManual(this.x, this.z, this.hy, 0, 0, 0);
  }

  /** The crane goes back to the automatic sandbox behaviour. */
  release_(): void {
    this.d.crane.manual = false;
  }

  /** Debug: put the hook straight above a point. */
  debugMoveTo(x: number, z: number, hy: number): void {
    this.x = x;
    this.z = z;
    this.hy = hy;
    this.ax = this.az = this.wx = this.wz = 0;
    this.vx = this.vz = 0;
  }

  get hookState(): { x: number; z: number; hy: number; swing: number; load: string | null; candidate: boolean | null } {
    return { x: this.x, z: this.z, hy: this.hy, swing: Math.hypot(this.ax, this.az), load: this.load, candidate: this.candidate ? this.candidate.ok : null };
  }

  /** Interaction targets of the booth (registered by the owner). */
  register(interaction: InteractionSystem): void {
    interaction.add(this.seatInteractable());
  }
}
