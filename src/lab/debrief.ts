/**
 * In-world flight debrief (lab, VR and desktop): the DEBRIEF BOARD on a stand with three physical
 * buttons, and a small hologram replay of the flight path over the build table with the failure
 * point marked red. Content comes from `sim/flight/failure.ts`.
 */
import * as THREE from 'three';
import type { FlightReport } from '../sim/flight/failure';
import { Panel, wrapText } from './panel';
import { TABLE } from './room';

/** Where the board stands and where the player is put to read it (standing, facing the board). */
export const DEBRIEF = { x: -3.0, z: 2.6, ry: 0.6 };
export const DEBRIEF_POSE = { x: DEBRIEF.x + Math.sin(DEBRIEF.ry) * 1.75, z: DEBRIEF.z + Math.cos(DEBRIEF.ry) * 1.75, yaw: DEBRIEF.ry };

const W = 1280;
const H = 900;
export const DEBRIEF_BUTTONS = ['retry', 'fix', 'mission'] as const;
export type DebriefButton = (typeof DEBRIEF_BUTTONS)[number];
const LABELS: Record<DebriefButton, string> = { retry: 'RETRY FLIGHT', fix: 'FIX IN LAB', mission: 'CHOOSE MISSION' };
const COLORS: Record<DebriefButton, number> = { retry: 0x2e9e4f, fix: 0xf2a300, mission: 0x1f7ae0 };

export class DebriefBoard {
  readonly group = new THREE.Group();
  readonly panel = new Panel(1.6, 1.125, W, H);
  /** World positions of the three buttons (RETRY FLIGHT, FIX IN LAB, CHOOSE MISSION). */
  readonly buttons: Record<DebriefButton, THREE.Vector3> = { retry: new THREE.Vector3(), fix: new THREE.Vector3(), mission: new THREE.Vector3() };
  report: FlightReport | null = null;
  private caps: THREE.Mesh[] = [];
  private pressT = [0, 0, 0];

  constructor() {
    const g = this.group;
    g.position.set(DEBRIEF.x, 0, DEBRIEF.z);
    g.rotation.y = DEBRIEF.ry;
    const metal = new THREE.MeshStandardMaterial({ color: 0x33414f, metalness: 0.5, roughness: 0.5 });
    for (const s of [-0.7, 0.7]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.1, 0.06), metal);
      leg.position.set(s, 1.05, -0.04);
      g.add(leg);
    }
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.68, 1.2, 0.04), metal);
    back.position.set(0, 1.5, -0.025);
    g.add(back);
    this.panel.mesh.position.set(0, 1.5, 0);
    g.add(this.panel.mesh);
    // button rail
    const rail = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.16, 0.2), metal);
    rail.position.set(0, 0.8, 0.07);
    rail.rotation.x = -0.5;
    g.add(rail);
    DEBRIEF_BUTTONS.forEach((id, i) => {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.05, 24), new THREE.MeshStandardMaterial({ color: COLORS[id], emissive: COLORS[id], emissiveIntensity: 0.35, roughness: 0.4 }));
      cap.rotation.x = Math.PI / 2 - 0.5;
      cap.position.set((i - 1) * 0.53, 0.84, 0.16);
      g.add(cap);
      this.caps.push(cap);
    });
    g.updateMatrixWorld(true);
    DEBRIEF_BUTTONS.forEach((id, i) => this.caps[i].getWorldPosition(this.buttons[id]));
    this.draw();
  }

  show(report: FlightReport | null): void {
    this.report = report;
    this.draw();
  }

  /** Button feedback: the cap dips for a moment. */
  press(id: DebriefButton): void {
    this.pressT[DEBRIEF_BUTTONS.indexOf(id)] = 0.25;
  }

  update(dt: number, time: number): void {
    this.caps.forEach((cap, i) => {
      this.pressT[i] = Math.max(0, this.pressT[i] - dt);
      cap.position.z = 0.16 - (this.pressT[i] > 0 ? 0.02 : 0);
      (cap.material as THREE.MeshStandardMaterial).emissiveIntensity = this.report ? 0.45 + 0.25 * Math.sin(time * 3 + i) : 0.15;
    });
  }

  private draw(): void {
    const r = this.report;
    this.panel.redraw((c) => {
      c.fillStyle = '#f7f3e8';
      c.fillRect(0, 0, W, H);
      const ok = !!r?.ok;
      c.fillStyle = !r ? '#24364a' : ok ? '#1e7d43' : '#b3261e';
      c.fillRect(0, 0, W, 150);
      c.fillStyle = '#ffffff';
      c.textBaseline = 'alphabetic';
      c.textAlign = 'left';
      c.font = "600 30px 'Segoe UI', sans-serif";
      c.fillText('FLIGHT DEBRIEF', 40, 52);
      c.font = "800 68px 'Segoe UI', sans-serif";
      c.fillText(r ? r.title : 'NO FLIGHT YET', 40, 124);
      if (r?.ok) {
        c.textAlign = 'right';
        c.font = '84px serif';
        for (let i = 0; i < 3; i++) {
          c.fillStyle = i < r.stars ? '#ffd23f' : 'rgba(255,255,255,0.25)';
          c.fillText('★', W - 40 - (2 - i) * 92, 118);
        }
        c.textAlign = 'left';
      }
      let y = 204;
      const section = (label: string, text: string, color: string, size = 31) => {
        c.fillStyle = color;
        c.font = "800 26px 'Segoe UI', sans-serif";
        c.fillText(label, 40, y);
        c.fillStyle = '#20262d';
        c.font = `500 ${size}px 'Segoe UI', sans-serif`;
        y = wrapText(c, text, 40, y + 40, W - 80, size * 1.26, 5) + 26;
      };
      if (!r) {
        section('HOW THIS WORKS', 'Fly your rocket. When the flight ends you come back here and this board tells you what happened, why, and how to fix it on the build table.', '#24364a');
      } else if (r.ok) {
        section('WHAT HAPPENED', `${r.what} ${r.why}`, '#1e7d43', 29);
        c.fillStyle = '#1e7d43';
        c.font = "800 26px 'Segoe UI', sans-serif";
        c.fillText('WHY IT WORKED: YOUR DESIGN CHOICES', 40, y);
        y += 40;
        c.font = "500 27px 'Segoe UI', sans-serif";
        for (const line of r.lines.slice(0, 4)) {
          c.fillStyle = '#1e7d43';
          c.fillText('▶', 40, y);
          c.fillStyle = '#20262d';
          y = wrapText(c, line.replace(/->/g, '→'), 80, y, W - 120, 34, 3) + 12;
        }
      } else {
        section('WHAT HAPPENED', r.what, '#b3261e');
        section('WHY', r.why, '#7a4b00', 29);
        // the fix stands out
        const top = y - 30;
        c.font = "600 31px 'Segoe UI', sans-serif";
        const lines = Math.min(5, Math.ceil(c.measureText(r.fix).width / (W - 130)) + 1);
        c.fillStyle = '#e3f2e6';
        c.strokeStyle = '#2e9e4f';
        c.lineWidth = 4;
        c.beginPath();
        c.roundRect(24, top, W - 48, 70 + lines * 39, 16);
        c.fill();
        c.stroke();
        c.fillStyle = '#1e7d43';
        c.font = "800 26px 'Segoe UI', sans-serif";
        c.fillText('HOW TO FIX IT', 44, top + 40);
        c.fillStyle = '#143d22';
        c.font = "600 31px 'Segoe UI', sans-serif";
        y = wrapText(c, r.fix, 44, top + 82, W - 90, 39, 5) + 30;
      }
      if (r) {
        c.fillStyle = '#1565c0';
        c.font = "italic 500 26px 'Segoe UI', sans-serif";
        wrapText(c, `NASA: ${r.nasa}`, 40, Math.max(y + 6, H - 150), W - 80, 33, 3);
      }
      // button labels above the rail
      c.textAlign = 'center';
      c.font = "800 24px 'Segoe UI', sans-serif";
      DEBRIEF_BUTTONS.forEach((id, i) => {
        c.fillStyle = `#${COLORS[id].toString(16).padStart(6, '0')}`;
        c.fillText(`${LABELS[id]} ▼`, W / 2 + (i - 1) * (0.53 / 1.6) * W, H - 14);
      });
    });
  }
}

/** Hologram replay over the build table: the path flown (side view), a dot flying it again, the failure point in red. */
export class FlightReplay {
  readonly group = new THREE.Group();
  private line: THREE.Line;
  private dot: THREE.Mesh;
  private mark: THREE.Mesh;
  private pts: THREE.Vector3[] = [];
  private t = 0;

  constructor() {
    this.group.position.set(TABLE.x, TABLE.top + 0.06, TABLE.z - 0.38);
    this.line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x7fe6ff, transparent: true, opacity: 0.95, toneMapped: false }));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.012), new THREE.MeshBasicMaterial({ color: 0x2a8fc0, toneMapped: false }));
    ground.position.y = -0.006;
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    this.mark = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false, transparent: true }));
    this.line.frustumCulled = false;
    this.group.add(this.line, ground, this.dot, this.mark);
    this.group.visible = false;
  }

  /** @param samples [t, downrange m, altitude m] @param failT mission time of the failure, or null */
  show(samples: Array<[number, number, number]>, failT: number | null): void {
    this.group.visible = samples.length > 1;
    if (!this.group.visible) return;
    let maxX = 1;
    let maxY = 1;
    for (const s of samples) {
      maxX = Math.max(maxX, Math.abs(s[1]));
      maxY = Math.max(maxY, s[2]);
    }
    // one scale for both axes (true shape of the arc), fitted into 0.9 m x 0.5 m
    const k = Math.min(0.9 / maxX, 0.5 / maxY);
    const step = Math.max(1, Math.floor(samples.length / 160));
    this.pts = [];
    let fail: THREE.Vector3 | null = null;
    for (let i = 0; i < samples.length; i += step) {
      const s = samples[i];
      const p = new THREE.Vector3(-0.45 + Math.abs(s[1]) * k, Math.max(0, s[2]) * k, 0);
      this.pts.push(p);
      if (failT !== null && !fail && s[0] >= failT) fail = p;
    }
    if (failT !== null && !fail) fail = this.pts[this.pts.length - 1];
    this.line.geometry.dispose();
    this.line.geometry = new THREE.BufferGeometry().setFromPoints(this.pts);
    this.mark.visible = !!fail;
    if (fail) this.mark.position.copy(fail);
    this.t = 0;
  }

  hide(): void {
    this.group.visible = false;
  }

  update(dt: number): void {
    if (!this.group.visible || this.pts.length < 2) return;
    this.t = (this.t + dt / 6) % 1.15;
    const f = Math.min(1, this.t) * (this.pts.length - 1);
    const i = Math.min(this.pts.length - 2, Math.floor(f));
    this.dot.position.lerpVectors(this.pts[i], this.pts[i + 1], f - i);
    const s = 1 + 0.35 * Math.sin(this.t * 40);
    this.mark.scale.setScalar(s);
  }
}
