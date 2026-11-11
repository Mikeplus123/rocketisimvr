/**
 * Procedural canvas textures (no downloaded assets): panel lines, rivets,
 * foam, brushed metal, carbon weave, concrete, hazard stripes, stencil text.
 */
import * as THREE from 'three';

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/** Deterministic pseudo-random generator so textures look the same every run. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finish(canvas: HTMLCanvasElement, srgb: boolean, repeat = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Fills a canvas with tileable soft grey noise (used as a height map). */
function noiseFill(ctx: CanvasRenderingContext2D, size: number, seed: number, octaves: number[], base = 128, amp = 60): void {
  const r = rng(seed);
  ctx.fillStyle = `rgb(${base},${base},${base})`;
  ctx.fillRect(0, 0, size, size);
  for (const cell of octaves) {
    const n = Math.ceil(size / cell);
    const [tmp, tctx] = makeCanvas(n, n);
    const img = tctx.createImageData(n, n);
    for (let i = 0; i < n * n; i++) {
      const v = Math.floor(128 + (r() - 0.5) * 2 * amp);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    ctx.globalAlpha = 0.5;
    ctx.imageSmoothingEnabled = true;
    // Draw 3x3 so bilinear filtering wraps cleanly at the edges.
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) ctx.drawImage(tmp, ox * size, oy * size, size, size);
  }
  ctx.globalAlpha = 1;
}

/** Converts a greyscale height canvas into a tangent-space normal map. */
export function heightToNormal(height: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const w = height.width;
  const h = height.height;
  const src = height.getContext('2d')!.getImageData(0, 0, w, h).data;
  const [out, octx] = makeCanvas(w, h);
  const img = octx.createImageData(w, h);
  const at = (x: number, y: number) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      img.data[i] = (-dx / len) * 127.5 + 127.5;
      img.data[i + 1] = (dy / len) * 127.5 + 127.5;
      img.data[i + 2] = (1 / len) * 127.5 + 127.5;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

export interface TexSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap?: THREE.Texture;
}

/** Painted metal skin: panel seams + rivet rows. One tile = 2.5 m. */
export function panelTextures(): TexSet {
  const S = 512;
  const r = rng(11);
  const [hc, h] = makeCanvas(S, S);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  const [ac, a] = makeCanvas(S, S);
  a.fillStyle = '#ffffff';
  a.fillRect(0, 0, S, S);
  // faint vertical grime streaks
  for (let i = 0; i < 90; i++) {
    const x = r() * S;
    const w = 1 + r() * 5;
    a.fillStyle = `rgba(110,115,120,${0.012 + r() * 0.03})`;
    a.fillRect(x, 0, w, S);
  }
  const rows = 2;
  const cols = 4;
  h.strokeStyle = '#3a3a3a';
  h.lineWidth = 3;
  a.strokeStyle = 'rgba(70,76,84,0.55)';
  a.lineWidth = 1.5;
  for (let j = 0; j < rows; j++) {
    const y = (j / rows) * S + 2;
    for (const c of [h, a]) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(S, y);
      c.stroke();
    }
    for (let i = 0; i < cols; i++) {
      const x = ((i + (j % 2) * 0.5) / cols) * S + 2;
      for (const c of [h, a]) {
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y + S / rows);
        c.stroke();
      }
      // rivets beside vertical seams
      for (let k = 0; k < 10; k++) {
        const ry = y + ((k + 0.5) / 10) * (S / rows);
        for (const off of [-9, 9]) {
          h.fillStyle = '#c8c8c8';
          h.beginPath();
          h.arc(x + off, ry, 2.2, 0, Math.PI * 2);
          h.fill();
          a.fillStyle = 'rgba(90,96,104,0.25)';
          a.beginPath();
          a.arc(x + off, ry, 2, 0, Math.PI * 2);
          a.fill();
        }
      }
    }
    // rivets along horizontal seams
    for (let k = 0; k < 40; k++) {
      const rx = ((k + 0.5) / 40) * S;
      for (const off of [-8, 8]) {
        h.fillStyle = '#c8c8c8';
        h.beginPath();
        h.arc(rx, y + off, 2.2, 0, Math.PI * 2);
        h.fill();
      }
    }
  }
  return { map: finish(ac, true), normalMap: finish(heightToNormal(hc, 2.2), false) };
}

/** Spray-on foam insulation: lumpy orange. */
export function foamTextures(): TexSet {
  const S = 256;
  const [hc, h] = makeCanvas(S, S);
  noiseFill(h, S, 23, [4, 9, 22], 128, 90);
  const [ac, a] = makeCanvas(S, S);
  noiseFill(a, S, 29, [6, 30, 64], 128, 70);
  // tint the grey noise into foam orange
  const img = a.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = img.data[i] / 255;
    img.data[i] = 150 + v * 80;
    img.data[i + 1] = 62 + v * 52;
    img.data[i + 2] = 18 + v * 30;
  }
  a.putImageData(img, 0, 0);
  // spray pass seams
  h.strokeStyle = 'rgba(40,40,40,0.5)';
  h.lineWidth = 2;
  for (let y = 0; y < S; y += S / 4) {
    h.beginPath();
    h.moveTo(0, y + 1);
    h.lineTo(S, y + 1);
    h.stroke();
  }
  return { map: finish(ac, true), normalMap: finish(heightToNormal(hc, 3.0), false) };
}

/** Brushed aluminium: fine horizontal streaks. */
export function brushedTextures(): TexSet {
  const S = 256;
  const r = rng(41);
  const [ac, a] = makeCanvas(S, S);
  a.fillStyle = '#d0d0d0';
  a.fillRect(0, 0, S, S);
  const [hc, h] = makeCanvas(S, S);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  for (let i = 0; i < 700; i++) {
    const y = r() * S;
    const v = Math.floor(150 + r() * 105);
    a.fillStyle = `rgba(${v},${v},${v},0.22)`;
    a.fillRect(0, y, S, 1);
    const g = Math.floor(90 + r() * 80);
    h.fillStyle = `rgba(${g},${g},${g},0.5)`;
    h.fillRect(0, y, S, 1);
  }
  return { map: finish(ac, true), normalMap: finish(heightToNormal(hc, 0.7), false) };
}

/** Carbon-fibre weave. */
export function carbonTextures(): TexSet {
  const S = 256;
  const n = 16;
  const cell = S / n;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const over = (i + j) % 2 === 0;
      const g = a.createLinearGradient(i * cell, j * cell, over ? (i + 1) * cell : i * cell, over ? j * cell : (j + 1) * cell);
      g.addColorStop(0, '#2b2e33');
      g.addColorStop(0.5, '#5a5f68');
      g.addColorStop(1, '#2b2e33');
      a.fillStyle = g;
      a.fillRect(i * cell, j * cell, cell, cell);
      const hg = h.createLinearGradient(i * cell, j * cell, over ? (i + 1) * cell : i * cell, over ? j * cell : (j + 1) * cell);
      hg.addColorStop(0, '#606060');
      hg.addColorStop(0.5, '#a8a8a8');
      hg.addColorStop(1, '#606060');
      h.fillStyle = hg;
      h.fillRect(i * cell, j * cell, cell, cell);
    }
  }
  return { map: finish(ac, true), normalMap: finish(heightToNormal(hc, 1.2), false) };
}

/** Polished concrete floor tile (one tile = 6 m) with expansion joints. */
export function concreteTextures(): TexSet {
  const S = 1024;
  const r = rng(77);
  const [ac, a] = makeCanvas(S, S);
  noiseFill(a, S, 5, [3, 14, 60, 240], 150, 34);
  // large soft stains
  for (let i = 0; i < 26; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 30 + r() * 120;
    const g = a.createRadialGradient(x, y, 0, x, y, rad);
    const dark = r() > 0.5;
    g.addColorStop(0, dark ? 'rgba(60,62,66,0.10)' : 'rgba(225,228,230,0.09)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    a.fillStyle = g;
    a.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const [hc, h] = makeCanvas(S, S);
  noiseFill(h, S, 9, [2, 6], 128, 26);
  // expansion joints every half tile
  for (const c of [a, h]) {
    c.strokeStyle = c === a ? 'rgba(52,55,60,0.75)' : '#303030';
    c.lineWidth = c === a ? 3 : 5;
    for (const p of [1.5, S / 2 + 1.5]) {
      c.beginPath();
      c.moveTo(p, 0);
      c.lineTo(p, S);
      c.moveTo(0, p);
      c.lineTo(S, p);
      c.stroke();
    }
  }
  // roughness: mostly smooth with scuffed patches
  const [rc, rr] = makeCanvas(256, 256);
  noiseFill(rr, 256, 13, [8, 40, 120], 132, 55);
  return {
    map: finish(ac, true),
    normalMap: finish(heightToNormal(hc, 1.1), false),
    roughnessMap: finish(rc, false),
  };
}

/** Corrugated wall cladding (one tile = 4 m wide, ribs vertical). */
export function corrugatedTextures(): TexSet {
  const S = 512;
  const [hc, h] = makeCanvas(S, S);
  const ribs = 16;
  const img = h.createImageData(S, S);
  for (let x = 0; x < S; x++) {
    const t = ((x / S) * ribs) % 1;
    // trapezoid rib profile
    const v = t < 0.15 ? t / 0.15 : t < 0.5 ? 1 : t < 0.65 ? 1 - (t - 0.5) / 0.15 : 0;
    for (let y = 0; y < S; y++) {
      const i = (y * S + x) * 4;
      const seam = y % 256 < 3 ? 0.4 : 1;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 60 + v * 150 * seam;
      img.data[i + 3] = 255;
    }
  }
  h.putImageData(img, 0, 0);
  const [ac, a] = makeCanvas(S, S);
  noiseFill(a, S, 3, [40, 160], 236, 12);
  const r = rng(8);
  for (let i = 0; i < 60; i++) {
    a.fillStyle = `rgba(120,126,134,${0.02 + r() * 0.04})`;
    a.fillRect(r() * S, 0, 2 + r() * 6, S);
  }
  a.fillStyle = 'rgba(90,96,104,0.25)';
  a.fillRect(0, 0, S, 2);
  a.fillRect(0, 256, S, 2);
  return { map: finish(ac, true), normalMap: finish(heightToNormal(hc, 2.4), false) };
}

/** Yellow / black diagonal hazard stripes. */
export function hazardTexture(): THREE.Texture {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#f2b705';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#15171a';
  for (let i = -2; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 64, 0);
    ctx.lineTo(i * 64 + 32, 0);
    ctx.lineTo(i * 64 + 32 + S, S);
    ctx.lineTo(i * 64 + S, S);
    ctx.closePath();
    ctx.fill();
  }
  return finish(c, true);
}

/**
 * Nozzle heat tint: v = 1 at the throat end, 0 at the exit.
 * Gold / purple / blue discolouration near the throat fading to dark metal.
 */
export function heatGradientTexture(): THREE.Texture {
  const [c, ctx] = makeCanvas(8, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256); // canvas top = v 1 = throat
  g.addColorStop(0.0, '#8a6a3a');
  g.addColorStop(0.07, '#b98a3e');
  g.addColorStop(0.15, '#8d5a7a');
  g.addColorStop(0.24, '#4d5f9c');
  g.addColorStop(0.36, '#56606e');
  g.addColorStop(1.0, '#3d4249');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 256);
  const t = finish(c, true, false);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Solar cell grid. */
export function solarTexture(): THREE.Texture {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#0c1a3a';
  ctx.fillRect(0, 0, S, S);
  const n = 4;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const g = ctx.createLinearGradient(i * 64, j * 64, i * 64 + 64, j * 64 + 64);
      g.addColorStop(0, '#16306a');
      g.addColorStop(1, '#0b1838');
      ctx.fillStyle = g;
      ctx.fillRect(i * 64 + 2, j * 64 + 2, 60, 60);
      ctx.strokeStyle = 'rgba(190,205,230,0.5)';
      ctx.lineWidth = 1;
      for (let k = 1; k < 4; k++) {
        ctx.beginPath();
        ctx.moveTo(i * 64 + 2, j * 64 + k * 16);
        ctx.lineTo(i * 64 + 62, j * 64 + k * 16);
        ctx.stroke();
      }
    }
  }
  return finish(c, true);
}

/** Crinkled foil height noise -> normal map (gold insulation blankets). */
export function foilNormal(): THREE.Texture {
  const S = 256;
  const [hc, h] = makeCanvas(S, S);
  noiseFill(h, S, 51, [5, 11, 27], 128, 110);
  return finish(heightToNormal(hc, 4.5), false);
}

const textCache = new Map<string, THREE.Texture>();

/** Stencil text on a transparent background. Aspect ratio is in userData. */
export function textTexture(text: string, color = '#16181c', opts: { box?: boolean; font?: string } = {}): THREE.Texture {
  const key = `${text}|${color}|${opts.box ? 1 : 0}|${opts.font ?? ''}`;
  const cached = textCache.get(key);
  if (cached) return cached;
  const H = 96;
  const font = opts.font ?? `700 ${H * 0.72}px "Arial Narrow", "Segoe UI", Arial, sans-serif`;
  const [m, mctx] = makeCanvas(4, 4);
  mctx.font = font;
  const w = Math.ceil(mctx.measureText(text).width) + 36;
  void m;
  const [c, ctx] = makeCanvas(w, H);
  ctx.clearRect(0, 0, w, H);
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = color;
  ctx.fillText(text, w / 2, H / 2 + 3);
  if (opts.box) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, H - 10);
  }
  // stencil bridges: thin gaps through the letters
  ctx.globalCompositeOperation = 'destination-out';
  if (!opts.font) for (let x = 30; x < w; x += 46) ctx.fillRect(x, 12, 2, H - 24);
  ctx.globalCompositeOperation = 'source-over';
  const tex = finish(c, true, false);
  tex.userData = { aspect: w / H };
  textCache.set(key, tex);
  return tex;
}
