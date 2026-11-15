/**
 * PASS 1: the space scene (Earth, Moon, stars, Sun, satellites) in KILOMETRES with its own camera.
 * Floating origin: the ship is always at (0, 0, 0); the sim works in float64 metres and everything
 * is converted relative to the ship before it reaches the GPU (no jitter, no z-fighting).
 * Axes = the sim's inertial frame: X, Y = flight plane, Z = north.
 * Pass 2 (cockpit / cabin) is drawn afterwards, after clearing depth.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { patchLogDepth } from '../core/logdepth';
import { SUN_INERTIAL, type LocalFrame } from '../flight/frame';
import { moonPosition, type FlightSim } from '../sim/flight/flightSim';
import { nasaModel } from './models';
import { NASA_OBJECTS, ORBITERS } from './nasaObjects';
import { modelFade, orbiterPosition, relKm, siteEast, sitePoint, sky } from './spaceMath';

const R_KM = CONFIG.flight.earth.radius / 1000;
const MOON_R_KM = CONFIG.flight.moon.radius / 1000;
/** Kennedy Space Center LC-39 (deg). */
const SITE = { lon: -80.649, lat: 28.573 };
const STAR_R = 1.5e6;

const _m = new THREE.Matrix4();
const _r = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _sunView = new THREE.Vector3();

function labelSprite(text: string): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 64;
  const g = cv.getContext('2d')!;
  g.font = 'bold 40px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#bfeaff';
  g.fillText(text, 256, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, sizeAttenuation: false, toneMapped: false }));
  s.scale.set(0.16, 0.02, 1);
  s.center.set(0.5, -0.9);
  return s;
}

function glowTexture(inner: string, outer: string): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.2, outer);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Orbiter {
  id: string;
  group: THREE.Group;
  dot: THREE.Sprite;
  label: THREE.Sprite;
  model: THREE.Group;
  mats: THREE.Material[];
  distKm: number;
}

export interface SpaceTarget {
  id: string;
  /** Unit direction from the ship (inertial) and distance (km), angular radius (rad). */
  dir: THREE.Vector3;
  distKm: number;
  radius: number;
}

export class SpaceScene {
  readonly scene = new THREE.Scene();
  /** The camera works in metres under a 1/1000 rig, so stereo and head motion stay true in a km scene. */
  readonly rig = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(72, 1, 100, 2.5e9); // = near 0.1 km, far 2.5e6 km
  private earth: THREE.Mesh;
  private earthMat: THREE.MeshStandardMaterial;
  private air: THREE.Mesh;
  private stars: THREE.Mesh;
  private starPoints: THREE.Points;
  private sun = new THREE.DirectionalLight(0xfff6e8, 3.2);
  private glare: THREE.Sprite;
  private moon: THREE.Mesh;
  private orbiters: Orbiter[] = [];
  private siteQ = new THREE.Matrix4();
  private uSun = { value: new THREE.Vector3(0, 0, 1) };
  private bg = new THREE.Color(0, 0, 0);
  readonly targets: SpaceTarget[] = [];

  constructor(base = './') {
    const quest = typeof navigator !== 'undefined' && /OculusBrowser|Quest/i.test(navigator.userAgent);
    const loader = new THREE.TextureLoader();
    const load = (files: string[], done: (t: THREE.Texture) => void): void => {
      const next = (i: number): void => {
        if (i >= files.length) return; // nothing there: the procedural fallback stays
        loader.load(base + files[i], (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 8;
          done(t);
        }, undefined, () => next(i + 1));
      };
      next(0);
    };
    this.scene.background = this.bg;
    this.rig.matrixAutoUpdate = false;
    this.rig.add(this.camera);
    this.scene.add(this.rig);

    // ---- Earth: 128 segments, Blue Marble by day, Black Marble city lights on the night side only
    this.earthMat = new THREE.MeshStandardMaterial({ color: 0x2a5d9c, roughness: 0.92, metalness: 0, emissive: 0x000000 });
    this.earthMat.onBeforeCompile = (sh) => {
      sh.uniforms.uSunView = this.uSun;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uSunView;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= 1.0 - smoothstep(-0.14, 0.1, dot(normalize(vNormal), uSunView));');
    };
    load(quest ? ['nasa/earth_day_2k.jpg'] : ['nasa/earth_day_4k.jpg', 'nasa/earth_day_2k.jpg'], (t) => {
      this.earthMat.map = t;
      this.earthMat.color.set(0xffffff);
      this.earthMat.needsUpdate = true;
    });
    load(quest ? ['nasa/earth_night_2k.jpg'] : ['nasa/earth_night_4k.jpg', 'nasa/earth_night_2k.jpg'], (t) => {
      this.earthMat.emissiveMap = t;
      this.earthMat.emissive.set(0xffe2a8);
      this.earthMat.emissiveIntensity = 1.6;
      this.earthMat.needsUpdate = true;
    });
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(R_KM, 128, 64), this.earthMat);
    this.earth.matrixAutoUpdate = false;
    this.earth.frustumCulled = false;
    // thin fresnel atmosphere shell at 1.015 R
    const airMat = patchLogDepth(new THREE.ShaderMaterial({
      uniforms: { uSunView: this.uSun },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vN; varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `uniform vec3 uSunView; varying vec3 vN; varying vec3 vV;
void main() {
  vec3 n = normalize(vN);
  float rim = pow(1.0 - abs(dot(n, normalize(vV))), 3.0);
  float day = smoothstep(-0.25, 0.3, dot(n, uSunView));
  gl_FragColor = vec4(vec3(0.3, 0.58, 1.0) * rim * (0.06 + 0.94 * day) * 1.5, 1.0);
}`,
    }));
    this.air = new THREE.Mesh(new THREE.SphereGeometry(R_KM * 1.015, 96, 48), airMat);
    this.air.frustumCulled = false;
    this.air.renderOrder = 2;
    this.scene.add(this.earth, this.air);
    // pad at Kennedy: sphere-model coords -> Earth-fixed (x = up at the pad, y = east, z = north)
    const p = new THREE.Vector3(...sitePoint(SITE.lon, SITE.lat));
    const e = new THREE.Vector3(...siteEast(SITE.lon));
    this.siteQ.makeBasis(p, e, new THREE.Vector3().crossVectors(p, e)).transpose();

    // ---- stars: equirectangular map on a big sphere, drawn first, no depth; points until (unless) it loads
    this.stars = new THREE.Mesh(new THREE.SphereGeometry(STAR_R, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, transparent: true, toneMapped: false }));
    this.stars.renderOrder = -10;
    this.stars.visible = false;
    this.stars.frustumCulled = false;
    const sp = new Float32Array(2600 * 3);
    let seed = 11;
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2600; i++) {
      const z = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      sp.set([Math.cos(a) * s * STAR_R, Math.sin(a) * s * STAR_R, z * STAR_R], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.starPoints = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, depthWrite: false, depthTest: false, transparent: true, toneMapped: false }));
    this.starPoints.renderOrder = -10;
    this.starPoints.frustumCulled = false;
    this.scene.add(this.stars, this.starPoints);
    load([quest ? 'nasa/starmap_2k.jpg' : 'nasa/starmap_4k.jpg', 'nasa/starmap_2k.jpg'], (t) => {
      (this.stars.material as THREE.MeshBasicMaterial).map = t;
      (this.stars.material as THREE.MeshBasicMaterial).needsUpdate = true;
      this.stars.visible = true;
      this.starPoints.visible = false;
    });

    // ---- Sun: the one light of this pass + a glare sprite
    this.scene.add(this.sun);
    this.glare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('rgba(255,255,255,1)', 'rgba(255,236,190,0.55)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    this.glare.scale.setScalar(STAR_R * 0.16);
    this.glare.renderOrder = -5;
    this.scene.add(this.glare);

    // ---- Moon
    const moonMat = new THREE.MeshStandardMaterial({ color: 0x8f8d88, roughness: 1, metalness: 0 });
    load(['nasa/moon_2k.jpg'], (t) => {
      moonMat.map = t;
      moonMat.color.set(0xffffff);
      moonMat.needsUpdate = true;
    });
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(MOON_R_KM, 64, 32), moonMat);
    this.moon.frustumCulled = false;
    this.scene.add(this.moon);

    // ---- NASA objects: glowing dot + name far away, the model within 5 km
    const dotTex = glowTexture('rgba(255,255,255,1)', 'rgba(160,220,255,0.7)');
    for (const o of ORBITERS) {
      const info = NASA_OBJECTS[o.id];
      const group = new THREE.Group();
      const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex, transparent: true, depthWrite: false, sizeAttenuation: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      dot.scale.setScalar(0.014);
      const label = labelSprite(info.name);
      const orb: Orbiter = { id: info.id, group, dot, label, model: new THREE.Group(), mats: [], distKm: 1e9 };
      const collect = (): void => {
        orb.mats = [];
        orb.model.traverse((c) => {
          const mat = (c as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (mat) orb.mats.push(...(Array.isArray(mat) ? mat : [mat]));
        });
      };
      orb.model = nasaModel(info.model ?? 'satellite', base, collect);
      orb.model.scale.setScalar(0.001); // metres -> km
      orb.model.visible = false;
      collect();
      group.add(dot, label, orb.model);
      this.scene.add(group);
      this.orbiters.push(orb);
      this.targets.push({ id: info.id, dir: new THREE.Vector3(1, 0, 0), distKm: 1e9, radius: 0.01 });
    }
  }

  /** Every frame, after the flight scene's frame is updated. `cockpitCam` = the camera of pass 2. */
  update(sim: FlightSim, frame: LocalFrame, cockpitCam: THREE.PerspectiveCamera): void {
    const E = CONFIG.flight.earth;
    // ---- camera: same view direction as the cockpit camera, expressed in the inertial frame
    _r.setFromMatrix3(frame.toInertial);
    if (cockpitCam.parent) _m.extractRotation(cockpitCam.parent.matrixWorld);
    else _m.identity();
    this.rig.matrix.copy(_r).multiply(_m).scale(_v.setScalar(0.001));
    this.rig.matrixWorldNeedsUpdate = true;
    this.camera.position.copy(cockpitCam.position);
    this.camera.quaternion.copy(cockpitCam.quaternion);
    if (this.camera.fov !== cockpitCam.fov || this.camera.aspect !== cockpitCam.aspect) {
      this.camera.fov = cockpitCam.fov;
      this.camera.aspect = cockpitCam.aspect;
      this.camera.updateProjectionMatrix();
    }
    this.rig.updateMatrixWorld(true);

    // ---- Earth: centre relative to the ship (float64 first), turned so the pad stays at Kennedy
    const c = relKm(sim.x, sim.y, 0, 0);
    this.earth.matrix.makeRotationZ(sim.padTheta()).multiply(this.siteQ).setPosition(c[0], c[1], c[2]);
    this.earth.matrixWorldNeedsUpdate = true;
    this.air.position.set(c[0], c[1], c[2]);

    // ---- Sun
    this.sun.position.copy(SUN_INERTIAL).multiplyScalar(1e5);
    this.glare.position.copy(SUN_INERTIAL).multiplyScalar(STAR_R * 0.9);
    _sunView.copy(SUN_INERTIAL).transformDirection(this.camera.matrixWorldInverse);
    this.uSun.value.copy(_sunView);

    // ---- sky: blue at the ground, black with stars above the air
    const k = sky(sim.alt, THREE.MathUtils.smoothstep(frame.sun.y, -0.12, 0.2));
    this.bg.setRGB(k.r, k.g, k.b);
    (this.stars.material as THREE.MeshBasicMaterial).opacity = k.stars;
    (this.starPoints.material as THREE.PointsMaterial).opacity = k.stars;

    // ---- Moon
    const [mx, my] = moonPosition(sim.time);
    const mp = relKm(sim.x, sim.y, mx, my);
    this.moon.position.set(mp[0], mp[1], mp[2]);

    // ---- orbiters
    this.orbiters.forEach((o, i) => {
      const info = NASA_OBJECTS[o.id];
      const pos = orbiterPosition(info.orbitKm ?? 400, ORBITERS[i].phase + Math.PI / 2, sim.time, E.mu, E.radius);
      const p = relKm(sim.x, sim.y, pos.x, pos.y);
      o.group.position.set(p[0], p[1], p[2]);
      o.distKm = Math.hypot(p[0], p[1], p[2]);
      const f = modelFade(o.distKm);
      o.model.visible = f > 0;
      for (const m of o.mats) {
        m.transparent = f < 1;
        m.opacity = f;
      }
      (o.dot.material as THREE.SpriteMaterial).opacity = 1 - f;
      (o.label.material as THREE.SpriteMaterial).opacity = (1 - f) * (o.distKm < 4000 ? 1 : 0);
      const t = this.targets[i];
      t.dir.set(p[0], p[1], p[2]).divideScalar(Math.max(1e-6, o.distKm));
      t.distKm = o.distKm;
      t.radius = Math.max(0.012, 0.06 / Math.max(0.05, o.distKm));
    });
  }

  /** What an inertial direction points at (cone cast, `tol` rad), nearest first. */
  pick(dir: THREE.Vector3, tol: number): string | null {
    let best: string | null = null;
    let bestA = Infinity;
    for (const t of this.targets) {
      if (t.distKm > 4000) continue;
      const a = Math.acos(THREE.MathUtils.clamp(dir.dot(t.dir), -1, 1)) - t.radius;
      if (a < tol && a < bestA) {
        bestA = a;
        best = t.id;
      }
    }
    return best;
  }
}
