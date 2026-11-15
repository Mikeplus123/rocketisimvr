/**
 * ZERO-G CABIN + SPACEWALK. After SEAT RELEASE the player floats: grip a handrail or a wall and
 * pull (the body moves opposite to the hand), keep the momentum on release, soft bounce at the walls.
 * The VR camera is never moved: the CABIN is shifted by -body.pos round the player.
 * Loose things are Rapier bodies with gravity 0. Airlock: suit -> DEPRESS -> HATCH. Outside:
 * exterior rails, Verlet tether, gas puffs, two tasks (tighten a bolt, photograph Earth).
 */
import * as THREE from 'three';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { NEAR_GRAB } from '../interact/aim';
import { ControlSet, Lever } from '../interact/controls';
import { ThrowTracker, driveAngular, driveLinear } from '../interact/motion';
import { FIXED_DT, PhysWorld, type Body } from '../phys/physics';
import type { Hand } from '../xr/hands';
import { Batch, C, frameOf, type CockpitModel } from '../flight2/cockpitModel';
import { AFT, CABIN_BOX, CABIN_LAYOUT, HATCH, TETHER_ANCHOR, cabinClamp, cabinItem, railDistance, railEnds } from './cabinLayout';
import { FloatBody, GasPack, Tether, TwistCounter, aimsAtEarth, tetherPull, type V3 } from './floatBody';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _col = new THREE.Color();
const T = (x: number, y: number, z: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, y, z);
const RX = (a: number): THREE.Matrix4 => new THREE.Matrix4().makeRotationX(a);
const arr = (v: THREE.Vector3): V3 => [v.x, v.y, v.z];

interface Prop {
  id: 'food' | 'water' | 'ball' | 'plant' | 'camera';
  mesh: THREE.Object3D;
  body: Body;
  r: number;
}

interface Carry {
  prop: Prop;
  track: ThrowTracker;
}

export interface ZeroGContext {
  /** Capsule frame (the cabin's parent). */
  root: THREE.Object3D;
  camera: THREE.PerspectiveCamera;
  vr: boolean;
  alt: number;
  earthRadius: number;
}

export class ZeroG {
  /** Everything added to the capsule for zero-g (child of the cabin group: cabin frame). */
  readonly group = new THREE.Group();
  readonly body = new FloatBody();
  readonly gas = new GasPack();
  readonly bolt = new TwistCounter(3);
  active = false;
  suited = false;
  hatchOpen = false;
  outside = false;
  photo = false;
  /** Events for the flight state machine (read and cleared by the cockpit). */
  events: Array<'hatchOpen' | 'hatchClosed' | 'backInSeat'> = [];
  /** One-line hint for the hands / the desktop prompt. */
  hint = '';
  yaw = 0;
  pitch = 0;

  private controls = new ControlSet();
  private depress: Lever;
  private handle: Lever;
  private depressT = 0;
  private door = new THREE.Group();
  private doorK = 0;
  private suit: THREE.Object3D;
  private lamp: THREE.Mesh;
  private boltMesh: THREE.Object3D;
  private rails: Array<{ a: V3; b: V3; outside: boolean }> = [];
  private phys = new PhysWorld(0);
  private props: Prop[] = [];
  private carry = new Map<Hand, Carry>();
  private grip: Hand | null = null;
  private gripTrack = new ThrowTracker();
  private boltHand: Hand | null = null;
  private prevQ = new Map<Hand, THREE.Quaternion>();
  private tether = new Tether(TETHER_ANCHOR);
  private rope: THREE.Line;
  private dust: THREE.Points;
  private ring: THREE.InstancedMesh;
  private clamp = cabinClamp(() => this.hatchOpen && this.doorK > 0.9);
  private leftSeat = false;
  private seatT = 0;
  private wasOutside = false;
  private time = 0;
  private flash = 0;

  constructor(private model: CockpitModel, scene: THREE.Scene) {
    const P = model.palette;
    const b = new Batch();
    // ---- handrails: bar on two standoffs
    for (const it of CABIN_LAYOUT) {
      if (it.kind !== 'rail') continue;
      const f = frameOf(it);
      const len = it.size[2];
      b.add(P.metal, new THREE.CapsuleGeometry(0.014, len, 4, 10), f.clone().multiply(RX(Math.PI / 2)), C.yellow);
      const out = it.pos[2] > AFT;
      // standoffs point at the surface the rail sits on
      const toWall = out ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(it.pos[0], it.pos[1] + 0.15, 0).normalize();
      if (!out && it.id === 'rail_aft') toWall.set(0, 0, 1);
      for (const s of [-1, 1]) {
        const p = new THREE.Vector3(0, 0, (s * len) / 2).applyMatrix4(f).addScaledVector(toWall, 0.04);
        const m = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), toWall), new THREE.Vector3(1, 1, 1));
        b.add(P.metal, new THREE.CylinderGeometry(0.008, 0.008, 0.08, 8), m, C.steel);
      }
      const [a, e] = railEnds(it);
      this.rails.push({ a, b: e, outside: out });
    }
    // ---- work panel outside
    const panel = cabinItem('panel');
    b.add(P.console, new THREE.CylinderGeometry(0.22, 0.22, 0.03, 6), frameOf(panel).multiply(RX(Math.PI / 2)), C.dark);
    // ---- depress lever housing + hatch handle housing
    const dep = cabinItem('depress');
    b.add(P.console, new THREE.CylinderGeometry(0.05, 0.05, 0.02, 20), frameOf(dep).multiply(T(0, 0, -0.01)).multiply(RX(Math.PI / 2)), C.dark);
    b.build(this.group);

    // ---- hatch door: round, swings outward on a hinge at its right edge
    this.door.position.set(HATCH.x + HATCH.r, HATCH.y, AFT + 0.03);
    const doorMesh = Batch.single(P.panel, [
      [new THREE.CylinderGeometry(HATCH.r - 0.005, HATCH.r - 0.005, 0.05, 32), T(-HATCH.r, 0, 0).multiply(RX(Math.PI / 2)), C.white],
      [new THREE.TorusGeometry(HATCH.r - 0.05, 0.012, 8, 32), T(-HATCH.r, 0, -0.03), C.steel],
      [new THREE.TorusGeometry(0.1, 0.012, 8, 24), T(-HATCH.r, 0, -0.06), C.yellow],
    ]);
    this.door.add(doorMesh);
    this.group.add(this.door);

    // ---- controls (shared Interactable module)
    this.depress = this.controls.add(new Lever('depress', 'DEPRESS', { mode: 'slide', a: 0.05, b: -0.05 }));
    frameOf(dep).decompose(this.depress.root.position, this.depress.root.quaternion, this.depress.root.scale);
    const dh = new THREE.Group();
    dh.add(Batch.single(P.rubber, [
      [new THREE.CylinderGeometry(0.006, 0.006, 0.05, 8), T(0, 0, 0.025).multiply(RX(Math.PI / 2)), C.steel],
      [new THREE.SphereGeometry(0.022, 14, 10), T(0, 0, 0.055), C.red],
    ]));
    this.depress.root.add(dh);
    this.depress.moving = dh;
    this.depress.handle.z = 0.055;
    this.depress.refresh();
    this.handle = this.controls.add(new Lever('hatch', 'HATCH', { mode: 'arc', a: Math.PI / 2 - 0.9, b: Math.PI / 2 + 0.9, length: 0.1 }));
    const hi = cabinItem('hatch');
    this.handle.root.position.set(hi.pos[0], hi.pos[1], AFT - 0.02);
    this.handle.root.rotation.set(0, Math.PI, Math.PI / 2);
    const hh = new THREE.Group();
    hh.add(Batch.single(P.rubber, [[new THREE.CapsuleGeometry(0.012, 0.2, 4, 10), T(0, 0.02, 0.01), C.rubber]]));
    this.handle.root.add(hh);
    this.handle.moving = hh;
    this.handle.refresh();
    this.group.add(this.depress.root, this.handle.root);
    this.lamp = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3020, toneMapped: false }));
    this.lamp.position.set(dep.pos[0], dep.pos[1] + 0.11, AFT - 0.03);
    this.group.add(this.lamp);

    // ---- suit on the wall (helmet + pack)
    const su = cabinItem('suit');
    this.suit = Batch.single(P.panel, [
      [new THREE.SphereGeometry(0.13, 20, 14), T(0, 0.12, 0), C.white],
      [new THREE.SphereGeometry(0.105, 16, 10, 0, Math.PI), T(0, 0.12, 0.045), C.yellow],
      [new THREE.CapsuleGeometry(0.11, 0.18, 4, 12), T(0, -0.12, -0.02), C.white],
    ]);
    frameOf(su).decompose(this.suit.position, this.suit.quaternion, this.suit.scale);
    this.group.add(this.suit);

    // ---- bolt
    const bo = cabinItem('bolt');
    this.boltMesh = Batch.single(P.metal, [
      [new THREE.CylinderGeometry(0.022, 0.022, 0.03, 6), RX(Math.PI / 2), C.steel],
      [new THREE.CylinderGeometry(0.03, 0.03, 0.006, 16), T(0, 0, -0.016).multiply(RX(Math.PI / 2)), C.yellow],
    ]);
    this.boltMesh.position.set(bo.pos[0], bo.pos[1], bo.pos[2]);
    this.group.add(this.boltMesh);

    // ---- loose things (gravity 0)
    const q0 = new THREE.Quaternion();
    const mk = (id: Prop['id'], mesh: THREE.Object3D, p: [number, number, number], r: number, box?: [number, number, number]): void => {
      const pos = new THREE.Vector3(...p);
      const o = { density: 300, restitution: 0.6, friction: 0.3, linDamp: 0.02, angDamp: 0.02 };
      const body = box ? this.phys.dynamicBox(pos, q0, box[0], box[1], box[2], o) : this.phys.dynamicBall(pos, q0, r, o);
      // slow tumble
      body.setAngvel({ x: (Math.random() - 0.5) * 0.6, y: (Math.random() - 0.5) * 0.6, z: (Math.random() - 0.5) * 0.6 }, true);
      this.group.add(mesh);
      this.props.push({ id, mesh, body, r });
    };
    mk('food', Batch.single(P.metal, [[new THREE.CapsuleGeometry(0.03, 0.08, 3, 10), new THREE.Matrix4().makeScale(1.4, 1, 0.35), C.steel]]), [0.35, 0.2, 0.3], 0.07, [0.045, 0.07, 0.015]);
    mk('water', Batch.single(P.glow, [[new THREE.SphereGeometry(0.045, 18, 12), null, 0x3aa0ff]]), [-0.3, 0.1, 0.45], 0.045);
    mk('ball', Batch.single(P.rubber, [[new THREE.SphereGeometry(0.05, 18, 12), null, C.red]]), [0.4, -0.2, 0.5], 0.05);
    mk('plant', Batch.single(P.panel, [
      [new THREE.CylinderGeometry(0.035, 0.028, 0.05, 12), null, C.white],
      [new THREE.ConeGeometry(0.03, 0.09, 6), T(0.015, 0.07, 0), 0x3f9a3a],
      [new THREE.ConeGeometry(0.025, 0.07, 6), T(-0.02, 0.06, 0.01), 0x56b84c],
    ]), [-0.45, -0.1, 0.2], 0.06, [0.04, 0.06, 0.04]);
    mk('camera', Batch.single(P.rubber, [
      [new THREE.CapsuleGeometry(0.03, 0.06, 3, 8), new THREE.Matrix4().makeRotationZ(Math.PI / 2), C.darker],
      [new THREE.CylinderGeometry(0.025, 0.028, 0.05, 14), T(0, 0, -0.045).multiply(RX(Math.PI / 2)), C.steel],
    ]), [0.2, 0.3, 0.6], 0.06, [0.06, 0.035, 0.05]);
    // cabin walls for the loose things
    const B = CABIN_BOX;
    const m = 0.22;
    const cx = (B.min[0] + B.max[0]) / 2;
    const cy = (B.min[1] + B.max[1]) / 2;
    const cz = (B.min[2] + B.max[2]) / 2;
    const hx = (B.max[0] - B.min[0]) / 2 + m;
    const hy = (B.max[1] - B.min[1]) / 2 + m;
    const hz = (B.max[2] - B.min[2]) / 2 + m * 0.6;
    this.phys.fixedBox(cx - hx - 0.1, cy, cz, 0.1, hy, hz);
    this.phys.fixedBox(cx + hx + 0.1, cy, cz, 0.1, hy, hz);
    this.phys.fixedBox(cx, cy - hy - 0.1, cz, hx, 0.1, hz);
    this.phys.fixedBox(cx, cy + hy + 0.1, cz, hx, 0.1, hz);
    this.phys.fixedBox(cx, cy, cz - hz - 0.1, hx, hy, 0.1);
    this.phys.fixedBox(cx, cy, cz + hz + 0.1, hx, hy, 0.1);

    // ---- tether, dust, gas ring
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array((this.tether.n + 1) * 3), 3));
    this.rope = new THREE.Line(rg, new THREE.LineBasicMaterial({ color: 0xf2f2f2 }));
    this.rope.frustumCulled = false;
    this.rope.visible = false;
    const dp = new Float32Array(160 * 3);
    for (let i = 0; i < 160; i++) dp.set([(Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 1.8, Math.random() * 2.4 - 0.5], i * 3);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0xfff4dc, size: 0.004, transparent: true, opacity: 0.55, depthWrite: false }));
    this.dust.frustumCulled = false;
    this.group.add(this.rope, this.dust);
    this.ring = new THREE.InstancedMesh(new THREE.SphereGeometry(0.004, 6, 4), new THREE.MeshBasicMaterial({ toneMapped: false }), 12);
    for (let i = 0; i < 12; i++) this.ring.setMatrixAt(i, T(Math.cos((i / 12) * Math.PI * 2) * 0.045, Math.sin((i / 12) * Math.PI * 2) * 0.045, 0.06));
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    scene.add(this.ring);
    this.group.visible = true;
    model.group.add(this.group);
  }

  /** SEAT RELEASE: unstrap with a gentle push out of the seat. */
  enter(): void {
    this.active = true;
    this.body.pos = [0, 0, 0];
    this.body.vel = [0, 0.05, 0.04];
    this.leftSeat = false;
    this.seatT = 0;
    this.yaw = this.pitch = 0;
    this.hint = 'Grip a handrail or a wall and pull yourself along';
  }

  /** Fresh flight: everything back. */
  reset(): void {
    this.active = this.suited = this.hatchOpen = this.outside = this.photo = this.wasOutside = false;
    this.events = [];
    this.body.pos = [0, 0, 0];
    this.body.vel = [0, 0, 0];
    this.gas.gas = 1;
    this.bolt.turns = 0;
    this.depressT = this.doorK = 0;
    this.door.rotation.y = 0;
    this.suit.visible = true;
    this.depress.setValue(0, undefined, true);
    this.handle.setValue(0, undefined, true);
    this.rope.visible = this.ring.visible = false;
    this.grip = this.boltHand = null;
    this.carry.clear();
  }

  private cabinPos(h: Hand, out: THREE.Vector3): THREE.Vector3 {
    return this.model.group.worldToLocal(out.copy(h.pos));
  }

  /** Something to hold on to near this point (cabin frame)? */
  private holdable(p: V3): boolean {
    for (const r of this.rails) if (r.outside === this.outside && railDistance(p, r.a, r.b) < 0.14) return true;
    if (this.outside) return p[2] < AFT + 0.25 && Math.hypot(p[0], p[1] + 0.15) < 1.35; // the aft deck
    const B = CABIN_BOX;
    const wall = 0.36; // arm's reach from where the head may be
    return p[0] < B.min[0] - wall + 0.14 || p[0] > B.max[0] + wall - 0.14 || p[1] < B.min[1] - wall + 0.14 || p[1] > B.max[1] + wall - 0.14 || p[2] > B.max[2] + 0.08 || p[2] < B.min[2] - 0.1;
  }

  update(dt: number, hands: Hand[], input: Input, look: { x: number; y: number }, live: boolean, ctx: ZeroGContext): void {
    if (!this.active) return;
    this.time += dt;
    const body = this.body;
    for (const h of hands) {
      h.label = '';
      h.laser = 0;
    }
    // ---- levers (depress, hatch)
    this.depress.enabled = this.suited && !this.hatchOpen;
    this.handle.enabled = this.depressT >= 3 && !this.hatchOpen;
    this.controls.update(dt, hands, live);

    if (live) {
      for (const h of hands) {
        if (!h.connected) continue;
        if (h.xr) this.vrHand(h, dt, ctx);
        else this.deskHand(h, dt, input, look, ctx);
        const pq = this.prevQ.get(h) ?? new THREE.Quaternion();
        this.prevQ.set(h, pq.copy(h.quat));
      }
    }
    // ---- airlock
    if (this.depress.value > 0.9 && this.suited && this.depressT < 3) {
      if (this.depressT === 0) audio.event('airlock', { duration: 3 });
      this.depressT = Math.min(3, this.depressT + dt);
    }
    (this.lamp.material as THREE.MeshBasicMaterial).color.set(this.depressT >= 3 ? 0x35ff7a : this.depressT > 0 ? 0xffb020 : 0xff3020);
    if (this.handle.value > 0.9 && !this.hatchOpen && this.depressT >= 3) {
      this.hatchOpen = true;
      audio.event('hatch');
    }
    const want = this.hatchOpen ? 1 : 0;
    this.doorK += THREE.MathUtils.clamp(want - this.doorK, -dt, dt);
    this.door.rotation.y = this.doorK * 1.9; // swings outward
    this.handle.root.visible = this.doorK < 0.05;

    // ---- body
    body.step(dt, this.clamp);
    const out = body.pos[2] > AFT + 0.3;
    if (out !== this.outside) {
      this.outside = out;
      if (out) {
        this.wasOutside = true;
        this.events.push('hatchOpen');
        audio.event('eva_start');
      }
    }
    if (this.wasOutside && this.hatchOpen && body.pos[2] < CABIN_BOX.max[2] - 0.25) {
      // back inside: the hatch shuts and the cabin fills with air again
      this.hatchOpen = false;
      this.wasOutside = false;
      this.depressT = 0;
      this.depress.setValue(0, undefined, true);
      this.handle.setValue(0, undefined, true);
      this.events.push('hatchClosed');
      audio.event('hatch');
      audio.event('eva_end');
    }
    // tether
    this.rope.visible = this.outside || (this.hatchOpen && body.pos[2] > CABIN_BOX.max[2]);
    if (this.rope.visible) {
      const waist: V3 = [body.pos[0], body.pos[1] - 0.35, body.pos[2]];
      const r = this.tether.step(TETHER_ANCHOR, waist);
      if (r.taut) tetherPull(body, TETHER_ANCHOR, r.pull);
      const a = this.rope.geometry.getAttribute('position') as THREE.BufferAttribute;
      (a.array as Float32Array).set(this.tether.pts);
      a.needsUpdate = true;
    }
    // back to the seat: float to it and stay a moment
    const d = Math.hypot(body.pos[0], body.pos[1], body.pos[2]);
    if (d > 0.45) this.leftSeat = true;
    this.seatT = this.leftSeat && !this.outside && d < 0.22 && Math.hypot(...body.vel) < 0.25 ? this.seatT + dt : 0;
    if (this.seatT > 1) {
      this.active = false;
      body.pos = [0, 0, 0];
      body.vel = [0, 0, 0];
      this.events.push('backInSeat');
    }

    this.props3d(dt);
    // ---- hints
    this.hint = this.outside
      ? !this.bolt.done ? `Tighten the bolt on PANEL 7: grab it and twist (${this.bolt.turns}/3)` : !this.photo ? 'Take the camera, aim at Earth, press the trigger' : 'Tasks done. Go back in through the hatch'
      : this.wasOutside || !this.leftSeat ? 'Grip a handrail or a wall and pull yourself along'
      : !this.suited ? 'Spacewalk: grab the SUIT by the hatch (or float back to your seat)'
      : this.depressT < 3 ? 'Pull the red DEPRESS lever and wait for the green lamp'
      : !this.hatchOpen ? 'Turn the HATCH handle' : 'Float out through the hatch';
    if (this.bolt.done && this.photo && !this.outside && !this.hatchOpen) this.hint = 'Float back to your seat to strap in';
    for (const h of hands) if (!h.label) h.label = h.xr && h.id === 'right' ? '' : this.hint;
    // gas ring on the left wrist (VR) while outside
    const left = hands.find((h) => h.xr && h.id === 'left' && h.connected);
    this.ring.visible = !!left && this.outside;
    if (left && this.outside) {
      this.ring.position.copy(left.pos);
      this.ring.quaternion.copy(left.quat);
      for (let i = 0; i < 12; i++) this.ring.setColorAt(i, _col.set(i / 12 < this.gas.gas ? 0x5dff9b : 0x30363c));
      this.ring.instanceColor!.needsUpdate = true;
    } else if (this.outside) this.hint += `   GAS ${Math.round(this.gas.gas * 100)} %`;
    if (this.flash > 0) this.flash -= dt;
    void ctx;
  }

  // ------------------------------------------------------------------ VR hand
  private vrHand(h: Hand, dt: number, ctx: ZeroGContext): void {
    const local = this.cabinPos(h, _v);
    const inBody = arr(ctx.root.worldToLocal(_w.copy(h.pos)));
    const carry = this.carry.get(h);
    if (this.grip === h) {
      this.body.pull(inBody);
      this.gripTrack.push(inBody, [0, 0, 0, 1], dt);
      if (h.grabUp) {
        this.body.release(this.gripTrack.velocity(1).lin);
        this.grip = null;
        h.holding = false;
      }
      return;
    }
    if (this.boltHand === h) {
      this.twistBolt(h, ctx);
      if (h.grabUp) {
        this.boltHand = null;
        this.bolt.reset();
        h.holding = false;
      }
      return;
    }
    if (carry) {
      this.drive(carry, local, h, dt);
      if (carry.prop.id === 'camera' && h.pressDown) this.shoot(h, ctx);
      if (h.grabUp) this.drop(h, carry);
      return;
    }
    if (h.holding) return; // on a lever
    if (h.grabDown) {
      // suit
      if (!this.suited && this.suit.position.distanceTo(local) < 0.3) return this.wear(h);
      // bolt
      if (this.outside && !this.bolt.done && this.boltMesh.position.distanceTo(local) < 0.1) {
        this.boltHand = h;
        h.holding = true;
        h.tick();
        return;
      }
      // nearest loose thing within the 10 cm near-grab sphere
      let best: Prop | null = null;
      let bd = NEAR_GRAB;
      for (const p of this.props) {
        const d = p.mesh.position.distanceTo(local) - p.r;
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      if (best) return this.take(h, best);
      // rail / wall
      if (this.holdable(arr(local))) {
        this.grip = h;
        this.gripTrack.reset();
        this.body.grab(inBody);
        h.holding = true;
        h.pulse(0.4, 30);
        return;
      }
    }
    // gas puff: trigger with an empty hand outside pushes the other way
    if (this.outside && h.pressDown) {
      _w.copy(h.dir).transformDirection(_m4.copy(ctx.root.matrixWorld).invert());
      if (this.gas.puff(this.body, arr(_w))) {
        audio.play('gas_puff');
        h.pulse(0.5, 40);
      }
    }
  }

  // ------------------------------------------------------------------ desktop hand
  private deskHand(h: Hand, dt: number, input: Input, look: { x: number; y: number }, ctx: ZeroGContext): void {
    if (!h.captureLook) {
      this.yaw -= look.x * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * 0.0022, -1.45, 1.45);
    }
    // WASD + Space / Ctrl: float (a gentle push in the view frame)
    const f = (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0);
    const s = (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    const u = (input.isDown('stage') ? 1 : 0) - (input.isDown('throttleDown') ? 1 : 0);
    if (f || s || u) {
      _q.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
      _w.set(s, u, -f).normalize().applyQuaternion(_q).multiplyScalar(0.7 * dt);
      if (!this.outside || this.gas.gas > 0) {
        this.body.push(arr(_w));
        if (this.outside) this.gas.gas = Math.max(0, this.gas.gas - dt * 0.012);
      }
      const sp = Math.hypot(...this.body.vel);
      if (sp > 1.2) this.body.vel = this.body.vel.map((x) => (x * 1.2) / sp) as V3;
    }
    const local = this.cabinPos(h, _v);
    const carry = this.carry.get(h);
    if (carry) {
      this.drive(carry, local, h, dt);
      if (carry.prop.id === 'camera' && h.throwDown) this.shoot(h, ctx);
      else if (h.throwDown || h.grabUp) this.drop(h, carry, h.throwDown);
      return;
    }
    if (this.boltHand === h) {
      if (this.bolt.add(Math.abs(h.twist))) this.boltClick(h);
      if (h.grabUp) {
        this.boltHand = null;
        h.holding = false;
      }
      h.label = `Bolt: wheel / Q / E to twist (${this.bolt.turns}/3)`;
      return;
    }
    if (h.holding) return;
    // what the centre dot is on (within reach)
    const o = this.model.group.worldToLocal(_w.copy(h.origin));
    const dir = _q2.copy(this.model.group.getWorldQuaternion(_q)).invert();
    const d3 = new THREE.Vector3().copy(h.dir).applyQuaternion(dir);
    const hit = (p: THREE.Vector3, r: number): boolean => {
      const t = _v.copy(p).sub(o).dot(d3);
      return t > 0 && t < 1.3 && _v.copy(p).sub(o).addScaledVector(d3, -t).length() < r;
    };
    if (!this.suited && hit(this.suit.position, 0.2)) {
      h.label = 'SUIT - click: put it on';
      if (h.pressDown) this.wear(h);
      return;
    }
    if (this.outside && !this.bolt.done && hit(this.boltMesh.position, 0.06)) {
      h.label = 'Bolt - hold click, then wheel / Q / E';
      if (h.grabDown) {
        this.boltHand = h;
        h.holding = true;
      }
      return;
    }
    for (const p of this.props) {
      if (!hit(p.mesh.position, p.r + 0.03)) continue;
      h.label = `${p.id} - hold click: take`;
      if (h.grabDown) this.take(h, p);
      return;
    }
  }

  // ------------------------------------------------------------------ actions
  private wear(h: Hand): void {
    this.suited = true;
    this.suit.visible = false;
    audio.play('part_grab');
    h.thump();
  }

  private take(h: Hand, p: Prop): void {
    for (const [other, c] of this.carry) if (c.prop === p) this.drop(other, c);
    this.carry.set(h, { prop: p, track: new ThrowTracker() });
    h.holding = true;
    audio.play('part_grab');
    h.tick();
  }

  /** Held things follow the hand by velocity (they still collide). */
  private drive(c: Carry, local: THREE.Vector3, h: Hand, dt: number): void {
    const b = c.prop.body;
    const t = b.translation();
    const r = b.rotation();
    this.model.group.getWorldQuaternion(_q).invert().multiply(h.quat);
    const lv = driveLinear([t.x, t.y, t.z], [local.x, local.y, local.z], FIXED_DT, 0.45, 6);
    const av = driveAngular([r.x, r.y, r.z, r.w], [_q.x, _q.y, _q.z, _q.w], FIXED_DT, 0.45);
    b.setLinvel({ x: lv[0], y: lv[1], z: lv[2] }, true);
    b.setAngvel({ x: av[0], y: av[1], z: av[2] }, true);
    c.track.push([local.x, local.y, local.z], [_q.x, _q.y, _q.z, _q.w], dt);
    h.label = c.prop.id === 'camera' ? (h.xr ? 'Camera - trigger: photo' : 'Camera - right click: photo') : c.prop.id;
  }

  private drop(h: Hand, c: Carry, thrown = false): void {
    this.carry.delete(h);
    h.holding = false;
    const v = c.track.velocity();
    if (thrown) {
      const d = _w.copy(h.dir).applyQuaternion(this.model.group.getWorldQuaternion(_q).invert());
      v.lin = [d.x * 2.5, d.y * 2.5, d.z * 2.5];
    }
    c.prop.body.setLinvel({ x: v.lin[0], y: v.lin[1], z: v.lin[2] }, true);
    c.prop.body.setAngvel({ x: v.ang[0], y: v.ang[1], z: v.ang[2] }, true);
    if (Math.hypot(...v.lin) > 1.2) audio.play('throw_whoosh');
  }

  private twistBolt(h: Hand, ctx: ZeroGContext): void {
    const pq = this.prevQ.get(h);
    if (!pq) return;
    // wrist roll about the bolt's axis (cabin +Z); clockwise for someone facing the deck = negative about +Z
    _q.copy(pq).invert().premultiply(h.quat);
    _w.set(0, 0, 1).transformDirection(ctx.root.matrixWorld);
    const ang = 2 * Math.atan2(_q.x * _w.x + _q.y * _w.y + _q.z * _w.z, _q.w);
    if (this.bolt.add(-ang)) this.boltClick(h);
    h.label = `Bolt ${this.bolt.turns}/3 - twist your wrist clockwise`;
  }

  private boltClick(h: Hand): void {
    audio.play('ui_tick');
    h.thump();
    this.boltMesh.rotation.z -= Math.PI / 3;
    this.boltMesh.position.z -= 0.004;
    if (this.bolt.done) audio.play('snap_click');
  }

  private shoot(h: Hand, ctx: ZeroGContext): void {
    audio.play('button_press');
    h.pulse(0.6, 40);
    this.flash = 0.25;
    // the flight scene's frame has +Y = up, away from Earth
    if (this.outside && aimsAtEarth(-h.dir.y, ctx.alt, ctx.earthRadius)) {
      if (!this.photo) audio.play('snap_click');
      this.photo = true;
    }
  }

  /** Rapier step + sync, water wobble, gentle vent drift. */
  private props3d(dt: number): void {
    for (const p of this.props) {
      if ([...this.carry.values()].some((c) => c.prop === p)) continue;
      const v = p.body.linvel();
      // air from the vent keeps things slowly on the move (inside only)
      if (Math.hypot(v.x, v.y, v.z) < 0.03) p.body.applyImpulse({ x: 0.00002, y: 0.00001, z: -0.00003 }, true);
    }
    if (this.phys.step(dt) === 0) return;
    for (const p of this.props) {
      PhysWorld.sync(p.body, p.mesh);
      if (p.id === 'water') {
        const w = 0.08 * Math.sin(this.time * 5.3);
        p.mesh.scale.set(1 + w, 1 - w, 1 + 0.5 * w);
      }
    }
  }
}

const _m4 = new THREE.Matrix4();
