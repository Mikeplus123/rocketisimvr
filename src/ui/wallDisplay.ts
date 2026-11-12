/**
 * The big blueprint hologram on the back wall: RANGE, LIFT-OFF, BALANCE,
 * stage list, cost vs budget and warnings. Drawn to a canvas only when the
 * rocket changes, then shown with the hologram screen shader.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { store } from '../core/store';
import { credits, formatCredits, isSandbox } from '../economy/economy';
import { getDef } from '../parts/catalog';
import { makeHoloScreenMaterial } from '../parts/hologram';
import type { PartDef } from '../parts/types';
import type { RocketStats } from '../sim/stats';
import { fmtDv, fmtMass, fmtTime } from './format';

const W = 2048;
const H = 1024;
const BLUE = CONFIG.colors.holoCss;
const DIM = 'rgba(79,195,247,0.45)';
const FAINT = 'rgba(79,195,247,0.16)';
const FONT = '"Segoe UI", Arial, sans-serif';

export class WallDisplay {
  /** Story: mission requirements shown instead of the cost panel. */
  storyChecklist: ((s: RocketStats) => Array<[string, boolean]>) | null = null;
  storyTitle = 'ACT 1 - REACH ORBIT';
  readonly mesh: THREE.Mesh;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;

  constructor(scene: THREE.Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    const d = CONFIG.world.wallDisplay;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.width, d.height), makeHoloScreenMaterial(this.texture, 1.7, 900));
    this.mesh.position.set(0, d.y, -CONFIG.world.hangar.halfLength + 0.9);
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);

    // dark backing panel so the hologram reads against the bright wall
    const back = new THREE.Mesh(
      new THREE.PlaneGeometry(d.width + 1.2, d.height + 1.2),
      new THREE.MeshStandardMaterial({ color: 0x04101a, roughness: 0.95, metalness: 0, envMapIntensity: 0.1 }),
    );
    back.position.set(0, d.y, -CONFIG.world.hangar.halfLength + 0.5);
    scene.add(back);
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(d.width + 1.8, d.height + 1.8, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x39434d, roughness: 0.5, metalness: 0.7 }),
    );
    frame.position.set(0, d.y, -CONFIG.world.hangar.halfLength + 0.2);
    scene.add(frame);
  }

  // ------------------------------------------------------------- drawing
  private text(s: string, x: number, y: number, size: number, color = BLUE, align: CanvasTextAlign = 'left', weight = 400): void {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${FONT}`;
    c.textAlign = align;
    c.fillStyle = color;
    c.fillText(s, x, y);
  }

  private frame(x: number, y: number, w: number, h: number, title: string): void {
    const c = this.ctx;
    c.fillStyle = 'rgba(79,195,247,0.055)';
    c.fillRect(x, y, w, h);
    c.strokeStyle = DIM;
    c.lineWidth = 2;
    c.strokeRect(x, y, w, h);
    // corner ticks
    c.strokeStyle = BLUE;
    c.lineWidth = 4;
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
      c.beginPath();
      c.moveTo(cx + dx * 26, cy);
      c.lineTo(cx, cy);
      c.lineTo(cx, cy + dy * 26);
      c.stroke();
    }
    this.text(title, x + 22, y + 44, 30, BLUE, 'left', 600);
  }

  render(s: RocketStats): void {
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    // blueprint grid
    c.strokeStyle = 'rgba(79,195,247,0.07)';
    c.lineWidth = 1;
    for (let x = 0; x <= W; x += 64) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, H);
      c.stroke();
    }
    for (let y = 0; y <= H; y += 64) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.stroke();
    }
    c.strokeStyle = BLUE;
    c.lineWidth = 5;
    c.strokeRect(6, 6, W - 12, H - 12);

    // header
    this.text('ROCKET DESIGN', 40, 74, 50, BLUE, 'left', 300);
    const head = s.partCount
      ? `${s.partCount} PARTS    ${fmtMass(s.totalMass).toUpperCase()}    ${s.height.toFixed(1)} M TALL`
      : 'NO VEHICLE ON THE MOUNT';
    this.text(head, W - 40, 70, 34, BLUE, 'right', 400);
    c.strokeStyle = DIM;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(40, 96);
    c.lineTo(W - 40, 96);
    c.stroke();

    this.drawRange(s, 40, 120, 1250, 200);
    this.drawLiftoff(s, 40, 340, 1250, 170);
    this.drawStages(s, 40, 530, 1250, 300);
    this.drawBalance(s, 1320, 120, 688, 590);
    this.drawCost(s, 1320, 730, 688, 100);
    this.drawWarnings(s, 40, 850, W - 80, 144);
    this.texture.needsUpdate = true;
  }

  private drawRange(s: RocketStats, x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    this.frame(x, y, w, h, 'RANGE');
    this.text(s.partCount ? fmtDv(s.totalDeltaV) : '-', x + w - 24, y + 50, 44, '#eaf8ff', 'right', 600);
    const bx = x + 30;
    const bw = w - 60;
    const by = y + 84;
    const bh = 44;
    const max = CONFIG.physics.rangeBarMax;
    c.fillStyle = FAINT;
    c.fillRect(bx, by, bw, bh);
    c.strokeStyle = DIM;
    c.strokeRect(bx, by, bw, bh);
    const f = Math.min(1, s.totalDeltaV / max);
    const grad = c.createLinearGradient(bx, 0, bx + bw, 0);
    grad.addColorStop(0, 'rgba(79,195,247,0.55)');
    grad.addColorStop(1, '#bfefff');
    c.fillStyle = grad;
    c.fillRect(bx, by, bw * f, bh);
    for (const t of CONFIG.physics.targets) {
      const tx = bx + (t.dv / max) * bw;
      const reached = s.totalDeltaV >= t.dv;
      c.strokeStyle = reached ? CONFIG.colors.goodCss : '#eaf8ff';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(tx, by - 10);
      c.lineTo(tx, by + bh + 10);
      c.stroke();
      this.text(t.label.toUpperCase(), tx, by + bh + 40, 26, reached ? CONFIG.colors.goodCss : '#eaf8ff', 'center', 600);
      this.text(`${(t.dv / 1000).toFixed(1)}`, tx, by + bh + 66, 20, DIM, 'center');
    }
  }

  private drawLiftoff(s: RocketStats, x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    this.frame(x, y, w, h, 'LIFT-OFF');
    const P = CONFIG.physics;
    const col = s.twr < P.twrRed ? CONFIG.colors.badCss : s.twr < P.twrYellow ? CONFIG.colors.warnCss : CONFIG.colors.goodCss;
    const verdict = !s.hasEngine ? 'NO ENGINE' : s.twr < P.twrRed ? 'TOO HEAVY' : s.twr < P.twrYellow ? 'BARELY LIFTS' : 'GOOD';
    this.text(s.hasEngine ? `${s.twr.toFixed(2)}  ${verdict}` : verdict, x + w - 24, y + 50, 40, s.hasEngine ? col : DIM, 'right', 600);
    this.text('thrust / weight', x + 200, y + 44, 22, DIM);
    const bx = x + 30;
    const bw = w - 60;
    const by = y + 78;
    const bh = 36;
    const max = 3;
    const zone = (a: number, b: number, color: string) => {
      c.fillStyle = color;
      c.fillRect(bx + (a / max) * bw, by, ((b - a) / max) * bw, bh);
    };
    zone(0, P.twrRed, 'rgba(255,90,79,0.22)');
    zone(P.twrRed, P.twrYellow, 'rgba(255,209,102,0.25)');
    zone(P.twrYellow, max, 'rgba(110,231,160,0.18)');
    c.strokeStyle = DIM;
    c.lineWidth = 2;
    c.strokeRect(bx, by, bw, bh);
    for (let v = 0; v <= max; v += 0.5) {
      const tx = bx + (v / max) * bw;
      this.text(v.toFixed(1), tx, by + bh + 28, 20, DIM, 'center');
    }
    if (s.hasEngine) {
      const nx = bx + (Math.min(max, s.twr) / max) * bw;
      c.fillStyle = col;
      c.fillRect(nx - 5, by - 8, 10, bh + 16);
    }
  }

  private drawStages(s: RocketStats, x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    this.frame(x, y, w, h, 'STAGES');
    this.text('fires first at the top', x + 170, y + 44, 22, DIM);
    const cols = [x + 30, x + 190, x + 760, x + 960, x + 1130];
    const hy = y + 84;
    ['STAGE', 'ENGINES', 'RANGE', 'BURN', 'T/W'].forEach((t, i) => this.text(t, cols[i], hy, 20, DIM));
    if (!s.stages.length) {
      this.text(s.partCount ? 'No working stage yet - add an engine with matching fuel' : 'Place a tank or engine on the mount to begin', x + 30, hy + 60, 28, DIM);
      return;
    }
    const rows = Math.min(5, s.stages.length);
    const rh = Math.min(42, (h - 104) / rows);
    for (let i = 0; i < rows; i++) {
      const st = s.stages[i];
      const ry = hy + 14 + rh * i;
      c.fillStyle = i % 2 ? 'rgba(79,195,247,0.04)' : 'rgba(79,195,247,0.10)';
      c.fillRect(x + 20, ry, w - 40, rh - 6);
      const ty = ry + rh * 0.62;
      this.text(`${st.index}`, cols[0] + 6, ty, 28, '#eaf8ff', 'left', 600);
      this.text(st.seaLevel ? 'lift-off' : 'space', cols[0] + 44, ty, 20, DIM);
      let label = st.engineLabel;
      if (label.length > 36) label = `${label.slice(0, 34)}...`;
      this.text(label, cols[1], ty, 25, BLUE);
      this.text(fmtDv(st.deltaV), cols[2], ty, 26, '#eaf8ff', 'left', 600);
      this.text(fmtTime(st.burnTime), cols[3], ty, 25, BLUE);
      const twCol = st.twr < 1 && st.seaLevel ? CONFIG.colors.badCss : BLUE;
      this.text(st.twr >= 0.01 ? st.twr.toFixed(2) : '<0.01', cols[4], ty, 25, twCol);
    }
    if (s.stages.length > rows) this.text(`+ ${s.stages.length - rows} more`, x + w - 30, y + 44, 22, DIM, 'right');
  }

  /** Outline of one part in the side view. Units: metres, y up. */
  private partOutline(def: PartDef, flipped: boolean): Array<[number, number]> {
    const r = def.radius;
    const h = def.height / 2;
    let pts: Array<[number, number]>;
    if (def.category === 'top') {
      pts = [[-r, -h], [r, -h]];
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        pts.push([r * Math.pow(1 - t, 0.6), -h + 2 * h * (0.25 + 0.75 * t)]);
      }
      for (let i = 7; i >= 0; i--) {
        const t = i / 8;
        pts.push([-r * Math.pow(1 - t, 0.6), -h + 2 * h * (0.25 + 0.75 * t)]);
      }
    } else if (def.structure?.adapter) {
      const rb = CONFIG.sizes[def.structure.adapter.bottom] / 2;
      const rt = CONFIG.sizes[def.structure.adapter.top] / 2;
      pts = [[-rb, -h], [rb, -h], [rt, h], [-rt, h]];
    } else if (def.engine && def.id !== 'engine-thumper') {
      const bell = def.id === 'engine-frost' ? 0.9 : 0.68;
      pts = [[-r * bell, -h], [r * bell, -h], [r * 0.18, h * 0.2], [r * 0.5, h * 0.5], [r, h], [-r, h], [-r * 0.5, h * 0.5], [-r * 0.18, h * 0.2]];
    } else if (def.payload) {
      pts = [[-0.35, -h], [0.35, -h], [0.35, -0.1], [1.15, -0.1], [1.15, 0.3], [0.35, 0.3], [0.3, h], [-0.3, h], [-0.35, 0.3], [-1.15, 0.3], [-1.15, -0.1], [-0.35, -0.1]];
    } else {
      pts = [[-r, -h], [r, -h], [r, h], [-r, h]];
    }
    return flipped ? pts.map(([px, py]) => [px, -py] as [number, number]) : pts;
  }

  private drawBalance(s: RocketStats, x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    this.frame(x, y, w, h, 'BALANCE');
    if (!s.partCount) {
      this.text('side view appears here', x + w / 2, y + h / 2, 26, DIM, 'center');
      return;
    }
    const tone = s.stable ? CONFIG.colors.goodCss : s.gimbalAssist ? CONFIG.colors.warnCss : CONFIG.colors.badCss;
    this.text(s.stable ? 'STABLE' : s.gimbalAssist ? 'NEEDS GIMBAL' : 'UNSTABLE', x + w - 24, y + 46, 34, tone, 'right', 600);

    const tree = store.state.rocket;
    const areaX = x + 30;
    const areaY = y + 74;
    const areaW = w - 250;
    const areaH = h - 100;
    const b = s.bounds;
    const height = Math.max(1, b.maxY - b.minY);
    const scale = Math.min(areaH / (height + 1), areaW / (2 * b.maxR + 1.5));
    const cx = areaX + areaW / 2;
    const toX = (m: number) => cx + m * scale;
    const toY = (m: number) => areaY + areaH - 0.5 * scale - (m - b.minY) * scale;

    // ground line
    c.strokeStyle = DIM;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(areaX, toY(b.minY));
    c.lineTo(areaX + areaW, toY(b.minY));
    c.stroke();

    for (const uid of Object.keys(tree.nodes)) {
      const def = getDef(tree.nodes[uid].defId);
      const pl = s.layout[uid];
      if (!pl) continue;
      c.beginPath();
      if (def.control?.finArea) {
        // fin: triangle pointing away from the axis (edge-on fins draw as a line)
        const dir = Math.abs(pl.x) < 0.2 ? 0.08 : Math.sign(pl.x);
        c.moveTo(toX(pl.x), toY(pl.y + def.height / 2));
        c.lineTo(toX(pl.x + dir * 1.25), toY(pl.y - def.height / 2 + 0.5));
        c.lineTo(toX(pl.x + dir * 1.25), toY(pl.y - def.height / 2));
        c.lineTo(toX(pl.x), toY(pl.y - def.height / 2));
      } else {
        const pts = this.partOutline(def, pl.flipped);
        pts.forEach(([px, py], i) => {
          const sx = toX(pl.x + px);
          const sy = toY(pl.y + py);
          if (i === 0) c.moveTo(sx, sy);
          else c.lineTo(sx, sy);
        });
      }
      c.closePath();
      c.fillStyle = def.payload ? 'rgba(255,209,102,0.25)' : 'rgba(79,195,247,0.16)';
      c.fill();
      c.strokeStyle = BLUE;
      c.lineWidth = 2;
      c.stroke();
    }

    // centre of mass (solid dot) and centre of pressure / drag (circle)
    const lx = areaX + areaW + 26;
    const comY = toY(s.comY);
    const copY = toY(s.copY);
    c.fillStyle = '#eaf8ff';
    c.beginPath();
    c.arc(cx, comY, 11, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = tone;
    c.lineWidth = 5;
    c.beginPath();
    c.arc(cx, copY, 19, 0, Math.PI * 2);
    c.stroke();
    // leader lines + labels (kept apart so they never overlap)
    let ly1 = comY;
    let ly2 = copY;
    if (Math.abs(ly1 - ly2) < 44) {
      const mid = (ly1 + ly2) / 2;
      ly1 = mid + (comY <= copY ? -22 : 22);
      ly2 = mid + (comY <= copY ? 22 : -22);
    }
    c.lineWidth = 2;
    c.strokeStyle = '#eaf8ff';
    c.beginPath();
    c.moveTo(cx + 11, comY);
    c.lineTo(lx - 8, ly1);
    c.stroke();
    this.text('MASS', lx, ly1 + 9, 26, '#eaf8ff', 'left', 600);
    c.strokeStyle = tone;
    c.beginPath();
    c.moveTo(cx + 19, copY);
    c.lineTo(lx - 8, ly2);
    c.stroke();
    this.text('DRAG', lx, ly2 + 9, 26, tone, 'left', 600);

    this.text('Stable when the', lx, y + h - 92, 19, DIM);
    this.text('drag circle is', lx, y + h - 68, 19, DIM);
    this.text('below the mass', lx, y + h - 44, 19, DIM);
    this.text('dot.', lx, y + h - 20, 19, DIM);
  }

  private drawCost(s: RocketStats, x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    this.frame(x, y, w, h, store.state.story ? this.storyTitle : 'COST');
    const st = store.state;
    if (st.story) {
      // mission requirements of the current act
      const items = this.storyChecklist ? this.storyChecklist(s) : [];
      items.forEach(([label, ok], i) => {
        const cx = x + 24 + (i % 3) * 222;
        const cy = y + 46 + Math.floor(i / 3) * 34;
        this.text(ok ? '\u2713' : '\u2717', cx, cy, 24, ok ? CONFIG.colors.goodCss : CONFIG.colors.badCss, 'left', 700);
        this.text(label, cx + 26, cy, 20, ok ? '#eaf8ff' : DIM);
      });
      return;
    }
    if (isSandbox(st)) {
      this.text(`${formatCredits(s.cost)} cr`, x + w - 24, y + 48, 38, '#eaf8ff', 'right', 600);
      this.text('SANDBOX - UNLIMITED BUDGET', x + 24, y + 82, 22, DIM);
      return;
    }
    const over = s.cost > st.budget;
    this.text(`${formatCredits(s.cost)} / ${formatCredits(st.budget)} cr`, x + w - 24, y + 48, 36, over ? CONFIG.colors.badCss : '#eaf8ff', 'right', 600);
    const bx = x + 24;
    const bw = w - 300;
    c.fillStyle = FAINT;
    c.fillRect(bx, y + 64, bw, 18);
    c.fillStyle = over ? CONFIG.colors.badCss : BLUE;
    c.fillRect(bx, y + 64, bw * Math.min(1, s.cost / Math.max(1, st.budget)), 18);
    c.strokeStyle = DIM;
    c.strokeRect(bx, y + 64, bw, 18);
    this.text(`SPARE ${formatCredits(credits(st))} cr`, x + w - 24, y + 82, 24, CONFIG.colors.goodCss, 'right', 600);
  }

  private drawWarnings(s: RocketStats, x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    const errors = s.warnings.filter((wn) => wn.severity === 'error').length;
    this.frame(x, y, w, h, 'CHECKLIST');
    if (!s.partCount) {
      this.text(store.state.story ? 'Scavenge parts around the facility and build the rocket here.' : 'Buy parts at the terminal, carry them here and build your rocket by hand.', x + 250, y + 44, 26, DIM);
      return;
    }
    if (!s.warnings.length) {
      this.text('ALL CHECKS PASSED - READY FOR THE PAD', x + 250, y + 46, 30, CONFIG.colors.goodCss, 'left', 600);
      return;
    }
    this.text(errors ? `${errors} PROBLEM${errors > 1 ? 'S' : ''} TO FIX` : 'CAUTION', x + 250, y + 44, 26, errors ? CONFIG.colors.badCss : CONFIG.colors.warnCss, 'left', 600);
    const list = s.warnings.slice(0, 4);
    const colW = (w - 60) / 2;
    list.forEach((wn, i) => {
      const col = wn.severity === 'error' ? CONFIG.colors.badCss : CONFIG.colors.warnCss;
      const wx = x + 30 + (i % 2) * colW;
      const wy = y + 84 + Math.floor(i / 2) * 36;
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(wx + 10, wy - 20);
      c.lineTo(wx + 22, wy);
      c.lineTo(wx - 2, wy);
      c.closePath();
      c.fill();
      let t = wn.text;
      c.font = `400 23px ${FONT}`;
      while (c.measureText(t).width > colW - 60 && t.length > 10) t = `${t.slice(0, -4)}...`;
      this.text(t, wx + 34, wy, 23, col);
    });
    if (s.warnings.length > 4) this.text(`+${s.warnings.length - 4} more`, x + w - 24, y + 44, 22, DIM, 'right');
  }
}
