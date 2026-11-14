/**
 * Lighting: reflections from a generated environment map, warm overhead key
 * light (the only shadow caster) and cool daylight from the open doors.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CONFIG, type Quality } from '../config';
import { HORIZON_COLOR } from './environment';

export interface Lighting {
  key: THREE.DirectionalLight;
  environment: THREE.Texture;
  applyQuality(q: Quality): void;
  /**
   * Story darkness: `vab` 0..1 = how much of the VAB lighting is powered
   * (0 = dark, emergency only). Sandbox = setStory(false).
   */
  setStory(on: boolean): void;
  setVab(k: number): void;
  /** Story: extra aurora light through the clerestory windows 0..1 (the control room reveal). */
  setAurora(k: number): void;
  tickShadow(fast: boolean): void;
  /** Story: hemisphere fill of the zone the player is in (the light rig drives it). */
  setAmbient(intensity: number, sky: THREE.Color): void;
}

export function setupLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer): Lighting {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environment = environment;
  scene.environmentIntensity = 0.6;
  scene.background = HORIZON_COLOR.clone();
  scene.fog = new THREE.Fog(HORIZON_COLOR.getHex(), 500, 3200);

  // soft sky / floor bounce
  const hemi = new THREE.HemisphereLight(0xe2eeff, 0xb0aa9e, 1.9);
  scene.add(hemi);

  // warm overhead key light - the single shadow caster
  const key = new THREE.DirectionalLight(0xfff0dc, 2.0);
  // nearly straight down: the thick side walls cast shadows now, a low angle would shade half the floor
  key.position.set(7, 80, 9);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  const cam = key.shadow.camera;
  // covers the side rooms and the entry wing too: their ceilings must block this light
  cam.left = -62;
  cam.right = 62;
  cam.top = 60;
  cam.bottom = -78;
  cam.near = 5;
  cam.far = 140;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.06;
  key.shadow.radius = 3;
  scene.add(key, key.target);

  // cool daylight pouring in through the doors
  const day = new THREE.DirectionalLight(0xbfd8ff, 1.15);
  day.position.set(8, 26, 110);
  day.target.position.set(0, 6, -10);
  scene.add(day, day.target);

  // gentle warm fill from the back so the far side of the rocket is not flat
  const back = new THREE.DirectionalLight(0xffe6c8, 0.35);
  back.position.set(-30, 30, -60);
  scene.add(back);

  let story = false;
  let quality: Quality = 'medium';
  const fogDay = scene.fog;
  const fogNight = new THREE.FogExp2(0x040608, 0.018);
  const applyQuality = (q: Quality) => {
    quality = q;
    const preset = CONFIG.graphics[q];
    key.castShadow = preset.shadows;
    if (preset.shadows && key.shadow.mapSize.x !== preset.shadowMap) {
      key.shadow.mapSize.set(preset.shadowMap, preset.shadowMap);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    }
  };
  let vabK = 0;
  let aurora = 0;
  const keyDark = new THREE.Color(0x7fd8b4);
  const keyLit = new THREE.Color(0xfff0dc);
  const setVab = (k: number) => {
    if (!story) return;
    // dark: a trace of aurora light through the clerestory windows, so the hall reads as silhouettes
    vabK = k;
    key.intensity = 0.035 + 1.8 * aurora * (1 - k) + 1.15 * k;
    key.color.copy(keyDark).lerp(keyLit, Math.min(1, k * 3));
  };
  const setAurora = (k: number) => {
    aurora = k;
    setVab(vabK);
  };
  const setAmbient = (intensity: number, sky: THREE.Color) => {
    if (!story) return;
    hemi.intensity = intensity + 0.14 * aurora;
    hemi.color.copy(sky);
    hemi.groundColor.copy(sky).multiplyScalar(0.45);
    scene.environmentIntensity = 0.02 + 0.32 * Math.min(1, intensity);
  };
  // story: the facility is static, the big directional map is refreshed a few times a second (see tickShadow)
  let shadowFrame = 0;
  const tickShadow = (fast: boolean) => {
    shadowFrame++;
    // the dark hall's key is a trace of aurora (0.035): its shadow is invisible, skip the 300-call pass
    if (!story || key.intensity < 0.06) return;
    if (fast || shadowFrame % 10 === 0) key.shadow.needsUpdate = true;
  };
  const setStory = (on: boolean) => {
    story = on;
    key.shadow.autoUpdate = !on;
    key.shadow.needsUpdate = true;
    day.intensity = on ? 0 : 1.15;
    back.intensity = on ? 0 : 0.35;
    scene.fog = on ? fogNight : fogDay;
    scene.background = on ? new THREE.Color(0x020304) : HORIZON_COLOR.clone();
    if (on) {
      setVab(0);
      hemi.intensity = 0.07;
    } else {
      key.color.copy(keyLit);
      hemi.intensity = 1.9;
      hemi.color.setHex(0xe2eeff);
      hemi.groundColor.setHex(0xb0aa9e);
      key.intensity = 2.0;
      scene.environmentIntensity = 0.6;
      applyQuality(quality);
    }
  };
  return { key, environment, applyQuality, setStory, setVab, setAmbient, setAurora, tickShadow };
}
