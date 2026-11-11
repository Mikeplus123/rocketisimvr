/**
 * Shop icons: every part is rendered once, offscreen, into a small image.
 */
import * as THREE from 'three';
import { PART_LIST } from './catalog';
import { createPartModel } from './partFactory';

const ICONS = new Map<string, string>();
const SIZE = 192;

export function partIcon(defId: string): string {
  return ICONS.get(defId) ?? '';
}

/** Renders all icons using the game's renderer (call once at load, before the first frame). */
export function renderPartIcons(renderer: THREE.WebGLRenderer, environment: THREE.Texture | null): void {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x071b2c);
  scene.environment = environment;
  scene.environmentIntensity = 0.9;
  scene.add(new THREE.HemisphereLight(0xdfeeff, 0x30363c, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 2.6);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x4fc3f7, 1.4);
  rim.position.set(-4, 2, -3);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 200);
  const prevSize = renderer.getSize(new THREE.Vector2());
  const prevRatio = renderer.getPixelRatio();
  const prevTone = renderer.toneMapping;
  const prevShadows = renderer.shadowMap.enabled;
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = false;

  const box = new THREE.Box3();
  const sphere = new THREE.Sphere();
  for (const def of PART_LIST) {
    const model = createPartModel(def.id);
    scene.add(model);
    box.setFromObject(model).getBoundingSphere(sphere);
    const dist = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(13))) * 1.02;
    const dir = new THREE.Vector3(0.62, 0.38, 0.78).normalize();
    camera.position.copy(sphere.center).addScaledVector(dir, dist);
    camera.lookAt(sphere.center);
    renderer.render(scene, camera);
    try {
      ICONS.set(def.id, renderer.domElement.toDataURL('image/png'));
    } catch {
      ICONS.set(def.id, '');
    }
    scene.remove(model);
  }

  renderer.toneMapping = prevTone;
  renderer.shadowMap.enabled = prevShadows;
  renderer.setPixelRatio(prevRatio);
  renderer.setSize(prevSize.x, prevSize.y, false);
}
