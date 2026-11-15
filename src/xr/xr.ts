/**
 * WebXR foundation. PlayerRig = `rig`: the camera, both controller poses and the
 * controller models live inside it; the game only ever moves / rotates the rig.
 * Input is read from `session.inputSources` every frame (Quest: axes[2]/[3] =
 * thumbstick, buttons 0 trigger, 1 grip, 4 A/X, 5 B/Y) plus select / squeeze events.
 * Reference space 'local-floor': real head height, the player can crouch and lean.
 */
import { inputLock } from '../core/inputLock';
import { RAY_LENGTH } from '../interact/aim';
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js';
import { settings } from '../core/settings';
import type { Input } from '../core/input';
import type { WalkWorld } from '../player/controller';
import { Hand, updateDesktopHand } from './hands';

export interface PadState {
  trigger: boolean;
  grip: boolean;
  menu: boolean;
  alt: boolean;
  x: number;
  y: number;
}

const DEAD = 0.15;

/** Quest (xr-standard) gamepad mapping. Pure: unit-tested. */
export function mapGamepad(gp: { buttons: ReadonlyArray<{ pressed: boolean; value?: number }>; axes: ReadonlyArray<number> } | null | undefined): PadState {
  const b = gp?.buttons ?? [];
  const a = gp?.axes ?? [];
  // xr-standard: thumbstick on axes 2/3; a 2-axis pad (emulators, old devices) uses 0/1
  const ax = a.length >= 4 ? a[2] : a[0] ?? 0;
  const ay = a.length >= 4 ? a[3] : a[1] ?? 0;
  return {
    trigger: !!b[0]?.pressed || (b[0]?.value ?? 0) > 0.5,
    grip: !!b[1]?.pressed || (b[1]?.value ?? 0) > 0.5,
    menu: !!b[4]?.pressed,
    alt: !!b[5]?.pressed,
    x: Math.abs(ax) > DEAD ? ax : 0,
    y: Math.abs(ay) > DEAD ? ay : 0,
  };
}

interface Side {
  hand: Hand;
  ray: THREE.Group;
  grip: THREE.Group;
  select: boolean;
  squeeze: boolean;
  laser: THREE.Mesh;
  label: THREE.Mesh;
  labelCtx: CanvasRenderingContext2D;
  labelTex: THREE.CanvasTexture;
  labelText: string;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _head = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class XRSystem {
  /** PlayerRig: tracking-space origin (floor). Camera and controllers are its children. */
  readonly rig = new THREE.Group();
  readonly desk = new Hand('desk', false);
  readonly left = new Hand('left', true);
  readonly right = new Hand('right', true);
  supported = false;
  presenting = false;
  /** Between the click on Enter VR and the session start (pointer lock may drop meanwhile). */
  entering = false;
  /** Seated in a seat: the head is pinned to this eye point, no locomotion. */
  private seat: { eye: THREE.Vector3; yaw: number } | null = null;
  /** Seconds left during which the head is held on its spot (tracking settles in the first frames). */
  private settle = 0;
  private recenterAt: { x: number; z: number } | null = null;
  private sides: Record<'left' | 'right', Side>;
  private overlay: THREE.Mesh;
  private ou: { uFade: { value: number }; uVig: { value: number }; uCol: { value: THREE.Color } };
  private fadeTarget = 0;
  private fadeRate = 4;
  private turnArmed = true;
  private arc: THREE.Line;
  private marker: THREE.Mesh;
  private tpValid = false;
  private tp = new THREE.Vector3();
  private moving = 0;
  private camera: THREE.PerspectiveCamera;
  /** Floor height of the rig before the seated offset. */
  private floorY = 0;
  /** Extra vignette from gameplay (high g in flight), 0..1. */
  extraVignette = 0;
  /** Always draw both lasers (a menu is open). */
  lasersOn = false;
  /** Watch on the left wrist: tap it with the other hand = comfort settings. */
  readonly watch = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.008, 20), new THREE.MeshBasicMaterial({ color: 0x35d0ff, toneMapped: false }));
  /** Set for one frame when the watch is tapped. */
  watchTap = false;
  private watchArmed = true;
  onSessionChange: (presenting: boolean) => void = () => {};
  onSupported: () => void = () => {};

  constructor(private renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    this.rig.name = 'player-rig';
    this.rig.add(camera);
    // controller models: three keeps these grips at the tracked pose
    const factory = new XRControllerModelFactory();
    for (let i = 0; i < 2; i++) {
      const grip = renderer.xr.getControllerGrip(i);
      grip.add(factory.createControllerModel(grip));
      this.rig.add(grip);
    }
    const laserGeo = new THREE.CylinderGeometry(0.002, 0.002, 1, 6, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    const laserMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: 'varying float vT; void main(){ vT = -position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying float vT; void main(){ gl_FragColor = vec4(0.5, 0.86, 1.0, 0.4 * (1.0 - smoothstep(0.45, 1.0, vT))); }',
    });
    const mk = (hand: Hand): Side => {
      const ray = new THREE.Group();
      const grip = new THREE.Group();
      const laser = new THREE.Mesh(laserGeo, laserMat);
      laser.visible = false;
      ray.add(laser);
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 128;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const label = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.06), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false }));
      label.position.set(0, 0.06, -0.07);
      label.rotation.x = -0.6;
      label.renderOrder = 50;
      label.visible = false;
      ray.add(label);
      ray.visible = grip.visible = false;
      this.rig.add(ray, grip);
      return { hand, ray, grip, select: false, squeeze: false, laser, label, labelCtx: cv.getContext('2d')!, labelTex: tex, labelText: '' };
    };
    this.sides = { left: mk(this.left), right: mk(this.right) };
    // grip space: +z runs back along the forearm
    this.watch.position.set(0, 0.035, 0.1);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 0.026), new THREE.MeshBasicMaterial({ color: 0x10202c }));
    strap.position.y = -0.005;
    this.watch.add(strap);
    this.sides.left.grip.add(this.watch);

    // comfort vignette + fade: one quad glued to the head
    const u = (this.ou = { uFade: { value: 0 }, uVig: { value: 0 }, uCol: { value: new THREE.Color(0, 0, 0) } });
    this.overlay = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: u,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uFade; uniform float uVig; uniform vec3 uCol; varying vec2 vUv; void main(){ float r = length(vUv); float vg = uVig * smoothstep(0.14, 0.34, r); gl_FragColor = vec4(uCol * step(vg, uFade), max(uFade, vg)); }',
      }),
    );
    this.overlay.position.z = -0.2;
    this.overlay.renderOrder = 1000;
    this.overlay.frustumCulled = false;
    this.overlay.visible = false;
    camera.add(this.overlay);

    // teleport arc + landing ring
    this.arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 24 }, () => new THREE.Vector3())), new THREE.LineBasicMaterial({ color: 0x7fdcff }));
    this.arc.frustumCulled = false;
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, opacity: 0.85 }));
    this.arc.visible = this.marker.visible = false;

    const nxr = (navigator as Navigator & { xr?: XRSystemLike }).xr;
    nxr?.isSessionSupported('immersive-vr').then((ok) => {
      this.supported = ok;
      if (ok) this.onSupported();
    }).catch(() => {});
  }

  /** Must be called from a user gesture. */
  async enter(): Promise<boolean> {
    const nxr = (navigator as Navigator & { xr?: XRSystemLike }).xr;
    if (!nxr || this.presenting || this.entering) return false;
    this.entering = true;
    try {
      this.renderer.xr.setFramebufferScaleFactor(settings.xrScale);
      const session = await nxr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
      this.renderer.xr.setFoveation(1);
      await this.renderer.xr.setSession(session as unknown as XRSession);
      const flag = (key: 'select' | 'squeeze', on: boolean) => (e: Event) => {
        const h = (e as unknown as { inputSource?: XRInputSource }).inputSource?.handedness;
        if (h === 'left' || h === 'right') this.sides[h][key] = on;
      };
      session.addEventListener('selectstart', flag('select', true));
      session.addEventListener('selectend', flag('select', false));
      session.addEventListener('squeezestart', flag('squeeze', true));
      session.addEventListener('squeezeend', flag('squeeze', false));
      this.presenting = true;
      this.settle = 0.5;
      session.addEventListener('end', () => {
        this.presenting = false;
        this.seat = null;
        this.rig.position.set(0, 0, 0);
        this.rig.rotation.set(0, 0, 0);
        this.overlay.scale.setScalar(1);
        for (const s of Object.values(this.sides)) s.ray.visible = s.grip.visible = false;
        this.arc.visible = this.marker.visible = false;
        this.onSessionChange(false);
      });
      this.entering = false;
      this.onSessionChange(true);
      return true;
    } catch (err) {
      this.entering = false;
      console.warn('could not start VR', err);
      return false;
    }
  }

  exit(): void {
    void this.renderer.xr.getSession()?.end();
  }

  /** Hands that are live right now. */
  get hands(): Hand[] {
    return this.presenting ? [this.left, this.right] : [this.desk];
  }

  /** Put the rig (camera + controllers) into the scene that is drawn. */
  attach(scene: THREE.Object3D): void {
    if (this.rig.parent !== scene) scene.add(this.rig, this.arc, this.marker);
  }

  /** Which camera rides in the rig (the flight scene has its own). */
  useCamera(cam: THREE.PerspectiveCamera): void {
    if (cam === this.camera) return;
    this.camera.remove(this.overlay);
    this.rig.remove(this.camera);
    this.camera = cam;
    this.rig.add(cam);
    cam.add(this.overlay);
  }

  /** Standing start: the HEAD ends up over (x, z), the rig floor at y, facing yaw. */
  place(x: number, y: number, z: number, yaw: number): void {
    this.seat = null;
    this.floorY = y;
    this.rig.rotation.set(0, yaw, 0);
    this.rig.position.set(x, y + (settings.seated ? 0.4 : 0), z);
    this.recenterAt = { x, z };
    this.settle = 0.5;
  }

  /** Menu "Recenter": turn the play space so the player faces `yaw`, standing where they are. */
  recenter(yaw: number): void {
    this.camera.getWorldDirection(_v);
    const cur = Math.atan2(-_v.x, -_v.z);
    this.rotateAround(this.localHead(_head), yaw - cur);
    this.rig.position.y = this.floorY + (settings.seated && !this.seat ? 0.4 : 0);
  }

  /** Seated in a seat: pins the head to the eye point given in the rig parent's space (null = stand up). */
  sit(eye: THREE.Vector3 | null, yaw = 0): void {
    this.seat = eye ? { eye: eye.clone(), yaw } : null;
    this.settle = 0.5;
  }

  get seated(): boolean {
    return !!this.seat;
  }

  /** Fade the view to black (or white) (k = 1) or back (k = 0). */
  fade(k: number, seconds = 0.3, white = false): void {
    this.ou.uCol.value.setScalar(white ? 1 : 0);
    this.fadeTarget = k;
    this.fadeRate = seconds > 0 ? 1 / seconds : 1e6;
    if (seconds <= 0) this.ou.uFade.value = k;
  }

  get faded(): number {
    return this.ou.uFade.value;
  }

  /** Head position in the world. */
  head(out: THREE.Vector3): THREE.Vector3 {
    return this.camera.getWorldPosition(out);
  }

  /** World yaw the head looks along. */
  headYaw(): number {
    this.camera.getWorldDirection(_v);
    return Math.atan2(-_v.x, -_v.z);
  }

  /** Head position in the rig parent's frame. */
  private localHead(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.camera.position).applyAxisAngle(UP, this.rig.rotation.y).add(this.rig.position);
  }

  private rotateAround(pivot: THREE.Vector3, a: number): void {
    _v.copy(this.rig.position).sub(pivot).applyAxisAngle(UP, a).add(pivot);
    this.rig.position.x = _v.x;
    this.rig.position.z = _v.z;
    this.rig.rotation.y += a;
  }

  /**
   * One frame. Desktop: fills the desk hand. VR: reads the input sources, moves the rig.
   * Hand buttons are always live (menus work while the game is paused); `active` gates walking.
   * @param world collision for locomotion (null = no walking)
   */
  update(dt: number, input: Input, world: WalkWorld | null, active: boolean): void {
    const u = this.ou;
    u.uFade.value += Math.sign(this.fadeTarget - u.uFade.value) * Math.min(Math.abs(this.fadeTarget - u.uFade.value), this.fadeRate * dt);
    if (!this.presenting) {
      updateDesktopHand(this.desk, this.camera, input, active);
      u.uVig.value = 0;
      this.overlay.visible = u.uFade.value > 0.002;
      if (this.overlay.visible) {
        const h = 2 * 0.2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
        this.overlay.scale.set((h * this.camera.aspect) / 2 * 1.05, (h / 2) * 1.05, 1);
      }
      return;
    }
    this.readSources(dt);

    // ---- seated / first-frame recentering (needs a tracked head pose)
    // the tracked head in rig space comes from the XR frame (camera.position may still hold a stale desktop pose)
    const vp = (this.renderer.xr.getFrame() as XRFrame | null)?.getViewerPose(this.renderer.xr.getReferenceSpace()!);
    if (this.settle > 0 && vp) {
      this.settle -= dt;
      const hp = vp.transform.position;
      _head.set(hp.x, hp.y, hp.z);
      if (this.seat) {
        this.rig.rotation.set(0, this.seat.yaw, 0);
        _v.copy(_head).applyAxisAngle(UP, this.seat.yaw);
        this.rig.position.copy(this.seat.eye).sub(_v);
      } else if (this.recenterAt) {
        _v.copy(_head).applyAxisAngle(UP, this.rig.rotation.y);
        this.rig.position.x = this.recenterAt.x - _v.x;
        this.rig.position.z = this.recenterAt.z - _v.z;
      }
    }

    let speed = 0;
    if (!this.seat && world) speed = this.locomote(dt, world, active);
    this.moving += ((speed > 0.3 ? 1 : 0) - this.moving) * Math.min(1, dt * 6);
    u.uVig.value = Math.max(settings.vignette ? this.moving * 0.85 : 0, this.extraVignette);
    this.overlay.visible = u.uVig.value > 0.01 || u.uFade.value > 0.002;
    this.overlay.scale.setScalar(0.6);
    this.rig.updateMatrixWorld(true);
    for (const s of Object.values(this.sides)) this.worldPose(s);
    this.watchTap = false;
    if (this.left.connected && this.right.connected) {
      const d = this.watch.getWorldPosition(_v).distanceTo(this.right.pos);
      const dr = _v.distanceTo(this.right.origin);
      const near = Math.min(d, dr);
      if (near < 0.06 && this.watchArmed) {
        this.watchArmed = false;
        this.watchTap = true;
        this.right.thump();
      } else if (near > 0.13) this.watchArmed = true;
    }
  }

  /** session.inputSources -> hands (pose in rig space from the XR frame, buttons from the gamepad). */
  private readSources(dt: number): void {
    const xr = this.renderer.xr;
    const session = xr.getSession();
    const frame = xr.getFrame() as XRFrame | null;
    const ref = xr.getReferenceSpace();
    const seen = { left: false, right: false };
    if (session) {
      for (const src of session.inputSources) {
        const h = src.handedness;
        if (h !== 'left' && h !== 'right') continue;
        const s = this.sides[h];
        const hand = s.hand;
        seen[h] = true;
        if (frame && ref) {
          const rp = frame.getPose(src.targetRaySpace, ref);
          if (rp) {
            s.ray.matrix.fromArray(rp.transform.matrix);
            s.ray.matrix.decompose(s.ray.position, s.ray.quaternion, _s);
          }
          const gp = src.gripSpace ? frame.getPose(src.gripSpace, ref) : rp;
          if (gp) {
            s.grip.matrix.fromArray(gp.transform.matrix);
            s.grip.matrix.decompose(s.grip.position, s.grip.quaternion, _s);
          }
        }
        const pad = mapGamepad(src.gamepad);
        const tracked = !!(src as XRInputSource & { hand?: unknown }).hand;
        // hand tracking: pinch (select) = grab
        const grab = tracked ? s.select : pad.grip || s.squeeze;
        const press = tracked ? false : pad.trigger || s.select;
        hand.feed(grab, press, pad.menu, pad.alt, dt);
        hand.stickX = pad.x;
        hand.stickY = pad.y;
        hand.twist = hand.captureStick ? pad.x * dt * 2.2 : 0;
        const act = (src.gamepad as (Gamepad & { hapticActuators?: Array<{ pulse(v: number, ms: number): unknown }> }) | undefined)?.hapticActuators?.[0];
        hand.pulse = act ? (v, ms) => void act.pulse(v, ms) : () => {};
      }
    }
    for (const h of ['left', 'right'] as const) {
      const s = this.sides[h];
      s.hand.connected = seen[h];
      s.ray.visible = s.grip.visible = seen[h];
      if (!seen[h]) s.hand.clear();
      s.laser.visible = seen[h] && !inputLock.locked;
      if (s.laser.visible) s.laser.scale.z = s.hand.laser > 0 ? s.hand.laser * 1.15 : this.lasersOn ? RAY_LENGTH : RAY_LENGTH * 0.35;
      this.drawLabel(s, seen[h] && !inputLock.locked ? s.hand.label : '');
    }
  }

  private worldPose(s: Side): void {
    const hand = s.hand;
    s.ray.getWorldPosition(hand.origin);
    s.ray.getWorldQuaternion(_q);
    hand.dir.set(0, 0, -1).applyQuaternion(_q);
    s.grip.getWorldPosition(hand.pos);
    s.grip.getWorldQuaternion(hand.quat);
  }

  private locomote(dt: number, world: WalkWorld, active: boolean): number {
    const L = this.left;
    const R = this.right;
    // everything in the rig parent's frame (the lab, the launch pad, ...)
    this.localHead(_head);
    const before = { x: _head.x, z: _head.z };
    const p = { x: _head.x, z: _head.z };
    let speed = 0;
    let aim = false;
    if (active && !L.captureStick) {
      if (settings.locomotion === 'smooth') {
        // head-relative: forward = where the head looks, flattened
        _v.set(0, 0, -1).applyQuaternion(this.camera.quaternion).applyAxisAngle(UP, this.rig.rotation.y);
        const yaw = Math.atan2(-_v.x, -_v.z);
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const sx = L.stickX, sy = -L.stickY;
        speed = Math.hypot(sx, sy) * 2.2;
        p.x += (fx * sy - fz * sx) * 2.2 * dt;
        p.z += (fz * sy + fx * sx) * 2.2 * dt;
      } else if (L.connected && this.rig.parent === this.arc.parent) {
        aim = L.stickY < -0.6;
        if (aim) this.aimTeleport(L, world);
        else if (this.arc.visible && this.tpValid) {
          p.x = this.tp.x;
          p.z = this.tp.z;
          L.thump();
        }
      }
    }
    this.arc.visible = aim;
    this.marker.visible = aim && this.tpValid;
    // colliders keep the head (= the body) out of walls, also when the player leans into one
    world.constrain(p, this.floorY);
    this.rig.position.x += p.x - before.x;
    this.rig.position.z += p.z - before.z;
    this.floorY = world.groundAt(p.x, p.z, this.floorY);
    this.rig.position.y = this.floorY + (settings.seated ? 0.4 : 0);

    // snap turn on the right stick, around the head
    if (active && !R.captureStick) {
      if (Math.abs(R.stickX) > 0.7 && this.turnArmed) {
        this.turnArmed = false;
        this.rotateAround(this.localHead(_head), -Math.sign(R.stickX) * THREE.MathUtils.degToRad(settings.snapTurn));
      } else if (Math.abs(R.stickX) < 0.3) this.turnArmed = true;
    }
    return speed;
  }

  private aimTeleport(h: Hand, world: WalkWorld): void {
    const pos = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
    const p = h.origin.clone();
    const vel = h.dir.clone().multiplyScalar(6);
    const floor = this.floorY;
    this.tpValid = false;
    for (let i = 0; i < 24; i++) {
      pos.setXYZ(i, p.x, p.y, p.z);
      if (this.tpValid) continue;
      vel.y -= 9.8 * 0.05;
      p.addScaledVector(vel, 0.05);
      if (p.y <= floor) {
        p.y = floor;
        const c = { x: p.x, z: p.z };
        world.constrain(c, floor);
        this.tpValid = Math.hypot(c.x - p.x, c.z - p.z) < 0.25;
        this.tp.set(c.x, floor + 0.02, c.z);
        this.marker.position.copy(this.tp);
        p.set(c.x, floor, c.z);
      }
    }
    pos.needsUpdate = true;
  }

  private drawLabel(c: Side, text: string): void {
    c.label.visible = !!text;
    if (text === c.labelText) return;
    c.labelText = text;
    const x = c.labelCtx;
    x.clearRect(0, 0, 512, 128);
    if (!text) return;
    x.fillStyle = 'rgba(6,14,22,0.85)';
    x.beginPath();
    x.roundRect(4, 4, 504, 120, 18);
    x.fill();
    x.fillStyle = '#dff4ff';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const lines = wrap(x, text, 470);
    lines.forEach((l, i) => x.fillText(l, 256, 64 + (i - (lines.length - 1) / 2) * 38));
    c.labelTex.needsUpdate = true;
  }
}

function wrap(x: CanvasRenderingContext2D, text: string, width: number): string[] {
  x.font = "600 32px 'Segoe UI', sans-serif";
  const out: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    const t = line ? `${line} ${w}` : w;
    if (x.measureText(t).width > width && line) {
      out.push(line);
      line = w;
    } else line = t;
  }
  if (line) out.push(line);
  return out.slice(0, 3);
}

interface XRSystemLike {
  isSessionSupported(mode: string): Promise<boolean>;
  requestSession(mode: string, init?: { optionalFeatures?: string[] }): Promise<{ addEventListener(type: string, fn: (e: Event) => void): void }>;
}
