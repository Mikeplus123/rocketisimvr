/**
 * The player's flashlight, in physical units (three r155+: candela, decay 2).
 *
 *  - Spot: 1200 cd nominal, 25 deg half-angle, soft edge. Illuminance is
 *    cd / d^2, so it still gives E = 3 ("well lit") at 20 m. Up close that
 *    would be a white-out, so the output follows a simple eye adaptation: it is
 *    limited to E_MAX on whatever the beam centre hits.
 *  - Shadow map from 0.1 m to 35 m; every wall / floor / ceiling / door is a
 *    thick shadow caster, so the beam never shows on the far side of a wall.
 *  - Fake bounce: the beam centre is traced each frame (analytic probe of the
 *    current area) and one weak, warm point light without shadows sits a little
 *    off the surface it hits, tinted by that surface. It lights the room
 *    softly around where the player looks.
 *
 * Held a little right of and below the eye, with a slight hand lag. The
 * battery drains while it is on; it dims and flickers when nearly empty.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { storyAudio } from '../core/storyAudio';
import type { StoryState } from '../core/state';

export interface BeamHit {
  dist: number;
  nx: number;
  ny: number;
  nz: number;
  color: number;
}
export type BeamProbe = (origin: THREE.Vector3, dir: THREE.Vector3, max: number) => BeamHit | null;

/** Tunables (candela / metres). */
export const FLASH = {
  candela: 1200,
  angle: (25 * Math.PI) / 180,
  penumbra: 0.5,
  /** 0 = no cut-off (pure inverse square). */
  range: 0,
  shadowFar: 35,
  /** Eye adaptation: the beam centre is never brighter than this illuminance. */
  eMax: 30,
  minScale: 0.02,
  /** Bounce light: candela at full output on a white surface, and how far off the surface it sits. */
  bounce: 16,
  bounceOffset: 1.4,
  bounceRange: 13,
};

export class Flashlight {
  readonly light: THREE.SpotLight;
  readonly bounce: THREE.PointLight;
  private target = new THREE.Object3D();
  on = false;
  private aim = new THREE.Vector3();
  private aimInit = false;
  private flicker = 0;
  private tmp = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private bouncePos = new THREE.Vector3();
  private bounceInit = false;
  private bounceColor = new THREE.Color();
  private adapt = 1;
  private probe: BeamProbe | null = null;
  /** Distance to what the beam centre hits (m), for the dev overlay / tests. */
  hitDist = 0;

  constructor() {
    const l = new THREE.SpotLight(0xfff1dc, 0, FLASH.range, FLASH.angle, FLASH.penumbra, 2);
    l.castShadow = true;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.camera.near = 0.1;
    l.shadow.camera.far = FLASH.shadowFar;
    l.shadow.bias = -0.0005;
    l.shadow.normalBias = 0.02;
    l.target = this.target;
    this.light = l;
    this.bounce = new THREE.PointLight(0xffe0b8, 0, FLASH.bounceRange, 2);
  }

  /** Moves the light into the scene being drawn; `probe` traces the beam there. */
  attach(scene: THREE.Scene, probe: BeamProbe | null = null): void {
    if (this.light.parent !== scene) {
      // light counts per scene never change (a change recompiles every shader): the scene we
      // leave gets an identical dark stand-in, the scene we enter gives its stand-in back
      const old = this.light.parent as THREE.Scene | null;
      if (old) this.reserve(old, true);
      const sub = this.standIns.get(scene);
      if (sub) {
        scene.remove(sub.spot, sub.point);
        this.standIns.delete(scene);
      }
      scene.add(this.light);
      scene.add(this.target);
      scene.add(this.bounce);
    }
    this.probe = probe;
    this.aimInit = false;
    this.bounceInit = false;
  }

  private standIns = new Map<THREE.Scene, { spot: THREE.SpotLight; point: THREE.PointLight }>();

  /** Gives a scene the same light layout as if the flashlight were in it (call before compiling it). */
  reserve(scene: THREE.Scene, force = false): void {
    if (!force && (this.light.parent === scene || this.standIns.has(scene))) return;
    const spot = new THREE.SpotLight(0, 0, 1, FLASH.angle, FLASH.penumbra, 2);
    spot.castShadow = true;
    spot.shadow.autoUpdate = false;
    const point = new THREE.PointLight(0, 0, 1, 2);
    scene.add(spot, point);
    this.standIns.set(scene, { spot, point });
  }

  toggle(s: StoryState): void {
    if (!s.flags.flashlight) return;
    if (!this.on && s.flashlight <= 0) {
      storyAudio.flashClick();
      return;
    }
    this.on = !this.on;
    storyAudio.flashClick();
  }

  update(dt: number, camera: THREE.Camera, s: StoryState | null, active: boolean): void {
    const has = !!s?.flags.flashlight;
    // the lights stay in the scene so materials never recompile; off = intensity 0
    if (!has || !s) {
      this.light.intensity = 0;
      this.bounce.intensity = 0;
      this.light.shadow.autoUpdate = false;
      return;
    }
    if (this.on && active) s.flashlight = Math.max(0, s.flashlight - dt / CONFIG.story.flashlightLife);
    if (s.flashlight <= 0) this.on = false;
    // position: right of and below the eye
    camera.getWorldDirection(this.fwd);
    const right = this.tmp.set(1, 0, 0).applyQuaternion(camera.quaternion);
    // (kept well inside the player's collision radius so it can never end up behind a surface)
    this.light.position.copy(camera.position).addScaledVector(right, 0.12);
    this.light.position.y -= 0.12;
    // aim lags a little behind the view (hand-held)
    const want = this.tmp.copy(camera.position).addScaledVector(this.fwd, 12);
    if (!this.aimInit) {
      this.aim.copy(want);
      this.aimInit = true;
    }
    this.aim.lerp(want, 1 - Math.exp(-16 * dt));
    this.target.position.copy(this.aim);
    // battery: dims below 30 %, flickers below 15 %
    const b = s.flashlight;
    let k = b > 0.3 ? 1 : 0.45 + 0.55 * (b / 0.3);
    if (b < 0.15) {
      this.flicker -= dt;
      if (this.flicker < -0.15) this.flicker = Math.random() * 2.5;
      if (this.flicker < 0) k *= 0.15 + Math.random() * 0.4;
    }
    this.light.shadow.autoUpdate = this.on;
    if (!this.on) {
      this.light.intensity = 0;
      this.bounce.intensity = 0;
      return;
    }

    // ---- what does the beam hit?
    const hit = this.probe ? this.probe(camera.position, this.fwd, 60) : null;
    const d = hit ? Math.max(0.3, hit.dist) : 60;
    this.hitDist = d;
    const wantAdapt = THREE.MathUtils.clamp((FLASH.eMax * d * d) / FLASH.candela, FLASH.minScale, 1);
    this.adapt += (wantAdapt - this.adapt) * (1 - Math.exp(-(wantAdapt < this.adapt ? 14 : 5) * dt));
    const cd = FLASH.candela * k * this.adapt;
    this.light.intensity = cd;

    // ---- bounce light
    if (!hit) {
      this.bounce.intensity *= Math.exp(-6 * dt);
      return;
    }
    const off = Math.min(FLASH.bounceOffset, d * 0.5);
    const p = this.tmp.copy(camera.position).addScaledVector(this.fwd, d);
    p.x += hit.nx * off;
    p.y += hit.ny * off;
    p.z += hit.nz * off;
    if (!this.bounceInit) {
      this.bouncePos.copy(p);
      this.bounceInit = true;
    }
    this.bouncePos.lerp(p, 1 - Math.exp(-9 * dt));
    this.bounce.position.copy(this.bouncePos);
    // warm white times the surface colour; brightness from the surface's luminance and the light actually landing
    this.bounceColor.setHex(hit.color);
    const lum = 0.2126 * this.bounceColor.r + 0.7152 * this.bounceColor.g + 0.0722 * this.bounceColor.b;
    const m = Math.max(this.bounceColor.r, this.bounceColor.g, this.bounceColor.b, 1e-3);
    this.bounceColor.multiplyScalar(1 / m).multiply(WARM);
    this.bounce.color.lerp(this.bounceColor, 1 - Math.exp(-6 * dt));
    const wantB = FLASH.bounce * (0.35 + 0.65 * Math.sqrt(lum)) * Math.sqrt(cd / FLASH.candela);
    this.bounce.intensity += (wantB - this.bounce.intensity) * (1 - Math.exp(-8 * dt));
  }
}

const WARM = new THREE.Color(1, 0.9, 0.76);
