/**
 * WebXR foundation: session, rig, controllers (grip = grab, trigger = press), laser,
 * haptics, hand labels, locomotion (smooth / teleport, snap turn, seated), comfort
 * vignette and screen fade. Budget: adds no lights; pixel ratio 1; foveation on.
 */
import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/examples/jsm/webxr/XRControllerModelFactory.js';
import { settings } from '../core/settings';
import type { Input } from '../core/input';
import type { WalkWorld } from '../player/controller';
import { Hand, updateDesktopHand } from './hands';

interface Ctrl {
  ray: THREE.Group;
  grip: THREE.Group;
  src: XRInputSource | null;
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
const _head = new THREE.Vector3();

export class XRSystem {
  /** Tracking-space origin. The camera and the controllers are its children. */
  readonly rig = new THREE.Group();
  readonly desk = new Hand('desk', false);
  readonly left = new Hand('left', true);
  readonly right = new Hand('right', true);
  supported = false;
  presenting = false;
  /** Seated: the head is pinned to this eye point, no locomotion. */
  private seat: { eye: THREE.Vector3; yaw: number } | null = null;
  private needRecenter = false;
  private ctrls: Ctrl[] = [];
  private overlay: THREE.Mesh;
  private ou: { uFade: { value: number }; uVig: { value: number } };
  private fadeTarget = 0;
  private fadeRate = 4;
  private turnArmed = true;
  private arc: THREE.Line;
  private marker: THREE.Mesh;
  private tpValid = false;
  private tpAim = false;
  private tp = new THREE.Vector3();
  private moving = 0;
  onSessionChange: (presenting: boolean) => void = () => {};

  constructor(private renderer: THREE.WebGLRenderer, private camera: THREE.PerspectiveCamera) {
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    this.rig.name = 'xr-rig';
    this.rig.add(camera);
    const factory = new XRControllerModelFactory();
    const laserGeo = new THREE.CylinderGeometry(0.0015, 0.0015, 1, 6, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    const laserMat = new THREE.MeshBasicMaterial({ color: 0x7fdcff, transparent: true, opacity: 0.7, depthWrite: false });
    for (let i = 0; i < 2; i++) {
      const ray = renderer.xr.getController(i);
      const grip = renderer.xr.getControllerGrip(i);
      grip.add(factory.createControllerModel(grip));
      const laser = new THREE.Mesh(laserGeo, laserMat);
      laser.visible = false;
      ray.add(laser);
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 128;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const label = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.05), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false }));
      label.position.set(0, 0.055, -0.06);
      label.rotation.x = -0.6;
      label.renderOrder = 50;
      label.visible = false;
      ray.add(label);
      const c: Ctrl = { ray, grip, src: null, select: false, squeeze: false, laser, label, labelCtx: cv.getContext('2d')!, labelTex: tex, labelText: '' };
      ray.addEventListener('connected', (e) => (c.src = (e as unknown as { data: XRInputSource }).data));
      ray.addEventListener('disconnected', () => (c.src = null));
      ray.addEventListener('selectstart', () => (c.select = true));
      ray.addEventListener('selectend', () => (c.select = false));
      ray.addEventListener('squeezestart', () => (c.squeeze = true));
      ray.addEventListener('squeezeend', () => (c.squeeze = false));
      this.rig.add(ray, grip);
      this.ctrls.push(c);
    }

    // comfort vignette + fade: one quad glued to the head
    const u = (this.ou = { uFade: { value: 0 }, uVig: { value: 0 } });
    this.overlay = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: u,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uFade; uniform float uVig; varying vec2 vUv; void main(){ float r = length(vUv); float a = max(uFade, uVig * smoothstep(0.14, 0.34, r)); gl_FragColor = vec4(0.0, 0.0, 0.0, a); }',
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

  onSupported: () => void = () => {};

  /** Must be called from a user gesture. */
  async enter(): Promise<boolean> {
    const nxr = (navigator as Navigator & { xr?: XRSystemLike }).xr;
    if (!nxr || this.presenting) return false;
    try {
      this.renderer.xr.setFramebufferScaleFactor(settings.xrScale);
      const session = await nxr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
      this.renderer.xr.setFoveation(1);
      await this.renderer.xr.setSession(session as unknown as XRSession);
      this.presenting = true;
      this.needRecenter = true;
      session.addEventListener('end', () => {
        this.presenting = false;
        this.rig.position.set(0, 0, 0);
        this.rig.rotation.set(0, 0, 0);
        this.overlay.scale.setScalar(1);
        for (const c of this.ctrls) c.laser.visible = c.label.visible = false;
        this.arc.visible = this.marker.visible = false;
        this.onSessionChange(false);
      });
      this.onSessionChange(true);
      return true;
    } catch (err) {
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
  attach(scene: THREE.Scene): void {
    if (this.rig.parent !== scene) scene.add(this.rig, this.arc, this.marker);
  }

  /** Standing start: feet at (x, z), facing yaw. */
  place(x: number, y: number, z: number, yaw: number): void {
    this.seat = null;
    this.rig.rotation.set(0, yaw, 0);
    this.rig.position.set(x, y, z);
    this.needRecenter = true;
    this.recenterAt = { x, z };
  }

  private recenterAt: { x: number; z: number } | null = null;

  /** Seated mode: pins the head to the eye point (null = stand up). */
  sit(eye: THREE.Vector3 | null, yaw = 0): void {
    this.seat = eye ? { eye: eye.clone(), yaw } : null;
    this.needRecenter = true;
  }

  get seated(): boolean {
    return !!this.seat;
  }

  /** Fade the view to black (k = 1) or back (k = 0). */
  fade(k: number, seconds = 0.3): void {
    this.fadeTarget = k;
    this.fadeRate = seconds > 0 ? 1 / seconds : 1e6;
    if (seconds <= 0) this.ou.uFade.value = k;
  }

  get faded(): number {
    return this.ou.uFade.value;
  }

  /** Extra vignette from gameplay (high g in flight), 0..1. */
  extraVignette = 0;

  /** Head position in the world. */
  head(out: THREE.Vector3): THREE.Vector3 {
    return this.camera.getWorldPosition(out);
  }

  /**
   * One frame. Desktop: fills the desk hand. VR: reads controllers, moves the rig.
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
    this.rig.updateMatrixWorld(true);
    this.left.connected = this.right.connected = false;
    for (const c of this.ctrls) {
      const src = c.src;
      if (!src) {
        c.laser.visible = c.label.visible = false;
        continue;
      }
      const hand = src.handedness === 'left' ? this.left : this.right;
      hand.connected = true;
      c.ray.getWorldPosition(hand.origin);
      c.ray.getWorldQuaternion(_q);
      hand.dir.set(0, 0, -1).applyQuaternion(_q);
      c.grip.getWorldPosition(hand.pos);
      c.grip.getWorldQuaternion(hand.quat);
      const gp = src.gamepad;
      const tracked = !!(src as XRInputSource & { hand?: unknown }).hand;
      const b = gp?.buttons ?? [];
      // hand tracking: pinch = grab
      const grab = tracked ? c.select : c.squeeze || !!b[1]?.pressed;
      const press = tracked ? false : c.select || !!b[0]?.pressed;
      hand.feed(grab && active, press && active, !!b[4]?.pressed && active);
      hand.stickX = Math.abs(gp?.axes[2] ?? 0) > 0.15 ? gp!.axes[2] : 0;
      hand.stickY = Math.abs(gp?.axes[3] ?? 0) > 0.15 ? gp!.axes[3] : 0;
      hand.twist = hand.captureStick ? hand.stickX * dt * 2.2 : 0;
      const act = (gp as (Gamepad & { hapticActuators?: Array<{ pulse(v: number, ms: number): void }> }) | undefined)?.hapticActuators?.[0];
      hand.pulse = act ? (s, ms) => void act.pulse(s, ms) : () => {};
      c.laser.visible = hand.laser > 0;
      if (hand.laser > 0) c.laser.scale.z = hand.laser;
      this.drawLabel(c, hand.label);
    }

    // ---- seated / first-frame recentering (needs a tracked head pose)
    _head.copy(this.camera.position);
    if (this.needRecenter && (_head.lengthSq() > 1e-6 || this.seat)) {
      if (this.seat) {
        // head yaw relative to the rig is kept; the rig turns so "forward" is the seat's forward
        this.rig.rotation.y = this.seat.yaw;
        _v.copy(_head).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.seat.yaw);
        this.rig.position.copy(this.seat.eye).sub(_v);
      } else if (this.recenterAt) {
        _v.copy(_head).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.rig.rotation.y);
        this.rig.position.x = this.recenterAt.x - _v.x;
        this.rig.position.z = this.recenterAt.z - _v.z;
      }
      this.needRecenter = false;
    }

    let speed = 0;
    if (!this.seat && world && active) speed = this.locomote(dt, world);
    this.moving += ((speed > 0.3 ? 1 : 0) - this.moving) * Math.min(1, dt * 6);
    u.uVig.value = Math.max(settings.vignette ? this.moving * 0.85 : 0, this.extraVignette);
    this.overlay.visible = u.uVig.value > 0.01 || u.uFade.value > 0.002;
    this.overlay.scale.setScalar(0.6);
    this.rig.updateMatrixWorld(true);
  }

  private locomote(dt: number, world: WalkWorld): number {
    const L = this.left;
    const R = this.right;
    this.camera.getWorldPosition(_head);
    const before = { x: _head.x, z: _head.z };
    const p = { x: _head.x, z: _head.z };
    let speed = 0;
    this.tpAim = false;
    if (!L.captureStick) {
      if (settings.locomotion === 'smooth') {
        // direction of travel = where the head looks, flattened
        this.camera.getWorldDirection(_v);
        const yaw = Math.atan2(-_v.x, -_v.z);
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const sx = L.stickX, sy = -L.stickY;
        speed = Math.hypot(sx, sy) * 2.2;
        p.x += (fx * sy + -fz * sx) * 2.2 * dt;
        p.z += (fz * sy + fx * sx) * 2.2 * dt;
      } else if (L.connected) {
        this.tpAim = L.stickY < -0.6;
        if (this.tpAim) this.aimTeleport(L, world);
        else if (this.arc.visible) {
          if (this.tpValid) {
            p.x = this.tp.x;
            p.z = this.tp.z;
            L.thump();
          }
        }
      }
    }
    this.arc.visible = this.tpAim;
    this.marker.visible = this.tpAim && this.tpValid;
    world.constrain(p, this.rig.position.y);
    this.rig.position.x += p.x - before.x;
    this.rig.position.z += p.z - before.z;
    this.rig.position.y = world.groundAt(p.x, p.z, this.rig.position.y);

    // snap turn on the right stick, around the head
    if (!R.captureStick) {
      if (Math.abs(R.stickX) > 0.7 && this.turnArmed) {
        this.turnArmed = false;
        const a = -Math.sign(R.stickX) * THREE.MathUtils.degToRad(settings.snapTurn);
        this.camera.getWorldPosition(_head);
        _v.copy(this.rig.position).sub(_head).applyAxisAngle(THREE.Object3D.DEFAULT_UP, a).add(_head);
        this.rig.position.x = _v.x;
        this.rig.position.z = _v.z;
        this.rig.rotation.y += a;
      } else if (Math.abs(R.stickX) < 0.3) this.turnArmed = true;
    }
    return speed;
  }

  private aimTeleport(h: Hand, world: WalkWorld): void {
    const pos = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
    const p = h.origin.clone();
    const vel = h.dir.clone().multiplyScalar(6);
    const floor = this.rig.position.y;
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

  private drawLabel(c: Ctrl, text: string): void {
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
  requestSession(mode: string, init?: { optionalFeatures?: string[] }): Promise<{ addEventListener(type: string, fn: () => void): void }>;
}
