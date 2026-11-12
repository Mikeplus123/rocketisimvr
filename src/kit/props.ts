/**
 * The facility and field model kit (docs/STYLE.md). Every model is built from
 * library materials + the shared trim sheet, at real-world scale, with its
 * origin on the ground in the middle of its footprint.
 */
import * as THREE from 'three';
import { bevelBox, pipe, ring } from '../parts/geo';
import { tileUV } from '../world/worldMaterials';
import { Kit, at } from './kit';

const H = Math.PI / 2;

/** Side profile (x = length, y = up) extruded to a width, centred, with bevelled edges. Length ends up along -Z. */
function extrude(pts: Array<[number, number]>, width: number, bevel = 0.04): THREE.BufferGeometry {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(H);
  return g;
}

// ============================================================== facility kit
export function wall(w = 3, h = 3): THREE.Group {
  const k = new Kit();
  k.t('trimGraphite', 'plain', w, 0.3, 0.22, 0, 0.15, 0).t('trim', 'panel', w, 0.8, 0.2, 0, 0.7, 0);
  k.t('trim', 'orange', w, 0.14, 0.21, 0, 1.17, 0).t('trim', 'panel', w, h - 1.54, 0.2, 0, 1.24 + (h - 1.54) / 2, 0);
  k.t('trimGray', 'plain', w, 0.3, 0.22, 0, h - 0.15, 0);
  return k.done('wall');
}

export function floorTile(w = 3): THREE.Group {
  const k = new Kit();
  k.add('concrete', tileUV(bevelBox(w, 0.12, w), 1, 1), { y: -0.06 });
  k.t('trim', 'hazard', w, 0.012, 0.12, 0, 0.004, w / 2 - 0.1);
  return k.done('floor');
}

export function ceilingTile(w = 3, y = 3): THREE.Group {
  const k = new Kit();
  k.t('trimGray', 'panel', w, 0.1, w, 0, y + 0.05, 0);
  k.b('graphite', 2.0, 0.06, 0.2, 0, y - 0.03, 0).raw('ledStrip', 1.8, 0.02, 0.12, 0, y - 0.07, 0);
  k.t('trimGray', 'vent', 0.5, 0.05, 0.5, w / 2 - 0.6, y - 0.025, w / 2 - 0.6);
  return k.done('ceiling');
}

export function doorway(w = 3, h = 3): THREE.Group {
  const k = new Kit();
  const side = (w - 1.1) / 2;
  for (const sx of [-1, 1]) {
    k.t('trim', 'panel', side, h - 0.3, 0.2, sx * (0.55 + side / 2), 0.3 + (h - 0.3) / 2, 0);
    k.t('trimGraphite', 'plain', side, 0.3, 0.22, sx * (0.55 + side / 2), 0.15, 0);
    k.b('graphite', 0.08, 2.14, 0.26, sx * 0.59, 1.07, 0);
  }
  k.t('trim', 'panel', 1.1, h - 2.18, 0.2, 0, 2.18 + (h - 2.18) / 2, 0).b('graphite', 1.26, 0.08, 0.26, 0, 2.14, 0);
  k.t('trim', 'hazard', 1.1, 0.1, 0.22, 0, 2.26, 0);
  return k.done('doorway');
}

export function door(): THREE.Group {
  const k = new Kit();
  k.b('paintGray', 1.0, 2.1, 0.06, 0, 1.05, 0).t('trimGray', 'plain', 0.88, 0.5, 0.07, 0, 0.75, 0);
  k.raw('brushedSteel', 0.9, 0.24, 0.07, 0, 0.16, 0).raw('glass', 0.2, 0.62, 0.07, 0.24, 1.55, 0);
  k.t('trim', 'orange', 1.0, 0.1, 0.065, 0, 1.12, 0);
  for (const z of [-0.05, 0.05]) k.c('brushedSteel', 0.014, 0.014, 0.16, -0.38, 1.02, z, { rz: H }, 8).b('brushedSteel', 0.05, 0.14, 0.02, -0.43, 1.02, z * 0.8);
  k.text('LC-1', 0.09, -0.2, 1.72, 0.032);
  return k.done('door');
}

export function windowWall(w = 3, h = 3): THREE.Group {
  const k = new Kit();
  const side = (w - 1.4) / 2;
  k.t('trimGraphite', 'plain', w, 0.3, 0.22, 0, 0.15, 0).t('trim', 'panel', w, 0.7, 0.2, 0, 0.65, 0);
  k.t('trim', 'panel', w, h - 2.0, 0.2, 0, 2.0 + (h - 2.0) / 2, 0);
  for (const sx of [-1, 1]) k.t('trim', 'panel', side, 1.0, 0.2, sx * (0.7 + side / 2), 1.5, 0).b('graphite', 0.06, 1.06, 0.24, sx * 0.7, 1.5, 0);
  k.b('graphite', 1.46, 0.06, 0.24, 0, 1.0, 0).b('graphite', 1.46, 0.06, 0.24, 0, 2.0, 0).raw('graphite', 0.03, 1.0, 0.06, 0, 1.5, 0);
  k.raw('glassClear', 1.4, 1.0, 0.02, 0, 1.5, 0);
  return k.done('window');
}

export function stair(steps = 8): THREE.Group {
  const k = new Kit();
  const rise = 0.19;
  const run = 0.28;
  const a = Math.atan2(rise, run);
  const len = Math.hypot(steps * rise, steps * run);
  for (let i = 0; i < steps; i++) k.t('trimGraphite', 'rib', 1.1, 0.04, run + 0.02, 0, rise * (i + 1) - 0.02, -run * (i + 0.5));
  for (const sx of [-1, 1]) {
    k.raw('graphite', 0.04, 0.24, len, sx * 0.57, (steps * rise) / 2 - 0.02, (-steps * run) / 2, { rx: a });
    k.c('safetyYellow', 0.024, 0.024, len, sx * 0.57, (steps * rise) / 2 + 1.0, (-steps * run) / 2, { rx: a - H }, 8);
    for (const i of [0, Math.floor(steps / 2), steps - 1]) k.c('safetyYellow', 0.02, 0.02, 1.0, sx * 0.57, rise * (i + 0.5) + 0.5, -run * (i + 0.5), {}, 8);
  }
  return k.done('stair');
}

export function railing(len = 2): THREE.Group {
  const k = new Kit();
  k.rail(len, 0, 0, 0).raw('safetyYellow', len, 0.1, 0.012, 0, 0.05, 0);
  return k.done('railing');
}

export function catwalk(len = 3): THREE.Group {
  const k = new Kit();
  k.t('trimGraphite', 'rib', len, 0.05, 1.2, 0, 0.5, 0);
  for (const sz of [-1, 1]) {
    k.raw('graphite', len, 0.14, 0.06, 0, 0.42, sz * 0.6).rail(len, 0, 0.52, sz * 0.57);
    k.raw('safetyYellow', len, 0.1, 0.012, 0, 0.57, sz * 0.585);
    for (const sx of [-1, 1]) k.b('graphite', 0.1, 0.42, 0.1, sx * (len / 2 - 0.2), 0.21, sz * 0.5);
  }
  return k.done('catwalk');
}

export function pipeRun(len = 3): THREE.Group {
  const k = new Kit();
  const pipes: Array<[string, number, number]> = [['paintGray', 0.11, -0.3], ['brushedSteel', 0.07, 0], ['emergencyRed', 0.045, 0.22]];
  for (const [mat, r, z] of pipes) {
    k.c(mat, r, r, len, 0, 0.5 + r, z, { rz: H }, 14);
    for (const x of [-len / 4, len / 4]) k.c('brushedSteel', r + 0.03, r + 0.03, 0.05, x, 0.5 + r, z, { rz: H }, 14);
  }
  k.c('safetyOrange', 0.113, 0.113, 0.25, 0.3, 0.61, -0.3, { rz: H }, 14);
  k.c('emergencyRed', 0.05, 0.05, 0.06, -0.4, 0.66, 0, {}, 10).c('brushedSteel', 0.02, 0.02, 0.2, -0.4, 0.62, 0, {}, 8);
  for (const x of [-len / 2 + 0.3, len / 2 - 0.3]) k.b('graphite', 0.08, 0.5, 0.9, x, 0.25, -0.05).raw('graphite', 0.1, 0.03, 1.0, x, 0.49, -0.05);
  return k.done('pipe-run');
}

export function cableTray(len = 3): THREE.Group {
  const k = new Kit();
  for (const sz of [-1, 1]) k.raw('paintGray', len, 0.09, 0.012, 0, 0.74, sz * 0.16);
  for (let x = -len / 2 + 0.15; x < len / 2; x += 0.3) k.raw('paintGray', 0.03, 0.012, 0.32, x, 0.7, 0);
  [-0.1, -0.05, 0.02, 0.09].forEach((z, i) => k.c(i === 2 ? 'accentBlue' : 'rubber', 0.018, 0.018, len, 0, 0.725, z, { rz: H }, 6));
  for (const x of [-len / 2 + 0.4, len / 2 - 0.4]) k.b('graphite', 0.05, 0.7, 0.05, x, 0.35, 0.2).raw('graphite', 0.05, 0.03, 0.44, x, 0.685, 0);
  return k.done('cable-tray');
}

export function sign(): THREE.Group {
  const k = new Kit();
  k.c('brushedSteel', 0.03, 0.03, 2.2, 0, 1.1, 0, {}, 8).b('graphite', 0.3, 0.04, 0.3, 0, 0.02, 0);
  k.raw('enamelWhite', 0.9, 0.5, 0.02, 0, 1.9, 0.04).add('emblem', new THREE.PlaneGeometry(0.84, 0.42), { y: 1.9, z: 0.052 });
  k.raw('enamelWhite', 0.9, 0.34, 0.02, 0, 1.44, 0.04).t('trim', 'hazard', 0.9, 0.06, 0.022, 0, 1.3, 0.04);
  k.text('DANGER', 0.11, 0, 1.5, 0.052, 0, '#c8281c').text('PROPELLANT AREA', 0.06, 0, 1.39, 0.052);
  return k.done('sign');
}

export function emergencyLight(): THREE.Group {
  const k = new Kit();
  k.b('graphite', 0.22, 0.16, 0.1, 0, 2.2, 0.05).c('graphite', 0.07, 0.08, 0.05, 0, 2.2, 0.16, { rx: H }, 12);
  k.c('warnLight', 0.06, 0.06, 0.14, 0, 2.2, 0.24, { rx: H }, 12);
  for (const z of [0.2, 0.25, 0.3]) k.add('brushedSteel', ring(0.075, 0.006, 16, 5).rotateX(H), { y: 2.2, z });
  for (let i = 0; i < 4; i++) k.c('brushedSteel', 0.005, 0.005, 0.14, Math.cos(i * H) * 0.075, 2.2 + Math.sin(i * H) * 0.075, 0.25, { rx: H }, 5);
  k.raw('concrete', 0.6, 0.6, 0.04, 0, 2.2, -0.02);
  return k.done('emergency-light');
}

export function consoleDesk(): THREE.Group {
  const k = new Kit();
  k.t('trimGray', 'vent', 1.5, 0.72, 0.7, 0, 0.36, 0).b('graphite', 1.54, 0.05, 0.9, 0, 0.745, 0.08);
  k.b('graphite', 1.5, 0.5, 0.12, 0, 1.02, -0.26, { rx: -0.3 });
  for (const x of [-0.42, 0.42]) k.raw('screen', 0.6, 0.36, 0.012, x, 1.03, -0.19, { rx: -0.3 });
  for (let i = 0; i < 10; i++) k.b(i % 4 === 0 ? 'safetyOrange' : i % 3 === 0 ? 'accentBlue' : 'paintGray', 0.07, 0.025, 0.07, -0.6 + i * 0.13, 0.78, 0.2);
  k.b('emergencyRed', 0.09, 0.05, 0.09, 0.62, 0.79, 0.38).raw('safetyYellow', 0.16, 0.012, 0.16, 0.62, 0.772, 0.38);
  k.raw('ledStrip', 1.4, 0.012, 0.012, 0, 0.775, -0.1);
  return k.done('console');
}

export function desk(): THREE.Group {
  const k = new Kit();
  k.b('paintGray', 1.5, 0.04, 0.75, 0, 0.73, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.raw('brushedSteel', 0.04, 0.71, 0.04, sx * 0.7, 0.355, sz * 0.33);
    k.raw('brushedSteel', 0.04, 0.04, 0.66, sx * 0.7, 0.1, 0);
  }
  k.t('trimGraphite', 'plain', 0.42, 0.56, 0.6, 0.48, 0.42, 0);
  for (const y of [0.56, 0.38, 0.2]) k.raw('brushedSteel', 0.2, 0.015, 0.02, 0.48, y, 0.31);
  k.raw('graphite', 1.36, 0.3, 0.02, 0, 0.5, -0.34);
  return k.done('desk');
}

export function chair(): THREE.Group {
  const k = new Kit();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    k.raw('graphite', 0.05, 0.03, 0.3, Math.sin(a) * 0.15, 0.07, Math.cos(a) * 0.15, { ry: a });
    k.c('rubber', 0.03, 0.03, 0.04, Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3, { rz: H }, 8);
  }
  k.c('brushedSteel', 0.028, 0.028, 0.34, 0, 0.24, 0, {}, 10).b('graphite', 0.3, 0.04, 0.3, 0, 0.41, 0);
  k.b('fabric', 0.46, 0.08, 0.46, 0, 0.47, 0).b('fabric', 0.42, 0.5, 0.07, 0, 0.84, -0.23, { rx: -0.1 });
  k.raw('graphite', 0.06, 0.34, 0.03, 0, 0.6, -0.25, { rx: -0.1 });
  for (const sx of [-1, 1]) k.raw('graphite', 0.03, 0.2, 0.03, sx * 0.25, 0.58, -0.02).b('rubber', 0.05, 0.03, 0.26, sx * 0.25, 0.69, 0);
  return k.done('chair');
}

export function lockers(n = 3): THREE.Group {
  const k = new Kit();
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.42;
    k.b('paintGray', 0.4, 1.9, 0.5, x, 0.95, 0).raw('enamelGrime', 0.36, 1.82, 0.012, x, 0.95, 0.252);
    k.t('trimGray', 'vent', 0.3, 0.16, 0.012, x, 1.68, 0.26).t('trimGray', 'vent', 0.3, 0.16, 0.012, x, 0.2, 0.26);
    k.b('brushedSteel', 0.03, 0.12, 0.03, x + 0.13, 1.0, 0.27).text(`0${i + 1}`, 0.07, x, 1.45, 0.262);
  }
  k.b('graphite', n * 0.42, 0.08, 0.5, 0, 0.04, 0);
  return k.done('lockers');
}

export function shelf(): THREE.Group {
  const k = new Kit();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.raw('brushedSteel', 0.04, 2.0, 0.04, sx * 0.58, 1.0, sz * 0.23);
  for (const y of [0.15, 0.6, 1.05, 1.5, 1.95]) k.b('paintGray', 1.2, 0.03, 0.5, 0, y, 0);
  k.raw('brushedSteel', 0.02, 1.5, 0.02, 0, 1.0, -0.24, { rz: 0.66 });
  k.b('graphite', 0.4, 0.3, 0.36, -0.3, 0.32, 0).t('trimGray', 'plain', 0.5, 0.26, 0.38, 0.25, 0.75, 0).b('safetyOrange', 0.3, 0.2, 0.3, -0.32, 1.17, 0);
  k.c('paintGray', 0.1, 0.1, 0.28, 0.3, 1.2, 0, {}, 12).c('emergencyRed', 0.07, 0.07, 0.3, 0.05, 1.67, 0, {}, 12);
  return k.done('shelf');
}

export function crate(s = 1): THREE.Group {
  const k = new Kit();
  k.t('trimGray', 'panel', s, s * 0.8, s, 0, s * 0.4 + 0.08, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.raw('graphite', 0.07, s * 0.8 + 0.02, 0.07, sx * (s / 2 - 0.02), s * 0.4 + 0.08, sz * (s / 2 - 0.02));
  for (const sz of [-1, 1]) k.b('graphite', s, 0.08, 0.12, 0, 0.04, sz * (s / 2 - 0.12));
  k.t('trim', 'hazard', s * 0.6, 0.08, 0.012, 0, s * 0.72, s / 2 + 0.004).text('PN 0417-A', 0.09, 0, s * 0.45, s / 2 + 0.006);
  return k.done('crate');
}

export function barrel(): THREE.Group {
  const k = new Kit();
  k.c('graphite', 0.29, 0.29, 0.88, 0, 0.44, 0, {}, 24).c('safetyOrange', 0.292, 0.292, 0.14, 0, 0.44, 0, {}, 24);
  for (const y of [0.012, 0.3, 0.58, 0.868]) k.add('darkMetal', ring(0.293, 0.012, 24, 6), { y });
  k.c('darkMetal', 0.27, 0.27, 0.02, 0, 0.875, 0, {}, 24).c('brushedSteel', 0.03, 0.03, 0.03, 0.16, 0.89, 0, {}, 8);
  return k.done('barrel');
}

export function generator(): THREE.Group {
  const k = new Kit();
  for (const sz of [-1, 1]) k.b('safetyYellow', 2.3, 0.1, 0.1, 0, 0.05, sz * 0.5);
  for (const sx of [-1, 1]) k.b('safetyYellow', 0.1, 0.1, 1.1, sx * 1.1, 0.05, 0);
  k.t('trimGraphite', 'panel', 1.5, 0.9, 1.0, -0.3, 0.57, 0).b('graphite', 1.56, 0.06, 1.06, -0.3, 1.05, 0);
  for (const sz of [-1, 1]) k.t('trimGray', 'vent', 0.5, 0.5, 0.012, -0.55, 0.6, sz * 0.507).t('trimGray', 'vent', 0.5, 0.5, 0.012, -0.05, 0.6, sz * 0.507);
  k.t('trimGray', 'rib', 0.5, 0.8, 0.9, 0.78, 0.52, 0).b('paintGray', 0.34, 0.5, 0.2, 0.3, 1.33, 0.38);
  k.raw('screen', 0.2, 0.12, 0.01, 0.3, 1.42, 0.485).b('emergencyRed', 0.05, 0.05, 0.03, 0.22, 1.22, 0.49).b('safetyYellow', 0.05, 0.05, 0.03, 0.38, 1.22, 0.49);
  k.c('darkMetal', 0.05, 0.05, 0.7, -0.8, 1.4, -0.3, {}, 10).c('darkMetal', 0.09, 0.06, 0.06, -0.8, 1.78, -0.3, {}, 10);
  k.c('emergencyRed', 0.06, 0.06, 0.05, 0.78, 0.95, 0.2, {}, 12).add('brushedSteel', ring(0.07, 0.012, 14, 6).rotateX(H), { x: -0.3, y: 1.14 });
  k.text('GEN-2', 0.12, -0.3, 0.9, 0.508).t('trim', 'hazard', 1.5, 0.08, 0.012, -0.3, 0.2, 0.507);
  return k.done('generator');
}

export function breakerPanel(): THREE.Group {
  const k = new Kit();
  k.raw('concrete', 1.4, 2.4, 0.1, 0, 1.2, -0.05);
  k.b('paintGray', 0.8, 1.2, 0.22, 0, 1.4, 0.11).raw('enamelGrime', 0.72, 1.1, 0.012, 0, 1.4, 0.225);
  for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) {
    const x = -0.27 + i * 0.108;
    const y = 1.62 - r * 0.34;
    k.b('graphite', 0.08, 0.2, 0.03, x, y, 0.24).raw(i === 0 ? 'safetyOrange' : 'enamelWhite', 0.03, 0.07, 0.03, x, y + 0.03, 0.26);
  }
  k.t('trim', 'hazard', 0.6, 0.06, 0.012, 0, 0.94, 0.232).text('PWR-A', 0.07, 0, 1.88, 0.234);
  k.b('brushedSteel', 0.03, 0.14, 0.04, 0.36, 1.4, 0.24);
  for (const x of [-0.2, 0, 0.2]) k.c('brushedSteel', 0.022, 0.022, 0.4, x, 2.2, 0.08, {}, 8);
  k.c('rubber', 0.025, 0.025, 0.8, 0.2, 0.4, 0.06, {}, 8);
  return k.done('breaker-panel');
}

export function workbench(): THREE.Group {
  const k = new Kit();
  k.b('brushedSteel', 2.0, 0.05, 0.9, 0, 0.9, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.b('graphite', 0.06, 0.88, 0.06, sx * 0.94, 0.44, sz * 0.39);
  k.b('paintGray', 1.84, 0.03, 0.76, 0, 0.22, 0).t('trimGray', 'rib', 2.0, 0.8, 0.03, 0, 1.4, -0.435);
  k.b('darkMetal', 0.16, 0.12, 0.22, -0.7, 0.99, 0.2).b('darkMetal', 0.16, 0.14, 0.05, -0.7, 1.08, 0.34).c('brushedSteel', 0.012, 0.012, 0.3, -0.7, 1.0, 0.36, { rz: H }, 6);
  k.b('emergencyRed', 0.5, 0.24, 0.26, 0.55, 1.05, -0.1).raw('brushedSteel', 0.2, 0.02, 0.03, 0.55, 1.18, -0.1);
  for (const [x, len] of [[-0.6, 0.3], [-0.45, 0.24], [-0.3, 0.34], [0.1, 0.2]]) k.raw('brushedSteel', 0.03, len, 0.012, x, 1.5, -0.41);
  k.c('graphite', 0.012, 0.012, 0.5, 0.85, 1.18, -0.3, { rz: 0.4 }, 6).c('lampWarm', 0.07, 0.04, 0.06, 0.75, 1.4, -0.3, {}, 10);
  return k.done('workbench');
}

export function craneBooth(): THREE.Group {
  const k = new Kit();
  k.t('trim', 'hazard', 2.4, 0.15, 2.4, 0, 0.075, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.b('graphite', 0.1, 2.25, 0.1, sx * 1.12, 1.27, sz * 1.12);
  for (const [x, z, ry] of [[0, -1.14, 0], [-1.14, 0, H], [1.14, 0, H]] as Array<[number, number, number]>) {
    k.t('trimGray', 'panel', 2.2, 0.9, 0.06, x, 0.6, z, { ry }).raw('glassClear', 2.14, 1.2, 0.02, x, 1.7, z, { ry });
    k.raw('graphite', 2.2, 0.06, 0.08, x, 1.08, z, { ry }).raw('graphite', 0.04, 1.2, 0.05, x, 1.7, z, { ry });
  }
  k.t('trimGray', 'panel', 1.1, 0.9, 0.06, -0.55, 0.6, 1.14).raw('glassClear', 1.05, 1.2, 0.02, -0.55, 1.7, 1.14);
  k.b('paintGray', 2.6, 0.12, 2.6, 0, 2.44, 0).t('trim', 'orange', 2.62, 0.12, 2.62, 0, 2.32, 0);
  k.c('warnLight', 0.08, 0.08, 0.12, 0.9, 2.56, 0.9, {}, 10).raw('ledStrip', 1.4, 0.02, 0.1, 0, 2.36, 0);
  k.b('graphite', 1.4, 0.5, 0.5, 0, 0.9, -0.8, { rx: -0.25 }).raw('screen', 0.5, 0.26, 0.012, -0.3, 1.02, -0.6, { rx: -1.2 });
  k.b('fabric', 0.46, 0.08, 0.46, 0, 0.6, 0.1).b('fabric', 0.42, 0.5, 0.07, 0, 0.95, 0.34).c('brushedSteel', 0.03, 0.03, 0.42, 0, 0.36, 0.1, {}, 8);
  k.text('CRANE 1', 0.14, 0, 0.6, -1.172, Math.PI);
  return k.done('crane-booth');
}

// ================================================================= field kit
/** A sedan, 4.5 m. Origin on the ground centre, nose towards -Z. `doorOpen` = passenger door angle (rad). */
export function car(paint = 'grayGrime', doorOpen = 1.05, crashed = true): THREE.Group {
  const k = new Kit();
  k.add(paint, extrude([[-2.2, 0.3], [2.15, 0.3], [2.25, 0.5], [2.2, 0.72], [1.0, 0.9], [-1.5, 0.92], [-2.2, 0.86], [-2.25, 0.55]], 1.8, 0.06));
  k.add(paint, extrude([[1.05, 0.86], [0.35, 1.38], [-0.9, 1.4], [-1.6, 0.88]], 1.5, 0.05));
  k.add('glass', extrude([[0.86, 0.93], [0.33, 1.32], [-0.86, 1.34], [-1.4, 0.94]], 1.53, 0.01));
  k.raw('glass', 1.36, 0.02, 0.78, 0, 1.15, -0.71, { rx: -0.62 }).raw('glass', 1.36, 0.02, 0.78, 0, 1.17, 1.26, { rx: 0.62 });
  for (const sx of [-1, 1]) k.raw(paint, 0.025, 0.42, 0.07, sx * 0.765, 1.14, 0.22);
  for (const sz of [-1.4, 1.4]) {
    k.c('rubber', 0.43, 0.43, 1.812, 0, 0.36, sz, { rz: H }, 20);
    for (const sx of [-1, 1]) {
      const turn = crashed && sz < 0 ? 0.35 : 0;
      k.c('rubber', 0.33, 0.33, 0.22, sx * 0.83, 0.33, sz, { rz: H, ry: turn }, 20).c('brushedSteel', 0.2, 0.2, 0.23, sx * 0.83, 0.33, sz, { rz: H, ry: turn }, 14);
      k.c('darkMetal', 0.07, 0.07, 0.25, sx * 0.83, 0.33, sz, { rz: H, ry: turn }, 8);
    }
  }
  k.b('graphite', 1.82, 0.18, 0.14, 0, 0.42, -2.22, { rz: crashed ? 0.07 : 0 }).b('graphite', 1.82, 0.18, 0.14, 0, 0.42, 2.22);
  k.raw('darkMetal', 1.0, 0.14, 0.03, 0, 0.6, -2.255);
  for (const sx of [-1, 1]) {
    k.raw('glassClear', 0.34, 0.12, 0.04, sx * 0.66, 0.66, -2.24).raw('emergencyRed', 0.36, 0.1, 0.04, sx * 0.64, 0.74, 2.245);
    k.b('graphite', 0.14, 0.09, 0.06, sx * 0.93, 0.98, -0.72);
    k.raw('rubber', 0.006, 0.52, 0.012, sx * 0.902, 0.62, 0.62);
  }
  if (crashed) k.raw(paint, 1.5, 0.03, 1.05, 0, 0.99, -1.52, { rx: -0.22 }).raw('rubber', 1.4, 0.02, 0.9, 0, 0.9, -1.55);
  const g = k.done('car');
  const openDoor = (side: number, angle: number) => {
    const d = new Kit();
    d.b(paint, 0.07, 0.58, 1.05, 0, 0.64, 0.52).raw('glass', 0.03, 0.36, 0.92, 0, 1.13, 0.5).raw('fabric', 0.02, 0.5, 0.95, -side * 0.04, 0.64, 0.52);
    const leaf = d.done('car-door');
    leaf.position.set(side * 0.9, 0, -0.55);
    leaf.rotation.y = side * angle;
    g.add(leaf);
    const hole = new Kit().raw('fabric', 0.02, 0.56, 1.0, side * 0.905, 0.63, -0.03).raw('rubber', 0.02, 0.36, 0.9, side * 0.772, 1.13, -0.03).done();
    g.add(hole);
  };
  if (doorOpen > 0) openDoor(1, doorOpen);
  if (crashed) openDoor(-1, 0.7);
  return g;
}

export function utilityPole(transformer = true): THREE.Group {
  const k = new Kit();
  const h = 9.5;
  k.c('grayGrime', 0.12, 0.17, h, 0, h / 2, 0, {}, 10).b('graphite', 2.6, 0.12, 0.12, 0, h - 0.6, 0);
  for (const sx of [-1, 1]) k.raw('graphite', 0.04, 0.9, 0.04, sx * 0.5, h - 1.0, 0.07, { rz: sx * 0.9 });
  for (const x of [-1.15, 0, 1.15]) {
    k.c('enamelWhite', 0.035, 0.05, 0.1, x, h - 0.49, 0, {}, 8).c('enamelWhite', 0.06, 0.06, 0.03, x, h - 0.45, 0, {}, 10).c('enamelWhite', 0.05, 0.05, 0.03, x, h - 0.4, 0, {}, 10);
  }
  if (transformer) {
    k.c('paintGray', 0.26, 0.26, 0.75, 0.42, h - 2.2, 0, {}, 16).c('graphite', 0.27, 0.27, 0.04, 0.42, h - 1.82, 0, {}, 16);
    for (const z of [-0.12, 0.12]) k.c('enamelWhite', 0.03, 0.04, 0.16, 0.42, h - 1.72, z, {}, 8);
    k.b('graphite', 0.3, 0.06, 0.1, 0.2, h - 2.2, 0).raw('safetyYellow', 0.26, 0.18, 0.01, 0, 1.8, 0.175);
  }
  k.c('rubber', 0.012, 0.012, h - 1, 0.1, (h - 1) / 2, 0.14, {}, 5);
  return k.done('utility-pole');
}

/** Two poles and three sagging cables between them. */
export function powerLine(span = 14): THREE.Group {
  const g = new THREE.Group();
  g.add(at(utilityPole(true), -span / 2, 0, 0), at(utilityPole(false), span / 2, 0, 0));
  const k = new Kit();
  for (const x of [-1.15, 0, 1.15]) k.add('rubber', pipe([[-span / 2 + x * 0, 9.12, x], [0, 8.2, x], [span / 2, 9.12, x]], 0.014, 16, 5));
  g.add(k.done('cables'));
  g.children[0].rotation.y = g.children[1].rotation.y = H;
  return g;
}

export function fence(len = 6): THREE.Group {
  const k = new Kit();
  const n = Math.round(len / 3);
  for (let i = 0; i <= n; i++) {
    const x = -len / 2 + (i / n) * len;
    k.c('brushedSteel', 0.035, 0.035, 2.4, x, 1.2, 0, {}, 8).raw('brushedSteel', 0.03, 0.4, 0.03, x, 2.52, 0.11, { rx: 0.6 });
    k.add('concrete', bevelBox(0.3, 0.16, 0.3), { x, y: 0.08 });
  }
  k.c('brushedSteel', 0.022, 0.022, len, 0, 2.38, 0, { rz: H }, 8).c('brushedSteel', 0.018, 0.018, len, 0, 0.12, 0, { rz: H }, 8);
  k.add('chainlink', tileUV(new THREE.PlaneGeometry(len, 2.26), len * 2, 4.5), { y: 1.25 });
  for (const [y, z] of [[2.5, 0.1], [2.6, 0.17], [2.7, 0.24]]) k.c('darkMetal', 0.006, 0.006, len, 0, y, z, { rz: H }, 4);
  k.raw('enamelWhite', 0.7, 0.4, 0.012, 0, 1.6, 0.02).text('RESTRICTED AREA', 0.07, 0, 1.66, 0.03, 0, '#c8281c').text('LC-1  AUTHORISED ONLY', 0.045, 0, 1.52, 0.03);
  return k.done('fence');
}

export function gate(w = 4): THREE.Group {
  const k = new Kit();
  for (const sx of [-1, 1]) k.b('graphite', 0.14, 2.5, 0.14, sx * (w / 2 + 0.1), 1.25, 0).c('warnLight', 0.05, 0.05, 0.1, sx * (w / 2 + 0.1), 2.56, 0, {}, 10);
  k.raw('brushedSteel', w, 0.07, 0.05, 0, 2.2, 0.08).raw('brushedSteel', w, 0.07, 0.05, 0, 0.22, 0.08);
  for (let i = 0; i <= 4; i++) k.raw('brushedSteel', 0.05, 2.0, 0.05, -w / 2 + (i / 4) * w, 1.21, 0.08);
  k.add('chainlink', tileUV(new THREE.PlaneGeometry(w, 1.95), w * 2, 4), { y: 1.21, z: 0.08 });
  k.t('trim', 'hazard', w, 0.2, 0.06, 0, 1.0, 0.1);
  for (const sx of [-1, 1]) k.c('rubber', 0.09, 0.09, 0.05, sx * (w / 2 - 0.3), 0.09, 0.08, { rx: H }, 12);
  k.raw('graphite', w + 0.6, 0.04, 0.12, 0, 0.02, 0.08);
  return k.done('gate');
}

export function guardBooth(): THREE.Group {
  const k = new Kit();
  k.add('concrete', bevelBox(2.8, 0.2, 2.8), { y: 0.1 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.b('graphite', 0.1, 2.3, 0.1, sx * 1.15, 1.35, sz * 1.15);
  for (const [x, z, ry] of [[0, -1.17, 0], [0, 1.17, 0], [-1.17, 0, H]] as Array<[number, number, number]>) {
    k.t('trim', 'panel', 2.3, 0.9, 0.08, x, 0.65, z, { ry }).t('trim', 'orange', 2.3, 0.12, 0.09, x, 1.14, z, { ry });
    k.raw('glassClear', 2.2, 1.0, 0.02, x, 1.72, z, { ry }).raw('graphite', 2.3, 0.06, 0.1, x, 2.22, z, { ry }).raw('graphite', 0.04, 1.0, 0.05, x, 1.72, z, { ry });
    k.t('trim', 'plain', 2.3, 0.24, 0.08, x, 2.36, z, { ry });
  }
  k.t('trim', 'panel', 1.2, 2.26, 0.08, 1.17, 1.33, -0.55, { ry: H }).b('paintGray', 0.05, 2.05, 0.95, 1.17, 1.23, 0.6).raw('glass', 0.06, 0.6, 0.5, 1.17, 1.7, 0.6);
  k.b('paintGray', 3.2, 0.14, 3.2, 0, 2.55, 0).raw('ledStrip', 2.2, 0.02, 0.06, 0, 2.47, 1.4).t('trimGray', 'vent', 0.5, 0.4, 0.5, -0.6, 2.82, -0.5);
  k.c('warnLight', 0.07, 0.07, 0.1, 1.2, 2.67, 1.2, {}, 10).b('graphite', 1.6, 0.05, 0.5, 0, 0.98, -0.85);
  k.text('GATE 1', 0.16, 0, 2.36, 1.214);
  // boom barrier
  k.b('safetyYellow', 0.3, 1.1, 0.3, 2.0, 0.55, 1.0).c('darkMetal', 0.06, 0.06, 0.36, 2.0, 1.0, 1.0, { rx: H }, 10);
  k.t('trim', 'hazard', 4.2, 0.1, 0.06, 4.0, 1.35, 1.0, { rz: 0.17 }).raw('warnLight', 0.08, 0.08, 0.08, 6.05, 1.72, 1.0);
  return k.done('guard-booth');
}

export function roadBarrier(): THREE.Group {
  const k = new Kit();
  const g = extrude([[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.13, 0.3], [0.08, 0.8], [-0.08, 0.8], [-0.13, 0.3], [-0.3, 0.08]], 2.0, 0.02);
  k.add('concrete', g);
  for (const sz of [-1, 1]) k.t('trim', 'hazard', 1.9, 0.14, 0.012, 0, 0.62, sz * 0.092, { rx: sz * -0.1 });
  k.b('safetyOrange', 0.12, 0.1, 0.12, 0, 0.85, 0).c('warnLight', 0.04, 0.04, 0.06, 0, 0.93, 0, {}, 10);
  return k.done('road-barrier');
}

export function satelliteFragment(): THREE.Group {
  const k = new Kit();
  k.c('rubber', 2.6, 2.6, 0.02, 0, 0.01, 0, {}, 24);
  k.t('trimGraphite', 'panel', 1.3, 1.1, 1.2, 0, 0.42, 0, { rz: 0.5, rx: 0.2 });
  k.raw('enamelGrime', 1.36, 0.02, 1.0, -0.2, 0.86, 0.05, { rz: 0.5, rx: 0.32 }).raw('enamelGrime', 0.9, 0.02, 0.7, 0.75, 0.3, 0.2, { rz: -0.9, ry: 0.4 });
  k.raw('solar', 1.9, 0.03, 0.9, -1.5, 0.52, -0.3, { rz: 0.42, ry: 0.2 }).raw('solar', 1.9, 0.03, 0.9, -3.0, 0.5, -0.75, { rz: -0.28, ry: 0.32 });
  k.c('brushedSteel', 0.03, 0.03, 3.6, -2.1, 0.5, -0.5, { rz: H + 0.1, ry: 0.26 }, 6);
  k.add('enamelGrime', new THREE.SphereGeometry(0.7, 20, 8, 0, Math.PI * 2, 0, 1.1), { x: 1.0, y: 0.15, z: -0.7, rx: Math.PI - 0.5, rz: 0.4 });
  k.c('darkMetal', 0.02, 0.02, 0.9, 1.0, 0.5, -0.7, { rx: 0.5, rz: -0.3 }, 6);
  for (const [x, z, s] of [[1.6, 0.9, 0.2], [-0.6, 1.4, 0.14], [0.4, -1.6, 0.24], [2.1, -0.2, 0.12]]) k.raw('darkMetal', s, s * 0.4, s * 1.4, x, s * 0.2, z, { ry: x * 2, rz: 0.2 });
  k.raw('warnLight', 0.12, 0.05, 0.12, 0.3, 0.06, 0.5);
  return k.done('satellite-fragment');
}

/** Every kit model for the gallery: [name, factory]. */
export const FACILITY_KIT: Array<[string, () => THREE.Group]> = [
  ['wall', wall], ['doorway', doorway], ['door', door], ['window', windowWall], ['floor', floorTile], ['ceiling', () => ceilingTile(3, 0.4)],
  ['stair', stair], ['railing', railing], ['catwalk', catwalk], ['pipe run', pipeRun], ['cable tray', cableTray], ['sign', sign],
  ['emergency light', emergencyLight], ['console', consoleDesk], ['desk', desk], ['chair', chair], ['lockers', lockers], ['shelf', shelf],
  ['crate', crate], ['barrel', barrel], ['generator', generator], ['breaker panel', breakerPanel], ['workbench', workbench], ['crane booth', craneBooth],
];
export const FIELD_KIT: Array<[string, () => THREE.Group]> = [
  ['car (crashed)', () => car()], ['utility poles', () => powerLine(12)], ['fence', () => fence(6)], ['gate', () => gate(4)],
  ['guard booth', guardBooth], ['road barrier', roadBarrier], ['satellite fragment', satelliteFragment],
];
