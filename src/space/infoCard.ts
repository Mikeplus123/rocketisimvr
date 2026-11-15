/** Info card for NASA objects: one canvas panel, shown in the world (never head-locked) after a 0.3 s aim dwell. */
import * as THREE from 'three';
import { cardLines, type NasaObject } from './nasaObjects';

const FONT = '"Arial Narrow", "Roboto Condensed", Arial, sans-serif';
const W = 768;
const H = 480;

export class InfoCard {
  readonly mesh: THREE.Mesh;
  private g: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  shown: string | null = null;

  /** `width` in metres. */
  constructor(width = 0.42) {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    this.g = cv.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, (width * H) / W), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }));
    this.mesh.renderOrder = 997;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  private wrap(text: string, maxW: number): string[] {
    const g = this.g;
    const out: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (g.measureText(t).width > maxW && line) {
        out.push(line);
        line = word;
      } else line = t;
    }
    if (line) out.push(line);
    return out;
  }

  show(o: NasaObject): void {
    this.mesh.visible = true;
    if (this.shown === o.id) return;
    this.shown = o.id;
    const g = this.g;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(6,20,30,0.92)';
    g.beginPath();
    g.roundRect(4, 4, W - 8, H - 8, 26);
    g.fill();
    g.strokeStyle = '#4fc3f7';
    g.lineWidth = 4;
    g.stroke();
    g.fillStyle = '#ffffff';
    g.textBaseline = 'top';
    g.font = `bold 46px ${FONT}`;
    g.fillText(o.name, 30, 26, W - 60);
    g.fillStyle = '#4fc3f7';
    g.fillRect(30, 84, W - 60, 3);
    let y = 104;
    const lines = cardLines(o);
    lines.forEach((l, i) => {
      const fact = i === lines.length - 1;
      g.font = `${fact ? 'italic ' : ''}32px ${FONT}`;
      g.fillStyle = fact ? '#ffe9a8' : '#d8f1ff';
      if (fact) y += 10;
      for (const w of this.wrap(l, W - 60)) {
        g.fillText(w, 30, y);
        y += 40;
      }
    });
    g.font = `20px ${FONT}`;
    g.fillStyle = '#7fa6ba';
    g.fillText(`NASA: ${o.source.replace('https://', '').split('/')[0]}`, 30, H - 40);
    this.tex.needsUpdate = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }
}
