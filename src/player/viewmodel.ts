/**
 * Held-item viewmodel: the item in hand, lower right, drawn in its own
 * overlay pass (own scene + camera, depth cleared first) so it never clips
 * into walls. It hangs on a critically damped spring: it lags a little behind
 * the view when turning, dips with the camera rig's steps and is lowered and
 * raised when switching items. The camera itself is never touched from here.
 */
import * as THREE from 'three';
import { flashlightModel, fuelCanModel, keycardModel, radioModel } from '../kit/items';
import { itemKind } from './inventory';

interface Pose {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  /** Largest dimension the model is scaled to (0 = keep its size). */
  fit: number;
}

const POSES: Record<string, Pose> = {
  flashlight: { x: 0.25, y: -0.2, z: -0.58, rx: 0.04, ry: 0.06, rz: 0, fit: 0 },
  radio: { x: 0.24, y: -0.22, z: -0.55, rx: -0.15, ry: -0.5, rz: 0.08, fit: 0 },
  keycard: { x: 0.2, y: -0.15, z: -0.45, rx: 1.1, ry: -0.35, rz: 0.1, fit: 0 },
  can: { x: 0.3, y: -0.5, z: -0.62, rx: 0.05, ry: -0.5, rz: 0, fit: 0 },
  module: { x: 0.27, y: -0.3, z: -0.6, rx: 0.12, ry: -0.55, rz: 0, fit: 0.3 },
};

export interface ViewmodelFrame {
  /** Mouse-look rates (rad/s). */
  yawRate: number;
  pitchRate: number;
  bobY: number;
  /** Rig step counter and how fast the player moves 0..1 (item sway, not camera sway). */
  steps: number;
  move: number;
  /** Ambient brightness around the player 0..1 and whether the flashlight burns. */
  ambient: number;
  flashOn: boolean;
}

export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(52, 1, 0.02, 6);
  private root = new THREE.Group();
  private holder = new THREE.Group();
  private hemi = new THREE.HemisphereLight(0xcfd8e4, 0x3a3630, 0.4);
  private fill = new THREE.PointLight(0xfff0dc, 0, 2, 2);
  private models = new Map<string, THREE.Object3D>();
  private lens: THREE.MeshStandardMaterial | null = null;
  private shown: string | null = null;
  private want: string | null = null;
  private raise = 0;
  private sway = new THREE.Vector2();
  private swayV = new THREE.Vector2();
  private fitScale = 1;
  /** Supplies the model of carried world items (cans, modules). */
  external: (id: string) => THREE.Object3D | null = () => null;
  visible = false;

  constructor() {
    this.scene.add(this.camera, this.hemi);
    this.camera.add(this.root);
    this.root.add(this.holder, this.fill);
    this.fill.position.set(0, 0.1, -0.1);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  private model(id: string): THREE.Object3D | null {
    let m = this.models.get(id);
    if (m) return m;
    const kind = itemKind(id);
    if (kind === 'flashlight') {
      const f = flashlightModel();
      this.lens = f.lens;
      m = f.group;
    } else if (kind === 'radio') m = radioModel();
    else if (kind === 'keycard') m = keycardModel(true).group;
    else if (kind === 'can') m = fuelCanModel();
    else m = this.external(id) ?? undefined;
    if (!m) return null;
    // key items are cached; carried world items come and go
    if (kind !== 'module') this.models.set(id, m);
    return m;
  }

  /** The item in hand changed (null = empty hand). */
  set(id: string | null): void {
    this.want = id;
  }

  private swap(): void {
    this.holder.clear();
    this.shown = this.want;
    if (!this.shown) return;
    const m = this.model(this.shown);
    if (!m) return;
    const pose = POSES[itemKind(this.shown)];
    m.position.set(0, 0, 0);
    m.rotation.set(0, 0, 0);
    m.scale.setScalar(1);
    this.fitScale = 1;
    if (pose.fit > 0) {
      // size of the visible meshes only (carried world items bring an invisible hit box along)
      const box = new THREE.Box3();
      m.updateWorldMatrix(true, true);
      m.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && (mesh.material as THREE.Material).visible !== false) box.expandByObject(mesh);
      });
      box.applyMatrix4(m.matrixWorld.clone().invert());
      const size = box.getSize(new THREE.Vector3());
      this.fitScale = pose.fit / Math.max(size.x, size.y, size.z, 0.01);
      const c = box.getCenter(new THREE.Vector3());
      m.position.set(-c.x * this.fitScale, -c.y * this.fitScale, -c.z * this.fitScale);
      m.scale.setScalar(this.fitScale);
    }
    m.visible = true;
    m.traverse((o) => {
      o.castShadow = false;
      o.frustumCulled = false;
    });
    this.holder.add(m);
  }

  update(dt: number, f: ViewmodelFrame): void {
    // lower, swap, raise
    const changing = this.want !== this.shown;
    this.raise += ((changing ? 0 : 1) - this.raise) * (1 - Math.exp(-(changing ? 20 : 11) * dt));
    if (changing && this.raise < 0.06) this.swap();
    this.visible = !!this.shown || changing;
    if (!this.shown) return;
    const pose = POSES[itemKind(this.shown)];

    // spring sway: the hand lags behind the look (critically damped, no overshoot)
    const tx = THREE.MathUtils.clamp(-f.yawRate * 0.012, -0.05, 0.05);
    const ty = THREE.MathUtils.clamp(f.pitchRate * 0.012, -0.04, 0.04);
    const w = 14;
    this.swayV.x += (w * w * (tx - this.sway.x) - 2 * w * this.swayV.x) * dt;
    this.swayV.y += (w * w * (ty - this.sway.y) - 2 * w * this.swayV.y) * dt;
    this.sway.addScaledVector(this.swayV, dt);
    // the item (not the camera) swings a touch with each pair of steps
    const walk = Math.sin(Math.PI * f.steps) * 0.006 * f.move;
    const drop = (1 - this.raise) * 0.32;
    this.holder.position.set(pose.x + this.sway.x + walk, pose.y + this.sway.y + f.bobY * 1.6 - drop - Math.abs(walk) * 0.5, pose.z);
    this.holder.rotation.set(pose.rx + this.sway.y * 1.6 + drop * 1.2, pose.ry + this.sway.x * 2.2, pose.rz - this.sway.x * 1.2);

    // lit by what is around the player, plus the spill of the flashlight itself
    this.hemi.intensity = 0.55 + 1.0 * Math.min(1, f.ambient);
    this.fill.intensity = f.flashOn ? 0.9 : 0.25;
    if (this.lens) this.lens.emissiveIntensity = f.flashOn ? 6 : 0;
  }
}
