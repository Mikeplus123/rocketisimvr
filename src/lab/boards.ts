/**
 * Paper things in the lab: the live CHECKLIST BOARD, the MISSION cards and the eight
 * illustrated GUIDES (procedural canvas diagrams on slightly curled paper sheets).
 */
import * as THREE from 'three';
import { store } from '../core/store';
import type { RocketStats } from '../sim/stats';
import { checklist, missionOf, MISSIONS, type Light } from './missions';
import { Panel, wrapText } from './panel';
import type { Anchor } from './room';

const INK = '#2b2b33';
const HAND = "'Segoe Print', 'Comic Sans MS', 'Bradley Hand', cursive";
const COLORS: Record<Light, string> = { green: '#2e9e4f', yellow: '#e0a100', red: '#d43d2f' };

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Off-white paper with fibres and a slightly darker edge. */
function paper(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number, tint = '#f7f2e4'): void {
  const r = rng(seed);
  c.fillStyle = tint;
  c.fillRect(x, y, w, h);
  c.strokeStyle = 'rgba(120,100,70,0.07)';
  c.lineWidth = 1;
  for (let i = 0; i < (w * h) / 2600; i++) {
    const px = x + r() * w, py = y + r() * h;
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px + (r() - 0.5) * 22, py + (r() - 0.5) * 6);
    c.stroke();
  }
  const g = c.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, 'rgba(0,0,0,0.05)');
  g.addColorStop(0.08, 'rgba(0,0,0,0)');
  g.addColorStop(0.92, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.08)');
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
}

/** A wobbly pen stroke through the points (hand-drawn look). */
function scribble(c: CanvasRenderingContext2D, pts: Array<[number, number]>, color: string, width: number, seed: number): void {
  const r = rng(seed);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = c.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    c.beginPath();
    pts.forEach(([x, y], i) => {
      const jx = x + (r() - 0.5) * width * 0.9, jy = y + (r() - 0.5) * width * 0.9;
      if (i) c.lineTo(jx, jy);
      else c.moveTo(jx, jy);
    });
    c.stroke();
  }
}

function mark(c: CanvasRenderingContext2D, light: Light, x: number, y: number, s: number, seed: number): void {
  const col = COLORS[light];
  if (light === 'green') scribble(c, [[x - s, y], [x - s * 0.3, y + s * 0.7], [x + s, y - s * 0.8]], col, s * 0.28, seed);
  else if (light === 'red') {
    scribble(c, [[x - s * 0.8, y - s * 0.8], [x + s * 0.8, y + s * 0.8]], col, s * 0.28, seed);
    scribble(c, [[x + s * 0.8, y - s * 0.8], [x - s * 0.8, y + s * 0.8]], col, s * 0.28, seed + 1);
  } else scribble(c, [[x - s, y], [x - s * 0.5, y - s * 0.4], [x, y], [x + s * 0.5, y + s * 0.4], [x + s, y]], col, s * 0.28, seed);
}

function arrow(c: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string, w = 7): void {
  const a = Math.atan2(y2 - y1, x2 - x1);
  c.strokeStyle = c.fillStyle = color;
  c.lineWidth = w;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2 - Math.cos(a) * w * 1.5, y2 - Math.sin(a) * w * 1.5);
  c.stroke();
  c.beginPath();
  c.moveTo(x2, y2);
  c.lineTo(x2 - Math.cos(a - 0.5) * w * 3, y2 - Math.sin(a - 0.5) * w * 3);
  c.lineTo(x2 - Math.cos(a + 0.5) * w * 3, y2 - Math.sin(a + 0.5) * w * 3);
  c.fill();
}

/** Friendly little rocket: nose up, base at (x, y). */
function rocket(c: CanvasRenderingContext2D, x: number, y: number, h: number, opts: { flame?: number; body?: string; fins?: boolean; window?: boolean } = {}): void {
  const w = h * 0.26;
  const bodyH = h * 0.72;
  if (opts.flame) {
    const f = h * opts.flame;
    const g = c.createLinearGradient(0, y, 0, y + f);
    g.addColorStop(0, '#fff3b0');
    g.addColorStop(0.4, '#ff9f1c');
    g.addColorStop(1, 'rgba(255,90,30,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x - w * 0.36, y);
    c.quadraticCurveTo(x, y + f * 1.6, x + w * 0.36, y);
    c.fill();
  }
  c.lineWidth = 3;
  c.strokeStyle = INK;
  if (opts.fins !== false) {
    c.fillStyle = '#e4572e';
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(x + (s * w) / 2, y - bodyH * 0.3);
      c.lineTo(x + s * w * 1.05, y + 2);
      c.lineTo(x + (s * w) / 2, y);
      c.closePath();
      c.fill();
      c.stroke();
    }
  }
  c.fillStyle = opts.body ?? '#f1f3f5';
  c.beginPath();
  c.rect(x - w / 2, y - bodyH, w, bodyH);
  c.fill();
  c.stroke();
  c.fillStyle = '#e4572e';
  c.beginPath();
  c.moveTo(x - w / 2, y - bodyH);
  c.quadraticCurveTo(x, y - h * 1.12, x + w / 2, y - bodyH);
  c.closePath();
  c.fill();
  c.stroke();
  if (opts.window !== false) {
    c.fillStyle = '#7fd3f7';
    c.beginPath();
    c.arc(x, y - bodyH * 0.72, w * 0.22, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }
}

function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color = INK, weight = 500, align: CanvasTextAlign = 'left', width = 0): number {
  c.fillStyle = color;
  c.font = `${weight} ${size}px ${HAND}`;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  if (width) return wrapText(c, s, x, y, width, size * 1.28);
  c.fillText(s, x, y);
  return y + size * 1.28;
}

const GW = 512;
const GH = 724;
type Draw = (c: CanvasRenderingContext2D) => void;

const GUIDES: Array<{ title: string; draw: Draw }> = [
  {
    title: 'How a rocket works',
    draw: (c) => {
      rocket(c, 256, 380, 230, { flame: 0.7 });
      arrow(c, 150, 420, 150, 560, '#e4572e');
      text(c, 'hot gas shoots', 30, 600, 24, '#e4572e', 700);
      text(c, 'DOWN', 60, 632, 30, '#e4572e', 700);
      arrow(c, 370, 330, 370, 180, '#1f7ae0');
      text(c, 'rocket goes', 340, 150, 24, '#1f7ae0', 700);
      text(c, 'UP', 392, 122, 30, '#1f7ae0', 700);
      text(c, 'Every push gets an equal push back (Newton\'s 3rd law). Let go of a blown-up balloon: air goes one way, the balloon the other!', 30, 655, 19, INK, 500, 'left', 452);
    },
  },
  {
    title: 'Parts of a rocket',
    draw: (c) => {
      rocket(c, 180, 640, 500, { window: true });
      c.strokeStyle = INK;
      c.lineWidth = 3;
      for (const y of [250, 330, 520]) {
        c.beginPath();
        c.moveTo(115, y);
        c.lineTo(245, y);
        c.stroke();
      }
      c.fillStyle = '#ffb74d';
      c.fillRect(120, 334, 120, 182);
      c.fillStyle = '#555c66';
      c.fillRect(140, 600, 80, 38);
      const lab = (s: string, sub: string, y: number, ty: number) => {
        arrow(c, 300, ty, 250, y, '#8a8f98', 3);
        text(c, s, 306, ty + 2, 24, '#1f3a5f', 700);
        text(c, sub, 306, ty + 26, 17);
      };
      lab('CAPSULE', 'the crew rides here', 190, 170);
      lab('COMPUTER', 'steers the rocket', 290, 268);
      lab('FUEL TANK', 'most of the rocket!', 420, 400);
      lab('ENGINE', 'burns fuel = push', 610, 540);
      lab('FINS', 'keep it straight', 630, 630);
    },
  },
  {
    title: 'Why stages?',
    draw: (c) => {
      c.strokeStyle = INK;
      c.lineWidth = 4;
      for (let i = 0; i < 3; i++) c.strokeRect(22 + i * 160, 110, 148, 400);
      rocket(c, 96, 480, 300, { flame: 0.3 });
      text(c, '1. Lift-off:', 34, 140, 19, INK, 700);
      text(c, 'full and heavy', 34, 162, 16);
      rocket(c, 256, 330, 170, { flame: 0.4, fins: false });
      c.save();
      c.translate(256, 440);
      c.rotate(0.5);
      c.fillStyle = '#d7dbe0';
      c.fillRect(-20, -50, 40, 100);
      c.strokeRect(-20, -50, 40, 100);
      c.restore();
      text(c, '2. Drop the', 194, 140, 19, INK, 700);
      text(c, 'empty tank', 194, 162, 16);
      rocket(c, 416, 300, 130, { flame: 0.5, fins: false });
      text(c, '3. Light and', 354, 140, 19, INK, 700);
      text(c, 'fast!', 354, 162, 16);
      text(c, 'An empty tank is dead weight. Dropping it means the next engine pushes a much lighter rocket, so the same fuel takes you much further. Saturn V had three stages.', 30, 555, 20, INK, 500, 'left', 452);
    },
  },
  {
    title: 'Which engine?',
    draw: (c) => {
      c.strokeStyle = '#b9b2a0';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(256, 110);
      c.lineTo(256, 560);
      c.stroke();
      text(c, 'STRONG', 128, 140, 30, '#e4572e', 700, 'center');
      text(c, 'EFFICIENT', 384, 140, 30, '#2e9e4f', 700, 'center');
      rocket(c, 128, 330, 150, { flame: 1.1 });
      rocket(c, 384, 330, 150, { flame: 0.45, fins: false });
      const bars = (x: number, push: number, eff: number) => {
        text(c, 'push', x - 100, 500, 18);
        c.fillStyle = '#ff7043';
        c.fillRect(x - 40, 486, 130 * push, 16);
        text(c, 'saves fuel', x - 100, 532, 18);
        c.fillStyle = '#66bb6a';
        c.fillRect(x - 4, 518, 94 * eff, 16);
      };
      bars(128, 1, 0.35);
      bars(384, 0.3, 1);
      text(c, 'Kerosene engines and boosters: huge push off the ground, like the F-1s of the Saturn V.', 22, 590, 18, INK, 500, 'left', 220);
      text(c, 'Hydrogen engines sip fuel. Best in space: NASA\'s RL10 and RS-25.', 272, 590, 18, INK, 500, 'left', 220);
    },
  },
  {
    title: 'Balance: fly like a dart',
    draw: (c) => {
      // dart
      c.strokeStyle = INK;
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(80, 200);
      c.lineTo(380, 200);
      c.stroke();
      c.fillStyle = '#555c66';
      c.beginPath();
      c.moveTo(380, 186);
      c.lineTo(450, 200);
      c.lineTo(380, 214);
      c.fill();
      c.fillStyle = '#e4572e';
      c.beginPath();
      c.moveTo(80, 200);
      c.lineTo(50, 160);
      c.lineTo(130, 200);
      c.lineTo(50, 240);
      c.fill();
      text(c, 'heavy tip in front', 300, 170, 19, INK, 700);
      text(c, 'feathers at the back', 40, 275, 19, INK, 700);
      rocket(c, 150, 640, 330, {});
      c.fillStyle = '#1f7ae0';
      c.beginPath();
      c.arc(150, 440, 14, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#e0a100';
      c.beginPath();
      c.arc(150, 560, 14, 0, Math.PI * 2);
      c.fill();
      text(c, 'WEIGHT centre', 220, 446, 21, '#1f7ae0', 700);
      text(c, 'AIR-PUSH centre', 220, 566, 21, '#b98300', 700);
      text(c, 'Blue above yellow = stable. Heavy things up, fins low!', 220, 610, 19, INK, 500, 'left', 270);
    },
  },
  {
    title: 'Getting to orbit',
    draw: (c) => {
      c.fillStyle = '#4f9dde';
      c.beginPath();
      c.arc(256, 980, 520, Math.PI, 0);
      c.fill();
      c.fillStyle = '#58b368';
      c.beginPath();
      c.ellipse(200, 500, 90, 26, -0.1, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#e4572e';
      c.lineWidth = 6;
      c.setLineDash([14, 10]);
      c.beginPath();
      c.moveTo(90, 490);
      c.bezierCurveTo(90, 300, 180, 250, 470, 290);
      c.stroke();
      c.setLineDash([]);
      rocket(c, 90, 470, 70, { flame: 0.5 });
      arrow(c, 60, 430, 60, 330, '#1f7ae0', 5);
      text(c, '1. UP', 22, 320, 22, '#1f7ae0', 700);
      text(c, 'out of the', 22, 346, 17);
      text(c, 'thick air', 22, 366, 17);
      arrow(c, 250, 240, 400, 250, '#2e9e4f', 5);
      text(c, '2. SIDEWAYS, fast!', 230, 222, 22, '#2e9e4f', 700);
      text(c, 'Space is only 100 km up. To STAY there you must fly sideways at 28,000 km/h: so fast that you keep falling around the Earth and never hit it.', 30, 600, 20, '#ffffff', 600, 'left', 452);
    },
  },
  {
    title: 'What the crew needs',
    draw: (c) => {
      const item = (y: number, col: string, name: string, amount: string, note: string, icon: () => void) => {
        c.fillStyle = col;
        c.beginPath();
        c.arc(90, y, 46, 0, Math.PI * 2);
        c.fill();
        icon();
        text(c, name, 160, y - 12, 26, INK, 700);
        text(c, amount, 160, y + 20, 22, col, 700);
        text(c, note, 160, y + 46, 16);
      };
      item(190, '#ffb74d', 'FOOD', '2.4 kg a day', 'in packets (NASA planning value)', () => { c.fillStyle = '#fff'; c.fillRect(70, 172, 40, 36); });
      item(320, '#4fc3f7', 'WATER', '2.5 kg a day', 'to drink and to wet the food', () => { c.fillStyle = '#fff'; c.beginPath(); c.moveTo(90, 292); c.quadraticCurveTo(120, 340, 90, 346); c.quadraticCurveTo(60, 340, 90, 292); c.fill(); });
      item(450, '#81c784', 'OXYGEN', '0.9 kg a day', 'air to breathe', () => { text(c, 'O₂', 90, 462, 34, '#fff', 700, 'center'); });
      text(c, 'Crew x days = crew-days.', 30, 560, 23, '#1f3a5f', 700);
      text(c, '2 astronauts for 3 days need 6 crew-days of supplies. Supplies are heavy, so longer trips need bigger rockets!', 30, 594, 20, INK, 500, 'left', 452);
    },
  },
  {
    title: 'Power and radio',
    draw: (c) => {
      c.fillStyle = '#ffd23f';
      c.beginPath();
      c.arc(80, 190, 44, 0, Math.PI * 2);
      c.fill();
      for (let i = 0; i < 3; i++) arrow(c, 135, 180 + i * 22, 215, 210 + i * 22, '#e0a100', 4);
      c.fillStyle = '#1f3a8a';
      c.fillRect(225, 190, 110, 76);
      c.strokeStyle = '#9db4ff';
      c.lineWidth = 2;
      for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(225 + i * 27.5, 190); c.lineTo(225 + i * 27.5, 266); c.stroke(); }
      arrow(c, 345, 228, 400, 228, '#2e9e4f', 5);
      c.fillStyle = '#333a44';
      c.fillRect(410, 200, 70, 56);
      c.fillStyle = '#ffd23f';
      c.fillRect(418, 208, 54, 12);
      text(c, 'SUN', 54, 264, 18, INK, 700);
      text(c, 'SOLAR PANEL', 222, 292, 18, INK, 700);
      text(c, 'BATTERY', 408, 282, 18, INK, 700);
      text(c, 'Panels make power in sunlight. Batteries keep it for the dark side of each orbit.', 30, 330, 19, INK, 500, 'left', 452);
      // dish and waves
      c.strokeStyle = INK;
      c.lineWidth = 5;
      c.beginPath();
      c.arc(120, 520, 50, -0.9, 0.9);
      c.stroke();
      c.strokeStyle = '#1f7ae0';
      c.lineWidth = 4;
      for (let i = 1; i <= 4; i++) { c.beginPath(); c.arc(170, 520, i * 36, -0.5, 0.5); c.stroke(); }
      c.fillStyle = '#4f9dde';
      c.beginPath();
      c.arc(430, 520, 46, 0, Math.PI * 2);
      c.fill();
      text(c, 'Small antenna: near Earth.', 30, 630, 21, '#1f3a5f', 700);
      text(c, 'Big dish: for the Moon and beyond.', 30, 660, 21, '#1f3a5f', 700);
    },
  },
];

/** A guide sheet that can be picked up. */
export interface Paper {
  obj: THREE.Mesh;
  title: string;
  home: THREE.Vector3;
  homeQ: THREE.Quaternion;
}

export class Boards {
  readonly checklist: Panel;
  readonly missions: Panel;
  readonly papers: Paper[] = [];
  private stats: RocketStats | null = null;

  constructor(scene: THREE.Scene, a: { checklist: Anchor; missions: Anchor; guide: Anchor }, private onMission: () => void) {
    // ---- checklist: big sheet pinned to the cork board
    this.checklist = new Panel(1.3, 1.5, 780, 900, true);
    const cm = this.checklist.mesh;
    cm.position.set(a.checklist.x, a.checklist.y, a.checklist.z);
    cm.rotation.y = a.checklist.ry;
    cm.translateZ(0.026);
    scene.add(cm);

    // ---- mission cards lying on the stand
    this.missions = new Panel(0.96, 0.46, 960, 460, true);
    const mm = this.missions.mesh;
    mm.position.set(a.missions.x, a.missions.y + 0.018, a.missions.z);
    mm.rotation.set(-Math.PI / 2, a.missions.ry, 0, 'YXZ');
    scene.add(mm);

    // ---- guides: one atlas, eight curled sheets fanned out on the reading desk
    const atlas = document.createElement('canvas');
    atlas.width = GW * 4;
    atlas.height = GH * 2;
    const c = atlas.getContext('2d')!;
    GUIDES.forEach((g, i) => {
      c.save();
      c.translate((i % 4) * GW, Math.floor(i / 4) * GH);
      c.beginPath();
      c.rect(0, 0, GW, GH);
      c.clip();
      paper(c, 0, 0, GW, GH, 77 + i);
      text(c, `GUIDE ${i + 1}`, 28, 44, 20, '#b0492c', 700);
      text(c, g.title, 28, 84, 34, '#1f3a5f', 700);
      scribble(c, [[26, 96], [GW - 40, 98]], '#b0492c', 3, i);
      g.draw(c);
      c.restore();
    });
    const tex = new THREE.CanvasTexture(atlas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: 0xc4c4c4, roughness: 0.95, side: THREE.DoubleSide });
    GUIDES.forEach((g, i) => {
      const geo = new THREE.PlaneGeometry(0.24, 0.34, 10, 1);
      const pos = geo.getAttribute('position');
      const uv = geo.getAttribute('uv');
      for (let k = 0; k < pos.count; k++) {
        const x = pos.getX(k);
        pos.setZ(k, x * x * 0.55 + (i % 2 ? 0.004 : 0)); // slight curl
        uv.setXY(k, ((i % 4) + uv.getX(k)) / 4, 1 - (Math.floor(i / 4) + 1 - uv.getY(k)) / 2);
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      const col = i % 4;
      const rowI = Math.floor(i / 4);
      const lx = (col - 1.5) * 0.34;
      const lz = (rowI - 0.5) * 0.36;
      const cs = Math.cos(a.guide.ry), sn = Math.sin(a.guide.ry);
      m.position.set(a.guide.x + lx * cs + lz * sn, a.guide.y + 0.012, a.guide.z - lx * sn + lz * cs);
      m.rotation.set(-Math.PI / 2, a.guide.ry + (i % 3 - 1) * 0.06, 0, 'YXZ');
      scene.add(m);
      this.papers.push({ obj: m, title: g.title, home: m.position.clone(), homeQ: m.quaternion.clone() });
    });
    this.drawMissions();
  }

  refresh(stats: RocketStats): void {
    this.stats = stats;
    const s = store.state;
    const rows = checklist(s, stats);
    const m = missionOf(s);
    this.checklist.redraw((c) => {
      paper(c, 0, 0, 780, 900, 5);
      for (const [x, y] of [[40, 34], [740, 34]]) {
        c.fillStyle = '#c0392b';
        c.beginPath();
        c.arc(x, y, 12, 0, Math.PI * 2);
        c.fill();
      }
      text(c, 'MISSION CHECKLIST', 390, 84, 46, '#1f3a5f', 700, 'center');
      text(c, `${m.name}: ${m.crew} crew, ${m.days} day${m.days > 1 ? 's' : ''}`, 390, 126, 26, '#b0492c', 600, 'center');
      scribble(c, [[70, 142], [710, 146]], '#1f3a5f', 4, 3);
      rows.forEach((r, i) => {
        const y = 200 + i * 98;
        c.strokeStyle = INK;
        c.lineWidth = 3;
        c.strokeRect(46, y - 34, 52, 52);
        mark(c, r.light, 72, y - 8, 22, i * 7 + (r.light === 'green' ? 1 : 2));
        text(c, r.title, 120, y, 32, COLORS[r.light], 700);
        text(c, r.advice, 120, y + 30, 21, INK, 500, 'left', 620);
      });
    });
  }

  private drawMissions(): void {
    const cur = missionOf(store.state).id;
    this.missions.redraw((c, p) => {
      c.fillStyle = '#c9a26b';
      c.fillRect(0, 0, 960, 460);
      MISSIONS.forEach((m, i) => {
        const x = 16 + i * 316;
        paper(c, x, 16, 296, 428, 20 + i, m.stretch ? '#f3ecf7' : '#f7f2e4');
        text(c, m.stretch ? 'STRETCH MISSION' : `MISSION ${i + 1}`, x + 18, 52, 18, '#b0492c', 700);
        text(c, m.name, x + 18, 96, 30, '#1f3a5f', 700, 'left', 262);
        const y = text(c, m.text, x + 18, 176, 20, INK, 500, 'left', 262);
        text(c, `Crew ${m.crew}   Days ${m.days}`, x + 18, Math.max(y + 16, 300), 21, INK, 700);
        text(c, `Range ${(m.dv / 1000).toFixed(1)} km/s`, x + 18, Math.max(y + 16, 300) + 30, 21, INK, 700);
        text(c, m.far ? 'Needs the Big Dish' : 'Needs a radio', x + 18, Math.max(y + 16, 300) + 60, 19, '#1f7ae0', 600);
        if (m.id === cur) {
          const pts: Array<[number, number]> = [];
          for (let k = 0; k <= 24; k++) pts.push([x + 148 + Math.cos((k / 24) * 6.5) * 142, 230 + Math.sin((k / 24) * 6.5) * 206]);
          scribble(c, pts, '#d43d2f', 6, 9 + i);
          text(c, 'CHOSEN', x + 200, 428, 20, '#d43d2f', 700);
        }
        p.regions.push({ id: m.id, x, y: 16, w: 296, h: 428 });
      });
    });
  }

  /** A mission card was pressed. */
  choose(id: string): void {
    store.state.mission = id;
    this.drawMissions();
    if (this.stats) this.refresh(this.stats);
    this.onMission();
  }

  missionLabel(id: string | null): string {
    const m = MISSIONS.find((q) => q.id === id);
    return m ? `Mission card: ${m.name} - press to choose` : 'Mission cards';
  }
}
