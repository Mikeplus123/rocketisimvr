/** The holographic shop terminal kiosk. */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GeoBatch, box, cyl, lathe, xform } from '../parts/geo';
import { makeHoloMaterial, makeHoloScreenMaterial } from '../parts/hologram';
import { makeCanvas } from '../parts/textures';
import type { Interactable } from '../player/interaction';
import { worldMaterial } from './worldMaterials';

function screenTexture(): THREE.Texture {
  const [c, ctx] = makeCanvas(768, 480);
  const blue = CONFIG.colors.holoCss;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 768, 480);
  ctx.fillStyle = 'rgba(79,195,247,0.10)';
  ctx.fillRect(0, 0, 768, 480);
  ctx.strokeStyle = 'rgba(79,195,247,0.22)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= 768; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 480);
    ctx.stroke();
  }
  for (let y = 0; y <= 480; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(768, y);
    ctx.stroke();
  }
  ctx.strokeStyle = blue;
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, 748, 460);
  ctx.fillStyle = blue;
  ctx.font = '700 76px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PARTS SHOP', 384, 120);
  ctx.font = '400 30px "Segoe UI", Arial, sans-serif';
  ctx.fillText('TANKS  /  ENGINES  /  STRUCTURE  /  CONTROL', 384, 176);
  // little rocket pictogram row
  for (let i = 0; i < 6; i++) {
    const x = 114 + i * 108;
    ctx.strokeRect(x - 38, 220, 76, 130);
    ctx.beginPath();
    ctx.moveTo(x, 236);
    ctx.lineTo(x + 16, 268);
    ctx.lineTo(x + 16, 320);
    ctx.lineTo(x - 16, 320);
    ctx.lineTo(x - 16, 268);
    ctx.closePath();
    ctx.stroke();
    ctx.fillRect(x - 22, 322, 44, 8);
  }
  ctx.font = '700 40px "Segoe UI", Arial, sans-serif';
  ctx.fillText('[ E ]  OPEN CATALOGUE', 384, 424);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export interface Terminal {
  group: THREE.Group;
  interactable: Interactable;
}

export function buildTerminal(onOpen: () => void): Terminal {
  const t = CONFIG.world.terminal;
  const group = new THREE.Group();
  group.name = 'terminal';
  const b = new GeoBatch();
  // pedestal
  b.add('darkMetal', lathe([[0.62, 0], [0.62, 0.08], [0.3, 0.2], [0.24, 0.85], [0.34, 0.95]], { segments: 28, sharp: 0.5 }));
  b.add('aluminum', lathe([[0.63, 0.02], [0.66, 0.02], [0.66, 0.07], [0.63, 0.07]], { segments: 28 }));
  // console slab
  b.add('crateGrey', xform(box(1.5, 0.12, 0.7), { y: 1.02, z: 0.08, rx: 0.32 }));
  b.add('black', xform(box(1.36, 0.02, 0.56), { y: 1.085, z: 0.1, rx: 0.32 }));
  b.add('led', xform(box(1.36, 0.02, 0.03), { y: 1.0, z: 0.44, rx: 0.32 }));
  // emitter bar for the floating screen
  b.add('darkMetal', xform(box(1.7, 0.1, 0.16), { y: 1.2, z: -0.3 }));
  b.add('led', xform(box(1.6, 0.025, 0.05), { y: 1.26, z: -0.3 }));
  for (const sx of [-1, 1]) b.add('darkMetal', xform(cyl(0.035, 0.035, 0.34, 8), { x: sx * 0.6, y: 1.05, z: -0.24 }));
  group.add(b.build(worldMaterial, true));

  // floating hologram screen + projection cone
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.06), makeHoloScreenMaterial(screenTexture(), 1.35, 260));
  screen.position.set(0, 1.92, -0.3);
  group.add(screen);
  const beam = new THREE.Mesh(
    new THREE.PlaneGeometry(1.6, 0.14),
    makeHoloMaterial({ opacity: 0.35, intensity: 1.2 }),
  );
  beam.position.set(0, 1.33, -0.3);
  group.add(beam);

  const pick = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.5, 0.9), new THREE.MeshBasicMaterial({ visible: false }));
  pick.position.set(0, 1.25, -0.05);
  group.add(pick);

  group.position.set(t.x, 0, t.z);
  group.rotation.y = t.yaw;

  return {
    group,
    interactable: {
      targets: [pick],
      range: CONFIG.player.panelRange,
      label: () => 'Shop Terminal - [E] Open',
      onInteract: onOpen,
    },
  };
}
