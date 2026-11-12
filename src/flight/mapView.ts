/**
 * Map view (M): a flat, top-down picture of the flight plane. Earth, the edge
 * of the atmosphere, the path the rocket will follow if nothing changes, its
 * highest (apoapsis) and lowest (periapsis) point, and the dropped stages.
 * East runs to the right / clockwise, like in the 3D view.
 */
import { CONFIG } from '../config';
import { orbitElements, predictPath } from '../sim/flight/orbit';
import type { FlightSim } from '../sim/flight/flightSim';
import { el } from '../ui/format';
import { fmtClock } from './flightHud';

const E = CONFIG.flight.earth;
const TAU = Math.PI * 2;

const km = (m: number) => (m >= 99_950 ? `${Math.round(m / 1000).toLocaleString('en-US')} km` : `${(m / 1000).toFixed(1)} km`);
const dur = (s: number) => {
  if (!isFinite(s)) return '-';
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s`;
  return `${(s / 3600).toFixed(1)} h`;
};

export class MapView {
  readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private info: HTMLElement;
  private dpr = Math.min(1.5, window.devicePixelRatio || 1);
  /** Half the screen height in metres (smoothed) and the player's zoom factor. */
  private span = 600_000;
  private zoom = 1;
  private cx = 0;
  private cy = E.radius;
  private first = true;
  private infoTimer = 0;
  private stars: Array<[number, number, number]> = [];
  visible = false;

  constructor(parent: HTMLElement, private earth: HTMLCanvasElement) {
    this.root = el('div', 'fmap hidden');
    this.canvas = el('canvas');
    this.info = el('div', 'map-info panel');
    this.root.append(this.canvas, this.info, el('div', 'map-legend panel',
      '<i class="dot white"></i>rocket &nbsp; <i class="dot yellow"></i>apoapsis (highest) &nbsp; <i class="dot blue"></i>periapsis (lowest) &nbsp; <i class="dot grey"></i>dropped stages &nbsp; <kbd>M</kbd> close &nbsp; <kbd>Wheel</kbd> zoom &nbsp; <kbd>[</kbd> <kbd>]</kbd> time warp'));
    this.ctx = this.canvas.getContext('2d')!;
    parent.append(this.root);
    for (let i = 0; i < 140; i++) this.stars.push([Math.random(), Math.random(), 0.3 + Math.random() * 0.7]);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  private resize(): void {
    this.canvas.width = Math.round(window.innerWidth * this.dpr);
    this.canvas.height = Math.round(window.innerHeight * this.dpr);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.classList.toggle('hidden', !v);
    if (v) this.first = true;
  }

  reset(): void {
    this.zoom = 1;
    this.first = true;
  }

  wheel(steps: number): void {
    this.zoom = Math.min(8, Math.max(0.12, this.zoom * Math.pow(1.2, steps)));
  }

  draw(sim: FlightSim, dt: number, warp: number): void {
    if (!this.visible) return;
    const c = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const s = this.dpr;
    const o = sim.orbit;
    const { path, impact } = predictPath(o, E.mu, E.radius, 240);

    // ---- what to show: the whole planet once the path goes far, otherwise the local arc
    const far = o.bound ? o.ra : E.radius * 3;
    let reach = 0;
    if (path.length >= 2) {
      const ex = path[path.length - 2];
      const ey = path[path.length - 1];
      reach = Math.abs(Math.atan2(sim.x * ey - sim.y * ex, sim.x * ex + sim.y * ey));
    }
    const global = !impact || reach > 0.5 || sim.altCom > 1_500_000;
    const local = Math.max(sim.altCom, o.bound ? Math.min(o.apoAlt, 2e6) : sim.altCom) * 1.5 + reach * E.radius * 0.6 + 160_000;
    const want = (global ? Math.min(Math.max(far, E.radius * 1.12) * 1.18, E.radius * 12) : Math.max(260_000, local)) * this.zoom;
    const k0 = this.first ? 1 : 1 - Math.exp(-3 * dt);
    this.span *= Math.pow(want / this.span, k0);
    // centre: between the rocket and the ground when close, Earth's centre when far
    const w = Math.min(1, Math.max(0, (this.span - E.radius * 0.5) / (E.radius * 0.8)));
    const rr = E.radius + this.span * 0.45;
    const tx0 = (sim.x / sim.r) * rr * (1 - w);
    const ty0 = (sim.y / sim.r) * rr * (1 - w);
    this.cx += (tx0 - this.cx) * k0;
    this.cy += (ty0 - this.cy) * k0;
    this.first = false;

    const k = H / 2 / this.span;
    const X = (x: number) => W / 2 - (x - this.cx) * k;
    const Y = (y: number) => H / 2 - (y - this.cy) * k;

    // ---- background
    c.fillStyle = '#030811';
    c.fillRect(0, 0, W, H);
    c.fillStyle = '#cfe6ff';
    for (const [sx, sy, sb] of this.stars) {
      c.globalAlpha = sb * 0.6;
      c.fillRect(sx * W, sy * H, 1.3 * s, 1.3 * s);
    }
    c.globalAlpha = 1;

    // ---- Earth: air glow, picture, crisp limb
    const ex = X(0);
    const ey = Y(0);
    const er = E.radius * k;
    const ar = (E.radius + E.atmosphereTop) * k;
    if (er < 30000) {
      const g = c.createRadialGradient(ex, ey, er, ex, ey, ar);
      g.addColorStop(0, 'rgba(110, 190, 255, 0.55)');
      g.addColorStop(0.35, 'rgba(90, 170, 255, 0.2)');
      g.addColorStop(1, 'rgba(90, 170, 255, 0.02)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(ex, ey, ar, 0, TAU);
      c.fill();
      c.save();
      c.translate(ex, ey);
      c.scale(-1, 1);
      c.rotate(-sim.padTheta());
      c.beginPath();
      c.arc(0, 0, er, 0, TAU);
      c.clip();
      c.imageSmoothingQuality = 'high';
      c.drawImage(this.earth, -er, -er, er * 2, er * 2);
      c.restore();
      c.strokeStyle = 'rgba(160, 215, 255, 0.9)';
      c.lineWidth = 1.5 * s;
      c.beginPath();
      c.arc(ex, ey, er, 0, TAU);
      c.stroke();
      c.strokeStyle = 'rgba(120, 200, 255, 0.55)';
      c.setLineDash([6 * s, 6 * s]);
      c.lineWidth = 1 * s;
      c.beginPath();
      c.arc(ex, ey, ar, 0, TAU);
      c.stroke();
      c.setLineDash([]);
    }
    c.font = `${11 * s}px "Segoe UI", sans-serif`;
    c.textBaseline = 'middle';
    // label the edge of the air next to the rocket
    {
      const a = sim.theta + (260_000 / E.radius) * Math.min(1, this.span / 400_000);
      const lr = E.radius + E.atmosphereTop;
      c.fillStyle = 'rgba(140, 205, 255, 0.85)';
      c.textAlign = 'left';
      c.fillText('edge of the atmosphere - 140 km', X(lr * Math.cos(a)) + 6 * s, Y(lr * Math.sin(a)) - 8 * s);
    }

    // ---- launch pad
    {
      const a = sim.padTheta();
      const px = X(E.radius * Math.cos(a));
      const py = Y(E.radius * Math.sin(a));
      c.fillStyle = '#ffd166';
      c.fillRect(px - 2.5 * s, py - 2.5 * s, 5 * s, 5 * s);
      c.textAlign = 'center';
      c.fillStyle = 'rgba(255, 209, 102, 0.9)';
      c.fillText('PAD', px, py + 13 * s);
    }

    // ---- dropped stages: faded paths
    for (const d of sim.debris) {
      const od = orbitElements(d.x, d.y, d.vx, d.vy, E.mu, E.radius);
      const pd = predictPath(od, E.mu, E.radius, 48).path;
      c.strokeStyle = 'rgba(170, 180, 190, 0.3)';
      c.lineWidth = 1 * s;
      c.beginPath();
      for (let i = 0; i < pd.length; i += 2) {
        if (i === 0) c.moveTo(X(pd[i]), Y(pd[i + 1]));
        else c.lineTo(X(pd[i]), Y(pd[i + 1]));
      }
      c.stroke();
      c.fillStyle = 'rgba(190, 198, 206, 0.8)';
      c.beginPath();
      c.arc(X(d.x), Y(d.y), 2.6 * s, 0, TAU);
      c.fill();
    }

    // ---- predicted path
    const col = sim.inOrbit ? '#6ee7a0' : impact ? '#ffd166' : '#4fc3f7';
    if (path.length >= 4) {
      c.strokeStyle = col;
      c.lineWidth = 2.2 * s;
      c.shadowColor = col;
      c.shadowBlur = 8 * s;
      c.setLineDash(sim.inOrbit ? [] : [9 * s, 6 * s]);
      c.beginPath();
      c.moveTo(X(path[0]), Y(path[1]));
      for (let i = 2; i < path.length; i += 2) c.lineTo(X(path[i]), Y(path[i + 1]));
      c.stroke();
      c.setLineDash([]);
      c.shadowBlur = 0;
      if (impact) {
        const ix = X(path[path.length - 2]);
        const iy = Y(path[path.length - 1]);
        c.strokeStyle = '#ff5a4f';
        c.lineWidth = 2 * s;
        c.beginPath();
        c.moveTo(ix - 6 * s, iy - 6 * s);
        c.lineTo(ix + 6 * s, iy + 6 * s);
        c.moveTo(ix + 6 * s, iy - 6 * s);
        c.lineTo(ix - 6 * s, iy + 6 * s);
        c.stroke();
        c.fillStyle = '#ff5a4f';
        c.textAlign = 'center';
        c.fillText('comes down here', ix, iy + 16 * s);
      }
    }

    // ---- highest / lowest point
    const marker = (x: number, y: number, color: string, label: string) => {
      const mx = X(x);
      const my = Y(y);
      c.fillStyle = color;
      c.beginPath();
      c.arc(mx, my, 4.5 * s, 0, TAU);
      c.fill();
      c.font = `600 ${12 * s}px "Segoe UI", sans-serif`;
      const out = Math.hypot(mx - ex, my - ey) || 1;
      c.textAlign = 'center';
      c.fillText(label, mx + ((mx - ex) / out) * 14 * s, my + ((my - ey) / out) * 16 * s);
    };
    const dir = o.h >= 0 ? 1 : -1;
    if (o.bound && sim.liftedOff && o.apoAlt > 1000) {
      const a = o.argPe + Math.PI * dir;
      marker(o.ra * Math.cos(a), o.ra * Math.sin(a), '#ffd166', `Apoapsis ${km(o.apoAlt)}`);
    }
    if (o.periAlt > 0) marker(o.rp * Math.cos(o.argPe), o.rp * Math.sin(o.argPe), '#4fc3f7', `Periapsis ${km(o.periAlt)}`);

    // ---- the rocket: a small arrow along its nose
    {
      const rx = X(sim.x);
      const ry = Y(sim.y);
      const ax = -Math.cos(sim.ang);
      const ay = -Math.sin(sim.ang);
      c.fillStyle = '#ffffff';
      c.strokeStyle = '#030811';
      c.lineWidth = 1 * s;
      c.beginPath();
      c.moveTo(rx + ax * 11 * s, ry + ay * 11 * s);
      c.lineTo(rx - ax * 6 * s - ay * 5 * s, ry - ay * 6 * s + ax * 5 * s);
      c.lineTo(rx - ax * 6 * s + ay * 5 * s, ry - ay * 6 * s - ax * 5 * s);
      c.closePath();
      c.fill();
      c.stroke();
      if (sim.thrust > 0) {
        c.strokeStyle = '#ffb347';
        c.lineWidth = 3 * s;
        c.beginPath();
        c.moveTo(rx - ax * 7 * s, ry - ay * 7 * s);
        c.lineTo(rx - ax * 16 * s, ry - ay * 16 * s);
        c.stroke();
      }
    }

    // ---- read-outs (a few times per second is plenty)
    this.infoTimer -= dt;
    if (this.infoTimer > 0) return;
    this.infoTimer = 0.2;
    const need = sim.circularSpeedHere();
    const state = sim.inOrbit
      ? '<b class="good">IN ORBIT - the path closes around the Earth</b>'
      : impact
        ? '<b class="warn">Sub-orbital - the path comes back down</b>'
        : '<b>Escape path</b>';
    const html = `<div class="map-title">MAP &nbsp;·&nbsp; ${fmtClock(sim.met)}${warp > 1 ? ` &nbsp;·&nbsp; ${warp}x` : ''}</div>${state}
      <div class="rows">
      <div><span>Altitude</span><b>${km(sim.alt)}</b></div>
      <div><span>Speed around the Earth</span><b>${Math.round(sim.orbitalSpeed).toLocaleString('en-US')} m/s</b></div>
      <div><span>Needed for a circle here</span><b>${Math.round(need).toLocaleString('en-US')} m/s</b></div>
      <div><span>Apoapsis</span><b>${o.bound ? km(Math.max(0, o.apoAlt)) : 'escape'}${o.bound && sim.vVert > 0 ? ` in ${dur(o.timeToApo)}` : ''}</b></div>
      <div><span>Periapsis</span><b class="${o.periAlt >= E.orbitPeriapsis ? 'good' : ''}">${o.periAlt > 0 ? km(o.periAlt) : 'below ground'}</b></div>
      <div><span>One lap</span><b>${sim.inOrbit ? dur(o.period) : '-'}</b></div>
      </div>
      <div class="map-tip">${sim.inOrbit ? 'Burn forwards at one end of the orbit to lift the other end.' : 'An orbit needs its lowest point (periapsis) above the air: 140 km.'}</div>`;
    if (this.info.innerHTML !== html) this.info.innerHTML = html;
  }
}
