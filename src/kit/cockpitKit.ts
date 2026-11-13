/**
 * Cockpit hero models: the eight cockpit modules (pilot seat, control yoke,
 * throttle lever unit, main switch panel, three monitors, guidance computer)
 * and the cockpit workstation - a capsule mock-up frame on a raised platform
 * with a labelled empty socket for every module and a checklist screen.
 *
 * Module models: origin at the mounting point, "front" (what faces the pilot)
 * towards +Z. The same model is used lying in the world, in the hand
 * (scaled down by the viewmodel) and installed in its socket.
 */
import * as THREE from 'three';
import { GeoBatch, bevelBox, cyl, lathe, pipe, rawBox } from '../parts/geo';
import { makeCanvas } from '../parts/textures';
import { kitMaterial } from './kit';

const H = Math.PI / 2;

export type CockpitModuleId = 'seat' | 'wheel' | 'throttle' | 'switches' | 'camera' | 'fuel' | 'nav' | 'guidance';

let mats: Record<string, THREE.Material> | null = null;

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(w, h);
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function screenMat(draw: (c: CanvasRenderingContext2D) => void, glow = 0.9): THREE.MeshStandardMaterial {
  const t = canvasTex(256, 192, (c) => {
    c.fillStyle = '#03080a';
    c.fillRect(0, 0, 256, 192);
    draw(c);
  });
  return new THREE.MeshStandardMaterial({ color: 0x080808, map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: glow, roughness: 0.3 });
}

function kitMats(): Record<string, THREE.Material> {
  if (mats) return mats;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const labels = canvasTex(512, 64, (c) => {
    c.fillStyle = '#d9d6cc';
    c.fillRect(0, 0, 512, 64);
    c.fillStyle = '#1c1e20';
    c.font = '700 20px Consolas, monospace';
    ['MAIN', 'PUMP', 'GUID', 'ARM', 'IGN', 'RCS'].forEach((t, i) => c.fillText(t, 14 + i * 84, 26));
    ['BUS A', 'BUS B', 'CAM', 'NAV', 'AUX', 'TEST'].forEach((t, i) => c.fillText(t, 10 + i * 84, 54));
  });
  mats = {
    kShell: std({ color: 0x8f969c, roughness: 0.55, metalness: 0.35 }),
    kPad: std({ color: 0x3b3a36, roughness: 0.95 }),
    kPadLight: std({ color: 0x6f6a5c, roughness: 0.95 }),
    kStrap: std({ color: 0xc8a020, roughness: 0.85 }),
    kGrip: std({ color: 0x141415, roughness: 0.9 }),
    kPanel: std({ color: 0x33373c, roughness: 0.6, metalness: 0.35 }),
    kPanelFace: std({ color: 0x24272a, roughness: 0.7, metalness: 0.2 }),
    kLabels: std({ map: labels, roughness: 0.8 }),
    kToggle: std({ color: 0xd4d6d8, roughness: 0.25, metalness: 0.9 }),
    kGuard: std({ color: 0xb3261e, roughness: 0.5, metalness: 0.3 }),
    kLampG: std({ color: 0x062008, emissive: 0x40ff70, emissiveIntensity: 1.6 }),
    kLampA: std({ color: 0x201400, emissive: 0xffa020, emissiveIntensity: 1.6 }),
    kLampR: std({ color: 0x200404, emissive: 0xff3020, emissiveIntensity: 1.6 }),
    kKey: std({ color: 0x55595e, roughness: 0.6, metalness: 0.2 }),
    kDeck: std({ color: 0x4a4e52, roughness: 0.7, metalness: 0.5 }),
    kSkin: std({ color: 0xcfd2d0, roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide }),
    kSocket: std({ color: 0xe9b20a, roughness: 0.6, metalness: 0.2 }),
    sCamera: screenMat((c) => {
      c.strokeStyle = '#7fd0ff';
      c.lineWidth = 2;
      c.strokeRect(20, 20, 216, 150);
      c.beginPath();
      c.moveTo(128, 40);
      c.lineTo(110, 150);
      c.lineTo(146, 150);
      c.closePath();
      c.stroke();
      c.fillStyle = '#7fd0ff';
      c.font = '14px Consolas, monospace';
      c.fillText('CAM 1  TAIL', 26, 38);
    }),
    sFuel: screenMat((c) => {
      const cols = ['#6ee7a0', '#6ee7a0', '#ffd166', '#ff5a4f'];
      [140, 120, 80, 40].forEach((h, i) => {
        c.fillStyle = cols[i];
        c.fillRect(34 + i * 52, 170 - h, 30, h);
      });
      c.fillStyle = '#9fe8c0';
      c.font = '14px Consolas, monospace';
      c.fillText('PROPELLANT / ENGINE', 30, 22);
    }),
    sNav: screenMat((c) => {
      c.strokeStyle = '#6ee7a0';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(128, 100, 38, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = '#ffd166';
      c.beginPath();
      c.ellipse(128, 100, 96, 60, 0.3, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = '#9fe8c0';
      c.font = '14px Consolas, monospace';
      c.fillText('ORBIT  AP --  PE --', 26, 22);
    }),
    sGuid: screenMat((c) => {
      c.fillStyle = '#40ff70';
      c.font = '700 40px Consolas, monospace';
      c.fillText('PROG 11', 30, 60);
      c.fillText('+00000', 30, 110);
      c.fillText('+00000', 30, 160);
    }, 1.1),
  };
  return mats;
}

function mat(key: string): THREE.Material {
  return kitMats()[key] ?? kitMaterial(key);
}

function bolts(b: GeoBatch, pts: Array<[number, number, number]>, r = 0.012, axis: 'y' | 'z' = 'y'): void {
  for (const [x, y, z] of pts) b.add('brushedSteel', cyl(r, r, 0.012, 6), { x, y, z, rx: axis === 'z' ? H : 0 });
}

// ------------------------------------------------------------------ modules
/** Contoured shell seat with padding, headrest and a 5-point harness. Faces +Z. */
function seatModel(): THREE.Group {
  const b = new GeoBatch();
  // floor frame: two rails, cross tubes, four feet
  for (const sx of [-1, 1]) {
    b.add('darkMetal', bevelBox(0.05, 0.05, 0.62, 0.01), { x: sx * 0.2, y: 0.05, z: 0.02 });
    for (const sz of [-0.24, 0.26]) b.add('brushedSteel', cyl(0.018, 0.022, 0.26, 8), { x: sx * 0.2, y: 0.2, z: sz, rx: sz < 0 ? -0.12 : 0.1 });
    bolts(b, [[sx * 0.2, 0.08, -0.25], [sx * 0.2, 0.08, 0.28]]);
  }
  b.add('brushedSteel', cyl(0.016, 0.016, 0.44, 8), { y: 0.3, z: 0.24, rz: H });
  b.add('brushedSteel', cyl(0.016, 0.016, 0.44, 8), { y: 0.32, z: -0.22, rz: H });
  // shell: pan with raised sides, reclined back with side wings
  b.add('kShell', bevelBox(0.52, 0.05, 0.5, 0.02), { y: 0.36, z: 0.04, rx: 0.1 });
  for (const sx of [-1, 1]) {
    b.add('kShell', bevelBox(0.05, 0.14, 0.5, 0.02), { x: sx * 0.26, y: 0.42, z: 0.04, rx: 0.1 });
    b.add('kShell', bevelBox(0.05, 0.7, 0.18, 0.02), { x: sx * 0.26, y: 0.8, z: -0.2, rx: -0.2 });
    b.add('kShell', bevelBox(0.06, 0.22, 0.2, 0.02), { x: sx * 0.2, y: 1.27, z: -0.3, rx: -0.2, ry: sx * 0.35 });
  }
  b.add('kShell', bevelBox(0.54, 0.86, 0.045, 0.02), { y: 0.82, z: -0.3, rx: -0.2 });
  b.add('kShell', bevelBox(0.3, 0.26, 0.045, 0.02), { y: 1.3, z: -0.39, rx: -0.2 });
  // padding: seat cushion in two blocks, lumbar, back, headrest
  b.add('kPad', bevelBox(0.44, 0.07, 0.22, 0.03), { y: 0.415, z: 0.15, rx: 0.1 });
  b.add('kPad', bevelBox(0.44, 0.07, 0.2, 0.03), { y: 0.395, z: -0.07, rx: 0.1 });
  b.add('kPadLight', bevelBox(0.4, 0.2, 0.06, 0.03), { y: 0.58, z: -0.2, rx: -0.2 });
  b.add('kPad', bevelBox(0.4, 0.4, 0.06, 0.03), { y: 0.9, z: -0.26, rx: -0.2 });
  b.add('kPad', bevelBox(0.24, 0.18, 0.07, 0.03), { y: 1.29, z: -0.345, rx: -0.2 });
  // 5-point harness: two shoulder straps, two lap straps, crotch strap, round buckle
  for (const sx of [-1, 1]) {
    b.add('kStrap', rawBox(0.045, 0.62, 0.006), { x: sx * 0.1, y: 0.86, z: -0.21, rx: -0.2, rz: sx * -0.06 });
    b.add('kStrap', rawBox(0.2, 0.006, 0.045), { x: sx * 0.14, y: 0.47, z: 0.02, rz: sx * 0.25 });
    b.add('brushedSteel', bevelBox(0.05, 0.03, 0.012, 0.004), { x: sx * 0.1, y: 1.16, z: -0.28, rx: -0.2 });
  }
  b.add('kStrap', rawBox(0.045, 0.006, 0.2), { y: 0.455, z: 0.16, rx: 0.1 });
  b.add('brushedSteel', cyl(0.04, 0.04, 0.02, 14), { y: 0.5, z: 0.04, rx: 0.3 });
  b.add('emergencyRed', cyl(0.02, 0.02, 0.024, 10), { y: 0.5, z: 0.04, rx: 0.3 });
  return b.build(mat, true);
}

/** Control yoke: centre column on a base plate, twin grips with buttons. Grips towards +Z. */
function yokeModel(): THREE.Group {
  const b = new GeoBatch();
  b.add('darkMetal', bevelBox(0.3, 0.03, 0.3, 0.008), { y: 0.015 });
  bolts(b, [[-0.12, 0.034, -0.12], [0.12, 0.034, -0.12], [-0.12, 0.034, 0.12], [0.12, 0.034, 0.12]]);
  b.add('rubber', new THREE.ConeGeometry(0.09, 0.12, 14), { y: 0.09 });
  b.add('brushedSteel', cyl(0.028, 0.034, 0.66, 14), { y: 0.42, rx: 0.12 });
  b.add('kPanel', bevelBox(0.12, 0.1, 0.12, 0.02), { y: 0.76, z: 0.05 });
  // horizontal shaft towards the pilot, then the yoke bar and two grips
  b.add('brushedSteel', cyl(0.022, 0.022, 0.2, 12), { y: 0.77, z: 0.17, rx: H });
  b.add('kPanel', bevelBox(0.36, 0.05, 0.05, 0.015), { y: 0.77, z: 0.27 });
  b.add('kPanel', bevelBox(0.1, 0.07, 0.03, 0.01), { y: 0.77, z: 0.3 });
  b.add('emblem', new THREE.CircleGeometry(0.026, 16), { y: 0.77, z: 0.3155 });
  for (const sx of [-1, 1]) {
    b.add('kPanel', bevelBox(0.05, 0.1, 0.05, 0.015), { x: sx * 0.19, y: 0.8, z: 0.27, rz: sx * -0.3 });
    b.add('kGrip', cyl(0.022, 0.024, 0.16, 12), { x: sx * 0.225, y: 0.9, z: 0.27, rz: sx * -0.12 });
    for (let i = 0; i < 4; i++) b.add('rubber', cyl(0.0245, 0.0245, 0.008, 12), { x: sx * (0.219 + i * 0.004), y: 0.85 + i * 0.03, z: 0.27, rz: sx * -0.12 });
    b.add('kPanel', bevelBox(0.05, 0.035, 0.05, 0.012), { x: sx * 0.236, y: 0.995, z: 0.27, rz: sx * -0.12 });
    b.add(sx > 0 ? 'kLampR' : 'kLampA', cyl(0.009, 0.009, 0.01, 8), { x: sx * 0.236, y: 1.0, z: 0.298, rx: H });
    b.add('kToggle', bevelBox(0.012, 0.03, 0.012, 0.003), { x: sx * 0.222, y: 0.93, z: 0.248 });
  }
  b.add('black', pipe([[0, 0.72, 0], [0.06, 0.5, -0.06], [0.1, 0.1, -0.1], [0.14, 0.03, -0.14]], 0.008, 14, 5));
  return b.build(mat, true);
}

/** Throttle lever unit: pedestal with a slotted rail, detents, lever with a T-grip. */
function throttleModel(): THREE.Group {
  const b = new GeoBatch();
  b.add('darkMetal', bevelBox(0.22, 0.03, 0.34, 0.008), { y: 0.015 });
  bolts(b, [[-0.09, 0.034, -0.14], [0.09, 0.034, -0.14], [-0.09, 0.034, 0.14], [0.09, 0.034, 0.14]]);
  b.add('kPanel', bevelBox(0.16, 0.5, 0.28, 0.02), { y: 0.28 });
  // quadrant: curved top with the lever slot, scale plate with detents
  b.add('kPanel', cyl(0.14, 0.14, 0.16, 20, false), { y: 0.5, rz: H });
  b.add('black', rawBox(0.03, 0.012, 0.26), { y: 0.645 });
  b.add('enamelWhite', rawBox(0.035, 0.004, 0.24), { x: 0.05, y: 0.64 });
  for (let i = 0; i < 6; i++) {
    const a = -0.75 + i * 0.3;
    b.add('black', rawBox(0.03, 0.006, 0.005), { x: 0.05, y: 0.5 + Math.cos(a) * 0.141, z: Math.sin(a) * 0.141, rx: a });
    b.add(i === 5 ? 'kGuard' : 'kToggle', rawBox(0.012, 0.014, 0.012), { x: -0.045, y: 0.5 + Math.cos(a) * 0.143, z: Math.sin(a) * 0.143, rx: a });
  }
  // lever (at ~30 %), T-grip with a thumb latch
  const la = -0.35;
  b.add('brushedSteel', bevelBox(0.014, 0.34, 0.03, 0.004), { y: 0.5 + Math.cos(la) * 0.17, z: Math.sin(la) * 0.17, rx: la });
  b.add('kGrip', cyl(0.022, 0.022, 0.12, 12), { y: 0.5 + Math.cos(la) * 0.35, z: Math.sin(la) * 0.35, rz: H });
  b.add('kGuard', bevelBox(0.03, 0.016, 0.02, 0.004), { x: 0.07, y: 0.5 + Math.cos(la) * 0.35, z: Math.sin(la) * 0.35 });
  // friction knob, label, cable gland
  b.add('kGrip', cyl(0.03, 0.03, 0.03, 12), { x: 0.095, y: 0.5, rz: H });
  b.add('safetyYellow', rawBox(0.004, 0.06, 0.16), { x: -0.082, y: 0.3 });
  b.add('brushedSteel', cyl(0.018, 0.018, 0.04, 8), { y: 0.12, z: -0.15, rx: H });
  b.add('black', pipe([[0, 0.12, -0.17], [0.02, 0.06, -0.24], [0.06, 0.02, -0.3]], 0.009, 10, 5));
  return b.build(mat, true);
}

/** Main switch panel: bezel, rows of toggle switches (some guarded), indicator lights, labels. Face towards +Z. */
function switchPanelModel(): THREE.Group {
  const b = new GeoBatch();
  b.add('kPanel', bevelBox(0.66, 0.44, 0.09, 0.015), { z: -0.045 });
  b.add('kPanelFace', rawBox(0.6, 0.38, 0.006), { z: 0.002 });
  // bezel frame
  for (const sy of [-1, 1]) b.add('darkMetal', bevelBox(0.66, 0.03, 0.02, 0.006), { y: sy * 0.205, z: 0.008 });
  for (const sx of [-1, 1]) b.add('darkMetal', bevelBox(0.03, 0.44, 0.02, 0.006), { x: sx * 0.315, z: 0.008 });
  bolts(b, [[-0.315, 0.205, 0.02], [0.315, 0.205, 0.02], [-0.315, -0.205, 0.02], [0.315, -0.205, 0.02]], 0.01, 'z');
  // two rows of six toggles with collars; the ARM / IGN pair sits under red guards
  for (let row = 0; row < 2; row++) {
    const y = 0.06 - row * 0.14;
    b.add('kLabels', new THREE.PlaneGeometry(0.52, 0.032), { y: y + 0.06, z: 0.0055 });
    for (let i = 0; i < 6; i++) {
      const x = -0.215 + i * 0.086;
      b.add('brushedSteel', cyl(0.013, 0.013, 0.008, 10), { x, y, z: 0.008, rx: H });
      const up = (i + row) % 3 !== 0;
      b.add('kToggle', cyl(0.004, 0.006, 0.04, 8), { x, y: y + (up ? 0.012 : -0.012), z: 0.026, rx: H + (up ? -0.5 : 0.5) });
      if (row === 0 && (i === 3 || i === 4)) {
        b.add('kGuard', bevelBox(0.05, 0.075, 0.008, 0.002), { x, y: y + 0.014, z: 0.046, rx: -0.35 });
        for (const sx of [-1, 1]) b.add('kGuard', rawBox(0.006, 0.07, 0.04), { x: x + sx * 0.024, y, z: 0.026 });
      }
    }
  }
  // indicator lamps along the top, rotary selectors and a key switch at the bottom
  const lamps = ['kLampG', 'kLampG', 'kLampA', 'kLampR', 'kLampA', 'kLampG', 'kLampR', 'kLampG'];
  lamps.forEach((m, i) => {
    b.add('darkMetal', cyl(0.012, 0.012, 0.006, 10), { x: -0.24 + i * 0.068, y: 0.165, z: 0.007, rx: H });
    b.add(m, cyl(0.008, 0.008, 0.012, 10), { x: -0.24 + i * 0.068, y: 0.165, z: 0.01, rx: H });
  });
  for (const x of [-0.2, -0.08]) {
    b.add('kGrip', cyl(0.024, 0.027, 0.025, 14), { x, y: -0.15, z: 0.018, rx: H });
    b.add('enamelWhite', rawBox(0.004, 0.02, 0.003), { x, y: -0.137, z: 0.032 });
  }
  b.add('brushedSteel', cyl(0.018, 0.018, 0.016, 12), { x: 0.2, y: -0.15, z: 0.012, rx: H });
  b.add('black', rawBox(0.004, 0.018, 0.004), { x: 0.2, y: -0.15, z: 0.021 });
  b.add('safetyYellow', rawBox(0.14, 0.03, 0.002), { x: 0.06, y: -0.15, z: 0.006 });
  // connectors on the back
  for (const x of [-0.18, 0, 0.18]) b.add('brushedSteel', cyl(0.022, 0.022, 0.03, 10), { x, y: -0.1, z: -0.1, rx: H });
  return b.build(mat, true);
}

/** Monitor: housing with vents, glowing screen, bezel keys, mounting yoke. Screen towards +Z. */
function monitorModel(screen: string): THREE.Group {
  const b = new GeoBatch();
  b.add('kPanel', bevelBox(0.36, 0.28, 0.12, 0.02), { z: -0.06 });
  b.add('darkMetal', bevelBox(0.37, 0.29, 0.02, 0.008), { z: 0.004 });
  b.add(screen, new THREE.PlaneGeometry(0.29, 0.2), { y: 0.022, z: 0.0155 });
  for (let i = 0; i < 5; i++) b.add('kKey', bevelBox(0.03, 0.018, 0.01, 0.003), { x: -0.11 + i * 0.045, y: -0.112, z: 0.016 });
  b.add('kLampG', cyl(0.005, 0.005, 0.008, 8), { x: 0.15, y: -0.112, z: 0.016, rx: H });
  for (let i = 0; i < 5; i++) b.add('black', rawBox(0.2, 0.006, 0.004), { y: 0.09 - i * 0.02, z: -0.121 });
  // yoke bracket with thumb screws, connector and a cable tail
  for (const sx of [-1, 1]) {
    b.add('brushedSteel', bevelBox(0.012, 0.16, 0.04, 0.003), { x: sx * 0.19, y: -0.02, z: -0.06 });
    b.add('kGrip', cyl(0.016, 0.016, 0.016, 10), { x: sx * 0.2, y: 0.02, z: -0.06, rz: H });
  }
  b.add('brushedSteel', bevelBox(0.4, 0.012, 0.04, 0.003), { y: -0.1, z: -0.06 });
  b.add('brushedSteel', cyl(0.018, 0.018, 0.03, 10), { x: 0.1, y: -0.06, z: -0.13, rx: H });
  b.add('black', pipe([[0.1, -0.06, -0.14], [0.12, -0.12, -0.2], [0.06, -0.16, -0.22]], 0.007, 10, 5));
  return b.build(mat, true);
}

/** Guidance computer: display with three registers, keypad, status lamps. */
function guidanceModel(): THREE.Group {
  const b = new GeoBatch();
  b.add('kPanel', bevelBox(0.3, 0.38, 0.2, 0.02), { z: -0.1 });
  b.add('darkMetal', bevelBox(0.31, 0.39, 0.02, 0.008), { z: 0.004 });
  b.add('sGuid', new THREE.PlaneGeometry(0.15, 0.13), { x: 0.055, y: 0.1, z: 0.0155 });
  // status lamp grid
  for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) b.add((r + c) % 3 === 0 ? 'kLampA' : 'kPanelFace', bevelBox(0.036, 0.024, 0.006, 0.002), { x: -0.11 + c * 0.042, y: 0.15 - r * 0.031, z: 0.015 });
  // keypad 3 x 5 plus two wide keys
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) b.add('kKey', bevelBox(0.04, 0.036, 0.014, 0.004), { x: -0.1 + c * 0.05, y: -0.03 - r * 0.046, z: 0.018 });
  for (const sx of [-1, 1]) b.add('kGuard', bevelBox(0.09, 0.022, 0.012, 0.004), { x: sx * 0.06, y: -0.17, z: 0.017 });
  for (const sx of [-1, 1]) b.add('brushedSteel', bevelBox(0.012, 0.3, 0.05, 0.003), { x: sx * 0.16, z: -0.1 });
  b.add('brushedSteel', cyl(0.02, 0.02, 0.03, 10), { y: -0.12, z: -0.21, rx: H });
  return b.build(mat, true);
}

export function moduleModel(id: CockpitModuleId): THREE.Group {
  const g = id === 'seat' ? seatModel()
    : id === 'wheel' ? yokeModel()
    : id === 'throttle' ? throttleModel()
    : id === 'switches' ? switchPanelModel()
    : id === 'guidance' ? guidanceModel()
    : monitorModel(id === 'camera' ? 'sCamera' : id === 'fuel' ? 'sFuel' : 'sNav');
  g.name = `module-${id}`;
  return g;
}

/** How a module rests when it lies in the world (y offset and tilt so it sits on its back / base). */
export function moduleRest(id: CockpitModuleId): { y: number; rx: number } {
  if (id === 'seat' || id === 'wheel' || id === 'throttle') return { y: 0, rx: 0 };
  if (id === 'switches') return { y: 0.09, rx: -H };
  if (id === 'guidance') return { y: 0.19, rx: 0 };
  return { y: 0.145, rx: 0 };
}

// ------------------------------------------------------------------ workstation
export interface Socket {
  id: CockpitModuleId;
  /** Where the installed module sits (workstation-local). */
  pos: THREE.Vector3;
  rot: THREE.Euler;
  label: string;
  /** Label plate: `set(true)` turns it green. */
  set(done: boolean): void;
}

export interface Workstation {
  group: THREE.Group;
  sockets: Record<CockpitModuleId, Socket>;
  /** Checklist screen: redraw with the installed ids. */
  drawChecklist(installed: string[], names: Record<string, { name: string; required: boolean }>): void;
  /** Footprint (local x / z half sizes) for the collider. */
  half: { x: number; z: number };
}

function labelPlate(text: string): { mesh: THREE.Mesh; set(done: boolean): void } {
  const [c, ctx] = makeCanvas(256, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.6 });
  const draw = (done: boolean) => {
    ctx.fillStyle = done ? '#0c3a1c' : '#3a2606';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = done ? '#58ff90' : '#ffb020';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, 250, 58);
    ctx.fillStyle = done ? '#8dffb0' : '#ffc860';
    ctx.font = '700 26px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, 128, 30);
    ctx.font = '600 16px Consolas, monospace';
    ctx.fillText(done ? 'INSTALLED' : 'EMPTY SOCKET', 128, 52);
    tex.needsUpdate = true;
  };
  draw(false);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.075), m);
  return { mesh, set: draw };
}

/**
 * Capsule mock-up on a raised platform. Local frame: the open side faces +Z
 * (where the player stands). Inside, seen in profile: seat on the left facing
 * right, yoke in front of it, the panel wall with the monitor rack on the right.
 */
export function workstationModel(): Workstation {
  const b = new GeoBatch();
  const PY = 0.3;
  // ---- platform: deck on a frame, hazard edge, two steps at the front
  b.add('kDeck', bevelBox(3.4, 0.06, 3.0, 0.015), { y: PY - 0.03 });
  for (const sx of [-1, 1]) {
    b.add('graphite', bevelBox(0.1, 0.24, 3.0, 0.02), { x: sx * 1.65, y: 0.12 });
    for (const sz of [-1.4, 0, 1.4]) b.add('graphite', bevelBox(0.14, 0.26, 0.14, 0.02), { x: sx * 1.6, y: 0.13, z: sz });
  }
  for (const sz of [-1, 1]) b.add('graphite', bevelBox(3.4, 0.24, 0.1, 0.02), { y: 0.12, z: sz * 1.45 });
  b.add('hazard', rawBox(3.4, 0.05, 0.08), { y: PY - 0.03, z: 1.52 });
  b.add('kDeck', bevelBox(1.2, 0.05, 0.34, 0.012), { y: 0.14, z: 1.72 });
  for (const sx of [-1, 1]) b.add('graphite', bevelBox(0.05, 0.14, 0.34, 0.01), { x: sx * 0.58, y: 0.07, z: 1.72 });
  for (let i = -3; i <= 3; i++) b.add('darkMetal', rawBox(0.02, 0.012, 2.9), { x: i * 0.45, y: PY + 0.004 });

  // ---- capsule frame: three hoops (open towards +Z), longerons, skin panels on the back half
  const hoops: Array<[number, number]> = [[1.3, PY + 0.05], [1.12, PY + 1.15], [0.8, PY + 2.1]];
  for (const [r, y] of hoops) {
    b.add('paintGray', new THREE.TorusGeometry(r, 0.035, 8, 40, Math.PI * 1.3), { y, rx: H, ry: -(Math.PI / 2 + Math.PI * 0.35) });
  }
  // (the arcs are turned so their gap faces +Z; the longerons follow the same angles)
  const arc0 = Math.PI / 2 + (Math.PI * 0.7) / 2;
  for (let i = 0; i <= 6; i++) {
    const a = arc0 + (i / 6) * Math.PI * 1.3;
    const p0: [number, number, number] = [Math.cos(a) * hoops[0][0], hoops[0][1], Math.sin(a) * hoops[0][0]];
    const p1: [number, number, number] = [Math.cos(a) * hoops[1][0], hoops[1][1], Math.sin(a) * hoops[1][0]];
    const p2: [number, number, number] = [Math.cos(a) * hoops[2][0], hoops[2][1], Math.sin(a) * hoops[2][0]];
    b.add('paintGray', pipe([p0, p1, p2], 0.028, 10, 6));
  }
  // skin: a lathed cone segment behind the frame (inside face visible)
  b.add('kSkin', lathe([[1.33, PY + 0.05], [1.15, PY + 1.15], [0.83, PY + 2.1]], { segments: 24, arc: Math.PI * 0.86, arcStart: Math.PI * 0.57 }));
  // top ring with a lifting eye, base ring bolts
  b.add('graphite', new THREE.TorusGeometry(0.8, 0.05, 8, 30), { y: PY + 2.1, rx: H });
  for (const sx of [-1, 1]) b.add('paintGray', cyl(0.025, 0.025, 1.6, 8), { y: PY + 2.1, z: sx * 0.0, x: 0, rz: H, ry: sx > 0 ? 0 : H });
  b.add('safetyYellow', new THREE.TorusGeometry(0.09, 0.02, 8, 16), { y: PY + 2.22 });

  // ---- empty sockets, each a clearly visible yellow mount
  // seat: two floor rails with latch blocks
  for (const dz of [-0.2, 0.2]) {
    b.add('kSocket', bevelBox(0.7, 0.04, 0.07, 0.01), { x: -0.5, y: PY + 0.02, z: -0.05 + dz });
    for (const dx of [-0.25, 0.28]) b.add('darkMetal', bevelBox(0.06, 0.05, 0.09, 0.01), { x: -0.5 + dx, y: PY + 0.055, z: -0.05 + dz });
  }
  // yoke: collar plate on the floor
  b.add('kSocket', bevelBox(0.34, 0.03, 0.34, 0.008), { x: 0.2, y: PY + 0.015, z: -0.05 });
  b.add('darkMetal', cyl(0.06, 0.06, 0.05, 14), { x: 0.2, y: PY + 0.04, z: -0.05 });
  // throttle: side bracket next to the seat
  b.add('kSocket', bevelBox(0.38, 0.03, 0.26, 0.008), { x: -0.35, y: PY + 0.015, z: 0.58 });
  for (const dx of [-0.15, 0.15]) b.add('darkMetal', cyl(0.012, 0.012, 0.05, 6), { x: -0.35 + dx, y: PY + 0.04, z: 0.58 });
  // console wall on the right: two posts, an empty panel frame, the monitor rack above, the computer shelf below
  for (const dz of [-0.62, 0.62]) b.add('graphite', bevelBox(0.07, 1.95, 0.07, 0.012), { x: 0.92, y: PY + 0.975, z: -0.05 + dz });
  for (const y of [0.76, 1.24]) b.add('kSocket', bevelBox(0.05, 0.04, 0.7, 0.008), { x: 0.9, y: PY + y, z: -0.05 });
  for (const dz of [-0.35, 0.35]) b.add('kSocket', bevelBox(0.05, 0.5, 0.04, 0.008), { x: 0.9, y: PY + 1.0, z: -0.05 + dz });
  b.add('graphite', bevelBox(0.06, 0.05, 1.3, 0.01), { x: 0.92, y: PY + 1.47, z: -0.05 });
  b.add('graphite', bevelBox(0.06, 0.05, 1.3, 0.01), { x: 0.92, y: PY + 1.95, z: -0.05 });
  for (const dz of [-0.42, 0.0, 0.42]) b.add('kSocket', bevelBox(0.04, 0.3, 0.38, 0.008), { x: 0.9, y: PY + 1.7, z: -0.05 + dz });
  b.add('kSocket', bevelBox(0.3, 0.03, 0.36, 0.008), { x: 0.76, y: PY + 0.36, z: 0.42 });
  for (const dz of [-0.16, 0.16]) b.add('graphite', bevelBox(0.3, 0.34, 0.03, 0.008), { x: 0.76, y: PY + 0.18, z: 0.42 + dz });
  // cable bundle from the console to the checklist stand
  b.add('black', pipe([[0.95, PY + 0.4, -0.5], [1.2, PY + 0.05, -0.2], [1.5, PY + 0.03, 0.6], [1.45, PY + 0.03, 1.1]], 0.02, 20, 6));

  // ---- checklist screen on a stand at the front right corner
  b.add('graphite', cyl(0.035, 0.05, 1.25, 10), { x: 1.45, y: PY + 0.625, z: 1.2 });
  b.add('graphite', bevelBox(0.4, 0.03, 0.4, 0.008), { x: 1.45, y: PY + 0.015, z: 1.2 });
  b.add('kPanel', bevelBox(0.82, 0.58, 0.06, 0.015), { x: 1.4, y: PY + 1.5, z: 1.2, ry: -0.5, rx: -0.12 });
  const group = b.build(mat, true);
  group.name = 'cockpit-workstation';

  const [sc, sctx] = makeCanvas(512, 352);
  const stex = new THREE.CanvasTexture(sc);
  stex.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.5), new THREE.MeshStandardMaterial({ color: 0x080808, map: stex, emissive: 0xffffff, emissiveMap: stex, emissiveIntensity: 0.9, roughness: 0.35 }));
  screen.position.set(1.4 - Math.sin(0.5) * 0.034, PY + 1.5, 1.2 + Math.cos(0.5) * 0.034);
  screen.rotation.set(-0.12, -0.5, 0, 'YXZ');
  group.add(screen);

  const sockets = {} as Record<CockpitModuleId, Socket>;
  const add = (id: CockpitModuleId, label: string, pos: [number, number, number], ry: number, lp: [number, number, number], lry = 0, rx = 0) => {
    const plate = labelPlate(label);
    plate.mesh.position.set(lp[0], lp[1], lp[2]);
    plate.mesh.rotation.y = lry;
    group.add(plate.mesh);
    sockets[id] = { id, label, pos: new THREE.Vector3(pos[0], pos[1], pos[2]), rot: new THREE.Euler(rx, ry, 0, 'YXZ'), set: plate.set };
  };
  add('seat', 'PILOT SEAT', [-0.5, PY + 0.04, -0.05], H, [-0.5, PY + 0.12, 0.34], 0);
  add('wheel', 'CONTROL YOKE', [0.2, PY + 0.03, -0.05], -H, [0.2, PY + 0.12, 0.3], 0);
  add('throttle', 'THROTTLE', [-0.35, PY + 0.03, 0.58], H, [-0.35, PY + 0.12, 0.8], 0);
  add('switches', 'SWITCH PANEL', [0.86, PY + 1.0, -0.05], -H, [0.86, PY + 0.64, -0.05], -H);
  add('camera', 'CAMERA MON', [0.84, PY + 1.7, -0.47], -H, [0.86, PY + 2.05, -0.47], -H);
  add('fuel', 'FUEL MON', [0.84, PY + 1.7, -0.05], -H, [0.86, PY + 2.05, -0.05], -H);
  add('nav', 'NAV MON', [0.84, PY + 1.7, 0.37], -H, [0.86, PY + 2.05, 0.37], -H);
  add('guidance', 'GUIDANCE', [0.74, PY + 0.57, 0.42], -H, [0.6, PY + 0.12, 0.42], -H);

  const drawChecklist: Workstation['drawChecklist'] = (installed, names) => {
    const c = sctx;
    c.fillStyle = '#03090c';
    c.fillRect(0, 0, 512, 352);
    c.strokeStyle = '#4fc3f7';
    c.lineWidth = 3;
    c.strokeRect(6, 6, 500, 340);
    const ids = Object.keys(names);
    const req = ids.filter((i) => names[i].required);
    const done = req.filter((i) => installed.includes(i)).length;
    c.fillStyle = '#4fc3f7';
    c.font = '700 26px "Segoe UI", Arial, sans-serif';
    c.fillText('COCKPIT INSTALL', 22, 40);
    c.textAlign = 'right';
    c.fillStyle = done === req.length ? '#6ee7a0' : '#ffd166';
    c.font = '700 26px Consolas, monospace';
    c.fillText(`${done}/${req.length} REQUIRED`, 490, 40);
    c.textAlign = 'left';
    let y = 78;
    for (const id of ids) {
      const ok = installed.includes(id);
      if (!names[id].required && id === ids.find((i) => !names[i].required)) {
        c.fillStyle = '#5c7f90';
        c.font = '600 15px "Segoe UI", Arial, sans-serif';
        c.fillText(`OPTIONAL  ${ids.filter((i) => !names[i].required && installed.includes(i)).length}/4   (each one uses capsule battery)`, 22, y + 2);
        y += 26;
      }
      c.strokeStyle = ok ? '#6ee7a0' : names[id].required ? '#ffb020' : '#55707e';
      c.lineWidth = 2;
      c.strokeRect(24, y - 17, 18, 18);
      if (ok) {
        c.fillStyle = '#6ee7a0';
        c.fillRect(28, y - 13, 10, 10);
      }
      c.fillStyle = ok ? '#b8f5cf' : names[id].required ? '#ffe0a0' : '#8fa9b6';
      c.font = '500 20px "Segoe UI", Arial, sans-serif';
      c.fillText(names[id].name, 54, y);
      c.textAlign = 'right';
      c.font = '500 15px Consolas, monospace';
      c.fillText(ok ? 'INSTALLED' : names[id].required ? 'MISSING' : '-', 490, y - 2);
      c.textAlign = 'left';
      y += 30;
    }
    stex.needsUpdate = true;
  };
  return { group, sockets, drawChecklist, half: { x: 1.75, z: 1.95 } };
}
