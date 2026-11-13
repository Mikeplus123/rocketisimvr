/**
 * Hand-held story items as detailed small models (used both lying in the
 * world and in the first-person viewmodel): flashlight, radio, keycard on its
 * lanyard, fuel can. Origin = the natural grip point; sizes are real.
 */
import * as THREE from 'three';
import { GeoBatch, bevelBox, cyl, pipe, rawBox } from '../parts/geo';
import { drawEmblem } from '../world/materials';
import { makeCanvas } from '../parts/textures';
import { kitMaterial } from './kit';

const H = Math.PI / 2;
let mats: Record<string, THREE.Material> | null = null;

function cardTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 320);
  ctx.fillStyle = '#f4f4f0';
  ctx.fillRect(0, 0, 512, 320);
  // bright orange stripe with the facility name
  ctx.fillStyle = '#ff6a10';
  ctx.fillRect(0, 0, 512, 84);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText('KENNEDY RIDGE', 22, 40);
  ctx.font = '600 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('LAUNCH OPERATIONS  ·  ALL AREAS', 22, 68);
  // photo area with a silhouette
  ctx.fillStyle = '#9fb0bd';
  ctx.fillRect(24, 106, 150, 186);
  ctx.fillStyle = '#5d6e7b';
  ctx.beginPath();
  ctx.arc(99, 172, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(99, 286, 62, 62, 0, Math.PI, 0);
  ctx.fill();
  // text lines, chip, emblem
  ctx.fillStyle = '#22262b';
  ctx.font = '700 28px "Segoe UI", Arial, sans-serif';
  ctx.fillText('LAUNCH ENGINEER', 200, 140);
  ctx.fillStyle = '#6a7078';
  for (let i = 0; i < 3; i++) ctx.fillRect(200, 162 + i * 26, 250 - i * 50, 10);
  ctx.fillStyle = '#d9b24a';
  ctx.fillRect(200, 248, 58, 44);
  ctx.strokeStyle = '#8a6c1c';
  ctx.lineWidth = 2;
  for (let i = 1; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(200, 248 + i * 14.6);
    ctx.lineTo(258, 248 + i * 14.6);
    ctx.stroke();
  }
  drawEmblem(ctx, 440, 258, 40, '#ff6a10');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function itemMats(): Record<string, THREE.Material> {
  if (mats) return mats;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const card = cardTexture();
  mats = {
    iBlack: std({ color: 0x4a4e54, roughness: 0.5, metalness: 0.3 }),
    iKnurl: std({ color: 0x2a2c30, roughness: 0.8, metalness: 0.25 }),
    iRubber: std({ color: 0x0c0c0d, roughness: 0.95 }),
    iSteel: std({ color: 0xb4b8bc, roughness: 0.25, metalness: 0.9 }),
    iRadio: std({ color: 0x4d5a4c, roughness: 0.7, metalness: 0.1 }),
    iRadioDark: std({ color: 0x141614, roughness: 0.85 }),
    iScreen: std({ color: 0x06120a, emissive: 0x58ff90, emissiveIntensity: 1.1, roughness: 0.4 }),
    iLed: std({ color: 0x200000, emissive: 0xff3a20, emissiveIntensity: 2.5 }),
    iCard: std({ color: 0xffffff, map: card, roughness: 0.32, metalness: 0.0, emissive: 0xffffff, emissiveMap: card, emissiveIntensity: 0.12 }),
    iCardBack: std({ color: 0xf0f0ec, roughness: 0.35, emissive: 0xffffff, emissiveIntensity: 0.08 }),
    iLanyard: std({ color: 0xd01818, roughness: 0.8, emissive: 0x500000, emissiveIntensity: 0.25 }),
    iCan: std({ color: 0xb0241a, roughness: 0.5, metalness: 0.25 }),
    iCanDark: std({ color: 0x1c1c1d, roughness: 0.6, metalness: 0.3 }),
    iYellow: std({ color: 0xe9b20a, roughness: 0.6 }),
  };
  return mats;
}

function mat(key: string): THREE.Material {
  return itemMats()[key] ?? kitMaterial(key);
}

export interface FlashlightModel {
  group: THREE.Group;
  lens: THREE.MeshStandardMaterial;
}

/** Aluminium torch, 0.2 m, pointing along -Z. Origin in the grip. */
export function flashlightModel(): FlashlightModel {
  const b = new GeoBatch();
  b.add('iBlack', cyl(0.017, 0.017, 0.13, 16), { rx: H, z: 0.01 });
  for (let i = 0; i < 9; i++) b.add('iKnurl', cyl(0.0182, 0.0182, 0.006, 16), { rx: H, z: -0.03 + i * 0.011 });
  b.add('iBlack', cyl(0.019, 0.018, 0.014, 16), { rx: H, z: 0.08 });
  b.add('iSteel', new THREE.TorusGeometry(0.008, 0.0015, 6, 12), { z: 0.092, ry: H });
  // flared head with cooling fins and a bezel
  b.add('iBlack', cyl(0.027, 0.018, 0.035, 18), { rx: H, z: -0.072 });
  b.add('iBlack', cyl(0.027, 0.027, 0.03, 18), { rx: H, z: -0.104 });
  for (let i = 0; i < 3; i++) b.add('iKnurl', cyl(0.0282, 0.0282, 0.004, 18), { rx: H, z: -0.094 - i * 0.008 });
  b.add('iSteel', cyl(0.0275, 0.0275, 0.004, 18), { rx: H, z: -0.121 });
  b.add('iRubber', bevelBox(0.012, 0.006, 0.02, 0.002), { y: 0.018, z: -0.04 });
  const group = b.build(mat, false);
  const lens = new THREE.MeshStandardMaterial({ color: 0x303030, emissive: 0xfff0d0, emissiveIntensity: 0, roughness: 0.2 });
  const l = new THREE.Mesh(new THREE.CircleGeometry(0.024, 18), lens);
  l.position.z = -0.1235;
  l.rotation.y = Math.PI;
  group.add(l);
  return { group, lens };
}

/** Handheld two-way radio, 0.12 m body + antenna, standing up, speaker facing +Z. */
export function radioModel(): THREE.Group {
  const b = new GeoBatch();
  b.add('iRadio', bevelBox(0.06, 0.115, 0.032, 0.006));
  b.add('iRadioDark', bevelBox(0.05, 0.05, 0.004, 0.001), { y: -0.022, z: 0.0165 });
  for (let i = 0; i < 6; i++) b.add('iRadio', rawBox(0.04, 0.003, 0.003), { y: -0.04 + i * 0.007, z: 0.019 });
  b.add('iScreen', new THREE.PlaneGeometry(0.036, 0.018), { y: 0.03, z: 0.0166 });
  b.add('iRadioDark', bevelBox(0.044, 0.026, 0.003, 0.001), { y: 0.03, z: 0.0155 });
  // antenna, two knobs, LED, PTT button, belt clip
  b.add('iRubber', cyl(0.0045, 0.006, 0.1, 8), { x: -0.018, y: 0.107 });
  b.add('iRubber', cyl(0.006, 0.006, 0.008, 8), { x: -0.018, y: 0.16 });
  b.add('iKnurl', cyl(0.008, 0.008, 0.014, 10), { x: 0.016, y: 0.064 });
  b.add('iKnurl', cyl(0.006, 0.006, 0.01, 10), { x: 0.0, y: 0.062 });
  b.add('iLed', rawBox(0.005, 0.003, 0.005), { x: 0.024, y: 0.056, z: 0.008 });
  b.add('safetyOrange', bevelBox(0.004, 0.03, 0.014, 0.001), { x: -0.031, y: 0.012 });
  b.add('iRadioDark', bevelBox(0.02, 0.07, 0.006, 0.001), { y: 0.0, z: -0.019 });
  return b.build(mat, false);
}

export interface KeycardModel {
  group: THREE.Group;
  /** Additive glint sprite: set its opacity 0..1 when the flashlight hits the card. */
  glint: THREE.Sprite;
}

let glintTex: THREE.CanvasTexture | null = null;
function glintTexture(): THREE.CanvasTexture {
  if (glintTex) return glintTex;
  const [c, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,240,210,0.7)');
  g.addColorStop(0.4, 'rgba(255,220,170,0.08)');
  g.addColorStop(1, 'rgba(255,220,170,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  // four-point star
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  for (const [dx, dy, w] of [[60, 0, 2.5], [0, 60, 2.5], [26, 26, 1], [26, -26, 1]] as const) {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(64 - dx, 64 - dy);
    ctx.lineTo(64 + dx, 64 + dy);
    ctx.stroke();
  }
  glintTex = new THREE.CanvasTexture(c);
  return glintTex;
}

/**
 * The player's badge: white card with a bright orange stripe and a photo
 * area, on a red lanyard. Lies flat (face up, +Y); `hang` = held up by the lanyard.
 */
export function keycardModel(hang = false): KeycardModel {
  const b = new GeoBatch();
  const W = 0.086;
  const D = 0.054;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z -> the printed face is +y
  const card = new THREE.Mesh(new THREE.BoxGeometry(W, 0.0016, D), [
    mat('iCardBack'), mat('iCardBack'), mat('iCard'), mat('iCardBack'), mat('iCardBack'), mat('iCardBack'),
  ]);
  b.add('iSteel', bevelBox(0.012, 0.004, 0.008, 0.001), { x: -W / 2 - 0.004 });
  b.add('iSteel', new THREE.TorusGeometry(0.005, 0.001, 6, 12), { x: -W / 2 - 0.013, rx: H });
  // lanyard: a flat red strap looping away from the clip
  const strap = hang
    ? pipe([[-W / 2 - 0.017, 0, 0], [-W / 2 - 0.08, 0.004, 0.006], [-W / 2 - 0.2, 0.0, -0.004], [-W / 2 - 0.34, 0.01, 0.01]], 0.0035, 20, 5)
    : pipe([[-W / 2 - 0.017, 0, 0], [-W / 2 - 0.07, 0.004, 0.03], [-W / 2 - 0.1, 0.003, 0.09], [-W / 2 - 0.05, 0.003, 0.14], [-W / 2 + 0.02, 0.003, 0.12], [-W / 2 + 0.0, 0.004, 0.06], [-W / 2 - 0.05, 0.004, 0.035]], 0.0035, 36, 5);
  strap.scale(1, 0.45, 1);
  b.add('iLanyard', strap);
  const group = b.build(mat, false);
  group.add(card);
  const glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTexture(), color: 0xfff2d8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false }));
  glint.scale.setScalar(0.16);
  glint.position.set(0.02, 0.01, -0.01);
  group.add(glint);
  return { group, glint };
}

/** 20 L jerry can with pressed X ribs, spout and carry handle. Origin on the ground. */
export function fuelCanModel(): THREE.Group {
  const b = new GeoBatch();
  b.add('iCan', bevelBox(0.34, 0.42, 0.17, 0.03), { y: 0.21 });
  for (const s of [-1, 1]) {
    b.add('iCan', bevelBox(0.3, 0.012, 0.02, 0.004), { y: 0.21, z: s * 0.086, rz: 0.9 });
    b.add('iCan', bevelBox(0.3, 0.012, 0.02, 0.004), { y: 0.21, z: s * 0.086, rz: -0.9 });
    b.add('iYellow', rawBox(0.12, 0.05, 0.002), { x: -0.06, y: 0.33, z: s * 0.0862 });
  }
  // shoulder, triple handle, cap with spout
  b.add('iCan', bevelBox(0.3, 0.05, 0.15, 0.02), { y: 0.435 });
  for (const dz of [-0.045, 0, 0.045]) b.add('iCan', bevelBox(0.17, 0.016, 0.02, 0.006), { x: -0.03, y: 0.49, z: dz });
  for (const dx of [-0.115, 0.055]) b.add('iCan', bevelBox(0.016, 0.05, 0.11, 0.005), { x: dx, y: 0.47 });
  b.add('iCanDark', cyl(0.03, 0.034, 0.04, 12), { x: 0.125, y: 0.475, rz: -0.5 });
  b.add('iCanDark', cyl(0.014, 0.018, 0.09, 10), { x: 0.16, y: 0.53, rz: -0.9 });
  b.add('iCanDark', rawBox(0.36, 0.012, 0.19), { y: 0.006 });
  return b.build(mat, true);
}
