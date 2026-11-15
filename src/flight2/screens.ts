/**
 * Cockpit canvases (all redrawn at 10 fps or on change):
 * main flight screen 1024x512, glass display on the window, Flight Director strip, objectives panel.
 */
import * as THREE from 'three';
import { Q_GREEN, qNeedle } from './guidance';

export const FONT = '"Arial Narrow", "Roboto Condensed", Arial, sans-serif';

export interface MapMarker {
  /** Inertial position (m, Earth-centred flight plane). */
  x: number;
  y: number;
  label: string;
  color: string;
}

export interface ScreenModel {
  state: string;
  met: number;
  /** Countdown seconds left (null once flying) and HOLD flag. */
  count: number | null;
  hold: boolean;
  alt: number;
  speed: number;
  g: number;
  /** Structural stress 0..1+ (dynamic pressure against the limit). */
  stress: number;
  throttle: number;
  /** Fuel left per stage 0..1 (first = bottom stage). */
  fuel: number[];
  apoAlt: number;
  periAlt: number;
  warp: number;
  supplies: number;
  battery: number;
  /** Predicted path, x y pairs (m). */
  path: number[];
  shipX: number;
  shipY: number;
  earthR: number;
  moon: { x: number; y: number; r: number } | null;
  markers: MapMarker[];
  /** Which gauge the Flight Director points at. */
  focus: string;
  /** One line over the map (TLI WINDOW in ..., CLOSEST TO MOON ...). */
  note?: string;
}

function canvasTex(w: number, h: number): { cv: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture } {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return { cv, g: cv.getContext('2d')!, tex };
}

const km = (m: number): string => (Math.abs(m) >= 1e7 ? `${Math.round(m / 1e6) / 1}k km`.replace('k km', ' Mm') : `${(m / 1000).toFixed(m < 1e5 ? 1 : 0)} km`);
const clock = (s: number): string => {
  const a = Math.abs(Math.floor(s));
  const h = Math.floor(a / 3600);
  return `${h ? `${h}:` : ''}${String(Math.floor((a % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(a % 60).padStart(2, '0')}`;
};

/** Main flight screen. */
export class FlightScreen {
  readonly tex: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;

  constructor() {
    const c = canvasTex(1024, 512);
    this.tex = c.tex;
    this.g = c.g;
  }

  private box(x: number, y: number, w: number, h: number, title: string, focus: boolean): void {
    const g = this.g;
    g.strokeStyle = focus ? '#ffd24a' : '#27506a';
    g.lineWidth = focus ? 4 : 2;
    g.strokeRect(x, y, w, h);
    g.fillStyle = focus ? '#ffd24a' : '#6fb6d6';
    g.font = `bold 18px ${FONT}`;
    g.textAlign = 'left';
    g.fillText(title, x + 8, y + 20);
  }

  draw(m: ScreenModel): void {
    const g = this.g;
    g.fillStyle = '#04121c';
    g.fillRect(0, 0, 1024, 512);
    // ---- header: state + clock
    g.fillStyle = '#0b2536';
    g.fillRect(0, 0, 1024, 44);
    g.font = `bold 26px ${FONT}`;
    g.textAlign = 'left';
    g.fillStyle = m.hold ? '#ff5a3c' : '#bfeaff';
    g.fillText(m.hold ? 'HOLD' : m.state, 14, 31);
    g.textAlign = 'right';
    g.fillStyle = '#bfeaff';
    g.fillText(m.count !== null ? `T-${clock(Math.ceil(m.count))}` : `T+${clock(m.met)}`, 1010, 31);
    if (m.warp > 1) {
      g.textAlign = 'center';
      g.fillStyle = '#ffd24a';
      g.fillText(`WARP x${m.warp}`, 512, 31);
    }
    // ---- left column: numbers
    const rows: Array<[string, string, string]> = [
      ['ALTITUDE', km(m.alt), ''],
      ['SPEED', `${Math.round(m.speed)} m/s`, ''],
      ['G', m.g.toFixed(1), m.g > 4 ? '#ff5a3c' : ''],
      ['APOAPSIS', km(m.apoAlt), ''],
      ['PERIAPSIS', m.periAlt < -1e6 ? '---' : km(m.periAlt), m.periAlt > 150_000 ? '#5dff9b' : ''],
    ];
    this.box(10, 54, 250, 262, 'FLIGHT', false);
    rows.forEach(([k, v, col], i) => {
      const y = 104 + i * 46;
      g.font = `16px ${FONT}`;
      g.textAlign = 'left';
      g.fillStyle = '#6fb6d6';
      g.fillText(k, 22, y - 22);
      g.font = `bold 30px ${FONT}`;
      g.fillStyle = col || '#e8f8ff';
      g.fillText(v, 22, y + 6);
    });
    // ---- Q needle: half dial with green / red zones
    this.box(10, 326, 250, 176, 'AIR PRESSURE (Q)', m.focus === 'q');
    const cx = 135;
    const cy = 478;
    const R = 96;
    const ang = (k: number): number => Math.PI + k * Math.PI;
    g.lineWidth = 16;
    g.strokeStyle = '#1f9d55';
    g.beginPath();
    g.arc(cx, cy, R, ang(0), ang(Q_GREEN / 1.2));
    g.stroke();
    g.strokeStyle = '#d43a2a';
    g.beginPath();
    g.arc(cx, cy, R, ang(Q_GREEN / 1.2), ang(1));
    g.stroke();
    const n = qNeedle(m.stress);
    g.strokeStyle = n.red ? '#ff8a6a' : '#ffffff';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(ang(n.k)) * (R - 14), cy + Math.sin(ang(n.k)) * (R - 14));
    g.stroke();
    g.fillStyle = n.red ? '#ff8a6a' : '#5dff9b';
    g.font = `bold 20px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(n.red ? 'THROTTLE BACK' : 'OK', cx, cy - 30);
    // ---- fuel bars per stage + throttle
    this.box(270, 54, 170, 448, 'FUEL / STAGE', m.focus === 'fuel' || m.focus === 'stage');
    const nb = Math.max(1, m.fuel.length);
    const bw = Math.min(40, 130 / nb);
    m.fuel.forEach((f, i) => {
      const x = 288 + i * (bw + 8);
      g.strokeStyle = '#3d7fa0';
      g.lineWidth = 2;
      g.strokeRect(x, 90, bw, 330);
      const h = 326 * Math.max(0, Math.min(1, f));
      g.fillStyle = f < 0.02 ? '#d43a2a' : f < 0.15 ? '#ffb23c' : '#35c0ff';
      g.fillRect(x + 2, 92 + (326 - h), bw - 4, h);
      g.fillStyle = '#bfeaff';
      g.font = `bold 18px ${FONT}`;
      g.textAlign = 'center';
      g.fillText(`S${i + 1}`, x + bw / 2, 442);
    });
    g.textAlign = 'left';
    g.fillStyle = '#6fb6d6';
    g.font = `16px ${FONT}`;
    g.fillText(`THROTTLE ${Math.round(m.throttle * 100)} %`, 284, 474);
    g.fillStyle = '#35c0ff';
    g.fillRect(284, 482, 140 * m.throttle, 10);
    // ---- orbit map
    this.box(450, 54, 564, 448, 'ORBIT MAP', m.focus === 'map');
    this.map(m, 450, 78, 564, 380);
    if (m.note) {
      g.font = `bold 20px ${FONT}`;
      g.textAlign = 'right';
      g.fillStyle = '#ffd24a';
      g.fillText(m.note, 1004, 74);
    }
    // supplies / battery
    const bar = (x: number, label: string, v: number): void => {
      g.fillStyle = '#6fb6d6';
      g.font = `16px ${FONT}`;
      g.textAlign = 'left';
      g.fillText(label, x, 480);
      g.strokeStyle = '#3d7fa0';
      g.strokeRect(x + 86, 466, 150, 16);
      g.fillStyle = v < 0.2 ? '#d43a2a' : '#5dff9b';
      g.fillRect(x + 88, 468, 146 * Math.max(0, Math.min(1, v)), 12);
    };
    bar(466, 'SUPPLIES', m.supplies);
    bar(740, 'BATTERY', m.battery);
    this.tex.needsUpdate = true;
  }

  private map(m: ScreenModel, x0: number, y0: number, w: number, h: number): void {
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x0 + 2, y0, w - 4, h);
    g.clip();
    // frame everything that matters: Earth, ship, path, markers, Moon when the path goes that far
    let ext = m.earthR * 1.35;
    const grow = (x: number, y: number): void => {
      ext = Math.max(ext, Math.hypot(x, y) * 1.12);
    };
    grow(m.shipX, m.shipY);
    for (let i = 0; i < m.path.length; i += 2) grow(m.path[i], m.path[i + 1]);
    for (const k of m.markers) grow(k.x, k.y);
    if (m.moon && ext > m.earthR * 12) grow(m.moon.x, m.moon.y);
    const s = Math.min(w, h) / 2 / ext;
    const cx = x0 + w / 2;
    const cy = y0 + h / 2;
    const px = (x: number): number => cx + x * s;
    const py = (y: number): number => cy - y * s;
    // Earth
    g.fillStyle = '#1b5fa8';
    g.beginPath();
    g.arc(cx, cy, Math.max(3, m.earthR * s), 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#7fd0ff';
    g.lineWidth = 1.5;
    g.stroke();
    // 150 km orbit line
    g.setLineDash([4, 6]);
    g.strokeStyle = '#2f6f52';
    g.beginPath();
    g.arc(cx, cy, (m.earthR + 150_000) * s, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    if (m.moon) {
      g.fillStyle = '#c9c9c9';
      g.beginPath();
      g.arc(px(m.moon.x), py(m.moon.y), Math.max(4, m.moon.r * s), 0, Math.PI * 2);
      g.fill();
    }
    // predicted path
    if (m.path.length >= 4) {
      g.strokeStyle = '#ffd24a';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(px(m.path[0]), py(m.path[1]));
      for (let i = 2; i < m.path.length; i += 2) g.lineTo(px(m.path[i]), py(m.path[i + 1]));
      g.stroke();
    }
    // markers
    g.font = `bold 18px ${FONT}`;
    for (const k of m.markers) {
      const X = px(k.x);
      const Y = py(k.y);
      g.strokeStyle = g.fillStyle = k.color;
      g.lineWidth = 3;
      g.beginPath();
      g.arc(X, Y, 9, 0, Math.PI * 2);
      g.stroke();
      g.textAlign = X > cx ? 'right' : 'left';
      g.fillText(k.label, X + (X > cx ? -14 : 14), Y - 12);
    }
    // ship
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(px(m.shipX), py(m.shipY), 5, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
}

export interface HudModel {
  /** Degrees each direction sits above the nose in the window (flight plane). null = hidden. */
  flightPath: number | null;
  target: number | null;
  prograde: number | null;
  retrograde: number | null;
  onTrack: boolean;
  /** Target zone half-width (deg). */
  zone: number;
}

/** Glass display drawn on the window (in-world, not head-locked). */
export class GlassDisplay {
  readonly tex: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  static readonly W = 512;
  static readonly H = 256;

  constructor(private eyeDist: number, private halfH: number) {
    const c = canvasTex(GlassDisplay.W, GlassDisplay.H);
    this.tex = c.tex;
    this.g = c.g;
  }

  /** Canvas y for a direction `deg` above the nose; clamped to the glass edge. */
  private yOf(deg: number): { y: number; edge: boolean } {
    const lim = Math.atan2(this.halfH, this.eyeDist);
    const a = (deg * Math.PI) / 180;
    const k = Math.abs(a) >= lim ? Math.sign(a) : (Math.tan(a) * this.eyeDist) / this.halfH;
    return { y: GlassDisplay.H / 2 - k * (GlassDisplay.H / 2 - 18), edge: Math.abs(a) >= lim };
  }

  draw(m: HudModel): void {
    const g = this.g;
    const W = GlassDisplay.W;
    const H = GlassDisplay.H;
    g.clearRect(0, 0, W, H);
    const cx = W / 2;
    g.lineWidth = 3;
    // nose reference
    g.strokeStyle = 'rgba(140,255,190,0.7)';
    g.beginPath();
    g.moveTo(cx - 34, H / 2);
    g.lineTo(cx - 12, H / 2);
    g.moveTo(cx + 12, H / 2);
    g.lineTo(cx + 34, H / 2);
    g.stroke();
    if (m.target !== null) {
      const t = this.yOf(m.target);
      g.strokeStyle = m.onTrack ? '#ffd24a' : '#ff8a4a';
      g.beginPath();
      g.moveTo(cx, t.y - 16);
      g.lineTo(cx + 16, t.y);
      g.lineTo(cx, t.y + 16);
      g.lineTo(cx - 16, t.y);
      g.closePath();
      g.stroke();
      if (t.edge) {
        g.fillStyle = g.strokeStyle;
        g.font = `bold 18px ${FONT}`;
        g.textAlign = 'center';
        g.fillText(m.target > 0 ? 'PULL' : 'PUSH', cx + 52, t.y + 6);
      }
    }
    if (m.flightPath !== null) {
      const f = this.yOf(m.flightPath);
      g.strokeStyle = '#8cffbe';
      g.beginPath();
      g.arc(cx, f.y, 11, 0, Math.PI * 2);
      g.moveTo(cx - 24, f.y);
      g.lineTo(cx - 11, f.y);
      g.moveTo(cx + 11, f.y);
      g.lineTo(cx + 24, f.y);
      g.moveTo(cx, f.y - 11);
      g.lineTo(cx, f.y - 20);
      g.stroke();
    }
    const mark = (deg: number | null, label: string, cross: boolean): void => {
      if (deg === null) return;
      const p = this.yOf(deg);
      const x = cx - 90;
      g.strokeStyle = g.fillStyle = '#7fd0ff';
      g.beginPath();
      g.arc(x, p.y, 9, 0, Math.PI * 2);
      if (cross) {
        g.moveTo(x - 6, p.y - 6);
        g.lineTo(x + 6, p.y + 6);
        g.moveTo(x + 6, p.y - 6);
        g.lineTo(x - 6, p.y + 6);
      } else g.rect(x - 1.5, p.y - 1.5, 3, 3);
      g.stroke();
      g.font = `bold 15px ${FONT}`;
      g.textAlign = 'right';
      g.fillText(label, x - 14, p.y + 5);
    };
    mark(m.prograde, 'PROGRADE', false);
    mark(m.retrograde, 'RETRO', true);
    this.tex.needsUpdate = true;
  }
}

/** Flight Director subtitle strip: one line. */
export class StripScreen {
  readonly tex: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  private shown = '';
  constructor() {
    const c = canvasTex(1024, 96);
    this.tex = c.tex;
    this.g = c.g;
    this.set('', 'info');
  }
  set(text: string, tone: 'info' | 'good' | 'warn' | 'bad'): void {
    if (text === this.shown) return;
    this.shown = text;
    const g = this.g;
    g.fillStyle = '#06141d';
    g.fillRect(0, 0, 1024, 96);
    g.fillStyle = { info: '#35c0ff', good: '#5dff9b', warn: '#ffb23c', bad: '#ff5a3c' }[tone];
    g.fillRect(0, 0, 10, 96);
    g.fillStyle = '#e8f8ff';
    let size = 34;
    g.font = `bold ${size}px ${FONT}`;
    while (g.measureText(text).width > 990 && size > 18) g.font = `bold ${(size -= 2)}px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, 24, 50);
    this.tex.needsUpdate = true;
  }
}

export interface Objective {
  text: string;
  done: boolean;
  active: boolean;
}

/** Small mission objectives panel (ticks live from the state machine). */
export class ObjectivesScreen {
  readonly tex: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  private key = '';
  constructor() {
    const c = canvasTex(512, 360);
    this.tex = c.tex;
    this.g = c.g;
  }
  set(title: string, list: Objective[]): void {
    const key = title + list.map((o) => `${o.text}${o.done ? 1 : 0}${o.active ? 1 : 0}`).join('|');
    if (key === this.key) return;
    this.key = key;
    const g = this.g;
    g.fillStyle = '#04121c';
    g.fillRect(0, 0, 512, 360);
    g.fillStyle = '#0b2536';
    g.fillRect(0, 0, 512, 52);
    g.fillStyle = '#bfeaff';
    g.font = `bold 30px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(title, 16, 28);
    const lh = Math.min(48, 296 / Math.max(1, list.length));
    list.forEach((o, i) => {
      const y = 78 + i * lh;
      g.strokeStyle = o.done ? '#5dff9b' : o.active ? '#ffd24a' : '#3d7fa0';
      g.lineWidth = 3;
      g.strokeRect(16, y - 13, 26, 26);
      if (o.done) {
        g.beginPath();
        g.moveTo(21, y);
        g.lineTo(28, y + 8);
        g.lineTo(38, y - 8);
        g.stroke();
      }
      g.fillStyle = o.done ? '#5dff9b' : o.active ? '#ffd24a' : '#9fc4d6';
      g.font = `${o.active ? 'bold ' : ''}${Math.min(28, lh * 0.62)}px ${FONT}`;
      g.fillText(o.text, 56, y + 1);
    });
    this.tex.needsUpdate = true;
  }
}
