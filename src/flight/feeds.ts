/**
 * External camera feeds for the cockpit's CAMERAS display.
 *
 * Five cameras at realistic mount points: TAIL (on the upper stage looking down
 * the body at the plume and the Earth), ENGINE bay, INTERSTAGE (watches the
 * separation plane), PAD (a fixed ground camera, only near the pad) and
 * FORWARD (out of the nose). Each renders the real flight scene into a 512 px
 * target at ~14 fps in total, round-robin over the feeds that are on screen.
 * Feed cameras only see layer 0, so the cabin interior (layer 1) is left out.
 */
import * as THREE from 'three';
import { makeCanvas } from '../parts/textures';
import type { FlightSim } from '../sim/flight/flightSim';
import type { FlightScene } from './flightScene';

export const FEEDS = ['TAIL', 'ENGINE', 'INTERSTAGE', 'PAD', 'FORWARD', 'CHASE'] as const;
// Quest budget: one small target, 10 pictures a second
const W = 256;
const H = 192;
const FPS = 10;
const _t = new THREE.Vector3();
const _u = new THREE.Vector3();

function met(sim: FlightSim): string {
  if (!sim.liftedOff) return 'T-  HOLD';
  const t = Math.max(0, Math.floor(sim.met));
  const p = (n: number) => String(n).padStart(2, '0');
  return `T+${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
}

export class CameraFeeds {
  readonly cams = FEEDS.map(() => new THREE.PerspectiveCamera(75, W / H, 0.25, 5e7));
  /** Feed name, mission clock and "no signal" drawn over the picture. */
  readonly overlay: THREE.CanvasTexture;
  selected = 0;
  /** Four feeds at once. */
  quad = false;
  /** false = the camera has nothing to show (the pad camera once the rocket is far away). */
  readonly signal: boolean[] = FEEDS.map(() => true);
  private targets: Array<THREE.WebGLRenderTarget | null> = FEEDS.map(() => null);
  private ctx: CanvasRenderingContext2D;
  private acc = 0;
  private rr = 0;
  private ovT = 0;
  /** Renders done since the start (debug / tests). */
  frames = 0;

  constructor(private fs: FlightScene) {
    const [c, ctx] = makeCanvas(W, H);
    this.ctx = ctx;
    this.overlay = new THREE.CanvasTexture(c);
    this.overlay.colorSpace = THREE.SRGBColorSpace;
  }

  private target(i: number): THREE.WebGLRenderTarget {
    // linear HDR data: the display shader does the exposure and the tone curve
    return (this.targets[i] ??= new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType }));
  }

  /** Feeds on screen right now. */
  visible(): number[] {
    return this.quad ? [0, 1, 2, this.signal[3] ? 3 : 4] : [this.selected];
  }

  /** Texture of the n-th visible feed. */
  texture(slot: number): THREE.Texture {
    const v = this.visible();
    return this.target(v[Math.min(slot, v.length - 1)]).texture;
  }

  select(i: number): void {
    this.quad = false;
    this.selected = THREE.MathUtils.clamp(i, 0, FEEDS.length - 1);
    this.ovT = 0;
  }

  /** TAIL -> ... -> FORWARD -> QUAD -> TAIL. */
  next(): void {
    if (this.quad) this.select(0);
    else if (this.selected >= 4) {
      this.quad = true;
      this.ovT = 0;
    } else this.select(this.selected + 1);
  }

  /** Puts feed camera `i` on its mount for this frame. @returns false when it has no picture */
  place(i: number, sim: FlightSim): boolean {
    const fs = this.fs;
    const v = sim.vehicle;
    const cam = this.cams[i];
    const cap = v.list.find((p) => p.def.id === 'capsule' && p.attached);
    const capY = cap ? cap.y : fs.mountY;
    const capR = cap ? cap.def.radius : fs.mountR;
    const capH = cap ? cap.def.height : 1;
    const core = Math.max(0.6, Math.sqrt(v.refArea / Math.PI) || 1);
    // "up" in the picture = the side of the rocket that faces space after the pitch-over
    _u.set(-1, 0, 0).transformDirection(fs.body.matrixWorld);
    let fov = 75;
    switch (FEEDS[i]) {
      case 'TAIL':
        fs.bodyPoint(-(capR + 0.5), capY - capH / 2 - 0.5, 0, cam.position);
        fs.bodyPoint(-capR * 0.3, v.minY - 30, 0, _t);
        fov = 80;
        break;
      case 'ENGINE':
        fs.bodyPoint(-(core + 2.4), v.minY + 3.4, 1.7, cam.position);
        fs.bodyPoint(0, v.minY - 2.5, 0, _t);
        fov = 68;
        break;
      case 'INTERSTAGE': {
        let sy: number | null = null;
        let sr = core;
        for (const p of v.list) {
          if (p.attached && p.def.structure?.separator && (sy === null || p.y < sy)) {
            sy = p.y;
            sr = p.def.radius;
          }
        }
        const y = sy ?? v.minY + 1.5;
        fs.bodyPoint(-(sr + 1.0), y + 3.8, 0.8, cam.position);
        fs.bodyPoint(0, y - 3.5, 0, _t);
        fov = 72;
        break;
      }
      case 'PAD': {
        const site = fs.site;
        if (!site || !site.group.visible || fs.frame.padPos.length() > 15_000) return false;
        site.group.localToWorld(cam.position.set(40, 2.5, 46));
        fs.root.getWorldPosition(_t);
        _u.set(0, 1, 0).transformDirection(site.group.matrixWorld);
        const d = cam.position.distanceTo(_t);
        fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan((Math.max(8, fs.rocketLength) * 1.25) / d)), 2, 62);
        break;
      }
      case 'CHASE':
        // a tracking camera off to the side and below, the whole rocket in view
        fs.bodyPoint(-(core + 34), v.minY - 26, 30, cam.position);
        fs.bodyPoint(0, (v.minY + v.maxY) / 2, 0, _t);
        fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan((Math.max(8, fs.rocketLength) * 0.8) / 55)), 20, 60);
        break;
      default:
        fs.bodyPoint(0, v.maxY + 0.25, 0, cam.position);
        fs.bodyPoint(0, v.maxY + 40, 0, _t);
        fov = 86;
    }
    cam.up.copy(_u);
    cam.lookAt(_t);
    if (cam.fov !== fov || cam.far !== fs.camera.far) {
      cam.fov = fov;
      cam.far = fs.camera.far;
      cam.updateProjectionMatrix();
    }
    return true;
  }

  /** Call once per frame BEFORE the main render: renders at most one feed. */
  render(renderer: THREE.WebGLRenderer, dt: number, sim: FlightSim): void {
    this.acc += dt;
    this.ovT -= dt;
    if (this.acc < 1 / FPS) return;
    this.acc = Math.min(this.acc - 1 / FPS, 1 / FPS);
    const v = this.visible();
    const i = v[this.rr++ % v.length];
    this.signal[i] = this.place(i, sim);
    if (this.signal[i]) {
      this.fs.renderFeed(renderer, this.cams[i], this.target(i));
      this.frames++;
    }
    if (this.ovT <= 0) {
      this.ovT = 0.25;
      this.drawOverlay(sim, v);
    }
  }

  /** Dev: look through feed `i` with the main camera (full screen). */
  view(i: number, sim: FlightSim, cam: THREE.PerspectiveCamera): void {
    const c = this.cams[THREE.MathUtils.clamp(i, 0, FEEDS.length - 1)];
    this.place(this.cams.indexOf(c), sim);
    cam.position.copy(c.position);
    cam.quaternion.copy(c.quaternion);
    if (cam.fov !== c.fov || cam.near !== 0.25) {
      cam.fov = c.fov;
      cam.near = 0.25;
      cam.updateProjectionMatrix();
    }
  }

  private drawOverlay(sim: FlightSim, v: number[]): void {
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    const quad = v.length > 1;
    const blink = Math.floor(performance.now() / 500) % 2 === 0;
    v.forEach((i, slot) => {
      const w = quad ? W / 2 : W;
      const h = quad ? H / 2 : H;
      const x = quad ? (slot % 2) * w : 0;
      const y = quad ? Math.floor(slot / 2) * h : 0;
      const s = quad ? 0.62 : 1;
      c.save();
      c.translate(x, y);
      if (!this.signal[i]) {
        c.fillStyle = 'rgba(4,8,12,0.94)';
        c.fillRect(0, 0, w, h);
        c.fillStyle = '#ffb020';
        c.font = `700 ${Math.round(26 * s)}px Consolas, monospace`;
        c.textAlign = 'center';
        c.fillText('NO SIGNAL', w / 2, h / 2 + 8);
      }
      c.shadowColor = 'rgba(0,0,0,0.9)';
      c.shadowBlur = 4;
      c.fillStyle = '#eaf6ff';
      c.font = `700 ${Math.round(20 * s)}px Consolas, monospace`;
      c.textAlign = 'left';
      c.fillText(`CAM ${i + 1}  ${FEEDS[i]}`, 12 * s + 4, 26 * s + 4);
      c.textAlign = 'right';
      c.fillText(met(sim), w - 12 * s - 4, 26 * s + 4);
      if (!quad) {
        c.font = '600 15px Consolas, monospace';
        c.fillText(`ALT ${(sim.alt / 1000).toFixed(1)} km   VEL ${sim.surfaceSpeed.toFixed(0)} m/s`, w - 16, h - 14);
      }
      if (blink) {
        c.fillStyle = '#ff3a2a';
        c.beginPath();
        c.arc(16 * s + 4, h - 18 * s, 6 * s, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = '#eaf6ff';
      c.textAlign = 'left';
      c.font = `600 ${Math.round(14 * s)}px Consolas, monospace`;
      c.fillText('REC', 30 * s + 4, h - 13 * s);
      c.shadowBlur = 0;
      // corner brackets
      c.strokeStyle = 'rgba(234,246,255,0.75)';
      c.lineWidth = 2;
      const m = 8;
      const k = 22 * s;
      for (const [cx, cy, sx, sy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]]) {
        c.beginPath();
        c.moveTo(cx + sx * k, cy);
        c.lineTo(cx, cy);
        c.lineTo(cx, cy + sy * k);
        c.stroke();
      }
      c.restore();
    });
    this.overlay.needsUpdate = true;
  }
}
