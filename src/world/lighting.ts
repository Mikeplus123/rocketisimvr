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
  key.position.set(16, 70, 18);
  key.target.position.set(0, 0, -6);
  key.castShadow = true;
  const cam = key.shadow.camera;
  cam.left = -46;
  cam.right = 46;
  cam.top = 58;
  cam.bottom = -58;
  cam.near = 5;
  cam.far = 130;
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
  const setVab = (k: number) => {
    if (!story) return;
    hemi.intensity = 0.16 + 0.9 * k;
    hemi.color.setHex(0x9fb4c8);
    hemi.groundColor.setHex(0x5a5650);
    key.intensity = 1.15 * k;
    scene.environmentIntensity = 0.04 + 0.3 * k;
  };
  const setStory = (on: boolean) => {
    story = on;
    day.intensity = on ? 0 : 1.15;
    back.intensity = on ? 0 : 0.35;
    scene.fog = on ? fogNight : fogDay;
    scene.background = on ? new THREE.Color(0x020304) : HORIZON_COLOR.clone();
    if (on) setVab(0);
    else {
      hemi.intensity = 1.9;
      hemi.color.setHex(0xe2eeff);
      hemi.groundColor.setHex(0xb0aa9e);
      key.intensity = 2.0;
      scene.environmentIntensity = 0.6;
      applyQuality(quality);
    }
  };
  return { key, environment, applyQuality, setStory, setVab };
}
