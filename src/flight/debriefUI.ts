/**
 * Debrief screen: result, flight graphs with event markers, key numbers and
 * a plain-language analysis built from the telemetry of this flight.
 */
import { audio } from '../core/audio';
import type { Debrief } from '../sim/flight/analysis';
import type { FlightEvent, FlightEventType, TelemetrySample } from '../sim/flight/flightSim';
import { el } from '../ui/format';

export interface DebriefCallbacks {
  onRetry(): void;
  onHangar(): void;
}

const EVENT_LABEL: Partial<Record<FlightEventType, string>> = {
  liftoff: 'Lift-off', 'pitch-start': 'Tilt', mach1: 'Mach 1', maxq: 'Max-Q', 'booster-out': 'Boosters out', meco: 'MECO',
  'stage-sep': 'Separation', space: 'Space', apoapsis: 'Apoapsis', orbit: 'Orbit', 'fuel-out': 'Fuel out',
  breakup: 'Break-up', crash: 'Impact', landed: 'Touchdown', 'no-liftoff': 'No lift-off',
};

function niceStep(range: number, ticks: number): number {
  const raw = range / ticks;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
}

export class DebriefUI {
  private root: HTMLDivElement;
  private dpr = Math.min(2, window.devicePixelRatio || 1);

  constructor(parent: HTMLElement, private cb: DebriefCallbacks) {
    this.root = el('div', 'overlay debrief hidden');
    parent.append(this.root);
    this.root.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) audio.click();
    });
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
  }

  show(d: Debrief, telemetry: TelemetrySample[], events: FlightEvent[], free: boolean): void {
    this.root.innerHTML = '';
    const win = el('div', 'window panel');
    const facts = d.facts
      .map((f) => `<div><span>${f.label}</span><b class="${f.tone ?? ''}">${f.value}</b></div>`)
      .join('');
    win.innerHTML = `
      <header class="${d.tone}"><div class="kicker">FLIGHT DEBRIEF</div><h1>${d.title}</h1><p>${d.headline}</p></header>
      <div class="body">
        <div class="graphs">
          <div class="graph"><div class="g-title">ALTITUDE</div><canvas data-g="alt"></canvas></div>
          <div class="graph"><div class="g-title">SPEED OVER THE GROUND</div><canvas data-g="speed"></canvas></div>
        </div>
        <div class="analysis">
          <h2>WHAT HAPPENED</h2><p>${d.what}</p>
          <h2>WHY</h2><p>${d.why}</p>
          <h2>NEXT TIME</h2><ul>${d.tips.map((t) => `<li>${t}</li>`).join('')}</ul>
        </div>
        <div class="facts">${facts}</div>
      </div>
      <footer>
        <button class="btn" data-a="retry">Retry flight<span class="desc">Same rocket, back on the pad${free ? ' - free in Sandbox' : ''}</span></button>
        <button class="btn" data-a="hangar">Back to hangar<span class="desc">The rocket returns exactly as you built it${free ? ' - free in Sandbox' : ''}</span></button>
      </footer>`;
    this.root.append(win);
    this.root.classList.remove('hidden');
    win.querySelector('[data-a="retry"]')!.addEventListener('click', () => this.cb.onRetry());
    win.querySelector('[data-a="hangar"]')!.addEventListener('click', () => this.cb.onHangar());

    // graphs are drawn once the layout has a size
    requestAnimationFrame(() => {
      // once in orbit nothing changes any more: keep the graphs on the ascent
      const orbit = events.find((e) => e.type === 'orbit');
      const tEnd = orbit ? orbit.t + 90 : Infinity;
      const tel = telemetry.filter((s) => s.t >= 0 && s.t <= tEnd);
      this.graph(win.querySelector('[data-g="alt"]') as HTMLCanvasElement, tel, events, (s) => s.alt / 1000, 'km', '#4fc3f7');
      this.graph(win.querySelector('[data-g="speed"]') as HTMLCanvasElement, tel, events, (s) => s.surfaceSpeed, 'm/s', '#6ee7a0');
    });
  }

  private graph(
    canvas: HTMLCanvasElement, tel: TelemetrySample[], events: FlightEvent[],
    value: (s: TelemetrySample) => number, unit: string, color: string,
  ): void {
    const s = this.dpr;
    const cw = canvas.clientWidth || 520;
    const ch = canvas.clientHeight || 170;
    canvas.width = Math.round(cw * s);
    canvas.height = Math.round(ch * s);
    const c = canvas.getContext('2d')!;
    const W = canvas.width;
    const H = canvas.height;
    const padL = 54 * s;
    const padR = 10 * s;
    const padT = 36 * s;
    const padB = 20 * s;
    c.clearRect(0, 0, W, H);
    if (tel.length < 2) {
      c.fillStyle = 'rgba(216,241,255,0.6)';
      c.font = `${12 * s}px "Segoe UI", sans-serif`;
      c.fillText('No flight data', padL, H / 2);
      return;
    }
    const t1 = Math.max(1, tel[tel.length - 1].t);
    let vMax = 0;
    for (const p of tel) vMax = Math.max(vMax, value(p));
    vMax = Math.max(vMax * 1.08, 1e-6);
    const X = (t: number) => padL + (t / t1) * (W - padL - padR);
    const Y = (v: number) => H - padB - (v / vMax) * (H - padT - padB);

    // grid + axis labels
    c.font = `${10 * s}px "Segoe UI", sans-serif`;
    c.textBaseline = 'middle';
    c.lineWidth = 1;
    const vs = niceStep(vMax, 4);
    for (let v = 0; v <= vMax; v += vs) {
      c.strokeStyle = 'rgba(79,195,247,0.16)';
      c.beginPath();
      c.moveTo(padL, Y(v));
      c.lineTo(W - padR, Y(v));
      c.stroke();
      c.fillStyle = 'rgba(216,241,255,0.7)';
      c.textAlign = 'right';
      c.fillText(`${v.toLocaleString('en-US')} ${v === 0 ? '' : unit}`.trim(), padL - 6 * s, Y(v));
    }
    const ts = niceStep(t1, 6);
    c.textAlign = 'center';
    for (let t = 0; t <= t1; t += ts) {
      c.fillStyle = 'rgba(216,241,255,0.6)';
      c.fillText(t1 >= 180 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : `${t} s`, X(t), H - 8 * s);
    }

    // event markers (skip labels that would overlap)
    const rowEnd = [-1e9, -1e9, -1e9];
    c.font = `${9.5 * s}px "Segoe UI", sans-serif`;
    for (const ev of events) {
      const label = EVENT_LABEL[ev.type];
      if (!label || ev.t < 0 || ev.t > t1 + 0.5) continue;
      const x = X(Math.min(ev.t, t1));
      const bad = ev.type === 'breakup' || ev.type === 'crash' || ev.type === 'no-liftoff';
      c.strokeStyle = bad ? 'rgba(255,90,79,0.75)' : 'rgba(255,209,102,0.45)';
      c.setLineDash([3 * s, 3 * s]);
      c.beginPath();
      c.moveTo(x, padT - 4 * s);
      c.lineTo(x, H - padB);
      c.stroke();
      c.setLineDash([]);
      // put the label on the first row where it does not run into its neighbour
      const half = c.measureText(label).width / 2 + 4 * s;
      const row = rowEnd.findIndex((end) => x - half > end);
      if (row < 0) continue;
      rowEnd[row] = x + half;
      c.fillStyle = bad ? '#ff5a4f' : '#ffd166';
      c.textAlign = 'center';
      c.fillText(label, Math.min(W - half, Math.max(padL + half - 4 * s, x)), 6 * s + row * 10.5 * s);
    }

    // the curve
    c.strokeStyle = color;
    c.lineWidth = 2 * s;
    c.lineJoin = 'round';
    c.shadowColor = color;
    c.shadowBlur = 6 * s;
    c.beginPath();
    tel.forEach((p, i) => {
      if (i === 0) c.moveTo(X(p.t), Y(value(p)));
      else c.lineTo(X(p.t), Y(value(p)));
    });
    c.stroke();
    c.shadowBlur = 0;
    const g = c.createLinearGradient(0, padT, 0, H - padB);
    g.addColorStop(0, `${color}44`);
    g.addColorStop(1, `${color}00`);
    c.fillStyle = g;
    c.lineTo(X(tel[tel.length - 1].t), Y(0));
    c.lineTo(X(tel[0].t), Y(0));
    c.closePath();
    c.fill();
  }
}
