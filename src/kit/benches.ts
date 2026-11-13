/**
 * Repair workbench (hero model): a heavy steel bench with a thick worn
 * wooden top, lower shelf with toolboxes, pegboard back with outlined tools,
 * bench vise, clamp lamp, power strip with cables, scattered tools and grease
 * stains. Local frame: the bench runs along X, the pegboard is at -Z, the
 * user stands at +Z. Origin on the floor in the middle of the bench.
 */
import * as THREE from 'three';
import { GeoBatch, bevelBox, cyl, lathe, pipe, rawBox } from '../parts/geo';
import { makeCanvas, rng } from '../parts/textures';
import { kitMaterial } from './kit';

const H = Math.PI / 2;
export const BENCH = { length: 2.7, depth: 0.9, top: 0.95 };

let mats: Record<string, THREE.Material> | null = null;

function tex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, rx = 1, ry = 1): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(w, h);
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 8;
  return t;
}

function benchMats(): Record<string, THREE.Material> {
  if (mats) return mats;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const r = rng(11);
  const wood = tex(512, 256, (c) => {
    // planks along X with grain, dents, burn rings and oil soaked in
    for (let p = 0; p < 4; p++) {
      c.fillStyle = ['#8a6a44', '#7e5f3c', '#917048', '#775836'][p];
      c.fillRect(0, p * 64, 512, 64);
      for (let i = 0; i < 70; i++) {
        c.strokeStyle = `rgba(40,24,10,${0.08 + r() * 0.18})`;
        c.lineWidth = 0.6 + r();
        const y = p * 64 + r() * 64;
        c.beginPath();
        c.moveTo(0, y);
        c.bezierCurveTo(170, y + (r() - 0.5) * 8, 340, y + (r() - 0.5) * 8, 512, y + (r() - 0.5) * 4);
        c.stroke();
      }
      c.fillStyle = 'rgba(20,12,6,0.7)';
      c.fillRect(0, p * 64, 512, 1.5);
    }
    for (let i = 0; i < 60; i++) {
      c.strokeStyle = `rgba(230,210,180,${0.1 + r() * 0.25})`;
      c.lineWidth = 0.7;
      const x = r() * 512;
      const y = r() * 256;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + (r() - 0.5) * 60, y + (r() - 0.5) * 30);
      c.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const x = r() * 512;
      const y = r() * 256;
      const g = c.createRadialGradient(x, y, 0, x, y, 14 + r() * 34);
      g.addColorStop(0, 'rgba(14,10,8,0.75)');
      g.addColorStop(1, 'rgba(14,10,8,0)');
      c.fillStyle = g;
      c.fillRect(x - 60, y - 60, 120, 120);
    }
    for (let i = 0; i < 3; i++) {
      c.strokeStyle = 'rgba(25,14,8,0.55)';
      c.lineWidth = 3;
      c.beginPath();
      c.arc(80 + r() * 380, 40 + r() * 180, 15, 0, Math.PI * 2);
      c.stroke();
    }
  });
  const peg = tex(512, 256, (c) => {
    c.fillStyle = '#b9a47c';
    c.fillRect(0, 0, 512, 256);
    c.fillStyle = '#3a2f20';
    for (let y = 8; y < 256; y += 16) for (let x = 8; x < 512; x += 16) {
      c.beginPath();
      c.arc(x, y, 2.2, 0, Math.PI * 2);
      c.fill();
    }
    // painted tool outlines (a shadow board): wrench, hammer, three screwdrivers, pliers, saw, one empty hook
    c.strokeStyle = '#b3261e';
    c.fillStyle = 'rgba(179,38,30,0.16)';
    c.lineWidth = 3;
    const outline = (pts: number[]) => {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) (i ? c.lineTo(pts[i], pts[i + 1]) : c.moveTo(pts[i], pts[i + 1]));
      c.closePath();
      c.fill();
      c.stroke();
    };
    outline([30, 40, 58, 40, 62, 60, 52, 66, 52, 190, 36, 190, 36, 66, 26, 60]);
    outline([90, 36, 150, 36, 150, 66, 128, 66, 128, 200, 112, 200, 112, 66, 90, 66]);
    for (let i = 0; i < 3; i++) outline([180 + i * 34, 40, 196 + i * 34, 40, 196 + i * 34, 100, 191 + i * 34, 100, 191 + i * 34, 190, 185 + i * 34, 190, 185 + i * 34, 100, 180 + i * 34, 100]);
    outline([296, 40, 312, 40, 318, 120, 330, 200, 316, 200, 304, 130, 292, 200, 278, 200, 290, 120]);
    outline([350, 50, 490, 50, 490, 120, 474, 120, 474, 72, 366, 72, 366, 150, 350, 150]);
    outline([400, 150, 440, 150, 440, 215, 400, 215]);
    c.fillStyle = '#b3261e';
    c.font = '700 14px Arial';
    c.fillText('RETURN TOOLS', 392, 240);
  });
  mats = {
    bWood: std({ map: wood, color: 0xffffff, roughness: 0.82, metalness: 0 }),
    bWoodEdge: std({ color: 0x5c452c, roughness: 0.85 }),
    bPeg: std({ map: peg, color: 0xffffff, roughness: 0.9 }),
    bFrame: std({ color: 0x2f3d4a, roughness: 0.55, metalness: 0.55 }),
    bSheet: std({ color: 0x55606a, roughness: 0.5, metalness: 0.6 }),
    bRed: std({ color: 0xa3221a, roughness: 0.45, metalness: 0.35 }),
    bVise: std({ color: 0x24507a, roughness: 0.5, metalness: 0.45 }),
    bTool: std({ color: 0xb6babe, roughness: 0.28, metalness: 0.92 }),
    bHandle: std({ color: 0xd98a12, roughness: 0.6 }),
    bHandleRed: std({ color: 0xb3261e, roughness: 0.6 }),
    bRubber: std({ color: 0x111112, roughness: 0.95 }),
    bMeter: std({ color: 0xe0b010, roughness: 0.6 }),
    bRag: std({ color: 0x7c2f28, roughness: 1 }),
    bStain: std({ color: 0x0a0806, roughness: 0.35, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    bSwitch: std({ color: 0x300000, emissive: 0xff3a20, emissiveIntensity: 1.6 }),
  };
  return mats;
}

export interface WorkbenchModel {
  group: THREE.Group;
  /** Lamp bulb / shade inner: emissiveIntensity follows the workbench circuit. */
  bulb: THREE.MeshStandardMaterial;
  /** Local position of the lamp head and where it shines. */
  lampPos: THREE.Vector3;
  lampAim: THREE.Vector3;
}

function stain(b: GeoBatch, x: number, y: number, z: number, r: number, sx = 1): void {
  const g = new THREE.CircleGeometry(r, 14);
  g.scale(sx, 1, 1);
  b.add('bStain', g, { x, y, z, rx: -H, ry: x * 3 });
}

export function workbenchModel(): WorkbenchModel {
  const m = benchMats();
  const bulb = new THREE.MeshStandardMaterial({ color: 0x4a4030, emissive: 0xffe0b0, emissiveIntensity: 0, roughness: 0.4 });
  const b = new GeoBatch();
  const L = BENCH.length;
  const D = BENCH.depth;
  const T = BENCH.top;
  // ---- frame: four box-section legs with feet, stretchers, diagonal braces
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.add('bFrame', bevelBox(0.09, T - 0.09, 0.09, 0.012), { x: sx * (L / 2 - 0.1), y: (T - 0.09) / 2, z: sz * (D / 2 - 0.08) });
    b.add('bSheet', bevelBox(0.16, 0.012, 0.16, 0.004), { x: sx * (L / 2 - 0.1), y: 0.006, z: sz * (D / 2 - 0.08) });
    b.add('bTool', cyl(0.012, 0.012, 0.016, 6), { x: sx * (L / 2 - 0.1) + sx * 0.05, y: 0.018, z: sz * (D / 2 - 0.08) });
  }
  for (const sz of [-1, 1]) {
    b.add('bFrame', bevelBox(L - 0.2, 0.07, 0.05, 0.01), { y: T - 0.13, z: sz * (D / 2 - 0.08) });
    b.add('bFrame', bevelBox(L - 0.2, 0.05, 0.05, 0.01), { y: 0.24, z: sz * (D / 2 - 0.08) });
  }
  for (const sx of [-1, 1]) {
    b.add('bFrame', bevelBox(0.05, 0.07, D - 0.2, 0.01), { x: sx * (L / 2 - 0.1), y: T - 0.13 });
    b.add('bFrame', bevelBox(0.05, 0.05, D - 0.2, 0.01), { x: sx * (L / 2 - 0.1), y: 0.24 });
    b.add('bFrame', rawBox(0.03, 0.78, 0.03), { x: sx * (L / 2 - 0.1), y: 0.56, z: -D / 2 + 0.3, rx: 0.75 });
  }
  // ---- top: thick wooden slab (worn texture), steel front edge with bolts
  b.add('bWood', bevelBox(L, 0.09, D, 0.012), { y: T - 0.045 });
  b.add('bSheet', bevelBox(L + 0.01, 0.05, 0.012, 0.003), { y: T - 0.04, z: D / 2 + 0.004 });
  for (let i = 0; i < 7; i++) b.add('bTool', cyl(0.009, 0.009, 0.008, 6), { x: -L / 2 + 0.15 + i * ((L - 0.3) / 6), y: T - 0.04, z: D / 2 + 0.012, rx: H });
  // ---- lower shelf with two toolboxes (one open), an oil can and a coiled hose
  b.add('bSheet', bevelBox(L - 0.24, 0.02, D - 0.2, 0.005), { y: 0.275 });
  b.add('bRed', bevelBox(0.62, 0.26, 0.32, 0.02), { x: -0.75, y: 0.415, z: 0.02 });
  b.add('bRed', bevelBox(0.64, 0.05, 0.34, 0.015), { x: -0.75, y: 0.565, z: 0.02 });
  b.add('bTool', bevelBox(0.2, 0.02, 0.03, 0.006), { x: -0.75, y: 0.61, z: 0.02 });
  for (const dx of [-0.2, 0.2]) b.add('bTool', bevelBox(0.05, 0.06, 0.012, 0.003), { x: -0.75 + dx, y: 0.5, z: 0.186 });
  b.add('bRed', bevelBox(0.5, 0.2, 0.28, 0.02), { x: 0.0, y: 0.385, z: 0.0, ry: 0.12 });
  b.add('bRed', bevelBox(0.5, 0.03, 0.28, 0.01), { x: 0.02, y: 0.56, z: -0.18, ry: 0.12, rx: -1.25 });
  b.add('bSheet', rawBox(0.44, 0.02, 0.22), { x: 0.0, y: 0.47, z: 0.0, ry: 0.12 });
  for (let i = 0; i < 5; i++) b.add('bTool', cyl(0.012, 0.012, 0.17, 6), { x: -0.16 + i * 0.075, y: 0.49, z: 0.0, rx: H, ry: 0.12 });
  b.add('bHandle', cyl(0.05, 0.06, 0.16, 12), { x: 0.72, y: 0.365, z: 0.1 });
  b.add('bHandle', new THREE.ConeGeometry(0.05, 0.08, 12), { x: 0.72, y: 0.485, z: 0.1 });
  b.add('bTool', cyl(0.006, 0.006, 0.14, 6), { x: 0.76, y: 0.56, z: 0.1, rz: -0.6 });
  b.add('bRubber', new THREE.TorusGeometry(0.13, 0.022, 8, 24), { x: 0.98, y: 0.31, z: -0.08, rx: H });
  b.add('bRubber', new THREE.TorusGeometry(0.12, 0.022, 8, 24), { x: 0.98, y: 0.35, z: -0.08, rx: H });
  // ---- pegboard back panel on two uprights, with tools hanging on their outlines
  const PY = T + 0.5;
  for (const sx of [-1, 1]) b.add('bFrame', bevelBox(0.06, 1.0, 0.05, 0.01), { x: sx * (L / 2 - 0.1), y: T + 0.48, z: -D / 2 + 0.03 });
  b.add('bPeg', rawBox(L - 0.1, 0.96, 0.02), { y: PY, z: -D / 2 + 0.065 });
  b.add('bFrame', bevelBox(L - 0.04, 0.04, 0.06, 0.008), { y: T + 1.0, z: -D / 2 + 0.05 });
  const pz = -D / 2 + 0.085;
  const u = (px: number) => -(L - 0.1) / 2 + (px / 512) * (L - 0.1);
  const v = (py: number) => PY + 0.48 - (py / 256) * 0.96;
  // wrench
  b.add('bTool', bevelBox(0.05, 0.46, 0.012, 0.004), { x: u(44), y: v(128), z: pz });
  b.add('bTool', new THREE.TorusGeometry(0.045, 0.014, 6, 12, Math.PI * 1.5), { x: u(44), y: v(50), z: pz, rz: -0.8 });
  // hammer
  b.add('bHandle', cyl(0.016, 0.02, 0.5, 8), { x: u(120), y: v(134), z: pz + 0.012 });
  b.add('bTool', bevelBox(0.2, 0.07, 0.06, 0.012), { x: u(120), y: v(51), z: pz + 0.02 });
  // screwdrivers (the middle one is missing: only its outline is left)
  for (const i of [0, 2]) {
    b.add(i ? 'bHandleRed' : 'bHandle', cyl(0.02, 0.016, 0.2, 8), { x: u(188 + i * 34), y: v(70), z: pz + 0.012 });
    b.add('bTool', cyl(0.005, 0.005, 0.32, 6), { x: u(188 + i * 34), y: v(145), z: pz + 0.012 });
  }
  // pliers
  for (const s of [-1, 1]) {
    b.add('bHandleRed', bevelBox(0.022, 0.32, 0.014, 0.004), { x: u(304) + s * 0.04, y: v(160), z: pz + 0.008, rz: s * 0.14 });
    b.add('bTool', bevelBox(0.02, 0.26, 0.012, 0.004), { x: u(304) + s * 0.015, y: v(80), z: pz + 0.008, rz: s * -0.05 });
  }
  // hacksaw
  b.add('bTool', bevelBox(0.7, 0.03, 0.012, 0.004), { x: u(420), y: v(61), z: pz });
  b.add('bTool', bevelBox(0.03, 0.26, 0.012, 0.004), { x: u(482), y: v(85), z: pz });
  b.add('bHandle', bevelBox(0.05, 0.3, 0.03, 0.01), { x: u(358), y: v(100), z: pz + 0.006 });
  b.add('bTool', rawBox(0.62, 0.012, 0.003), { x: u(420), y: v(118), z: pz });
  // tape roll on a hook
  b.add('bRubber', new THREE.TorusGeometry(0.06, 0.03, 8, 18), { x: u(420), y: v(182), z: pz + 0.03 });
  for (const hx of [44, 120, 188, 222, 256, 304, 420]) b.add('bTool', cyl(0.004, 0.004, 0.05, 5), { x: u(hx), y: v(36), z: pz + 0.01, rx: H });
  // ---- bench vise on the left front corner
  const vx = -L / 2 + 0.3;
  const vz = D / 2 - 0.2;
  b.add('bVise', bevelBox(0.2, 0.03, 0.24, 0.008), { x: vx, y: T + 0.015, z: vz });
  b.add('bVise', bevelBox(0.11, 0.12, 0.2, 0.02), { x: vx, y: T + 0.09, z: vz - 0.01 });
  b.add('bVise', bevelBox(0.15, 0.1, 0.05, 0.012), { x: vx, y: T + 0.19, z: vz - 0.06 });
  b.add('bVise', bevelBox(0.15, 0.1, 0.05, 0.012), { x: vx, y: T + 0.19, z: vz + 0.08 });
  b.add('bVise', bevelBox(0.08, 0.07, 0.2, 0.012), { x: vx, y: T + 0.1, z: vz + 0.14 });
  for (const dz of [-0.033, 0.053]) b.add('bTool', rawBox(0.15, 0.05, 0.008), { x: vx, y: T + 0.215, z: vz + dz });
  b.add('bTool', cyl(0.014, 0.014, 0.34, 10), { x: vx, y: T + 0.09, z: vz + 0.12, rx: H });
  b.add('bTool', cyl(0.007, 0.007, 0.24, 8), { x: vx, y: T + 0.09, z: vz + 0.29, rz: H + 0.5 });
  for (const s of [-1, 1]) b.add('bTool', new THREE.SphereGeometry(0.012, 8, 6), { x: vx + s * 0.105, y: T + 0.09 + s * 0.057, z: vz + 0.29 });
  b.add('bVise', bevelBox(0.07, 0.03, 0.07, 0.008), { x: vx, y: T + 0.165, z: vz - 0.13 });
  // ---- clamp lamp at the back right: clamp, two-part arm with a spring, shade
  const lx = L / 2 - 0.35;
  const lz = -D / 2 + 0.16;
  b.add('bFrame', bevelBox(0.07, 0.1, 0.06, 0.01), { x: lx, y: T + 0.03, z: lz });
  b.add('bTool', cyl(0.008, 0.008, 0.1, 6), { x: lx, y: T - 0.1, z: lz });
  b.add('bTool', cyl(0.009, 0.009, 0.5, 8), { x: lx - 0.08, y: T + 0.3, z: lz + 0.04, rz: 0.33, rx: 0.16 });
  b.add('bTool', cyl(0.009, 0.009, 0.46, 8), { x: lx - 0.36, y: T + 0.6, z: lz + 0.13, rz: 1.15, rx: 0.2 });
  b.add('bTool', cyl(0.014, 0.014, 0.03, 8), { x: lx - 0.16, y: T + 0.535, z: lz + 0.08, rx: H });
  const lamp = new THREE.Vector3(lx - 0.6, T + 0.66, lz + 0.2);
  b.add('bFrame', lathe([[0.03, 0.1], [0.05, 0.08], [0.115, -0.04], [0.12, -0.05]], { segments: 18 }), { x: lamp.x, y: lamp.y, z: lamp.z, rz: -0.35, rx: 0.3 });
  b.add('bulb', new THREE.SphereGeometry(0.04, 12, 8), { x: lamp.x + 0.008, y: lamp.y - 0.02, z: lamp.z + 0.008 });
  // ---- power strip with a lit switch and cables (to the lamp, to a soldering station, down to the floor)
  b.add('enamelWhite', bevelBox(0.42, 0.04, 0.06, 0.008), { x: 0.5, y: T + 0.02, z: -D / 2 + 0.16 });
  for (let i = 0; i < 4; i++) b.add('bRubber', rawBox(0.045, 0.004, 0.035), { x: 0.36 + i * 0.075, y: T + 0.042, z: -D / 2 + 0.16 });
  b.add('bSwitch', bevelBox(0.03, 0.012, 0.02, 0.003), { x: 0.68, y: T + 0.046, z: -D / 2 + 0.16 });
  for (const i of [0, 2]) b.add('bRubber', bevelBox(0.04, 0.035, 0.03, 0.006), { x: 0.36 + i * 0.075, y: T + 0.06, z: -D / 2 + 0.16 });
  b.add('bRubber', pipe([[0.36, T + 0.07, -D / 2 + 0.16], [0.5, T + 0.12, -D / 2 + 0.1], [0.8, T + 0.03, -D / 2 + 0.12], [lx, T + 0.02, lz + 0.05]], 0.006, 20, 5));
  b.add('bRubber', pipe([[0.51, T + 0.07, -D / 2 + 0.16], [0.4, T + 0.02, -0.1], [0.1, T + 0.012, 0.05], [-0.1, T + 0.012, 0.0]], 0.005, 20, 5));
  b.add('bRubber', pipe([[0.72, T + 0.02, -D / 2 + 0.16], [0.95, T + 0.02, -D / 2 + 0.1], [L / 2 - 0.02, T - 0.1, -D / 2 + 0.06], [L / 2 + 0.02, 0.4, -D / 2 + 0.02], [L / 2 + 0.2, 0.02, -D / 2 + 0.0]], 0.008, 24, 5));
  // soldering station + iron in its spring stand
  b.add('bVise', bevelBox(0.14, 0.09, 0.12, 0.012), { x: -0.14, y: T + 0.045, z: -0.02 });
  b.add('bSwitch', rawBox(0.02, 0.012, 0.004), { x: -0.18, y: T + 0.06, z: 0.041 });
  b.add('bRubber', cyl(0.018, 0.018, 0.012, 10), { x: -0.11, y: T + 0.05, z: 0.042, rx: H });
  b.add('bTool', new THREE.TorusGeometry(0.02, 0.004, 5, 14), { x: 0.06, y: T + 0.05, z: 0.1, ry: H, rx: 0.3 });
  b.add('bHandle', cyl(0.012, 0.01, 0.12, 8), { x: 0.14, y: T + 0.08, z: 0.1, rz: H - 0.35 });
  b.add('bTool', cyl(0.004, 0.002, 0.1, 6), { x: 0.04, y: T + 0.04, z: 0.1, rz: H - 0.35 });
  // ---- scattered tools: wrench, screwdriver, multimeter with leads, bolts and nuts, rag, mug, a part being fixed
  b.add('bTool', bevelBox(0.3, 0.012, 0.035, 0.004), { x: -0.55, y: T + 0.008, z: 0.22, ry: 0.5 });
  b.add('bTool', new THREE.TorusGeometry(0.03, 0.01, 6, 12, Math.PI * 1.5), { x: -0.42, y: T + 0.008, z: 0.15, rx: H, ry: 0.5 });
  b.add('bHandleRed', cyl(0.015, 0.012, 0.11, 8), { x: 0.52, y: T + 0.016, z: 0.28, rz: H, ry: -0.6 });
  b.add('bTool', cyl(0.004, 0.004, 0.16, 6), { x: 0.6, y: T + 0.016, z: 0.39, rz: H, ry: -0.6 + H * 0 });
  b.add('bMeter', bevelBox(0.09, 0.035, 0.16, 0.012), { x: 0.9, y: T + 0.018, z: 0.16, ry: -0.25 });
  b.add('glass', rawBox(0.06, 0.004, 0.04), { x: 0.89, y: T + 0.037, z: 0.12, ry: -0.25 });
  b.add('bRubber', cyl(0.022, 0.022, 0.012, 12), { x: 0.905, y: T + 0.04, z: 0.19 });
  b.add('bHandleRed', pipe([[0.92, T + 0.03, 0.24], [0.98, T + 0.012, 0.34], [0.86, T + 0.01, 0.4], [0.74, T + 0.01, 0.36]], 0.004, 16, 5));
  b.add('bRubber', pipe([[0.89, T + 0.03, 0.24], [0.84, T + 0.012, 0.3], [0.7, T + 0.01, 0.26], [0.62, T + 0.01, 0.16]], 0.004, 16, 5));
  const r = rng(3);
  for (let i = 0; i < 9; i++) b.add('bTool', cyl(0.008, 0.008, 0.008 + r() * 0.02, 6), { x: -0.02 + r() * 0.3, y: T + 0.006, z: 0.22 + r() * 0.16, rz: r() > 0.5 ? H : 0, ry: r() * 3 });
  const rag = new THREE.SphereGeometry(0.1, 10, 6);
  rag.scale(1.3, 0.16, 0.9);
  b.add('bRag', rag, { x: -0.92, y: T + 0.014, z: -0.12, ry: 0.4 });
  b.add('enamelWhite', cyl(0.04, 0.035, 0.09, 12), { x: 1.12, y: T + 0.045, z: -0.14 });
  b.add('enamelWhite', new THREE.TorusGeometry(0.025, 0.007, 6, 10, Math.PI), { x: 1.16, y: T + 0.045, z: -0.14, rz: -H });
  // ---- grease: stains on the top, drips on the floor
  stain(b, -0.4, T + 0.002, 0.05, 0.13, 1.6);
  stain(b, 0.35, T + 0.002, 0.25, 0.09, 1.2);
  stain(b, 0.75, T + 0.002, -0.2, 0.07);
  stain(b, -0.9, 0.004, 0.75, 0.3, 1.5);
  stain(b, 0.4, 0.004, 0.9, 0.2, 1.2);
  stain(b, 1.0, 0.004, 0.62, 0.12);
  // ---- stool
  const sx = 0.55;
  const sz = 1.0;
  b.add('bRubber', cyl(0.17, 0.17, 0.05, 16), { x: sx, y: 0.62, z: sz });
  b.add('bTool', cyl(0.02, 0.02, 0.3, 8), { x: sx, y: 0.45, z: sz });
  for (let i = 0; i < 4; i++) b.add('bFrame', cyl(0.012, 0.012, 0.5, 6), { x: sx + Math.cos(i * H + 0.4) * 0.12, y: 0.24, z: sz + Math.sin(i * H + 0.4) * 0.12, rz: Math.cos(i * H + 0.4) * -0.35, rx: Math.sin(i * H + 0.4) * 0.35 });
  b.add('bTool', new THREE.TorusGeometry(0.16, 0.008, 6, 20), { x: sx, y: 0.2, z: sz, rx: H });

  const group = b.build((k) => (k === 'bulb' ? bulb : m[k] ?? kitMaterial(k)), true);
  group.name = 'repair-workbench';
  group.traverse((o) => {
    if (o.userData.matKey === 'bStain') o.castShadow = false;
  });
  return { group, bulb, lampPos: lamp, lampAim: new THREE.Vector3(lamp.x - 0.25, T, lamp.z + 0.25) };
}
