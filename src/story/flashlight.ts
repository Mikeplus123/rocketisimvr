/**
 * The player's flashlight: a shadow-casting spot light held a little right of
 * and below the eye, following the view with a slight hand lag. The battery
 * drains while it is on; it flickers when nearly empty. It is the one shadow
 * caster in the dark areas (performance budget: at most 1-2 shadow lights).
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { storyAudio } from '../core/storyAudio';
import type { StoryState } from '../core/state';

export class Flashlight {
  readonly light: THREE.SpotLight;
  private target = new THREE.Object3D();
  on = false;
  private aim = new THREE.Vector3();
  private aimInit = false;
  private flicker = 0;
  private tmp = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  /** Brightness scale (dimmer indoors where surfaces are close). */
  scale = 1;

  constructor() {
    const l = new THREE.SpotLight(0xfff1dc, 0, 38, 0.44, 0.55, 1.7);
    l.castShadow = true;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.camera.near = 0.25;
    l.shadow.camera.far = 38;
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.04;
    l.target = this.target;
    this.light = l;
  }

  /** Moves the light into the scene being drawn. */
  attach(scene: THREE.Scene): void {
    if (this.light.parent !== scene) {
      scene.add(this.light);
      scene.add(this.target);
    }
    this.aimInit = false;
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
    // the light stays in the scene (visible) so materials never recompile; off = intensity 0
    if (!has || !s) {
      this.light.intensity = 0;
      this.light.shadow.autoUpdate = false;
      return;
    }
    if (this.on && active) s.flashlight = Math.max(0, s.flashlight - dt / CONFIG.story.flashlightLife);
    if (s.flashlight <= 0) this.on = false;
    // position: right of and below the eye
    camera.getWorldDirection(this.fwd);
    const right = this.tmp.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.light.position.copy(camera.position).addScaledVector(right, 0.22).add(new THREE.Vector3(0, -0.2, 0)).addScaledVector(this.fwd, 0.15);
    // aim lags a little behind the view (hand-held)
    const want = this.tmp.copy(camera.position).addScaledVector(this.fwd, 12);
    if (!this.aimInit) {
      this.aim.copy(want);
      this.aimInit = true;
    }
    this.aim.lerp(want, 1 - Math.exp(-14 * dt));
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
    this.light.intensity = this.on ? 70 * k * this.scale : 0;
  }
}
