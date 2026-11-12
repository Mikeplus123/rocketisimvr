/**
 * Dev page `/?gallery`: every kit model on a grid under neutral light, in
 * four views (facility kit, field kit + rocket parts, the pad, the whole site).
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildPadSite } from '../flight/padSite';
import { PART_LIST } from '../parts/catalog';
import { createPartModel } from '../parts/partFactory';
import { LIB } from '../world/materials';
import { FACILITY_KIT, FIELD_KIT } from './props';

interface View {
  scene: THREE.Scene;
  cam: THREE.OrthographicCamera;
  box: THREE.Box3;
  dir: THREE.Vector3;
  /** Viewport in fractions of the window: x, y (from the bottom), w, h. */
  rect: [number, number, number, number];
}

function label(text: string, h: number): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const x = c.getContext('2d')!;
  x.font = '600 34px "Segoe UI", Arial, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillStyle = '#16181c';
  x.fillText(text.toUpperCase(), 256, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.set(h * 8, h, 1);
  s.renderOrder = 10;
  return s;
}

function frame(v: View, aspect: number): void {
  const { cam, box } = v;
  const c = box.getCenter(new THREE.Vector3());
  cam.position.copy(c).addScaledVector(v.dir.clone().normalize(), 2000);
  cam.up.set(0, 1, 0);
  cam.lookAt(c);
  cam.updateMatrixWorld(true);
  const p = new THREE.Vector3();
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(cam.matrixWorldInverse);
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  let w = (x1 - x0) * 1.05;
  let h = (y1 - y0) * 1.05;
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  cam.left = cx - w / 2;
  cam.right = cx + w / 2;
  cam.top = cy + h / 2;
  cam.bottom = cy - h / 2;
  cam.near = 1;
  cam.far = 6000;
  cam.updateProjectionMatrix();
}

export function runGallery(canvas: HTMLCanvasElement): void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const ground = new THREE.MeshStandardMaterial({ color: 0x9a9fa5, roughness: 0.95 });

  const make = (rect: View['rect'], dir: [number, number, number], floor = true): View => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x7d848b);
    scene.environment = env;
    scene.environmentIntensity = 0.7;
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(6, 12, 9);
    scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x80858a, 0.9));
    if (floor) {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), ground);
      g.rotation.x = -Math.PI / 2;
      g.position.y = -0.002;
      scene.add(g);
    }
    return { scene, cam: new THREE.OrthographicCamera(), box: new THREE.Box3(), dir: new THREE.Vector3(...dir), rect };
  };

  // ---- facility kit: a grid of 3.8 m cells
  const a = make([0, 0.5, 0.6, 0.5], [0.5, 0.55, 1]);
  FACILITY_KIT.forEach(([name, build], i) => {
    const m = build();
    m.position.set(((i % 8) - 3.5) * 3.8, 0, Math.floor(i / 8) * 5.2);
    const l = label(name, 0.3);
    l.position.set(m.position.x, 0.2, m.position.z + 1.9);
    a.scene.add(m, l);
  });
  a.box.set(new THREE.Vector3(-15.5, 0, -1.5), new THREE.Vector3(15.5, 3.2, 12.6));

  // ---- field kit + rocket parts: packed in two rows
  const b = make([0, 0, 0.6, 0.5], [0.45, 0.5, 1]);
  const row = (items: Array<[string, THREE.Object3D]>, z: number, gap: number, lh: number): void => {
    const boxes = items.map(([, o]) => new THREE.Box3().setFromObject(o));
    const total = boxes.reduce((s, bb) => s + (bb.max.x - bb.min.x) + gap, -gap);
    let x = -total / 2;
    items.forEach(([name, o], i) => {
      const bb = boxes[i];
      o.position.x += x - bb.min.x;
      o.position.z += z;
      const l = label(name, lh);
      l.position.set(x + (bb.max.x - bb.min.x) / 2, lh * 0.6, z + bb.max.z + lh * 1.6);
      b.scene.add(o, l);
      x += bb.max.x - bb.min.x + gap;
      b.box.expandByObject(o);
    });
  };
  row(FIELD_KIT.map(([n, f]) => [n, f()] as [string, THREE.Object3D]), 6, 1.6, 0.42);
  row(PART_LIST.map((d) => {
    const m = createPartModel(d.id);
    m.position.y = d.height / 2;
    return [d.id.replace(/^(engine|tank)-/, ''), m] as [string, THREE.Object3D];
  }), -6, 0.9, 0.42);
  b.box.expandByScalar(0.6);

  // ---- the pad (close) and the whole site (wide)
  const padScene = (rect: View['rect'], half: number, top: number): View => {
    const v = make(rect, [1, 0.42, 1.25], false);
    const site = buildPadSite(46, 1.9, { y: 40, r: 1.2 });
    site.group.position.y = 8;
    const g = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), ground);
    g.rotation.x = -Math.PI / 2;
    g.position.y = -0.7;
    const L = LIB();
    const rocket = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 41, 32), L.enamelWhite);
    rocket.position.y = 8 + 20.5;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.85, 5, 32), L.enamelWhite);
    nose.position.y = 8 + 43.5;
    v.scene.add(site.group, g, rocket, nose);
    v.box.set(new THREE.Vector3(-half, 0, -half), new THREE.Vector3(half, top, half));
    return v;
  };
  const c = padScene([0.6, 0.32, 0.4, 0.68], 21, 66);
  const d = padScene([0.6, 0, 0.4, 0.32], 82, 150);
  const views = [a, b, c, d];

  const draw = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    renderer.setScissorTest(true);
    for (const v of views) {
      const [rx, ry, rw, rh] = v.rect;
      const vw = Math.round(rw * w) - 2;
      const vh = Math.round(rh * h) - 2;
      frame(v, vw / vh);
      renderer.setViewport(Math.round(rx * w) + 1, Math.round(ry * h) + 1, vw, vh);
      renderer.setScissor(Math.round(rx * w) + 1, Math.round(ry * h) + 1, vw, vh);
      renderer.render(v.scene, v.cam);
    }
  };
  // drag to turn the views around
  let drag = false;
  window.addEventListener('pointerdown', () => (drag = true));
  window.addEventListener('pointerup', () => (drag = false));
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    for (const v of views) v.dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), -e.movementX * 0.006);
    draw();
  });
  window.addEventListener('resize', draw);
  draw();
  (window as unknown as { __game: object }).__game = { gallery: true };
}
