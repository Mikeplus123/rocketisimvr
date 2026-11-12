/**
 * Flight HUD (DOM overlay in the hangar's blueprint style).
 *   left:   throttle, altitude, speed
 *   bottom: attitude indicator (side view: nose vs direction of travel vs horizon)
 *   right:  fuel per stage, stress, heat
 *   top:    mission clock, callouts, small orbit diagram
 */
import { CONFIG } from '../config';
import { predictPath } from '../sim/flight/orbit';
import type { FlightSim } from '../sim/flight/flightSim';
import { el } from '../ui/format';
import type { Callout, Card } from './callouts';

const E = CONFIG.flight.earth;
const TAU = Math.PI * 2;

function fmtAlt(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  if (m < 100_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000).toLocaleString('en-US')} km`;
}

function fmtSpeed(v: number): string {
  const a = Math.abs(v);
  if (a < 1000) return `${Math.round(v)} m/s`;
  return `${(v / 1000).toFixed(2)} km/s`;
}

export function fmtClock(t: number): string {
  const s = Math.floor(Math.abs(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `T${t < 0 ? '-' : '+'}${h ? `${h}:` : ''}${mm}:${ss}`;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export interface HudExtras {
  warp: number;
  warpRequest: number;
  camera: string;
  /** Advanced computer on board: show the guidance ribbon. */
  advanced: boolean;
  prograde: boolean;
  autopilot: boolean;
  /** Seconds shown on the clock (negative during the countdown). */
  clock: number;
}

export class FlightHud {
  readonly root: HTMLDivElement;
  private clock: HTMLElement;
  private warp: HTMLElement;
  private cam: HTMLElement;
  private count: HTMLElement;
  private callouts: HTMLElement;
  private card: HTMLElement;
  private cardTimer = 0;
  private cardQueue: Card[] = [];
  private thrFill: HTMLElement;
  private thrMark: HTMLElement;
  private thrText: HTMLElement;
  private v: Record<string, HTMLElement> = {};
  private fuelBox: HTMLElement;
  private fuelRows: Array<{ row: HTMLElement; fill: HTMLElement; pct: HTMLElement }> = [];
  private stressFill: HTMLElement;
  private stressText: HTMLElement;
  private heatFill: HTMLElement;
  private heatText: HTMLElement;
  private stressRow: HTMLElement;
  private heatRow: HTMLElement;
  private att: HTMLCanvasElement;
  private attCtx: CanvasRenderingContext2D;
  private attText: HTMLElement;
  private sasText: HTMLElement;
  private guide: HTMLElement;
  private orb: HTMLCanvasElement;
  private orbCtx: CanvasRenderingContext2D;
  private orbBox: HTMLElement;
  private orbText: HTMLElement;
  private flash: HTMLElement;
  private hint: HTMLElement;
  private caption: HTMLElement;
  private wasOrbit = false;
  private orbTimer = 0;
  private dpr = Math.min(2, window.devicePixelRatio || 1);

  constructor(parent: HTMLElement) {
    this.root = el('div', 'fhud off');
    this.root.innerHTML = `
      <div class="f-top">
        <div class="f-clock panel"><b data-k="clock">T-00:10</b><span data-k="warp">1x</span><span data-k="cam"></span></div>
        <div class="f-count" data-k="count"></div>
        <div class="f-callouts" data-k="callouts"></div>
      </div>
      <div class="f-card panel" data-k="card"></div>
      <div class="f-left panel">
        <div class="f-throttle">
          <div class="cap">THROTTLE</div>
          <div class="vbar"><div class="fill" data-k="thrFill"></div><div class="mark" data-k="thrMark"></div></div>
          <div class="val" data-k="thrText">100%</div>
        </div>
        <div class="f-nums">
          <div class="num big"><span>ALTITUDE</span><b data-v="alt">0 m</b></div>
          <div class="num big"><span data-v="speedLabel">SPEED</span><b data-v="speed">0 m/s</b></div>
          <div class="num"><span>VERTICAL</span><b data-v="vvert">0 m/s</b></div>
          <div class="num"><span>HORIZONTAL</span><b data-v="vhorz">0 m/s</b></div>
          <div class="num"><span>THRUST / WEIGHT</span><b data-v="twr">-</b></div>
          <div class="num"><span>G-FORCE</span><b data-v="g">1.0 g</b></div>
        </div>
      </div>
      <div class="f-right panel">
        <div class="cap">FUEL</div>
        <div class="f-fuel" data-k="fuel"></div>
        <div class="f-meter" data-k="stressRow"><div class="head"><span>STRESS</span><b data-k="stressText">0%</b></div>
          <div class="bar"><div class="fill" data-k="stressFill"></div><div class="tick" style="left:100%"></div></div></div>
        <div class="f-meter" data-k="heatRow"><div class="head"><span>HEAT</span><b data-k="heatText">0%</b></div>
          <div class="bar"><div class="fill" data-k="heatFill"></div><div class="tick" style="left:100%"></div></div></div>
      </div>
      <div class="f-orbit panel" data-k="orbBox"><canvas data-k="orb"></canvas><div class="orb-text" data-k="orbText"></div></div>
      <div class="f-att">
        <canvas data-k="att"></canvas>
        <div class="att-text" data-k="attText"></div>
        <div class="att-sas" data-k="sasText"></div>
        <div class="att-guide" data-k="guide"></div>
      </div>
      <div class="f-flash" data-k="flash"></div>
      <div class="f-caption" data-k="caption"></div>
      <div class="f-hint panel" data-k="hint"></div>
      <div class="fps panel hidden" data-k="fps"></div>`;
    parent.append(this.root);
    const q = (k: string) => this.root.querySelector(`[data-k="${k}"]`) as HTMLElement;
    this.clock = q('clock');
    this.warp = q('warp');
    this.cam = q('cam');
    this.count = q('count');
    this.callouts = q('callouts');
    this.card = q('card');
    this.thrFill = q('thrFill');
    this.thrMark = q('thrMark');
    this.thrText = q('thrText');
    this.root.querySelectorAll<HTMLElement>('[data-v]').forEach((n) => (this.v[n.dataset.v!] = n));
    this.fuelBox = q('fuel');
    this.stressFill = q('stressFill');
    this.stressText = q('stressText');
    this.heatFill = q('heatFill');
    this.heatText = q('heatText');
    this.stressRow = q('stressRow');
    this.heatRow = q('heatRow');
    this.att = q('att') as HTMLCanvasElement;
    this.attCtx = this.att.getContext('2d')!;
    this.attText = q('attText');
    this.sasText = q('sasText');
    this.guide = q('guide');
    this.orb = q('orb') as HTMLCanvasElement;
    this.orbCtx = this.orb.getContext('2d')!;
    this.orbBox = q('orbBox');
    this.orbText = q('orbText');
    this.flash = q('flash');
    this.hint = q('hint');
    this.caption = q('caption');
    this.sizeCanvas(this.att, 210, 210);
    this.sizeCanvas(this.orb, 190, 150);
  }

  private sizeCanvas(c: HTMLCanvasElement, w: number, h: number): void {
    c.width = Math.round(w * this.dpr);
    c.height = Math.round(h * this.dpr);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('off', !v);
  }

  /** Instruments are hidden during the rollout cinematic; clock and callouts stay. */
  setInstruments(v: boolean): void {
    this.root.classList.toggle('cine', !v);
  }

  setHint(html: string, fadeAfter = 0): void {
    this.hint.innerHTML = html;
    this.hint.classList.toggle('hidden', !html);
    this.hint.classList.remove('fade');
    if (fadeAfter > 0) window.setTimeout(() => this.hint.classList.add('fade'), fadeAfter * 1000);
  }

  setFps(text: string | null): void {
    const n = this.root.querySelector('[data-k="fps"]') as HTMLElement;
    n.classList.toggle('hidden', text === null);
    if (text !== null) n.textContent = text;
  }

  setCaption(text: string): void {
    setText(this.caption, text);
    this.caption.classList.toggle('show', !!text);
  }

  /** Big countdown number (null hides it). */
  setCountdown(n: number | null): void {
    const text = n === null ? '' : String(n);
    if (this.count.textContent !== text) {
      this.count.textContent = text;
      this.count.classList.remove('tick');
      void this.count.offsetWidth;
      if (text) this.count.classList.add('tick');
    }
  }

  reset(sim: FlightSim): void {
    this.callouts.innerHTML = '';
    this.card.classList.remove('show');
    this.cardQueue = [];
    this.cardTimer = 0;
    this.wasOrbit = false;
    this.orbBox.classList.remove('achieved');
    this.fuelBox.innerHTML = '';
    this.fuelRows = [];
    for (const g of sim.vehicle.groups) {
      const row = el('div', 'fuel-row', `<span>${g.label}</span><div class="bar"><div class="fill"></div></div><b>100%</b>`);
      this.fuelBox.append(row);
      this.fuelRows.push({ row, fill: row.querySelector('.fill') as HTMLElement, pct: row.querySelector('b') as HTMLElement });
    }
    this.setCountdown(null);
    this.setCaption('');
  }

  pushCallout(c: Callout): void {
    const line = el('div', `callout ${c.tone}`, c.text);
    this.callouts.prepend(line);
    while (this.callouts.children.length > 3) this.callouts.lastElementChild!.remove();
    window.setTimeout(() => line.classList.add('out'), 4600);
    window.setTimeout(() => line.remove(), 5400);
  }

  showCard(card: Card): void {
    this.cardQueue.push(card);
  }

  stageFlash(text: string, ok = true): void {
    this.flash.textContent = text;
    this.flash.className = `f-flash ${ok ? '' : 'bad'}`;
    void this.flash.offsetWidth;
    this.flash.classList.add('go');
  }

  // ---------------------------------------------------------------- update
  update(sim: FlightSim, dt: number, x: HudExtras): void {
    const L = CONFIG.flight.limits;
    // learning cards: one at a time, a few seconds each
    this.cardTimer -= dt;
    if (this.cardTimer <= 0 && this.card.classList.contains('show')) {
      this.card.classList.remove('show');
      this.cardTimer = 0.6;
    } else if (this.cardTimer <= 0 && this.cardQueue.length) {
      const c = this.cardQueue.shift()!;
      this.card.innerHTML = `<div class="card-title">${c.title}</div><div class="card-body">${c.body}</div><div class="card-nasa">${c.nasa}</div>`;
      this.card.classList.add('show');
      this.cardTimer = 11;
    }

    setText(this.clock, fmtClock(x.clock));
    setText(this.warp, x.warp > 1 ? `${x.warp}x` : x.warpRequest > 1 ? `1x (max here)` : '1x');
    this.warp.classList.toggle('on', x.warp > 1);
    setText(this.cam, x.autopilot ? `${x.camera} · AUTOPILOT` : x.camera);

    // throttle
    this.thrFill.style.height = `${sim.throttle * 100}%`;
    this.thrMark.style.bottom = `${sim.input.throttle * 100}%`;
    setText(this.thrText, `${Math.round(sim.input.throttle * 100)}%`);

    const high = sim.altCom > 50_000;
    setText(this.v.alt, fmtAlt(sim.alt));
    setText(this.v.speedLabel, high ? 'ORBITAL SPEED' : 'SPEED');
    setText(this.v.speed, fmtSpeed(high ? sim.orbitalSpeed : sim.surfaceSpeed));
    setText(this.v.vvert, fmtSpeed(sim.vVert));
    setText(this.v.vhorz, fmtSpeed(high ? sim.vHorzInertial : sim.vHorz));
    setText(this.v.twr, sim.thrust > 0 ? sim.twr.toFixed(2) : '-');
    this.v.twr.className = sim.thrust > 0 && sim.twr < 1 && sim.altCom < 30_000 ? 'bad' : '';
    setText(this.v.g, `${sim.gForce.toFixed(1)} g`);

    // fuel per stage
    sim.vehicle.groups.forEach((g, i) => {
      const r = this.fuelRows[i];
      if (!r) return;
      const f = sim.vehicle.groupFuel(g);
      const dropped = sim.vehicle.groupDropped(g);
      r.fill.style.width = `${f * 100}%`;
      setText(r.pct, dropped ? 'gone' : `${Math.round(f * 100)}%`);
      r.row.className = `fuel-row${dropped ? ' dropped' : sim.vehicle.groupActive(g) ? ' active' : ''}${!dropped && f <= 0.001 ? ' empty' : ''}`;
    });

    // stress + heat
    const st = Math.min(1.15, sim.stress);
    this.stressFill.style.width = `${Math.min(100, st * 100)}%`;
    const sTone = st > 0.8 ? 'bad' : st > 0.5 ? 'warn' : 'good';
    this.stressFill.className = `fill ${sTone}`;
    this.stressRow.classList.toggle('alarm', st > 0.8);
    setText(this.stressText, `${Math.round(st * 100)}%  ·  ${(sim.q / 1000).toFixed(1)} kPa`);
    const ht = Math.min(1.15, sim.heat);
    this.heatFill.style.width = `${Math.min(100, ht * 100)}%`;
    this.heatFill.className = `fill ${ht > 0.8 ? 'bad' : ht > 0.5 ? 'warn' : 'good'}`;
    this.heatRow.classList.toggle('alarm', ht > 0.8);
    setText(this.heatText, `${Math.round(ht * 100)}%  ·  ${Math.round(sim.temperature - 273)} °C`);
    void L;

    this.drawAttitude(sim, x);
    this.orbTimer -= dt;
    if (this.orbTimer <= 0) {
      this.orbTimer = 0.2;
      this.drawOrbit(sim);
    }
    if (sim.inOrbit && !this.wasOrbit) {
      this.orbBox.classList.add('achieved');
      this.wasOrbit = true;
    } else if (!sim.inOrbit && this.wasOrbit) {
      this.orbBox.classList.remove('achieved');
      this.wasOrbit = false;
    }
  }

  /**
   * Attitude indicator: a side view of the flight plane. Up is up, right is
   * east. The white arrow is the rocket, the ring marker is the direction of
   * travel (prograde), the green arc is the recommended tilt.
   */
  private drawAttitude(sim: FlightSim, x: HudExtras): void {
    const c = this.attCtx;
    const s = this.dpr;
    const W = this.att.width;
    const cx = W / 2;
    const cy = W / 2;
    const R = W / 2 - 14 * s;
    c.clearRect(0, 0, W, W);
    const blue = '#4fc3f7';
    // dial: sky above the horizon, ground below
    c.save();
    c.beginPath();
    c.arc(cx, cy, R, 0, TAU);
    c.clip();
    c.fillStyle = 'rgba(8, 30, 50, 0.82)';
    c.fillRect(0, 0, W, cy);
    c.fillStyle = 'rgba(40, 30, 18, 0.82)';
    c.fillRect(0, cy, W, W);
    c.restore();
    c.strokeStyle = 'rgba(79,195,247,0.5)';
    c.lineWidth = 1.2 * s;
    c.beginPath();
    c.arc(cx, cy, R, 0, TAU);
    c.stroke();
    // horizon line and pitch ticks every 15 degrees
    c.strokeStyle = 'rgba(216,241,255,0.7)';
    c.beginPath();
    c.moveTo(cx - R, cy);
    c.lineTo(cx + R, cy);
    c.stroke();
    c.fillStyle = 'rgba(216,241,255,0.7)';
    c.font = `${10 * s}px "Segoe UI", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const at = (deg: number, rad: number): [number, number] => {
      const a = (deg * Math.PI) / 180;
      return [cx + Math.cos(a) * rad, cy - Math.sin(a) * rad];
    };
    for (let d = 0; d <= 180; d += 15) {
      const [x0, y0] = at(d, R);
      const [x1, y1] = at(d, R - (d % 45 === 0 ? 9 : 5) * s);
      c.strokeStyle = 'rgba(216,241,255,0.55)';
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
    }
    c.fillText('UP', ...at(90, R - 20 * s));
    c.fillText('EAST', ...at(0, R - 26 * s));
    c.fillText('WEST', ...at(180, R - 26 * s));

    // guidance ribbon (advanced flight computer)
    if (x.advanced && sim.phase !== 'ended') {
      const g = sim.guidance();
      c.strokeStyle = 'rgba(110,231,160,0.95)';
      c.lineWidth = 7 * s;
      c.beginPath();
      c.arc(cx, cy, R - 4 * s, -((g + 4) * Math.PI) / 180, -((g - 4) * Math.PI) / 180);
      c.stroke();
    }

    // angle between nose and airflow, shaded by how dangerous it is
    const pitch = sim.pitchDeg;
    const pro = sim.progradeDeg;
    const moving = (sim.altCom < 45_000 ? sim.surfaceSpeed : sim.orbitalSpeed) > 12;
    if (moving && Math.abs(pitch - pro) > 1.5 && sim.q > 200) {
      const k = Math.min(1, sim.stressTurn);
      c.fillStyle = `rgba(${Math.round(110 + 145 * k)}, ${Math.round(231 - 150 * k)}, ${Math.round(160 - 90 * k)}, 0.35)`;
      c.beginPath();
      c.moveTo(cx, cy);
      c.arc(cx, cy, R - 12 * s, -(Math.max(pitch, pro) * Math.PI) / 180, -(Math.min(pitch, pro) * Math.PI) / 180);
      c.closePath();
      c.fill();
    }

    // prograde marker: where the rocket is actually going
    if (moving) {
      const [px, py] = at(pro, R - 22 * s);
      c.strokeStyle = '#ffd166';
      c.lineWidth = 2 * s;
      c.beginPath();
      c.arc(px, py, 6.5 * s, 0, TAU);
      c.moveTo(px - 11 * s, py);
      c.lineTo(px - 6.5 * s, py);
      c.moveTo(px + 6.5 * s, py);
      c.lineTo(px + 11 * s, py);
      c.moveTo(px, py - 6.5 * s);
      c.lineTo(px, py - 11 * s);
      c.stroke();
      c.fillStyle = '#ffd166';
      c.beginPath();
      c.arc(px, py, 1.6 * s, 0, TAU);
      c.fill();
    }

    // the rocket: an arrow from the centre
    const a = (pitch * Math.PI) / 180;
    const ux = Math.cos(a);
    const uy = -Math.sin(a);
    const tip = R - 34 * s;
    c.strokeStyle = '#ffffff';
    c.fillStyle = '#ffffff';
    c.lineWidth = 3.2 * s;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(cx - ux * 16 * s, cy - uy * 16 * s);
    c.lineTo(cx + ux * (tip - 8 * s), cy + uy * (tip - 8 * s));
    c.stroke();
    c.beginPath();
    c.moveTo(cx + ux * tip, cy + uy * tip);
    c.lineTo(cx + ux * (tip - 13 * s) - uy * 6 * s, cy + uy * (tip - 13 * s) + ux * 6 * s);
    c.lineTo(cx + ux * (tip - 13 * s) + uy * 6 * s, cy + uy * (tip - 13 * s) - ux * 6 * s);
    c.closePath();
    c.fill();
    // fins + flame at the tail
    c.lineWidth = 2 * s;
    c.beginPath();
    c.moveTo(cx - ux * 16 * s - uy * 7 * s, cy - uy * 16 * s + ux * 7 * s);
    c.lineTo(cx - ux * 16 * s + uy * 7 * s, cy - uy * 16 * s - ux * 7 * s);
    c.stroke();
    if (sim.thrust > 0) {
      c.strokeStyle = '#ffb347';
      c.lineWidth = 4 * s;
      const fl = (10 + 12 * sim.throttle) * s;
      c.beginPath();
      c.moveTo(cx - ux * 19 * s, cy - uy * 19 * s);
      c.lineTo(cx - ux * (19 * s + fl), cy - uy * (19 * s + fl));
      c.stroke();
    }
    c.fillStyle = blue;
    c.beginPath();
    c.arc(cx, cy, 3 * s, 0, TAU);
    c.fill();

    setText(this.attText, `PITCH ${Math.round(pitch)}°   ·   TRAVEL ${moving ? `${Math.round(pro)}°` : '-'}`);
    setText(this.sasText, x.autopilot ? 'AUTOPILOT' : x.prograde ? 'PROGRADE HOLD  [T]' : x.advanced ? 'STABILITY HOLD  ·  [T] prograde' : 'STABILITY HOLD');
    let guide = '';
    if (x.advanced && sim.phase === 'flight' && sim.liftedOff && !sim.inOrbit) {
      const o = sim.orbit;
      if (sim.alt < 900) guide = 'GUIDANCE: straight up until 1 km';
      else if (sim.guidance() > 89) guide = 'GUIDANCE: straight up';
      else if (o.apoAlt < 150_000 || sim.altCom < 30_000) guide = `GUIDANCE: tilt to ${Math.round(sim.guidance())}° (green arc)`;
      else if (sim.vVert > 0 && o.timeToApo > 25 && sim.altCom > E.spaceAlt) guide = `GUIDANCE: cut engines [X], coast - apoapsis in ${Math.round(o.timeToApo)} s`;
      else guide = 'GUIDANCE: nose on the horizon, full throttle until periapsis > 140 km';
    }
    setText(this.guide, guide);
  }

  /** Small orbit diagram: Earth, the path ahead, highest and lowest point. */
  private drawOrbit(sim: FlightSim): void {
    const c = this.orbCtx;
    const s = this.dpr;
    const W = this.orb.width;
    const H = this.orb.height;
    c.clearRect(0, 0, W, H);
    const o = sim.orbit;
    const { path, impact } = predictPath(o, E.mu, E.radius, 96);
    const far = o.bound ? Math.min(o.ra, E.radius * 6) : E.radius * 2.5;
    const span = Math.max(E.radius * 1.12, far * 1.06);
    const k = (Math.min(W, H) / 2 - 6 * s) / span;
    const cx = W / 2;
    const cy = H / 2;
    // rotate so the rocket is always at the top of the diagram
    const rot = Math.PI / 2 - sim.theta;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    // mirrored: east (the direction of flight) runs to the right, like in the 3D view and the map
    const tx = (x: number, y: number) => cx - (x * cr - y * sr) * k;
    const ty = (x: number, y: number) => cy - (x * sr + y * cr) * k;
    // Earth + air
    c.fillStyle = 'rgba(30, 90, 150, 0.9)';
    c.beginPath();
    c.arc(cx, cy, E.radius * k, 0, TAU);
    c.fill();
    c.strokeStyle = 'rgba(120, 200, 255, 0.55)';
    c.lineWidth = Math.max(1, E.atmosphereTop * k);
    c.beginPath();
    c.arc(cx, cy, (E.radius + E.atmosphereTop / 2) * k, 0, TAU);
    c.stroke();
    // path
    if (path.length >= 4) {
      c.strokeStyle = sim.inOrbit ? '#6ee7a0' : impact ? '#ffd166' : '#4fc3f7';
      c.lineWidth = 1.8 * s;
      c.setLineDash(sim.inOrbit ? [] : [5 * s, 4 * s]);
      c.beginPath();
      c.moveTo(tx(path[0], path[1]), ty(path[0], path[1]));
      for (let i = 2; i < path.length; i += 2) c.lineTo(tx(path[i], path[i + 1]), ty(path[i], path[i + 1]));
      c.stroke();
      c.setLineDash([]);
    }
    const dot = (x: number, y: number, col: string, r: number) => {
      c.fillStyle = col;
      c.beginPath();
      c.arc(tx(x, y), ty(x, y), r * s, 0, TAU);
      c.fill();
    };
    const dir = o.h >= 0 ? 1 : -1;
    if (o.bound && o.ra < E.radius * 6) {
      const a = o.argPe + Math.PI * dir;
      dot(o.ra * Math.cos(a), o.ra * Math.sin(a), '#ffd166', 3);
    }
    if (o.periAlt > 0) dot(o.rp * Math.cos(o.argPe), o.rp * Math.sin(o.argPe), '#4fc3f7', 3);
    dot(sim.x, sim.y, '#ffffff', 3.4);

    const ap = o.bound ? fmtAlt(Math.max(0, o.apoAlt)) : 'escape';
    const pe = o.periAlt > 0 ? fmtAlt(o.periAlt) : 'below ground';
    const state = sim.inOrbit ? '<i class="good">IN ORBIT</i>' : impact ? '<i class="warn">FALLS BACK</i>' : '<i>OPEN PATH</i>';
    const html = `<div><span>APOAPSIS</span><b>${ap}</b></div><div><span>PERIAPSIS</span><b class="${o.periAlt > E.orbitPeriapsis ? 'good' : ''}">${pe}</b></div>${state}`;
    if (this.orbText.innerHTML !== html) this.orbText.innerHTML = html;
  }
}
