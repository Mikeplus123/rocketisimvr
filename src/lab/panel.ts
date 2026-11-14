/**
 * A canvas-textured board with clickable regions: wrist menu, money counter,
 * paper boards, cockpit displays. One draw call, redrawn only on change.
 */
import * as THREE from 'three';

export interface Region {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const _inv = new THREE.Matrix4();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();

export class Panel {
  readonly mesh: THREE.Mesh;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly tex: THREE.CanvasTexture;
  regions: Region[] = [];

  /** @param paper lit material (reacts to the room light) instead of a self-lit screen */
  constructor(readonly wM: number, readonly hM: number, readonly pw: number, readonly ph: number, paper = false, transparent = false) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const mat = paper
      ? new THREE.MeshStandardMaterial({ map: this.tex, color: 0xc4c4c4, roughness: 0.95, side: THREE.DoubleSide })
      : new THREE.MeshBasicMaterial({ map: this.tex, transparent, side: THREE.DoubleSide, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(wM, hM), mat);
  }

  redraw(fn: (c: CanvasRenderingContext2D, p: Panel) => void): void {
    this.regions = [];
    fn(this.ctx, this);
    this.tex.needsUpdate = true;
  }

  /** Draws a rounded button and registers it. */
  button(id: string, x: number, y: number, w: number, h: number, text: string, on = false, color = '#1d6f9c'): void {
    const c = this.ctx;
    c.fillStyle = on ? '#ffb347' : color;
    c.beginPath();
    c.roundRect(x, y, w, h, 12);
    c.fill();
    c.fillStyle = on ? '#1a1206' : '#ffffff';
    c.font = `600 ${Math.round(h * 0.45)}px 'Segoe UI', sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, x + w / 2, y + h / 2 + 1);
    this.regions.push({ id, x, y, w, h });
  }

  /** Ray (world) against the board. Returns the distance and the region under it (if any). */
  hit(origin: THREE.Vector3, dir: THREE.Vector3, maxT = 6): { id: string | null; t: number } | null {
    if (!this.mesh.visible) return null;
    _inv.copy(this.mesh.matrixWorld).invert();
    _o.copy(origin).applyMatrix4(_inv);
    _d.copy(dir).transformDirection(_inv);
    if (Math.abs(_d.z) < 1e-5) return null;
    const tl = -_o.z / _d.z;
    if (tl <= 0) return null;
    const x = _o.x + _d.x * tl;
    const y = _o.y + _d.y * tl;
    if (Math.abs(x) > this.wM / 2 || Math.abs(y) > this.hM / 2) return null;
    // local -> world distance (uniform scale assumed)
    const t = tl * this.mesh.getWorldScale(_d).x;
    if (t > maxT) return null;
    const px = (x / this.wM + 0.5) * this.pw;
    const py = (0.5 - y / this.hM) * this.ph;
    const r = this.regions.find((q) => px >= q.x && px <= q.x + q.w && py >= q.y && py <= q.y + q.h);
    return { id: r?.id ?? null, t };
  }
}

/** Word-wrapped text; returns the y after the last line. */
export function wrapText(c: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineH: number, maxLines = 99): number {
  let line = '';
  let n = 0;
  for (const w of text.split(' ')) {
    const t = line ? `${line} ${w}` : w;
    if (c.measureText(t).width > width && line) {
      c.fillText(line, x, y);
      y += lineH;
      line = w;
      if (++n >= maxLines) return y;
    } else line = t;
  }
  if (line) {
    c.fillText(line, x, y);
    y += lineH;
  }
  return y;
}
