/**
 * The LAUNCH console: a blueprint hologram that shows whether the rocket is
 * ready and what is missing. Press E on it to roll out to the pad.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GeoBatch, box, cyl, lathe, xform } from '../parts/geo';
import { makeHoloMaterial, makeHoloScreenMaterial } from '../parts/hologram';
import { makeCanvas } from '../parts/textures';
import type { Interactable } from '../player/interaction';
import type { LaunchCheck } from '../sim/launchCheck';
import { worldMaterial } from './worldMaterials';

const W = 768;
const H = 560;

export class LaunchConsole {
  readonly group = new THREE.Group();
  readonly interactable: Interactable;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private check: LaunchCheck = { ready: false, blocking: ['No rocket: build one on the assembly mount'], cautions: [] };

  constructor(onLaunch: () => void) {
    const t = CONFIG.world.launchConsole;
    this.group.name = 'launch-console';
    const b = new GeoBatch();
    b.add('darkMetal', lathe([[0.62, 0], [0.62, 0.08], [0.3, 0.2], [0.24, 0.85], [0.34, 0.95]], { segments: 28, sharp: 0.5 }));
    b.add('craneYellow', lathe([[0.63, 0.02], [0.66, 0.02], [0.66, 0.07], [0.63, 0.07]], { segments: 28 }));
    b.add('crateGrey', xform(box(1.5, 0.12, 0.7), { y: 1.02, z: 0.08, rx: 0.32 }));
    b.add('black', xform(box(1.36, 0.02, 0.56), { y: 1.085, z: 0.1, rx: 0.32 }));
    // the big guarded launch button
    b.add('hazard', xform(box(0.5, 0.03, 0.34), { y: 1.1, z: 0.12, rx: 0.32 }));
    b.add('red', xform(cyl(0.1, 0.11, 0.07, 20), { y: 1.14, z: 0.13, rx: 0.32 }));
    b.add('led', xform(box(1.36, 0.02, 0.03), { y: 1.0, z: 0.44, rx: 0.32 }));
    b.add('darkMetal', xform(box(1.7, 0.1, 0.16), { y: 1.2, z: -0.3 }));
    b.add('led', xform(box(1.6, 0.025, 0.05), { y: 1.26, z: -0.3 }));
    for (const sx of [-1, 1]) b.add('darkMetal', xform(cyl(0.035, 0.035, 0.34, 8), { x: sx * 0.6, y: 1.05, z: -0.24 }));
    this.group.add(b.build(worldMaterial, true));

    [this.canvas, this.ctx] = makeCanvas(W, H);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9 * (H / W)), makeHoloScreenMaterial(this.texture, 1.35, 300));
    screen.position.set(0, 2.08, -0.3);
    this.group.add(screen);
    // dark glass behind the hologram so it stays readable against the bright hangar
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1.98, 1.9 * (H / W) + 0.08),
      new THREE.MeshBasicMaterial({ color: 0x04101a, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false }),
    );
    glass.position.set(0, 2.08, -0.32);
    glass.renderOrder = -1;
    this.group.add(glass);
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.14), makeHoloMaterial({ opacity: 0.35, intensity: 1.2 }));
    beam.position.set(0, 1.33, -0.3);
    this.group.add(beam);

    const pick = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.9, 0.9), new THREE.MeshBasicMaterial({ visible: false }));
    pick.position.set(0, 1.45, -0.05);
    this.group.add(pick);
    this.group.position.set(t.x, 0, t.z);
    this.group.rotation.y = t.yaw;

    this.interactable = {
      targets: [pick],
      range: CONFIG.player.panelRange,
      label: () => (this.check.ready ? 'Launch Control - [E] Roll out and launch' : `Launch Control - not ready: ${this.check.blocking[0]}`),
      onInteract: onLaunch,
    };
    this.draw();
  }

  set(check: LaunchCheck): void {
    this.check = check;
    this.draw();
  }

  private draw(): void {
    const c = this.ctx;
    const k = this.check;
    const blue = CONFIG.colors.holoCss;
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(79,195,247,0.08)';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(79,195,247,0.2)';
    c.lineWidth = 1;
    for (let x = 0; x <= W; x += 32) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, H);
      c.stroke();
    }
    for (let y = 0; y <= H; y += 32) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.stroke();
    }
    const main = k.ready ? CONFIG.colors.goodCss : CONFIG.colors.badCss;
    c.strokeStyle = main;
    c.lineWidth = 5;
    c.strokeRect(10, 10, W - 20, H - 20);
    c.textAlign = 'center';
    c.fillStyle = blue;
    c.font = '700 64px "Segoe UI", Arial, sans-serif';
    c.fillText('LAUNCH CONTROL', W / 2, 92);
    c.fillStyle = main;
    c.font = '700 46px "Segoe UI", Arial, sans-serif';
    c.fillText(k.ready ? 'READY FOR ROLLOUT' : 'NOT READY', W / 2, 162);
    c.fillRect(60, 184, W - 120, 3);

    c.textAlign = 'left';
    c.font = '400 28px "Segoe UI", Arial, sans-serif';
    let y = 236;
    const line = (text: string, color: string, mark: string) => {
      if (y > H - 110) return;
      c.fillStyle = color;
      // wrap long lines
      const words = `${mark} ${text}`.split(' ');
      let row = '';
      for (const w of words) {
        if (c.measureText(`${row} ${w}`).width > W - 110 && row) {
          c.fillText(row, 56, y);
          y += 34;
          row = `   ${w}`;
        } else row = row ? `${row} ${w}` : w;
      }
      c.fillText(row, 56, y);
      y += 40;
    };
    for (const b of k.blocking) line(b, CONFIG.colors.badCss, 'X');
    for (const w of k.cautions.slice(0, 4)) line(w, CONFIG.colors.warnCss, '!');
    if (k.ready && !k.cautions.length) line('All systems go', CONFIG.colors.goodCss, '>');
    if (k.ready && k.cautions.length) line('Launch is allowed - expect trouble', blue, '>');

    c.textAlign = 'center';
    c.fillStyle = k.ready ? '#ffffff' : 'rgba(79,195,247,0.5)';
    c.font = '700 40px "Segoe UI", Arial, sans-serif';
    c.fillText(k.ready ? '[ E ]  ROLL OUT AND LAUNCH' : 'FIX THE RED ITEMS FIRST', W / 2, H - 46);
    this.texture.needsUpdate = true;
  }
}
