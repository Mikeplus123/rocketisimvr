/**
 * Renderer + post-processing. Quality presets control shadows, pixel ratio
 * and whether the effect chain (bloom, SMAA, vignette) runs at all.
 */
import * as THREE from 'three';
import {
  BloomEffect, ClearPass, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset,
  ToneMappingEffect, ToneMappingMode, VignetteEffect,
} from 'postprocessing';
import { CONFIG, type Quality } from '../config';

export class RenderSystem {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** What is being drawn right now (the hangar by default, the flight scene in flight). */
  private viewScene: THREE.Scene = this.scene;
  viewCamera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private quality: Quality = 'medium';
  private qualityListeners: Array<(q: Quality) => void> = [];
  /** Held-item overlay (own scene + camera, drawn over the world after a depth clear). */
  private overlay: { scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;
  private overlayPasses: Array<{ enabled: boolean }> = [];
  private overlayPass: RenderPass | null = null;
  overlayOn = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      // real-scale flight: 0.2 m to tens of thousands of km in one depth buffer
      logarithmicDepthBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMappingExposure = CONFIG.graphics.exposure;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;

    this.camera = new THREE.PerspectiveCamera(CONFIG.player.baseFov, 1, 0.08, 4000);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.viewCamera = this.camera;

    window.addEventListener('resize', () => this.resize());
  }

  onQualityChange(fn: (q: Quality) => void): void {
    this.qualityListeners.push(fn);
  }

  get currentQuality(): Quality {
    return this.quality;
  }

  applyQuality(q: Quality): void {
    this.quality = q;
    const preset = CONFIG.graphics[q];
    // Never supersample beyond the display; "low" renders below native.
    const dpr = window.devicePixelRatio || 1;
    const ratio = preset.pixelRatio < 1 ? preset.pixelRatio : Math.min(preset.pixelRatio, Math.max(1, dpr));
    this.renderer.setPixelRatio(ratio);
    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.needsUpdate = true;

    this.composer?.dispose();
    this.composer = null;
    if (preset.post) {
      // Tone mapping is done by the effect chain so bloom works on HDR values.
      this.renderer.toneMapping = THREE.NoToneMapping;
      const composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
      composer.addPass(new RenderPass(this.viewScene, this.viewCamera));
      this.overlayPasses = [];
      if (this.overlay) {
        const clear = new ClearPass(false, true, false);
        const pass = new RenderPass(this.overlay.scene, this.overlay.camera);
        pass.clear = false;
        pass.ignoreBackground = true;
        pass.skipShadowMapUpdate = true;
        composer.addPass(clear);
        composer.addPass(pass);
        this.overlayPasses = [clear, pass];
        this.overlayPass = pass;
      }
      const b = CONFIG.graphics.bloom;
      const bloom = new BloomEffect({
        intensity: b.intensity,
        luminanceThreshold: b.threshold,
        luminanceSmoothing: b.smoothing,
        mipmapBlur: true,
        radius: b.radius,
      });
      const vignette = new VignetteEffect({
        offset: CONFIG.graphics.vignette.offset,
        darkness: CONFIG.graphics.vignette.darkness,
      });
      const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
      composer.addPass(new EffectPass(this.viewCamera, bloom, vignette, tone));
      composer.addPass(new EffectPass(this.viewCamera, new SMAAEffect({ preset: SMAAPreset.MEDIUM })));
      this.composer = composer;
    } else {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    }
    this.resize();
    // Materials must recompile when shadows / tone mapping change.
    const scenes = this.viewScene === this.scene ? [this.scene] : [this.scene, this.viewScene];
    for (const sc of scenes) sc.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
      else if (m) m.needsUpdate = true;
    });
    this.qualityListeners.forEach((fn) => fn(q));
  }

  /** WebXR session started / ended: no post-processing, pixel ratio 1, tone mapping in the materials. */
  setXR(on: boolean): void {
    if (on) {
      this.composer?.dispose();
      this.composer = null;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.renderer.shadowMap.autoUpdate = false;
    } else {
      this.renderer.shadowMap.autoUpdate = true;
      this.applyQuality(this.quality);
    }
  }

  resize(): void {
    if (this.renderer.xr.isPresenting) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    if (this.overlay) {
      this.overlay.camera.aspect = w / Math.max(1, h);
      this.overlay.camera.updateProjectionMatrix();
    }
    for (const cam of this.viewCamera === this.camera ? [this.camera] : [this.camera, this.viewCamera]) {
      cam.aspect = w / Math.max(1, h);
      cam.updateProjectionMatrix();
    }
  }

  /** Switches what is drawn (null = back to the hangar). */
  setView(scene: THREE.Scene | null, camera: THREE.PerspectiveCamera | null): void {
    const sc = scene ?? this.scene;
    const cam = camera ?? this.camera;
    if (sc === this.viewScene && cam === this.viewCamera) return;
    this.viewScene = sc;
    this.viewCamera = cam;
    cam.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    cam.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setMainScene(sc);
      this.composer.setMainCamera(cam);
      // the composer hands the main scene to every pass: give the overlay pass its own back
      if (this.overlayPass && this.overlay) {
        this.overlayPass.mainScene = this.overlay.scene;
        this.overlayPass.mainCamera = this.overlay.camera;
      }
    }
  }

  /** Registers the viewmodel overlay (before applyQuality builds the effect chain). */
  setOverlay(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.overlay = { scene, camera };
  }

  get postEnabled(): boolean {
    return this.composer !== null;
  }

  /** Pass 2 (cockpit / cabin): drawn over the view scene after clearing depth, same camera, no post-processing. */
  second: THREE.Scene | null = null;
  /** Camera of pass 2 when pass 1 (the space scene) has its own. */
  secondCamera: THREE.PerspectiveCamera | null = null;

  render(dt: number): void {
    this.renderer.info.reset();
    if (this.second) {
      const tm = this.renderer.toneMapping;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.render(this.viewScene, this.viewCamera);
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      const cam2 = this.secondCamera ?? this.viewCamera;
      if (!this.renderer.xr.isPresenting && cam2.aspect !== this.viewCamera.aspect) {
        cam2.aspect = this.viewCamera.aspect;
        cam2.updateProjectionMatrix();
      }
      this.renderer.render(this.second, cam2);
      this.renderer.autoClear = true;
      this.renderer.toneMapping = tm;
      return;
    }
    const ov = this.overlayOn && !!this.overlay;
    for (const p of this.overlayPasses) p.enabled = ov;
    if (this.composer) this.composer.render(dt);
    else {
      this.renderer.render(this.viewScene, this.viewCamera);
      if (ov && this.overlay) {
        this.renderer.autoClear = false;
        this.renderer.clearDepth();
        this.renderer.render(this.overlay.scene, this.overlay.camera);
        this.renderer.autoClear = true;
      }
    }
  }
}
