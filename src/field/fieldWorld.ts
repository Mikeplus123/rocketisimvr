/**
 * Act 0 - the field. A small handcrafted, foggy field at dusk under the
 * storm's aurora: the dead car the player wakes next to, a road with
 * abandoned vehicles, fallen power lines that still spark, a crashed
 * satellite fragment and the facility gate. The facility lights glow in the
 * distance and pull the player along the road.
 *
 * Coordinates: the road runs along Z; the facility is towards -Z (yaw 0).
 * Own scene, drawn with the shared camera. Lights: dim hemisphere + aurora
 * fill (no shadows), the flashlight (the only shadow caster), a spark flash
 * and the gate lamp (no shadows).
 */
import * as THREE from 'three';
import { audio } from '../core/audio';
import { storyAudio, type Surface } from '../core/storyAudio';
import type { StoryState } from '../core/state';
import { GeoBatch, box, cyl, pipe, xform } from '../parts/geo';
import { makeCanvas, rng, solarTexture } from '../parts/textures';
import { InteractionSystem, type Interactable } from '../player/interaction';
import type { WalkWorld } from '../player/controller';
import { boxAt, resolveBox, resolveCircle, type BoxCollider, type CircleCollider } from '../world/colliders';
import { CONFIG } from '../config';
import { paintAspect, worldMaterial } from '../world/worldMaterials';
import { car, door as doorLeaf, emergencyLight, roadBarrier } from '../kit/props';
import { slab, wallSlabs } from '../world/slab';
import { crashedSedan, type Sedan } from '../kit/car';
import { keycardModel, radioModel, flashlightModel } from '../kit/items';
import { buildAuroraSky, NIGHT_HORIZON, type AuroraSky } from './aurora';
import type { StoryDirector } from '../story/storyDirector';
import type { PlayerController } from '../player/controller';
import { Opening } from './opening';

export const FIELD = {
  spawn: { x: 8.6, z: 10.4, yaw: 0.35 },
  bounds: { minX: -52, maxX: 52, minZ: -148.6, maxZ: 46 },
  gateZ: -150,
  gateHalf: 4.6,
  /** The staff entrance (outer door of the vestibule). */
  door: { x: 0, z: -190 },
  /** Field -> facility coordinates: the vestibule exists in both scenes, so the hand-over is seamless. */
  toFacility: { x: 46.5, z: 255.3 },
  liveWire: new THREE.Vector3(-1.6, 0.05, -34.5),
};

// ------------------------------------------------------------ materials
let mats: Record<string, THREE.Material> | null = null;

function tex(draw: (c: CanvasRenderingContext2D, s: number) => void, size = 512, repeat = 1): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size, size);
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  return t;
}

function speckle(c: CanvasRenderingContext2D, s: number, base: string, colors: string[], n: number, seed: number, size = 3): void {
  const r = rng(seed);
  c.fillStyle = base;
  c.fillRect(0, 0, s, s);
  for (let i = 0; i < n; i++) {
    c.fillStyle = colors[Math.floor(r() * colors.length)];
    c.globalAlpha = 0.25 + r() * 0.5;
    const w = 1 + r() * size;
    c.fillRect(r() * s, r() * s, w, w * (0.6 + r()));
  }
  c.globalAlpha = 1;
}

function fieldMats(): Record<string, THREE.Material> {
  if (mats) return mats;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const grass = tex((c, s) => speckle(c, s, '#59634a', ['#6b7655', '#4a533c', '#7c7a58', '#3d4532', '#8a8262'], 9000, 3, 4), 512);
  grass.repeat.set(60, 60);
  const asphalt = tex((c, s) => {
    speckle(c, s, '#6a6b6e', ['#7a7b7e', '#58595c', '#868789', '#4c4d50'], 14000, 9, 2);
    const r = rng(4);
    c.strokeStyle = 'rgba(30,30,32,0.7)';
    c.lineWidth = 1.5;
    for (let i = 0; i < 9; i++) {
      c.beginPath();
      let x = r() * s;
      let y = r() * s;
      c.moveTo(x, y);
      for (let k = 0; k < 8; k++) {
        x += (r() - 0.5) * 50;
        y += r() * 40;
        c.lineTo(x, y);
      }
      c.stroke();
    }
  }, 512);
  asphalt.repeat.set(1, 26);
  const gravel = tex((c, s) => speckle(c, s, '#7c776c', ['#918a7c', '#625d54', '#a39c92', '#524e46'], 16000, 5, 3), 256);
  gravel.repeat.set(1, 70);
  const fence = tex((c, s) => {
    c.clearRect(0, 0, s, s);
    c.strokeStyle = 'rgba(160,165,170,1)';
    c.lineWidth = 3;
    for (let i = -s; i < s * 2; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + s, s);
      c.moveTo(i + s, 0);
      c.lineTo(i, s);
      c.stroke();
    }
  }, 256);
  fence.repeat.set(1, 1);
  mats = {
    grass: std({ map: grass, color: 0xffffff, roughness: 1, metalness: 0 }),
    asphalt: std({ map: asphalt, color: 0xffffff, roughness: 0.92, metalness: 0 }),
    gravel: std({ map: gravel, color: 0xffffff, roughness: 1, metalness: 0 }),
    paintLine: std({ color: 0xd8d4c0, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    carRed: std({ color: 0x6a302a, roughness: 0.5, metalness: 0.15 }),
    carGrey: std({ color: 0x5f6368, roughness: 0.5, metalness: 0.15 }),
    carWhite: std({ color: 0x9a9c98, roughness: 0.55, metalness: 0.1 }),
    glass: std({ color: 0x0b0e12, roughness: 0.15, metalness: 0.2 }),
    tyre: std({ color: 0x111112, roughness: 0.95 }),
    chrome: std({ color: 0x8b8f94, roughness: 0.35, metalness: 0.3 }),
    interior: std({ color: 0x1c1b1a, roughness: 0.95 }),
    wood: std({ color: 0x3d3227, roughness: 0.95 }),
    insulator: std({ color: 0x5b6a62, roughness: 0.4 }),
    wire: std({ color: 0x0c0c0c, roughness: 0.6, metalness: 0.4 }),
    metal: std({ color: 0x6f7378, roughness: 0.55, metalness: 0.25 }),
    darkMetal: std({ color: 0x2c2f33, roughness: 0.6, metalness: 0.2 }),
    fence: std({ map: fence, color: 0xffffff, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.2 }),
    concrete: std({ color: 0x5d5e5c, roughness: 0.95 }),
    booth: std({ color: 0x6a6d68, roughness: 0.8, metalness: 0.1 }),
    gold: std({ color: 0xa07a30, roughness: 0.35, metalness: 0.35 }),
    solar: std({ map: solarTexture(), color: 0x7a8aa8, roughness: 0.25, metalness: 0.2 }),
    scorch: std({ color: 0x0d0c0b, roughness: 1, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    ember: std({ color: 0x220800, emissive: 0xff4a10, emissiveIntensity: 2.2, roughness: 1 }),
    lampHead: std({ color: 0x302010, emissive: 0xffa040, emissiveIntensity: 6, roughness: 1 }),
    ledRed: std({ color: 0x300000, emissive: 0xff2010, emissiveIntensity: 5 }),
    ledGreen: std({ color: 0x003000, emissive: 0x30ff60, emissiveIntensity: 5 }),
    hazard: std({ color: 0x302000, emissive: 0xffa020, emissiveIntensity: 0 }),
    keycard: std({ color: 0xd8dde2, roughness: 0.4, metalness: 0.1, emissive: 0x203040, emissiveIntensity: 0.4 }),
    radio: std({ color: 0x1d2024, roughness: 0.6, metalness: 0.3 }),
    paper: std({ color: 0xb8b2a2, roughness: 0.9, emissive: 0x181610, emissiveIntensity: 0.6 }),
    battery: std({ color: 0x2a2a2a, roughness: 0.5, metalness: 0.4, emissive: 0x402800, emissiveIntensity: 0.6 }),
    flashBody: std({ color: 0x1a1a1a, roughness: 0.4, metalness: 0.6 }),
    flashLens: std({ color: 0xffffff, emissive: 0xfff0d0, emissiveIntensity: 3 }),
    tree: std({ color: 0x1a1714, roughness: 1 }),
    tuft: std({ color: 0x6f7c50, roughness: 1, side: THREE.DoubleSide }),
    fieldWall: std({ color: 0x4c5054, roughness: 0.9 }),
  };
  return mats;
}

function fm(key: string): THREE.Material {
  const m = fieldMats();
  return m[key] ?? worldMaterial(key);
}

// ------------------------------------------------------------ props
function flat(w: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return xform(new THREE.PlaneGeometry(w, d), { rx: -Math.PI / 2, x, y, z });
}

function van(): THREE.Group {
  const b = new GeoBatch();
  b.add('carWhite', box(2.0, 2.0, 5.2), { y: 1.25 });
  b.add('glass', box(1.9, 0.6, 0.06), { y: 1.75, z: -2.62, rx: -0.15 });
  for (const sx of [-1, 1]) for (const sz of [-1.7, 1.7]) b.add('tyre', cyl(0.38, 0.38, 0.26, 14), { x: sx * 0.92, y: 0.38, z: sz, rz: Math.PI / 2 });
  b.add('darkMetal', box(1.9, 0.18, 0.1), { y: 0.42, z: -2.63 });
  b.add('interior', box(0.8, 0.1, 0.4), { x: 1.02, y: 0.45, z: -1.3 });
  return b.build(fm, true);
}

function pole(b: GeoBatch, x: number, z: number, tilt = 0, dir = 0): void {
  const h = 9.5;
  const t = { x, z, ry: dir, rz: tilt };
  const g = new GeoBatch();
  g.add('wood', cyl(0.13, 0.17, h, 8), { y: h / 2 });
  g.add('wood', box(2.6, 0.14, 0.14), { y: h - 0.6 });
  for (const ox of [-1.1, 0, 1.1]) g.add('insulator', cyl(0.06, 0.08, 0.26, 8), { x: ox, y: h - 0.4 });
  for (const [k, geo] of g.merged()) b.add(k, xform(geo, t));
}

// ------------------------------------------------------------ the world
interface Pickup extends Interactable {
  id: string;
  group: THREE.Object3D;
}

export interface FieldHost {
  story: StoryDirector;
  player: PlayerController;
  /** Picked up the flashlight (turns it on). */
  onFlashlight(): void;
  /** Walked through the open gate. */
  onEnterFacility(): void;
  /** The player's flashlight: is it on, where is it and where does it point. */
  beamState(): { on: boolean; pos: THREE.Vector3; dir: THREE.Vector3 };
}

export class FieldWorld implements WalkWorld {
  readonly scene = new THREE.Scene();
  readonly interaction: InteractionSystem;
  private sky: AuroraSky;
  private colliders: BoxCollider[] = [];
  private circles: CircleCollider[] = [];
  private pickups: Pickup[] = [];
  private sparkLight: THREE.PointLight;
  private sparks: THREE.Points;
  private sparkVel: Float32Array;
  private sparkLife = 0;
  private sparkTimer = 3;
  private groundLight: THREE.SpotLight;
  private gate: THREE.Group;
  private gateOpen = 0;
  /** 0..1 progress of whatever E is being held on (door shove, crank). */
  holdK: number | null = null;
  private led: THREE.Mesh;
  private beacons: THREE.Sprite[] = [];
  private hazardMat: THREE.MeshStandardMaterial;
  private hazardT = -1;
  private embers: THREE.MeshStandardMaterial;
  private boundsTimer = 0;
  private entered = false;
  private radioCrackle = 0;
  private tmp = new THREE.Vector3();
  opening!: Opening;
  private hemi!: THREE.HemisphereLight;
  private glows: THREE.Sprite[] = [];
  private gateLamp!: THREE.PointLight;
  private satGroup!: THREE.Object3D;
  private crank = 0;
  private crankHandle!: THREE.Object3D;
  private crankClick = 0;
  private readerBlink = 0;
  private gateSpan = 0;
  private lastZ = 0;
  private doorPivot = new THREE.Group();
  private doorOpen = 0;
  private doorWant = 0;
  private fill!: THREE.DirectionalLight;
  private dusk!: THREE.DirectionalLight;
  /** The player's crashed car (hero model). */
  sedan!: Sedan;
  private cardGlint: THREE.Sprite | null = null;
  cardObj: THREE.Object3D | null = null;

  constructor(camera: THREE.Camera, private host: FieldHost) {
    this.interaction = new InteractionSystem(camera);
    const sc = this.scene;
    sc.fog = new THREE.FogExp2(NIGHT_HORIZON.getHex(), 0.021);
    sc.background = NIGHT_HORIZON.clone();
    this.sky = buildAuroraSky(1);
    sc.add(this.sky.mesh);

    // light: the aurora and what is left of the dusk (no shadows)
    // (surfaces have real albedos now, so the fill is low and the flashlight makes a strong pool)
    this.hemi = new THREE.HemisphereLight(0x6a9a90, 0x2a2620, 0.5);
    sc.add(this.hemi);
    const fill = (this.fill = new THREE.DirectionalLight(0x86c8a8, 0.22));
    fill.position.set(-20, 40, -60);
    sc.add(fill);
    const dusk = (this.dusk = new THREE.DirectionalLight(0xa0583a, 0.12));
    dusk.position.set(-80, 6, 30);
    sc.add(dusk);

    this.buildGround();
    this.buildPowerLines();
    this.buildVehicles();
    this.buildSatellite();
    this.buildTrees();
    this.gate = this.buildGate();
    this.led = this.gate.userData.led as THREE.Mesh;
    this.buildFacilityLights();
    this.hazardMat = (fieldMats().hazard as THREE.MeshStandardMaterial);
    this.embers = fieldMats().ember as THREE.MeshStandardMaterial;

    // spark flash + particles at the live end of the fallen wire
    this.sparkLight = new THREE.PointLight(0xbfd8ff, 0, 18, 1.6);
    this.sparkLight.position.copy(FIELD.liveWire).add(new THREE.Vector3(0, 0.4, 0));
    sc.add(this.sparkLight);
    const n = 70;
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.sparkVel = new Float32Array(n * 3);
    this.sparks = new THREE.Points(pg, new THREE.PointsMaterial({
      color: 0xfff2c0, size: 0.07, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    this.sparks.visible = false;
    this.sparks.frustumCulled = false;
    sc.add(this.sparks);

    // the flashlight lying on the ground, still on (no shadows)
    this.groundLight = new THREE.SpotLight(0xffeedd, 22, 16, 0.42, 0.6, 1.7);
    this.groundLight.position.set(6.6, 0.12, 6.4);
    this.groundLight.target.position.set(1.0, 0, -2.5);
    sc.add(this.groundLight, this.groundLight.target);

    this.buildPickups();
    this.opening = new Opening({
      scene: sc, sedan: this.sedan, story: host.story, player: host.player, aurora: this.sky, hemi: this.hemi, glows: this.glows,
      gateLights: (on) => {
        this.gateLamp.intensity = 22 * on;
        (fieldMats().lampHead as THREE.MeshStandardMaterial).emissiveIntensity = 6 * on;
      },
      addInteractable: (i) => this.interaction.add(i),
      spark: (x, y, z, level) => this.sparkAt(x, y, z, level),
      satellite: (v) => {
        this.satGroup.visible = v;
      },
    });
  }

  /** Point in the crashed car's local frame -> world. */
  private carPoint(x: number, y: number, z: number): THREE.Vector3 {
    this.sedan.group.updateMatrixWorld(true);
    return new THREE.Vector3(x, y, z).applyMatrix4(this.sedan.group.matrixWorld);
  }

  // ------------------------------------------------------------ building
  private buildGround(): void {
    const b = new GeoBatch();
    b.add('grass', flat(420, 420, 0, 0, -60));
    b.add('asphalt', flat(8, 230, 0, 0.01, -55));
    for (const sx of [-1, 1]) b.add('gravel', flat(1.6, 230, sx * 4.8, 0.008, -55));
    for (let z = 55; z > -150; z -= 9) b.add('paintLine', flat(0.14, 3.2, 0, 0.016, z));
    // apron in front of the gate
    b.add('concrete', flat(40, 14, 0, 0.012, -144));
    b.add('concrete', flat(36, 40, 0, 0.011, -170.5));
    for (let z = -152; z > -188; z -= 6) b.add('paintLine', flat(0.14, 2.4, 0, 0.016, z));
    const g = b.build(fm, false);
    g.traverse((o) => (o.receiveShadow = true));
    this.scene.add(g);

    // grass tufts near the road (instanced, cheap)
    // a clump of thin tapered blades (one triangle each)
    const pos: number[] = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + Math.sin(i * 3.1);
      const lean = 0.08 + 0.1 * Math.abs(Math.sin(i * 1.7));
      const h = 0.22 + 0.16 * Math.abs(Math.cos(i * 2.3));
      const ox = Math.cos(a) * 0.05;
      const oz = Math.sin(a) * 0.05;
      const w = 0.018;
      const px = -Math.sin(a) * w;
      const pz = Math.cos(a) * w;
      pos.push(ox - px, 0, oz - pz, ox + px, 0, oz + pz, ox + Math.cos(a) * lean, h, oz + Math.sin(a) * lean);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const count = 5000;
    const inst = new THREE.InstancedMesh(geo, fm('tuft'), count);
    const r = rng(21);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    let k = 0;
    while (k < count) {
      const x = (r() - 0.5) * 100;
      const z = 44 - r() * 190;
      if (Math.abs(x) < 6) continue;
      const s = 0.6 + r() * 1.1;
      q.setFromEuler(e.set(0, r() * 6.3, 0));
      m.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, s * (0.7 + r() * 0.8), s));
      inst.setMatrixAt(k++, m);
    }
    inst.receiveShadow = true;
    this.scene.add(inst);
  }

  private buildPowerLines(): void {
    const b = new GeoBatch();
    const x = -11;
    const zs = [40, 5, -65, -100, -135];
    for (const z of zs) pole(b, x, z);
    // the fallen pole: snapped at the base, lying across the shoulder towards the road
    pole(b, x + 0.3, -30, -1.2, 0.08);
    b.add('wood', cyl(0.17, 0.18, 0.8, 8), { x, y: 0.4, z: -30 });
    // wires between the standing poles
    const top = 9.1;
    for (const ox of [-1.1, 0, 1.1]) {
      for (const [z0, z1] of [[40, 5], [-65, -100], [-100, -135]]) {
        const mid = (z0 + z1) / 2;
        b.add('wire', pipe([[x + ox, top, z0], [x + ox, top - 1.1, mid], [x + ox, top, z1]], 0.018, 12, 4));
      }
      // wires that hang down to the fallen pole and then to the ground
      b.add('wire', pipe([[x + ox, top, 5], [x + ox * 0.6, 4.2, -14], [-3.2 + ox * 0.4, 3.0, -29.5]], 0.018, 14, 4));
      b.add('wire', pipe([[x + ox, top, -65], [x + ox * 0.5, 3.0, -50], [-3.0 + ox * 0.3, 2.9, -30.4]], 0.018, 14, 4));
    }
    // the live wire running from the fallen pole top onto the road
    b.add('wire', pipe([[-3.1, 2.95, -30.1], [-2.4, 1.2, -32.0], [-2.0, 0.15, -33.6], [FIELD.liveWire.x, 0.05, FIELD.liveWire.z]], 0.022, 16, 5));
    b.add('scorch', flat(2.6, 2.6, FIELD.liveWire.x, 0.02, FIELD.liveWire.z));
    const g = b.build(fm, true);
    this.scene.add(g);
    this.colliders.push(boxAt(x, -30, 1.0, 1.0));
    // fallen pole body (low, can't step over)
    for (let i = 0; i < 4; i++) this.circles.push({ x: x + 1.5 + i * 2.1, z: -30 + i * 0.15, r: 0.45 });
    this.circles.push({ x: FIELD.liveWire.x, z: FIELD.liveWire.z, r: 1.1 });
    for (const z of zs) this.circles.push({ x, z, r: 0.35 });
  }

  private buildVehicles(): void {
    const sc = this.scene;
    // the car the player woke up next to: passenger door open
    this.sedan = crashedSedan(1.05);
    const c1 = this.sedan.group;
    c1.position.set(5.1, 0, 8.2);
    c1.rotation.y = 0.18;
    sc.add(c1);
    this.colliders.push(this.carBox(5.1, 8.2, 0.18));
    // abandoned on the road
    const c2 = car('graphite', 0.7, false);
    c2.position.set(-1.6, 0, -12);
    c2.rotation.y = -0.45;
    sc.add(c2);
    this.colliders.push(this.carBox(-1.6, -12, -0.45));
    const v = van();
    v.position.set(2.1, 0, -64);
    v.rotation.y = -0.12;
    sc.add(v);
    this.colliders.push(boxAt(2.1, -64, 2.4, 5.4));
    // dead hazard lights on the van (blink once when the player comes close)
    const hz = new GeoBatch();
    for (const sx of [-0.85, 0.85]) {
      hz.add('hazard', box(0.22, 0.12, 0.05), { x: sx, y: 0.85, z: -2.63 });
      hz.add('hazard', box(0.22, 0.12, 0.05), { x: sx, y: 0.95, z: 2.63 });
    }
    v.add(hz.build(fm, false));
    const c3 = car('enamelGrime', 0, false);
    c3.position.set(-7.4, -0.25, -96);
    c3.rotation.set(0.12, 0.9, 0.06);
    sc.add(c3);
    this.colliders.push(this.carBox(-7.4, -96, 0.9));
  }

  private carBox(x: number, z: number, yaw: number): BoxCollider {
    // axis-aligned box around a rotated car (good enough for walking)
    const c = Math.abs(Math.cos(yaw));
    const s = Math.abs(Math.sin(yaw));
    return boxAt(x, z, 1.8 * c + 4.4 * s, 4.4 * c + 1.8 * s);
  }

  private buildSatellite(): void {
    const b = new GeoBatch();
    const x = 24;
    const z = -52;
    b.add('scorch', flat(7, 7, x, 0.02, z));
    b.add('scorch', xform(new THREE.PlaneGeometry(3.2, 26), { rx: -Math.PI / 2, ry: -0.6, x: x + 7, y: 0.018, z: z + 10 }));
    // crater rim
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      b.add('gravel', box(1.2, 0.35, 0.6), { x: x + Math.cos(a) * 2.9, y: 0.1, z: z + Math.sin(a) * 2.9, ry: -a, rx: 0.3 });
    }
    // bus (gold foil) tilted in the dirt, a bent solar wing, an antenna
    b.add('gold', box(1.3, 1.1, 1.5), { x, y: 0.35, z, rx: 0.4, rz: 0.25, ry: 0.5 });
    b.add('darkMetal', box(1.34, 0.08, 1.54), { x, y: 0.88, z: z - 0.15, rx: 0.4, rz: 0.25, ry: 0.5 });
    b.add('solar', box(3.6, 0.04, 1.3), { x: x - 2.3, y: 0.7, z: z + 0.6, rz: 0.55, ry: 0.3 });
    b.add('darkMetal', box(3.6, 0.03, 0.06), { x: x - 2.3, y: 0.66, z: z + 0.6, rz: 0.55, ry: 0.3 });
    b.add('metal', cyl(0.03, 0.03, 1.8, 6), { x: x + 0.6, y: 0.9, z: z + 0.4, rz: -0.9 });
    b.add('metal', new THREE.SphereGeometry(0.45, 12, 6, 0, Math.PI * 2, 0, 1.0), { x: x + 1.2, y: 0.25, z: z - 0.9, rx: 1.6 });
    // embers still glowing in the crater
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      b.add('ember', box(0.12 + (i % 3) * 0.05, 0.05, 0.1), { x: x + Math.cos(a) * (0.9 + (i % 4) * 0.4), y: 0.03, z: z + Math.sin(a) * (0.9 + (i % 4) * 0.4), ry: a });
    }
    this.satGroup = b.build(fm, true);
    this.scene.add(this.satGroup);
    this.circles.push({ x, z, r: 1.4 }, { x: x - 2.3, z: z + 0.6, r: 1.2 });
  }

  private buildTrees(): void {
    const b = new GeoBatch();
    const r = rng(42);
    for (let i = 0; i < 46; i++) {
      const side = i % 2 ? 1 : -1;
      const x = side * (26 + r() * 30);
      const z = 40 - r() * 185;
      const h = 6 + r() * 7;
      b.add('tree', cyl(0.12, 0.28, h, 6), { x, y: h / 2, z, rz: (r() - 0.5) * 0.15 });
      for (let k = 0; k < 4; k++) {
        const y = h * (0.45 + r() * 0.45);
        const a = r() * 6.3;
        b.add('tree', cyl(0.03, 0.08, 2.5 + r() * 2, 5), { x: x + Math.cos(a) * 0.8, y: y + 0.6, z: z + Math.sin(a) * 0.8, ry: a, rz: 0.8 + r() * 0.5 });
      }
      if (Math.abs(x) < 40) this.circles.push({ x, z, r: 0.35 });
    }
    this.scene.add(b.build(fm, true));
  }

  private buildGate(): THREE.Group {
    const z = FIELD.gateZ;
    const half = FIELD.gateHalf;
    const b = new GeoBatch();
    // fence: posts, top rail and chain-link panels, both sides of the gate
    for (const [x0, x1] of [[-60, -half - 0.4], [half + 0.4, 60]]) {
      for (let x = x0; x <= x1 + 0.01; x += 3) b.add('metal', cyl(0.05, 0.05, 2.6, 6), { x, y: 1.3, z });
      const w = x1 - x0;
      b.add('metal', cyl(0.035, 0.035, w, 6), { x: (x0 + x1) / 2, y: 2.55, z, rz: Math.PI / 2 });
      const panel = new THREE.PlaneGeometry(w, 2.4);
      const uv = panel.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 1.2, uv.getY(i) * 2);
      b.add('fence', xform(panel, { x: (x0 + x1) / 2, y: 1.3, z }));
      // barbed wire
      b.add('wire', cyl(0.012, 0.012, w, 4), { x: (x0 + x1) / 2, y: 2.85, z, rz: Math.PI / 2 });
    }
    for (const sx of [-1, 1]) b.add('darkMetal', box(0.3, 3.2, 0.3), { x: sx * (half + 0.3), y: 1.6, z });
    // sign over the gate
    const text = 'KENNEDY RIDGE LAUNCH FACILITY';
    const a = paintAspect(text, '#c9c2b0');
    b.add('darkMetal', box(9.4, 0.9, 0.1), { y: 4.0, z: z + 0.05 });
    b.add(`paint:${text}|#c9c2b0`, xform(new THREE.PlaneGeometry(0.62 * a, 0.62), { y: 4.0, z: z + 0.11 }));
    b.add('darkMetal', box(0.14, 1.5, 0.14), { x: -4.4, y: 3.4, z });
    b.add('darkMetal', box(0.14, 1.5, 0.14), { x: 4.4, y: 3.4, z });
    // guard booth (door open, dark)
    b.add('booth', box(3.0, 2.7, 3.0), { x: 9.6, y: 1.35, z: z + 4 });
    b.add('glass', box(2.6, 1.0, 0.05), { x: 9.6, y: 1.7, z: z + 5.52 });
    b.add('darkMetal', box(3.3, 0.15, 3.3), { x: 9.6, y: 2.75, z: z + 4 });
    // card reader post
    b.add('darkMetal', box(0.14, 1.2, 0.14), { x: 5.8, y: 0.6, z: z + 2.6 });
    b.add('darkMetal', box(0.32, 0.42, 0.14), { x: 5.8, y: 1.32, z: z + 2.62 });
    // lamp posts (orange sodium heads, still on emergency power)
    for (const sx of [-1, 1]) {
      b.add('darkMetal', cyl(0.08, 0.1, 7, 8), { x: sx * 7.5, y: 3.5, z: z + 1.5 });
      b.add('darkMetal', box(0.9, 0.12, 0.3), { x: sx * 7.1, y: 7.0, z: z + 1.5 });
      b.add('lampHead', box(0.6, 0.08, 0.26), { x: sx * 6.85, y: 6.92, z: z + 1.5 });
    }
    const g = b.build(fm, true);
    this.scene.add(g);
    const lamp = new THREE.PointLight(0xffa04a, 22, 28, 1.6);
    lamp.position.set(-6.8, 6.5, z + 1.5);
    this.scene.add(lamp);
    this.gateLamp = lamp;
    this.colliders.push(boxAt(9.6, z + 4, 3.2, 3.2), boxAt(5.8, z + 2.6, 0.4, 0.4));
    for (const sx of [-1, 1]) this.colliders.push(boxAt(sx * 7.5, z + 1.5, 0.3, 0.3));

    // hand crank on the gate post: gearbox, chain wheel, crank arm with a handle
    const cb = new GeoBatch();
    cb.add('darkMetal', box(0.34, 0.42, 0.24), { x: half + 0.3, y: 1.15, z: z + 0.32 });
    cb.add('metal', cyl(0.16, 0.16, 0.05, 16), { x: half + 0.3, y: 1.15, z: z + 0.47, rx: Math.PI / 2 });
    cb.add('hazard', box(0.3, 0.08, 0.02), { x: half + 0.3, y: 1.42, z: z + 0.45 });
    this.scene.add(cb.build(fm, true));
    const handle = new THREE.Group();
    const hm = (g: THREE.BufferGeometry, k: string, x: number, y: number, zz: number) => {
      const m = new THREE.Mesh(g, fm(k));
      m.position.set(x, y, zz);
      handle.add(m);
      return m;
    };
    hm(new THREE.BoxGeometry(0.04, 0.3, 0.025), 'metal', 0, 0.13, 0.02);
    hm(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 8), 'tyre', 0, 0.27, 0.1).rotation.x = Math.PI / 2;
    hm(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 10), 'metal', 0, 0, 0.02).rotation.x = Math.PI / 2;
    handle.position.set(half + 0.3, 1.15, z + 0.5);
    this.scene.add(handle);
    this.crankHandle = handle;
    this.gateSpan = half * 2 + 0.6;
    // the sliding gate leaf
    const leaf = new GeoBatch();
    const w = half * 2;
    leaf.add('metal', box(w, 0.08, 0.08), { y: 2.4 });
    leaf.add('metal', box(w, 0.08, 0.08), { y: 0.15 });
    for (const sx of [-1, 1]) leaf.add('metal', box(0.08, 2.4, 0.08), { x: sx * half, y: 1.27 });
    const panel = new THREE.PlaneGeometry(w, 2.2);
    const uv = panel.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 1.2, uv.getY(i) * 2);
    leaf.add('fence', xform(panel, { y: 1.27 }));
    const gate = leaf.build(fm, true);
    gate.position.set(0, 0, z - 0.25);
    this.scene.add(gate);
    // reader LED
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), fm('ledRed'));
    led.position.set(5.8, 1.44, z + 2.7);
    this.scene.add(led);
    gate.userData.led = led;
    return gate;
  }

  private buildFacilityLights(): void {
    // the real buildings, at the place they have in the facility scene (FIELD.toFacility):
    // the VAB mass and the low entry wing with the staff entrance; the fog swallows most of it
    const T = FIELD.toFacility;
    const b = new GeoBatch();
    b.add('fieldWall', box(60.6, 54, 96.6), { x: -T.x, y: 27, z: -T.z });
    const dz = FIELD.door.z;
    // wing block behind the vestibule and beside it
    b.add('fieldWall', box(21, 3.7, 94), { x: -6, y: 1.85, z: dz - 3.3 - 47 });
    b.add('fieldWall', slab(-16.5, -1.45, 0, 3.7, dz - 3.3, dz - 0.15));
    b.add('fieldWall', slab(1.45, 4.5, 0, 3.7, dz - 3.3, dz - 0.15));
    b.add('fieldWall', slab(-1.45, 1.45, 3.15, 3.7, dz - 3.3, dz - 0.15));
    // front wall with the doorway, the vestibule shell (same as the facility's)
    for (const g of wallSlabs('x', dz - 0.15, dz, -16.5, 4.5, 0, 3.7, [{ a0: -0.55, a1: 0.55, y0: 0, y1: 2.14 }])) b.add('fieldWall', g);
    b.add('paintGray', slab(-1.45, -1.3, 0, 3, dz - 3.15, dz - 0.15));
    b.add('paintGray', slab(1.3, 1.45, 0, 3, dz - 3.15, dz - 0.15));
    b.add('paintGray', slab(-1.45, 1.45, 3, 3.15, dz - 3.15, dz - 0.15));
    for (const g of wallSlabs('x', dz - 3.3, dz - 3.0, -1.45, 1.45, 0, 3, [{ a0: -0.55, a1: 0.55, y0: 0, y1: 2.14 }])) b.add('paintGray', g);
    b.add('floor', slab(-1.3, 1.3, -0.2, 0.004, dz - 3.0, dz, 6));
    b.add('rubber', box(1.2, 0.012, 0.8), { y: 0.012, z: dz - 0.7 });
    // door frames, the closed inner door, canopy and sign
    for (const zz of [dz - 0.07, dz - 3.15]) {
      for (const sx of [-1, 1]) b.add('darkMetal', box(0.08, 2.16, 0.36), { x: sx * 0.58, y: 1.08, z: zz });
      b.add('darkMetal', box(1.24, 0.08, 0.36), { y: 2.17, z: zz });
    }
    b.add('paintGray', box(1.0, 2.1, 0.07), { y: 1.05, z: dz - 3.15 });
    b.add('darkMetal', box(3.2, 0.12, 1.4), { y: 2.75, z: dz + 0.7 });
    for (const sx of [-1, 1]) b.add('darkMetal', cyl(0.04, 0.04, 2.75, 8), { x: sx * 1.5, y: 1.375, z: dz + 1.3 });
    const st = 'STAFF ENTRANCE';
    const sa = paintAspect(st, '#c9c2b0');
    b.add(`paint:${st}|#c9c2b0`, xform(new THREE.PlaneGeometry(0.34 * sa, 0.34), { y: 3.2, z: dz + 0.012 }));
    const bg = b.build(fm, true);
    this.scene.add(bg);
    const el = emergencyLight();
    el.position.set(1.15, 0.25, dz + 0.02);
    this.scene.add(el);
    const doorLamp = new THREE.PointLight(0xff8a30, 9, 9, 2);
    doorLamp.position.set(1.15, 2.5, dz + 0.6);
    this.scene.add(doorLamp);
    const inLamp = new THREE.PointLight(0xff2a14, 5, 5, 2);
    inLamp.position.set(0, 2.6, dz - 1.5);
    this.scene.add(inLamp);
    // the outer door (E opens it; it falls shut behind the player)
    const leaf = doorLeaf();
    leaf.position.x = 0.5;
    this.doorPivot.add(leaf);
    this.doorPivot.position.set(-0.5, 0, dz - 0.07);
    this.scene.add(this.doorPivot);
    const dhit = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.14, 0.5), new THREE.MeshBasicMaterial({ visible: false }));
    dhit.position.set(0, 1.07, dz - 0.07);
    this.scene.add(dhit);
    this.interaction.add({
      targets: [dhit],
      range: 2.6,
      label: () => (this.doorWant > 0.5 ? '' : '[E] Open the door'),
      onInteract: () => {
        this.doorWant = 1;
        storyAudio.lever(true);
      },
    });
    // checkpoint between the gate and the entrance: concrete barriers to walk around
    for (const [x, z, ry] of [[-3.2, -160, 0.1], [1.4, -163.5, -0.08], [-1.6, -167, 0.05], [5.6, -160.5, 0.2]] as const) {
      const rb = roadBarrier();
      rb.position.set(x, 0, z);
      rb.rotation.y = ry + Math.PI / 2;
      this.scene.add(rb);
      this.colliders.push(boxAt(x, z, 2.1, 0.7));
    }
    const glow = (color: number, size: number, x: number, y: number, z: number, opacity = 1) => {
      const c = makeCanvas(64, 64);
      const ctx = c[1];
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.5)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(c[0]), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      s.position.set(x, y, z);
      s.scale.setScalar(size);
      this.scene.add(s);
      return s;
    };
    // red aircraft warning beacons on top of the VAB
    for (const x of [-33, 33]) this.beacons.push(glow(0xff2a1a, 6, x, 55, -292));
    // sodium floodlights around the facility and the gate
    for (const [x, y, z] of [[-44, 7, -232], [48, 8, -238], [-20, 12, -262], [18, 10, -268], [0, 16, -290]] as const) this.glows.push(glow(0xffa050, 9, x, y, z, 0.8));
    for (const sx of [-1, 1]) this.glows.push(glow(0xffb060, 4, sx * 6.85, 6.9, FIELD.gateZ + 1.5, 0.9));
  }

  private buildPickups(): void {
    const add = (id: string, obj: THREE.Object3D, label: () => string, act: () => void, range = 3) => {
      const targets: THREE.Object3D[] = [];
      obj.traverse((o) => (o as THREE.Mesh).isMesh && targets.push(o));
      const p: Pickup = { id, group: obj, targets, range, label, onInteract: act };
      this.scene.add(obj);
      this.interaction.add(p);
      this.pickups.push(p);
    };
    const story = () => this.host.story;
    const take = (id: string) => {
      const s = story().s;
      if (s && !s.taken.includes(id)) s.taken.push(id);
      const p = this.pickups.find((x) => x.id === id);
      if (p) p.group.visible = false;
      storyAudio.pickup();
    };
    const mesh = (geo: THREE.BufferGeometry, mat: string, x: number, y: number, z: number, ry = 0) => {
      const m = new THREE.Mesh(geo, fm(mat));
      m.position.set(x, y, z);
      m.rotation.y = ry;
      m.castShadow = true;
      return m;
    };
    // radio: on the grass next to where the player wakes
    const radio = new THREE.Group();
    const rm = radioModel();
    rm.rotation.x = -Math.PI / 2;
    rm.position.y = 0.02;
    radio.add(rm);
    radio.position.copy(this.carPoint(0.36, 0.585, 0.06));
    radio.rotation.y = 0.9;
    // bigger invisible hit box so it is easy to find in the grass
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.5), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.1;
    radio.add(hit);
    add('radio', radio, () => (story().flag('contact') ? '[E] Take the radio' : 'Site radio - silent'), () => {
      if (!story().flag('contact')) return;
      take('radio');
      story().setFlag('radio');
      story().call('radioFound');
    }, 3);

    // flashlight: lying on the ground by the car, still on
    const fl = new THREE.Group();
    const fm2 = flashlightModel();
    fm2.lens.emissiveIntensity = 5;
    fm2.group.rotation.y = Math.PI / 2;
    fm2.group.position.y = 0.03;
    fl.add(fm2.group);
    const fhit = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.4), new THREE.MeshBasicMaterial({ visible: false }));
    fhit.position.y = 0.1;
    fl.add(fhit);
    const flp = this.carPoint(-2.1, 0, 0.9);
    fl.position.set(flp.x, 0, flp.z);
    fl.rotation.y = Math.atan2(flp.z + 2.5, -(flp.x - 1.0)) + Math.PI;
    this.groundLight.position.set(flp.x, 0.12, flp.z);
    add('flashlight', fl, () => '[E] Pick up the flashlight', () => {
      take('flashlight');
      story().setFlag('flashlight');
      this.groundLight.intensity = 0;
      this.host.onFlashlight();
      story().call('flashlightFound');
    }, 3);

    // keycard on the passenger seat (small blinking chip)
    const kc = new THREE.Group();
    const card = keycardModel();
    card.group.rotation.y = 0.5;
    kc.add(card.group);
    this.cardGlint = card.glint;
    this.cardObj = kc;
    const khit = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
    kc.add(khit);
    kc.position.copy(this.carPoint(0.37, 0.765, -0.5));
    kc.rotation.y = this.sedan.group.rotation.y;
    add('keycard', kc, () => (story().flag('gloveOpen') ? '[E] Take your badge' : ''), () => {
      if (!story().flag('gloveOpen')) return;
      take('keycard');
      story().setFlag('keycard');
      story().call('keycardFound');
    }, 3.2);

    // notes
    const note = (id: string, x: number, y: number, z: number, rx = -Math.PI / 2, ry = 0) => {
      const n = new THREE.Group();
      n.add(mesh(new THREE.PlaneGeometry(0.21, 0.28), 'paper', 0, 0, 0).rotateX(rx).rotateZ(ry));
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.25, 0.45), new THREE.MeshBasicMaterial({ visible: false }));
      n.add(h);
      n.position.set(x, y, z);
      add(`note:${id}`, n, () => '[E] Read the note', () => {
        const s = story().s;
        if (s && !s.taken.includes(`note:${id}`)) s.taken.push(`note:${id}`);
        story().findNote(id);
      }, 3);
    };
    const np = this.carPoint(0.1, 1.0, -0.82);
    note('carrington', np.x, np.y, np.z);
    const dp = this.carPoint(0.3, 0.6, 0.16);
    note('directive', dp.x, dp.y, dp.z);
    note('satellite', 22.6, 0.45, -51.1, -1.1, 0.4);
    note('aurora', 2.2, 1.55, -66.68, -0.25);
    note('gic', 8.0, 1.25, FIELD.gateZ + 5.6, -1.2);

    // batteries
    const battery = (id: string, x: number, y: number, z: number) => {
      const bt = new THREE.Group();
      bt.add(mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.065, 8), 'battery', 0, 0.033, 0));
      bt.add(mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.065, 8), 'battery', 0.04, 0.033, 0.01));
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.25, 0.4), new THREE.MeshBasicMaterial({ visible: false }));
      bt.add(h);
      bt.position.set(x, y, z);
      add(id, bt, () => '[E] Take the batteries', () => {
        take(id);
        const s = story().s;
        if (s) s.flashlight = Math.min(1, s.flashlight + 0.6);
        story().say({ who: 'self', text: 'Batteries. The flashlight will last a bit longer.' });
      }, 3);
    };
    battery('bat:van', 3.15, 0.47, -65.2);
    battery('bat:booth', 9.0, 0.95, FIELD.gateZ + 4.6);

    // the card reader: the lock still answers a badge on its backup cell, the gate motor does not
    const reader: Interactable = {
      targets: [],
      range: 2.6,
      label: () => {
        if (story().flag('gateOpen')) return '';
        if (story().flag('readerTried')) return 'NO POWER - gate motor offline. Use the hand crank on the post.';
        return story().flag('keycard') ? '[E] Swipe your badge' : 'Card reader';
      },
      onInteract: () => {
        if (story().flag('gateOpen') || story().flag('readerTried')) return;
        if (!story().flag('keycard')) {
          storyAudio.lever(false);
          story().call('noKeycard', true);
          return;
        }
        story().setFlag('readerTried');
        this.readerBlink = 2.4;
        storyAudio.lever(true);
        audio.tone('square', 240, 240, 0.12, 0.06, 0.1);
        audio.tone('square', 240, 240, 0.12, 0.06, 0.4);
        audio.tone('square', 180, 180, 0.3, 0.06, 0.7);
        story().call('readerDead');
        window.setTimeout(() => story().call('crankHint'), 5000);
      },
    };
    const rhit = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.4), new THREE.MeshBasicMaterial({ visible: false }));
    rhit.position.set(5.8, 1.3, FIELD.gateZ + 2.62);
    this.scene.add(rhit);
    reader.targets.push(rhit);
    this.interaction.add(reader);
    const chit = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
    chit.position.set(FIELD.gateHalf + 0.3, 1.2, FIELD.gateZ + 0.5);
    this.scene.add(chit);
    this.interaction.add({
      targets: [chit],
      range: 2.6,
      label: () => {
        if (story().flag('gateOpen')) return '';
        return story().flag('readerTried') ? `[Hold E] Turn the crank  ${Math.round(this.crank * 100)} %` : 'Hand crank - locked. The reader releases it.';
      },
      onHold: (dt) => {
        if (!story().flag('readerTried') || story().flag('gateOpen')) return;
        this.crank = Math.min(1, this.crank + dt / 11);
        this.crankHandle.rotation.z -= dt * 5.5;
        this.crankClick -= dt;
        if (this.crankClick <= 0) {
          this.crankClick = 0.17;
          storyAudio.ratchet();
          if (Math.random() < 0.4) storyAudio.rattle(0.8);
        }
        this.holdK = this.crank;
        if (this.crank >= 1) {
          story().setFlag('gateOpen');
          storyAudio.rattle(1.5);
          audio.clunk(0.6);
          story().call('gateOpen');
        }
      },
    });

    // the dead car: try the ignition
    const ign: Interactable = {
      targets: [],
      range: 2.4,
      label: () => '[E] Try the car',
      onInteract: () => {
        storyAudio.lever(true);
        story().call('carTry', true);
      },
    };
    const ihit = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.8), new THREE.MeshBasicMaterial({ visible: false }));
    ihit.position.copy(this.carPoint(-0.37, 0.9, -0.6));
    ihit.scale.setScalar(0.5);
    this.scene.add(ihit);
    ign.targets.push(ihit);
    this.interaction.add(ign);
  }

  /** Hides pickups already taken (continued story) and restores the gate. */
  sync(s: StoryState): void {
    for (const p of this.pickups) p.group.visible = !s.taken.includes(p.id);
    // a note can be read again; only one-shot items hide
    for (const p of this.pickups) if (p.id.startsWith('note:')) p.group.visible = true;
    this.groundLight.intensity = s.flags.flashlight ? 0 : 22;
    this.led.visible = false;
    this.crank = s.flags.gateOpen ? 1 : 0;
    this.entered = false;
    this.doorOpen = this.doorWant = 0;
  }

  /** Lines and objectives for the current progress. */
  objective(s: StoryState): string {
    const o = this.opening.objective(s);
    if (o !== null) return o;
    if (s.flags.readerTried && !s.flags.gateOpen) return 'Crank the gate open by hand';
    if (!s.flags.gateOpen) return s.flags.lightsOut ? 'Follow the road to the facility' : 'Follow the road to the facility lights';
    return 'Go up to the entrance';
  }

  /** Flashlight beam probe: the ground and the box colliders (cars, booth). */
  beam(o: THREE.Vector3, d: THREE.Vector3, max: number): { dist: number; nx: number; ny: number; nz: number; color: number } | null {
    let t = max;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    let color = 0;
    if (d.y < -1e-4) {
      const tg = -o.y / d.y;
      if (tg < t) {
        t = tg;
        const ax = Math.abs(o.x + d.x * tg);
        color = ax < 4 ? 0x5a5b5e : ax < 5.6 ? 0x6a665e : 0x4a5238;
      }
    }
    for (const c of this.colliders) {
      const h = c.maxY ?? 1.5;
      // inside something (sitting in the car): the beam lands on the cabin right in front
      if (o.x > c.minX && o.x < c.maxX && o.z > c.minZ && o.z < c.maxZ && o.y < h) return { dist: 0.9, nx: -d.x, ny: 0.3, nz: -d.z, color: 0x4a4038 };
      // entry through the side faces only (good enough for a soft fill light)
      for (const [axis, plane, s] of [['x', c.minX, -1], ['x', c.maxX, 1], ['z', c.minZ, -1], ['z', c.maxZ, 1]] as const) {
        const dd = axis === 'x' ? d.x : d.z;
        if (dd * s >= 0) continue;
        const tt = (plane - (axis === 'x' ? o.x : o.z)) / dd;
        if (tt <= 0.01 || tt >= t) continue;
        const y = o.y + d.y * tt;
        const q = axis === 'x' ? o.z + d.z * tt : o.x + d.x * tt;
        const q0 = axis === 'x' ? c.minZ : c.minX;
        const q1 = axis === 'x' ? c.maxZ : c.maxX;
        if (y < 0 || y > h || q < q0 || q > q1) continue;
        t = tt;
        nx = axis === 'x' ? s : 0;
        ny = 0;
        nz = axis === 'z' ? s : 0;
        color = 0x8a8d90;
      }
    }
    return t < max ? { dist: t, nx, ny, nz, color } : null;
  }

  // ------------------------------------------------------------ WalkWorld
  groundAt(): number {
    return 0;
  }

  rideDy(): number {
    return 0;
  }

  onPlatform(): boolean {
    return false;
  }

  surfaceAt(p: THREE.Vector3): Surface {
    const ax = Math.abs(p.x);
    if (p.z < -137 && p.z > -151 && ax < 20) return 'concrete';
    if (ax < 4) return 'concrete';
    if (ax < 5.6) return 'gravel';
    if (Math.hypot(p.x - 24, p.z + 52) < 3.5) return 'gravel';
    return 'grass';
  }

  constrain(p: { x: number; z: number }): void {
    const r = CONFIG.player.radius;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of this.colliders) resolveBox(p, r, c);
      for (const c of this.circles) resolveCircle(p, r, c);
    }
    const B = FIELD.bounds;
    const before = { x: p.x, z: p.z };
    p.x = Math.min(B.maxX, Math.max(B.minX, p.x));
    p.z = Math.min(B.maxZ, p.z);
    // the leaf slides towards +x: the gap grows from the left post
    const gapL = -FIELD.gateHalf + r;
    const gapR = -FIELD.gateHalf + this.crank * this.gateSpan - r;
    const inGate = gapR - gapL > 0.5 && p.x > gapL - 0.2 && p.x < gapR + 0.2;
    if (this.lastZ < FIELD.gateZ - 0.3) {
      // inside the compound: the fenced apron, the gate behind, the staff entrance ahead
      const dz = FIELD.door.z;
      if (this.lastZ < dz - 0.45) {
        // in the vestibule
        p.x = Math.max(-1.3 + r, Math.min(1.3 - r, p.x));
        p.z = Math.max(dz - 3.0 + r, p.z);
        if (this.doorOpen < 0.75) p.z = Math.min(dz - 0.15 - r, p.z);
        else if (p.z > dz - 0.6) p.x = Math.max(-0.6 + r, Math.min(0.6 - r, p.x));
      } else {
        p.x = Math.max(-17, Math.min(17, p.x));
        if (!inGate) p.z = Math.min(FIELD.gateZ - 0.75, p.z);
        const atDoor = this.doorOpen > 0.75 && Math.abs(p.x) < 0.3;
        if (!atDoor) p.z = Math.max(dz + r + 0.02, p.z);
        else if (p.z < dz + r) p.x = Math.max(-0.12, Math.min(0.12, p.x));
      }
    } else if (!inGate) p.z = Math.max(B.minZ, p.z);
    else if (p.z < FIELD.gateZ + 1) p.x = Math.max(gapL, Math.min(gapR, p.x));
    this.lastZ = p.z;
    const mz = this.opening.minZ;
    if (mz !== null) p.z = Math.max(mz, p.z);
    if ((before.x !== p.x || before.z !== p.z) && mz === null && (p.z > B.minZ + 1 || Math.abs(p.x) > 30) && this.boundsTimer <= 0) {
      this.boundsTimer = 25;
      this.host.story.say({ who: 'self', text: 'Nothing out there but dark fields. The facility is up the road.' });
    }
  }

  // ------------------------------------------------------------ frame
  update(dt: number, time: number, player: THREE.Vector3, active: boolean): void {
    this.sky.update(time);
    this.boundsTimer -= dt;
    const story = this.host.story;
    const s = story.s;
    // wind everywhere, louder in the open
    storyAudio.setWind(0.9);
    this.opening.update(dt, time, player, active);
    if (this.opening.holdK !== null) this.holdK = this.opening.holdK;
    // the car's radio crackles on the passenger seat from first contact until it is taken
    if (s && s.flags.contact && !s.flags.radio) {
      const d = player.distanceTo(this.carPoint(0.36, 0.6, 0.06));
      this.radioCrackle -= dt;
      if (this.radioCrackle <= 0) {
        this.radioCrackle = 1.4 + Math.random() * 2.2;
        if (d < 16) storyAudio.squelch();
      }
      storyAudio.setRadio(Math.max(0, 1 - d / 12) * 0.8);
      if (player.z < -6) story.call('needFromCar', true);
    }
    // dashboard: the instrument cluster flickers weakly
    this.sedan.cluster.emissiveIntensity = Math.random() < 0.08 ? 0.05 : 0.35 + 0.3 * Math.sin(time * 13) * Math.sin(time * 3.1);
    // live wire buzz nearby; sparks every few seconds
    const dw = Math.hypot(player.x - FIELD.liveWire.x, player.z - FIELD.liveWire.z);
    storyAudio.setBuzz(Math.max(0, 1 - dw / 14) * 1.2);
    if (dw < 18) story.call('powerLines');
    this.sparkTimer -= dt;
    if (this.sparkTimer <= 0) {
      this.sparkTimer = 2.5 + Math.random() * 6;
      this.sparkLight.position.copy(FIELD.liveWire).y += 0.4;
      this.spark(Math.max(0.15, 1 - dw / 40));
      if (dw < 2.4 && active) story.say({ who: 'self', text: 'Too close!' });
    }
    this.updateSparks(dt);
    // van hazard lights blink when the player first comes close
    if (this.hazardT < 0 && Math.hypot(player.x - 2.1, player.z + 64) < 13) this.hazardT = 0;
    if (this.hazardT >= 0 && this.hazardT < 4) {
      this.hazardT += dt;
      const on = this.hazardT < 3.2 && Math.floor(this.hazardT * 2.5) % 2 === 0;
      this.hazardMat.emissiveIntensity = on ? 4 : 0;
      if (Math.floor(this.hazardT * 2.5) !== Math.floor((this.hazardT - dt) * 2.5) && this.hazardT < 3.2) storyAudio.lever(on);
    }
    // embers and beacons
    this.embers.emissiveIntensity = 1.6 + Math.sin(time * 2.3) * 0.5 + Math.sin(time * 7.1) * 0.25;
    const blink = Math.sin(time * 2.2) > 0.2 ? 1 : 0.15;
    for (const b of this.beacons) (b.material as THREE.SpriteMaterial).opacity = blink;
    // the keycard glints when the flashlight beam sweeps over it
    if (this.cardGlint && this.cardObj) {
      const bs = this.host.beamState();
      let k = 0;
      if (bs.on && this.cardObj.visible) {
        this.cardObj.getWorldPosition(this.tmp);
        const to = this.tmp.sub(bs.pos);
        const d = to.length();
        const cos = to.normalize().dot(bs.dir);
        k = d < 12 ? THREE.MathUtils.smoothstep(cos, 0.9, 0.985) : 0;
      }
      const gm = this.cardGlint.material;
      gm.opacity += (k * (0.6 + 0.4 * Math.sin(time * 9) * Math.sin(time * 2.3)) - gm.opacity) * Math.min(1, dt * 10);
      gm.rotation = time * 0.6;
      this.cardGlint.scale.setScalar(0.1 + 0.14 * gm.opacity);
    }
    // gate leaf follows the crank; the reader blinks red after a swipe
    this.gateOpen += (this.crank - this.gateOpen) * Math.min(1, dt * 8);
    this.gate.position.x = this.gateOpen * this.gateSpan + Math.sin(time * 40) * 0.004 * (Math.abs(this.crank - this.gateOpen) > 0.002 ? 1 : 0);
    if (this.readerBlink > 0) {
      this.readerBlink -= dt;
      this.led.visible = Math.floor(this.readerBlink * 5) % 2 === 0 && this.readerBlink > 0.5;
    }
    // staff entrance: the door swings open, falls shut once the player is inside, then the facility takes over
    const dz = FIELD.door.z;
    if (player.z < dz - 0.9 && this.doorWant > 0) {
      this.doorWant = 0;
      storyAudio.lever(false);
    }
    this.doorOpen += Math.sign(this.doorWant - this.doorOpen) * Math.min(Math.abs(this.doorWant - this.doorOpen), dt / 0.6);
    this.doorPivot.rotation.y = this.doorOpen * this.doorOpen * (3 - 2 * this.doorOpen) * 1.65;
    const indoor = THREE.MathUtils.smoothstep(-player.z, -dz + 0.1, -dz + 1.0);
    this.hemi.intensity *= 1 - indoor * 0.9;
    this.fill.intensity = 0.22 * (1 - indoor);
    this.dusk.intensity = 0.12 * (1 - indoor);
    if (indoor > 0.5) storyAudio.setWind(0.3);
    if (!this.entered && player.z < dz - 0.6 && this.doorOpen <= 0) {
      this.entered = true;
      this.host.onEnterFacility();
    }
  }

  /** A spark burst + flash anywhere (falling pole, satellite impact). */
  sparkAt(x: number, y: number, z: number, level: number): void {
    const keep = FIELD.liveWire.clone();
    FIELD.liveWire.set(x, y, z);
    this.sparkLight.position.set(x, y + 0.4, z);
    this.spark(level);
    FIELD.liveWire.copy(keep);
  }

  private spark(level: number): void {
    storyAudio.sparks(level);
    this.sparkLife = 0.5;
    const pos = (this.sparks.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const n = pos.length / 3;
    for (let i = 0; i < n; i++) {
      pos[i * 3] = FIELD.liveWire.x;
      pos[i * 3 + 1] = Math.max(0.12, FIELD.liveWire.y);
      pos[i * 3 + 2] = FIELD.liveWire.z;
      const a = Math.random() * Math.PI * 2;
      const sp = 1 + Math.random() * 4;
      this.sparkVel[i * 3] = Math.cos(a) * sp;
      this.sparkVel[i * 3 + 1] = 1.5 + Math.random() * 4.5;
      this.sparkVel[i * 3 + 2] = Math.sin(a) * sp;
    }
    this.sparks.visible = true;
  }

  private updateSparks(dt: number): void {
    if (this.sparkLife <= 0) {
      this.sparkLight.intensity = 0;
      this.sparks.visible = false;
      return;
    }
    this.sparkLife -= dt;
    const k = Math.max(0, this.sparkLife / 0.5);
    this.sparkLight.intensity = 40 * k * k * (0.6 + Math.random() * 0.4);
    const attr = this.sparks.geometry.attributes.position as THREE.BufferAttribute;
    const pos = attr.array as Float32Array;
    for (let i = 0; i < pos.length; i += 3) {
      this.sparkVel[i + 1] -= 9.8 * dt;
      pos[i] += this.sparkVel[i] * dt;
      pos[i + 1] = Math.max(0.02, pos[i + 1] + this.sparkVel[i + 1] * dt);
      pos[i + 2] += this.sparkVel[i + 2] * dt;
    }
    attr.needsUpdate = true;
    (this.sparks.material as THREE.PointsMaterial).opacity = k;
  }
}
