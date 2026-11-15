/**
 * Everything that is drawn during a flight: Earth and sky, the launch site,
 * the rocket built from the flight vehicle, separated stages, plumes, smoke
 * and lights. Reads the simulation, never changes it.
 */
import * as THREE from 'three';
import { moonPosition } from '../sim/flight/flightSim';
import { CONFIG } from '../config';
import { RocketView } from '../building/rocketView';
import { createPartView, type PartView } from '../parts/partFactory';
import type { FuelType } from '../parts/types';
import type { Debris, FlightSim } from '../sim/flight/flightSim';
import { SEA_LEVEL_DENSITY } from '../sim/flight/atmosphere';
import { buildAuroraSky } from './aurora';
import { EarthSky } from './earth';
import { GROUND_DROP, LocalFrame } from './frame';
import { buildPadSite, type PadSite } from './padSite';
import { ParticleSystem } from './particles';
import { Plume, VaporCone } from './plume';

/** Nozzle exit radius per engine (m), matching the part meshes. */
const NOZZLE: Record<string, number> = {
  'engine-spark': 0.43, 'engine-hammer': 0.86, 'engine-frost': 1.14, 'engine-thumper': 0.5, 'engine-whisper': 0.3,
};

interface PartEntry {
  view: PartView;
  plume: Plume | null;
  attached: boolean;
}

interface Fragment {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class FlightScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.2, 5e7);
  readonly frame = new LocalFrame();
  readonly earth: EarthSky;
  site: PadSite | null = null;
  /** Rocket: `root` sits at the centre of mass and carries the tilt; `body` holds the parts. */
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private parts = new Map<string, PartEntry>();
  private debris = new Map<number, THREE.Group>();
  private fragments: Fragment[] = [];
  private cone = new VaporCone();
  /** Smoke that stays in the air (pad frame). */
  private air = new ParticleSystem(2200);
  /** Puffs that travel with the rocket (local frame). */
  private local = new ParticleSystem(260);
  /** Glowing bits: sparks, fireballs, re-entry glow (local frame, additive). */
  private fire = new ParticleSystem(320, true);
  private sun = new THREE.DirectionalLight(0xfff4e2, 3.0);
  private hemi = new THREE.HemisphereLight(0xbfd9ff, 0x8a8370, 1.4);
  private padGlow = new THREE.PointLight(0xffb060, 0, 320, 1.6);
  private emitAcc = new Map<string, number>();
  /** Story night: aurora overhead, floodlit pad, fires on the dark land (0..1). */
  night = 0;
  private aurora = buildAuroraSky(1);
  /** Sound-suppression water is spraying on the mount. */
  delugeOn = false;
  private delugeAcc = 0;
  private glowRGB = new THREE.Color();
  private groundAcc = 0;
  private ventAcc = 0;
  private glowAcc = 0;
  private shadows = true;
  private frameNo = 0;
  rocketLength = 10;
  rocketRadius = 1;
  /** Layout height of the control part (onboard camera mount). */
  mountY = 0;
  mountR = 1;
  exploded = false;
  /** Rocket parts are hidden (after a crash / breakup). */
  private gone = false;

  constructor(renderer: THREE.WebGLRenderer, environment: THREE.Texture) {
    this.scene.name = 'flight';
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.5;
    this.scene.background = new THREE.Color(0x000000);
    this.earth = new EarthSky(renderer);
    this.scene.add(this.earth.mesh);
    this.scene.add(this.camera);
    this.camera.rotation.order = 'YXZ';

    this.root.name = 'flight-rocket';
    this.root.add(this.body);
    this.body.add(this.cone.mesh);
    this.scene.add(this.root);

    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -70;
    sc.right = 70;
    sc.top = 90;
    sc.bottom = -70;
    sc.near = 20;
    sc.far = 700;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.08;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.padGlow);
    this.scene.add(this.local.mesh, this.fire.mesh);
    // the aurora is added on top of the Earth shader's night sky, before everything else is drawn
    const am = this.aurora.material;
    am.blending = THREE.AdditiveBlending;
    am.depthTest = false;
    (am.uniforms.uHorizon.value as THREE.Color).setRGB(0, 0, 0);
    (am.uniforms.uZenith.value as THREE.Color).setRGB(0, 0, 0);
    this.aurora.mesh.renderOrder = -90;
    this.aurora.mesh.visible = false;
    this.scene.add(this.aurora.mesh);
  }

  setNight(k: number): void {
    this.night = k;
    this.site?.setNight(k);
  }

  setShadows(on: boolean, mapSize = 2048): void {
    this.shadows = on;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  // ---------------------------------------------------------------- build
  /** Builds the rocket and the launch site for a new flight. */
  begin(sim: FlightSim): void {
    this.clear();
    const v = sim.vehicle;
    this.rocketLength = v.length;
    this.rocketRadius = v.maxR;
    for (const p of v.list) {
      const view = createPartView(p.uid, p.def.id);
      view.pick.visible = false;
      RocketView.applyPlacement(view.group, v.layout[p.uid]);
      if (view.shroud) view.shroud.visible = v.blocked(p.uid);
      this.body.add(view.group);
      let plume: Plume | null = null;
      if (p.def.engine) {
        plume = new Plume(p.def.engine.fuelType, NOZZLE[p.def.id] ?? p.def.radius * 0.6, this.parts.size * 1.37);
        plume.mesh.position.y = -p.def.height / 2 + 0.03;
        view.group.add(plume.mesh);
      }
      this.parts.set(p.uid, { view, plume, attached: true });
    }
    const control = v.structure.control ? v.parts[v.structure.control] : v.list[0];
    this.mountY = control ? control.y : 0;
    this.mountR = control ? control.def.radius : 1;
    const cap = v.list.find((p) => (p.def.crew?.seats ?? 0) > 0);
    this.site = buildPadSite(v.length, v.maxR, cap ? { y: cap.y - v.minY - 0.95, r: cap.def.radius * 0.86 } : undefined);
    this.scene.add(this.site.group);
    this.site.group.add(this.air.mesh);
    this.site.setNight(this.night);
    this.delugeOn = false;
    this.exploded = false;
    this.gone = false;
    this.root.visible = true;
    this.placeCone(sim);
  }

  private placeCone(sim: FlightSim): void {
    const v = sim.vehicle;
    const r = Math.sqrt(v.refArea / Math.PI) || 1;
    const len = Math.max(4, r * 5);
    this.cone.place(r * 1.25, v.maxY - Math.min(v.length * 0.22, len * 0.7) - len / 2, len);
  }

  private clear(): void {
    for (const e of this.parts.values()) {
      e.plume?.dispose();
      e.view.group.removeFromParent();
    }
    this.parts.clear();
    for (const g of this.debris.values()) g.removeFromParent();
    this.debris.clear();
    for (const f of this.fragments) f.obj.removeFromParent();
    this.fragments = [];
    this.emitAcc.clear();
    this.air.clear();
    this.local.clear();
    this.fire.clear();
    if (this.site) {
      this.air.mesh.removeFromParent();
      this.site.group.removeFromParent();
      this.site.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m !== this.air.mesh) m.geometry.dispose();
      });
      this.site = null;
    }
  }

  // ------------------------------------------------------------- per frame
  /**
   * @param visualTime render clock (s), for flicker
   * @param simDt simulated seconds since the last frame (0 while paused)
   */
  update(sim: FlightSim, dt: number, simDt: number, visualTime: number): void {
    const frame = this.frame;
    frame.update(sim);
    const site = this.site!;
    site.group.position.copy(frame.padPos);
    site.group.rotation.z = -frame.padAngle;
    site.group.updateMatrixWorld(true);
    // far above, the launch site is a speck: stop drawing it
    site.group.visible = frame.padPos.lengthSq() < 4e11;

    // ---- rocket attitude: the body hangs under the centre of mass
    this.root.rotation.z = frame.tilt(sim.ang);
    this.body.position.y = -sim.vehicle.comY;
    this.root.updateMatrixWorld(true);

    this.syncDebris(sim);
    const rho = sim.airDensity / SEA_LEVEL_DENSITY;
    const day = 0.25 + 0.75 * THREE.MathUtils.smoothstep(frame.sun.y, -0.1, 0.25);
    this.air.light = Math.max(day, 0.22 + 0.1 * this.night);
    this.local.light = 0.3 + 0.7 * frame.sunlight;

    // ---- plumes + exhaust smoke
    let thrustLight = 0;
    this.glowRGB.setRGB(0, 0, 0);
    for (const p of sim.vehicle.list) {
      const e = this.parts.get(p.uid);
      if (!e?.plume) continue;
      const eng = p.def.engine!;
      const full = eng.thrustVac * 1000;
      const level = p.attached && full > 0 ? Math.min(1, p.thrust / full) : 0;
      e.plume.update(dt, visualTime, level, sim.pressureRatio);
      if (level > 0.02) {
        thrustLight += p.thrust;
        // kerosene burns orange, hydrogen pale blue, solids white-gold
        const ft = eng.fuelType;
        this.glowRGB.r += p.thrust * (ft === 'hydrogen' ? 0.6 : 1);
        this.glowRGB.g += p.thrust * (ft === 'hydrogen' ? 0.78 : ft === 'solid' ? 0.8 : 0.55);
        this.glowRGB.b += p.thrust * (ft === 'hydrogen' ? 1 : ft === 'solid' ? 0.55 : 0.2);
        if (simDt > 0 && rho > 0.004 && !this.gone) this.emitExhaust(sim, p.uid, eng.fuelType, level, rho, simDt, e);
      }
    }
    if (simDt > 0) {
      this.emitGround(sim, thrustLight, simDt);
      if (sim.phase === 'prelaunch' || sim.phase === 'ignition' || (sim.phase === 'flight' && sim.alt < 5)) this.emitVents(sim, simDt);
      if (sim.heat > 0.25 && !this.gone) this.emitGlow(sim, simDt);
      if (this.delugeOn) this.emitDeluge(simDt);
    }
    this.cone.update(dt, visualTime, this.gone ? 0 : sim.mach, sim.altCom, sim.q);

    // ---- particles
    this.air.update(simDt, -GROUND_DROP + 0.4);
    this.local.update(dt);
    this.fire.update(dt);
    this.updateFragments(dt, sim);

    // ---- light
    this.sun.position.copy(frame.sun).multiplyScalar(300);
    this.sun.target.position.set(0, 0, 0);
    const horizon = THREE.MathUtils.smoothstep(frame.sun.y, -0.05, 0.25);
    const lowAir = Math.exp(-sim.altCom / 9000);
    // warm and soft at the ground, hard white in space, dark in Earth's shadow
    this.sun.intensity = (2.0 + 0.7 * (1 - lowAir)) * frame.sunlight * (lowAir * horizon + (1 - lowAir));
    this.sun.color.setRGB(1, 0.955 - 0.03 * lowAir, 0.88 - 0.06 * lowAir);
    this.sun.castShadow = this.shadows && sim.altCom < 4000 && !this.gone;
    // the shadow pass draws the whole rocket again: every other frame is plenty
    this.sun.shadow.autoUpdate = false;
    if (this.frameNo++ % 2 === 0) this.sun.shadow.needsUpdate = true;
    const sky = this.earth.skyBrightness;
    this.hemi.intensity = 0.14 + 0.95 * sky + 0.28 * (1 - lowAir) * day;
    this.hemi.color.setRGB(0.75, 0.85, 1.0);
    // from space the "ground" light is the blue-white Earth below
    this.hemi.groundColor.setRGB(0.54 - 0.26 * (1 - lowAir), 0.51 - 0.1 * (1 - lowAir), 0.44 + 0.3 * (1 - lowAir));
    this.scene.environmentIntensity = 0.16 + 0.3 * sky;
    // one shared dynamic light for every plume: it lights the pad and the smoke, gone above ~2 km
    const glow = sim.alt < 2000 && !this.gone ? Math.min(1, thrustLight / 1.5e6) * (1 - sim.alt / 2000) : 0;
    if (thrustLight > 0) this.glowRGB.multiplyScalar(1 / thrustLight);
    this.padGlow.color.copy(this.glowRGB);
    this.padGlow.intensity = glow * 9000 * (0.85 + 0.15 * Math.sin(visualTime * 47));
    this.root.localToWorld(this.padGlow.position.set(0, sim.vehicle.minY - sim.vehicle.comY - 6, 0));
    this.air.glowRange = glow > 0.01 ? 150 : 0;
    this.toPad(this.air.glowPos.copy(this.padGlow.position));
    this.air.glowRGB = [this.glowRGB.r * glow * 0.9, this.glowRGB.g * glow * 0.72, this.glowRGB.b * glow * 0.55];
    // night: aurora above (it fades as the rocket climbs through it), fires flicker on the land
    const au = this.night * (1 - THREE.MathUtils.smoothstep(sim.altCom, 50_000, 110_000));
    this.aurora.mesh.visible = au > 0.01;
    this.aurora.material.uniforms.uStrength.value = au * 0.45;
    this.aurora.update(visualTime);
    if (site.fires.visible) {
      const f = 0.78 + 0.14 * Math.sin(visualTime * 9.1) + 0.08 * Math.sin(visualTime * 23.7);
      (site.fires.material as THREE.MeshBasicMaterial).color.setRGB(3.2 * f, 0.9 * f, 0.16 * f);
    }
  }

  /** Call after the camera has been placed for this frame. */
  updateSky(time: number, viewportHeight: number): void {
    this.skyTime = time;
    this.skyH = viewportHeight;
    this.camera.updateMatrixWorld(true);
    this.earth.update(this.camera, this.frame, time, viewportHeight);
  }

  private skyTime = 0;
  private skyH = 720;

  /**
   * Renders the flight scene from another camera into a render target (cockpit
   * camera feeds). The Earth / sky shader is set up per camera, so it is
   * pointed at the feed camera for this pass and back at the main camera after.
   * Call before the main render.
   *
   * XR: while `renderer.xr.enabled` is true three.js swaps in the XR head camera for any
   * render, so the feed would show whatever the head looks at. It is switched off for this
   * pass and both it and the render target are put back exactly.
   */
  renderFeed(renderer: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, target: THREE.WebGLRenderTarget): void {
    cam.updateMatrixWorld(true);
    this.earth.update(cam, this.frame, this.skyTime, target.height);
    const prev = renderer.getRenderTarget();
    const xrWas = renderer.xr.enabled;
    renderer.xr.enabled = false;
    try {
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(this.scene, cam);
    } finally {
      renderer.setRenderTarget(prev);
      renderer.xr.enabled = xrWas;
    }
    this.camera.updateMatrixWorld(true);
    this.earth.update(this.camera, this.frame, this.skyTime, this.skyH);
  }

  /** How much sunlight falls on the rocket, 0 (night / Earth's shadow) .. 1. */
  get sunLevel(): number {
    return Math.min(1, this.sun.intensity / 2.2);
  }

  // ---------------------------------------------------------------- debris
  /** Moves the meshes of parts that left the rocket into their own tumbling groups. */
  private syncDebris(sim: FlightSim): void {
    const alive = new Set<number>();
    for (const d of sim.debris) {
      alive.add(d.id);
      let g = this.debris.get(d.id);
      if (!g) g = this.makeDebris(d, sim);
      this.frame.toLocal(d.x, d.y, d.side, g.position);
      g.rotation.z = this.frame.tilt(d.ang);
      // tumble a little out of the plane as well
      g.rotation.x = d.age * 0.11 * (d.id % 2 ? 1 : -1) * (d.kind === 'radial' ? 1 : 0.3);
      g.visible = g.position.lengthSq() < 9e10;
    }
    for (const [id, g] of this.debris) {
      if (!alive.has(id)) {
        g.removeFromParent();
        this.debris.delete(id);
      }
    }
  }

  private makeDebris(d: Debris, sim: FlightSim): THREE.Group {
    const g = new THREE.Group();
    g.name = `debris-${d.id}`;
    for (const uid of d.uids) {
      const e = this.parts.get(uid);
      if (!e) continue;
      e.attached = false;
      e.plume?.update(1, 0, 0, 1);
      const pl = sim.vehicle.layout[uid];
      e.view.group.position.set(pl.x - d.comX, pl.y - d.comY, pl.z - d.comZ);
      g.add(e.view.group);
    }
    this.scene.add(g);
    this.debris.set(d.id, g);
    // engines that were covered by the dropped stage lose their interstage skirt
    for (const p of sim.vehicle.list) {
      const e = this.parts.get(p.uid);
      if (e?.attached && e.view.shroud) e.view.shroud.visible = sim.vehicle.blocked(p.uid);
    }
    this.rocketLength = sim.vehicle.length;
    this.rocketRadius = sim.vehicle.maxR;
    this.placeCone(sim);
    return g;
  }

  // -------------------------------------------------------------- emitters
  private toPad(world: THREE.Vector3): THREE.Vector3 {
    return this.site!.group.worldToLocal(world);
  }

  private emitExhaust(sim: FlightSim, uid: string, fuel: FuelType, level: number, rho: number, dt: number, e: PartEntry): void {
    const speed = sim.surfaceSpeed;
    const base = fuel === 'solid' ? 22 : fuel === 'kerosene' ? 10 : 3;
    const rate = base * level * THREE.MathUtils.clamp(speed / 160, 1, 4);
    let acc = (this.emitAcc.get(uid) ?? 0) + rate * dt;
    if (acc < 1) {
      this.emitAcc.set(uid, acc);
      return;
    }
    const noz = NOZZLE[e.view.def.id] ?? 0.5;
    // exhaust leaves the nozzle backwards; the air stops it within a few lengths
    const axis = _w.set(0, 1, 0).transformDirection(this.root.matrixWorld).clone();
    const thick = Math.pow(Math.min(1, rho), 0.35);
    while (acc >= 1) {
      acc -= 1;
      const back = rnd(8, 22) * noz * (1 + 2 * (1 - thick));
      e.view.group.getWorldPosition(_v);
      _v.addScaledVector(axis, -e.view.def.height / 2 - back);
      // spread the puffs along the path flown during this frame
      _v.addScaledVector(axis, -rnd(0, speed * dt));
      const p = this.toPad(_v);
      const solid = fuel === 'solid';
      const hot = solid ? 1.0 : 0.9;
      const grey = fuel === 'kerosene' ? rnd(0.3, 0.46) : rnd(0.86, 0.98);
      this.air.emit({
        x: p.x, y: p.y, z: p.z,
        vx: -axis.x * 22 + rnd(-5, 5), vy: -axis.y * 22 + rnd(-5, 5), vz: rnd(-5, 5),
        life: (solid ? rnd(9, 14) : fuel === 'kerosene' ? rnd(4, 7) : rnd(2, 3.5)) * (0.5 + 0.5 * thick),
        size0: noz * (solid ? 5 : 3.2), size1: noz * (solid ? rnd(34, 52) : rnd(16, 26)),
        r0: hot, g0: hot * 0.82, b0: hot * 0.6, r1: grey, g1: grey, b1: grey * (fuel === 'kerosene' ? 0.94 : 1.02),
        alpha: (solid ? 0.62 : fuel === 'kerosene' ? 0.3 : 0.16) * thick,
        fadeIn: 0.05, drag: 1.2, rise: 0.6,
      });
    }
    this.emitAcc.set(uid, acc);
  }

  /** Steam and smoke rolling out of the flame trench while the rocket is on / near the pad. */
  private emitGround(sim: FlightSim, thrust: number, dt: number): void {
    if (thrust <= 0 || sim.alt > 90 || this.gone) return;
    const k = Math.min(1, thrust / 1.2e6) * (1 - sim.alt / 90);
    this.groundAcc += (26 + 60 * k) * dt;
    const G = -GROUND_DROP;
    while (this.groundAcc >= 1) {
      this.groundAcc -= 1;
      // the deflector throws the exhaust east, down the flame trench
      const out = rnd(18, 55) * (0.5 + k);
      const g = rnd(0.82, 1.0);
      this.air.emit({
        x: rnd(8, 20), y: G + rnd(1, 4), z: rnd(-5, 5),
        vx: out, vy: rnd(2, 9), vz: rnd(-7, 7),
        life: rnd(7, 13), size0: rnd(5, 9), size1: rnd(34, 62),
        r0: 1.0, g0: 0.86, b0: 0.7, r1: g, g1: g, b1: g * 1.02,
        alpha: 0.5, fadeIn: 0.06, drag: 0.55, rise: 1.4,
      });
      // some of it boils up around the platform itself
      if (Math.random() < 0.35) {
        const a = rnd(0, Math.PI * 2);
        this.air.emit({
          x: Math.sin(a) * 6, y: rnd(-3, 0), z: Math.cos(a) * 6,
          vx: Math.sin(a) * rnd(6, 18), vy: rnd(1, 7), vz: Math.cos(a) * rnd(6, 18),
          life: rnd(4, 8), size0: 4, size1: rnd(18, 30),
          r0: 1.0, g0: 0.8, b0: 0.6, r1: g, g1: g, b1: g,
          alpha: 0.5, drag: 0.8, rise: 1.8,
        });
      }
    }
  }

  /** Sound-suppression water: the rainbirds on the mount throw it across the flame hole. */
  private emitDeluge(dt: number): void {
    const site = this.site!;
    this.delugeAcc += 110 * dt;
    while (this.delugeAcc >= 1) {
      this.delugeAcc -= 1;
      const n = site.deluge[Math.floor(Math.random() * site.deluge.length)];
      const d = Math.hypot(n[0], n[2]) || 1;
      const sp = rnd(7, 13);
      this.air.emit({
        x: n[0], y: n[1], z: n[2], vx: (-n[0] / d) * sp + rnd(-2, 2), vy: rnd(3, 8), vz: (-n[2] / d) * sp + rnd(-2, 2),
        life: rnd(1.0, 1.7), size0: 0.5, size1: rnd(2.2, 3.8),
        r0: 0.9, g0: 0.95, b0: 1, r1: 0.85, g1: 0.9, b1: 1, alpha: 0.3, fadeIn: 0.1, drag: 0.3, rise: -9,
      });
    }
  }

  /** Cold vapour venting from the propellant tanks on the pad. */
  private emitVents(sim: FlightSim, dt: number): void {
    this.ventAcc += dt;
    if (this.ventAcc < 0.09) return;
    this.ventAcc = 0;
    const tanks = sim.vehicle.list.filter((p) => p.attached && p.def.tank && p.def.engine === undefined);
    if (!tanks.length) return;
    const t = tanks[Math.floor(Math.random() * tanks.length)];
    const e = this.parts.get(t.uid);
    if (!e) return;
    const side = t.def.tank!.fuelType === 'hydrogen' ? 1 : -1;
    e.view.group.getWorldPosition(_v);
    _v.y += t.def.height * 0.38;
    _v.z += side * (t.def.radius + 0.1);
    const p = this.toPad(_v);
    this.air.emit({
      x: p.x, y: p.y, z: p.z, vx: rnd(1.5, 4), vy: rnd(-1.6, -0.3), vz: side * rnd(0.6, 2.2),
      life: rnd(2.2, 4.2), size0: 0.5, size1: rnd(2.6, 4.6),
      r0: 1, g0: 1, b0: 1, r1: 0.97, g1: 0.98, b1: 1, alpha: 0.42, fadeIn: 0.15, drag: 0.5, rise: -0.3,
    });
  }

  /** Glowing air around a rocket that is too fast for its altitude. */
  private emitGlow(sim: FlightSim, dt: number): void {
    const h = Math.min(1.2, sim.heat);
    this.glowAcc += (20 + 60 * h) * dt;
    const v = sim.vehicle;
    while (this.glowAcc >= 1) {
      this.glowAcc -= 1;
      const y = v.maxY - v.comY - rnd(0, v.length * 0.5);
      const a = rnd(0, Math.PI * 2);
      const r = Math.sqrt(v.refArea / Math.PI) * 1.05;
      this.root.localToWorld(_v.set(Math.sin(a) * r, y, Math.cos(a) * r));
      const axis = _w.set(0, 1, 0).transformDirection(this.root.matrixWorld);
      this.fire.emit({
        x: _v.x, y: _v.y, z: _v.z, vx: -axis.x * 60, vy: -axis.y * 60, vz: -axis.z * 60,
        life: rnd(0.25, 0.5), size0: r * 1.6, size1: r * 3.2,
        r0: 2.6 * h, g0: 1.1 * h, b0: 0.45 * h, r1: 1.2 * h, g1: 0.25 * h, b1: 0.1 * h, alpha: 0.4 * h, fadeIn: 0.2,
      });
    }
  }

  /** Small bolt puffs and sparks where a stage lets go. */
  separationPuffs(sim: FlightSim, kind: 'radial' | 'stack'): void {
    const v = sim.vehicle;
    const y = v.minY - v.comY;
    const r = Math.sqrt(v.refArea / Math.PI) || 1;
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      const yy = kind === 'stack' ? y : y + rnd(0, v.length * 0.4);
      this.root.localToWorld(_v.set(Math.sin(a) * r, yy, Math.cos(a) * r));
      _w.set(Math.sin(a), rnd(-0.3, 0.3), Math.cos(a)).transformDirection(this.root.matrixWorld);
      const sp = rnd(4, 11);
      this.local.emit({
        x: _v.x, y: _v.y, z: _v.z, vx: _w.x * sp, vy: _w.y * sp, vz: _w.z * sp,
        life: rnd(0.7, 1.5), size0: 0.5, size1: rnd(2.5, 4.5),
        r0: 1, g0: 0.97, b0: 0.9, r1: 0.85, g1: 0.85, b1: 0.87, alpha: 0.5, fadeIn: 0.05, drag: 1.5,
      });
      if (i % 2 === 0) {
        this.fire.emit({
          x: _v.x, y: _v.y, z: _v.z, vx: _w.x * sp * 2.4, vy: _w.y * sp * 2.4, vz: _w.z * sp * 2.4,
          life: rnd(0.2, 0.45), size0: 0.5, size1: 0.12,
          r0: 4, g0: 2.6, b0: 1.2, r1: 2, g1: 0.7, b1: 0.2, alpha: 1, fadeIn: 0.02,
        });
      }
    }
  }

  // ------------------------------------------------------------ explosions
  /** The rocket comes apart: every part flies off on its own, in a fireball. */
  explode(sim: FlightSim, onGround: boolean): void {
    if (this.exploded) return;
    this.exploded = true;
    this.gone = true;
    const size = Math.max(4, this.rocketLength * 0.5);
    for (const e of this.parts.values()) {
      if (!e.attached) continue;
      e.plume?.update(1, 0, 0, 1);
      const g = e.view.group;
      g.getWorldPosition(_v);
      g.getWorldQuaternion(_q);
      this.scene.add(g);
      g.position.copy(_v);
      g.quaternion.copy(_q);
      const out = _v.clone().normalize().multiplyScalar(rnd(6, 26)).add(new THREE.Vector3(rnd(-10, 10), rnd(-6, 16), rnd(-10, 10)));
      if (onGround) out.y = Math.abs(out.y) + rnd(4, 18);
      this.fragments.push({ obj: g, vel: out, spin: new THREE.Vector3(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3)) });
    }
    for (let i = 0; i < 46; i++) {
      const d = new THREE.Vector3(rnd(-1, 1), rnd(onGround ? 0 : -1, 1), rnd(-1, 1)).normalize();
      const sp = rnd(6, 42);
      const at = d.clone().multiplyScalar(rnd(0, size * 0.5));
      at.y += rnd(-size * 0.4, size * 0.4);
      this.fire.emit({
        x: at.x, y: at.y, z: at.z, vx: d.x * sp, vy: d.y * sp + 4, vz: d.z * sp,
        life: rnd(0.6, 1.7), size0: size * 0.3, size1: size * rnd(0.8, 1.5),
        r0: 1.9, g0: 1.0, b0: 0.35, r1: 0.9, g1: 0.2, b1: 0.04, alpha: 0.5, fadeIn: 0.03, drag: 1.6,
      });
    }
    const dense = sim.airDensity / SEA_LEVEL_DENSITY > 0.002;
    for (let i = 0; i < (dense ? 60 : 16); i++) {
      const d = new THREE.Vector3(rnd(-1, 1), rnd(onGround ? 0.1 : -1, 1), rnd(-1, 1)).normalize();
      const sp = rnd(4, 26);
      const g = rnd(0.12, 0.3);
      this.local.emit({
        x: d.x * size * 0.3, y: d.y * size * 0.3, z: d.z * size * 0.3, vx: d.x * sp, vy: d.y * sp + 3, vz: d.z * sp,
        life: rnd(2.5, 6), size0: size * 0.4, size1: size * rnd(1.4, 2.6),
        r0: 0.8, g0: 0.42, b0: 0.16, r1: g, g1: g, b1: g, alpha: 0.7, fadeIn: 0.12, drag: 0.9, rise: 1.5,
      });
    }
    this.cone.update(1, 0, 0, 0, 0);
  }

  private updateFragments(dt: number, sim: FlightSim): void {
    if (!this.fragments.length) return;
    const g = sim.altCom < 100_000 ? 9.8 : 0;
    const floor = this.frame.padPos.y - GROUND_DROP;
    const near = Math.abs(sim.altCom) < 3000;
    for (const f of this.fragments) {
      f.vel.y -= g * dt;
      f.obj.position.addScaledVector(f.vel, dt);
      f.obj.rotation.x += f.spin.x * dt;
      f.obj.rotation.y += f.spin.y * dt;
      f.obj.rotation.z += f.spin.z * dt;
      if (near && f.obj.position.y < floor + 0.6) {
        f.obj.position.y = floor + 0.6;
        f.vel.y = Math.abs(f.vel.y) * 0.25;
        f.vel.x *= 0.6;
        f.vel.z *= 0.6;
        f.spin.multiplyScalar(0.5);
      }
    }
  }

  /** Bright flash for audio / camera shake decisions: number of live glow particles. */
  get fireCount(): number {
    return this.fire.count;
  }

  /** The Moon (story act 2): a lit sphere at its real distance. */
  private moon: THREE.Mesh | null = null;

  private ensureMoon(): THREE.Mesh {
    if (this.moon) return this.moon;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size * 2;
    c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#8a8884';
    ctx.fillRect(0, 0, size * 2, size);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // maria (dark plains) and craters
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = 'rgba(60,60,62,0.45)';
      ctx.beginPath();
      ctx.ellipse(rnd() * size * 2, size * (0.25 + rnd() * 0.5), 40 + rnd() * 120, 30 + rnd() * 70, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 420; i++) {
      const x = rnd() * size * 2;
      const y = rnd() * size;
      const r = 2 + rnd() ** 3 * 26;
      ctx.fillStyle = 'rgba(40,40,40,0.35)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(200,198,190,0.35)';
      ctx.lineWidth = 1 + r * 0.12;
      ctx.beginPath();
      ctx.arc(x - r * 0.15, y - r * 0.15, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(CONFIG.flight.moon.radius, 64, 32),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 }),
    );
    m.frustumCulled = false;
    this.scene.add(m);
    this.moon = m;
    return m;
  }

  /** Places the Moon for this frame (inertial position -> local frame). */
  updateMoon(sim: FlightSim): void {
    const moon = this.ensureMoon();
    const [mx, my] = moonPosition(sim.time);
    this.frame.toLocal(mx, my, 0, moon.position);
    if (this.camera.far < 1e9) {
      this.camera.far = 1.2e9;
      this.camera.updateProjectionMatrix();
    }
  }

  /** The 3D group of one part of the current rocket (null once it is gone). */
  partGroup(uid: string): THREE.Group | null {
    return this.parts.get(uid)?.view.group ?? null;
  }

  /** World position of a point on the rocket given in layout coordinates. */
  bodyPoint(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    return this.body.localToWorld(out.set(x, y, z));
  }

  dispose(): void {
    this.clear();
    this.earth.dispose();
    this.air.dispose();
    this.local.dispose();
    this.fire.dispose();
  }

  static readonly limits = CONFIG.flight.limits;
}
