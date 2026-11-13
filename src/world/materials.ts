/**
 * THE material library (single source of truth, see docs/STYLE.md).
 *
 * ~15 base materials + grime / trim variants, created once and shared by every
 * mesh. `worldMaterial()` and the part `materials()` are aliases into this
 * library, so procedural models, rocket parts and downloaded models all match.
 */
import * as THREE from 'three';
import {
  brushedTextures, concreteTextures, foamTextures, hazardTexture, heightToNormal, makeCanvas, panelTextures, rng,
} from '../parts/textures';

export const PALETTE = {
  enamel: 0xf1f1ec,
  lightGray: 0xb4bac0,
  graphite: 0x2f3338,
  steel: 0xb9bec4,
  darkMetal: 0x2c3036,
  orange: 0xe8601c,
  yellow: 0xf2b705,
  red: 0xc8281c,
  blue: 0x4fc3f7,
  rubber: 0x141517,
  concrete: 0x8f949a,
} as const;

/** Metres per texture tile (shared tiling scale per material). */
export const TILE = { concrete: 4, asphalt: 3, panel: 2, trim: 2, fabric: 0.25 } as const;

export type KitMat =
  | 'enamelWhite' | 'paintGray' | 'graphite' | 'brushedSteel' | 'darkMetal' | 'rubber' | 'glass' | 'glassClear'
  | 'screen' | 'warnLight' | 'lampWarm' | 'ledStrip' | 'concrete' | 'asphalt' | 'foamOrange' | 'hazard' | 'fabric'
  | 'safetyOrange' | 'safetyYellow' | 'emergencyRed' | 'accentBlue' | 'enamelGrime' | 'grayGrime'
  | 'trim' | 'trimGray' | 'trimGraphite' | 'chainlink' | 'emblem' | 'cabinWhite' | 'cabinGray';

// ---------------------------------------------------------------- trim sheet
const S = 1024;
/** Strips of the trim sheet (pixel rows). U tiles (2 m per repeat), V is clamped inside a strip. */
const STRIPS = { panel: [0, 256], vent: [256, 384], hazard: [384, 512], stencil: [512, 640], rib: [640, 768], orange: [768, 896], plain: [896, 1024] } as const;
export type TrimStrip = keyof typeof STRIPS;
/** v range [bottom, top] of each strip (a few pixels inset against mip bleeding). */
export const TRIM = Object.fromEntries(
  Object.entries(STRIPS).map(([k, [y0, y1]]) => [k, [1 - (y1 - 6) / S, 1 - (y0 + 6) / S]]),
) as Record<TrimStrip, [number, number]>;

/** The facility emblem: ring, rising chevron, star. */
export function drawEmblem(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  c.save();
  c.strokeStyle = c.fillStyle = color;
  c.lineWidth = r * 0.14;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.stroke();
  c.lineWidth = r * 0.2;
  c.lineJoin = 'miter';
  c.beginPath();
  c.moveTo(x - r * 0.55, y + r * 0.42);
  c.lineTo(x, y - r * 0.28);
  c.lineTo(x + r * 0.55, y + r * 0.42);
  c.stroke();
  c.beginPath();
  c.arc(x, y - r * 0.62, r * 0.11, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

let sheet: { map: THREE.Texture; normalMap: THREE.Texture } | null = null;
function trimSheet(): { map: THREE.Texture; normalMap: THREE.Texture } {
  if (sheet) return sheet;
  const [cv, c] = makeCanvas(S, S);
  const [hv, h] = makeCanvas(S, S);
  const r = rng(11);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  const seam = (x0: number, y0: number, x1: number, y1: number) => {
    c.strokeStyle = 'rgba(20,22,26,0.6)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x0 + 2, y0 + 2);
    c.lineTo(x1 + 2, y1 + 2);
    c.stroke();
    h.strokeStyle = '#303030';
    h.lineWidth = 3;
    h.beginPath();
    h.moveTo(x0, y0);
    h.lineTo(x1, y1);
    h.stroke();
  };
  const bolt = (x: number, y: number, rad = 4) => {
    c.fillStyle = 'rgba(30,32,36,0.55)';
    c.beginPath();
    c.arc(x, y, rad, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(235,238,240,0.9)';
    c.beginPath();
    c.arc(x - 0.8, y - 0.8, rad * 0.55, 0, Math.PI * 2);
    c.fill();
    h.fillStyle = '#e0e0e0';
    h.beginPath();
    h.arc(x, y, rad, 0, Math.PI * 2);
    h.fill();
  };
  const wear = (y0: number, y1: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const x = r() * S;
      const edge = r() < 0.5 ? y0 + r() * 14 : y1 - r() * 14;
      c.strokeStyle = `rgba(70,62,52,${0.05 + r() * 0.12})`;
      c.lineWidth = 1 + r() * 2;
      c.beginPath();
      c.moveTo(x, edge);
      c.lineTo(x + (r() - 0.5) * 60, edge + (r() - 0.5) * 5);
      c.stroke();
    }
    for (let i = 0; i < n * 2; i++) {
      c.fillStyle = `rgba(40,40,44,${r() * 0.035})`;
      c.fillRect(r() * S, y0 + r() * (y1 - y0), 20 + r() * 80, 2 + r() * 10);
    }
  };
  const stencil = (text: string, y: number, px: number, color: string) => {
    c.fillStyle = color;
    c.font = `800 ${px}px "Arial Narrow", "Segoe UI", Arial, sans-serif`;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillText(text, 96, y);
  };
  // ---- panel: seams every 0.5 m, bolts along the edges
  let [y0, y1]: readonly [number, number] = STRIPS.panel;
  c.fillStyle = '#ffffff';
  c.fillRect(0, y0, S, y1 - y0);
  wear(y0, y1, 70);
  for (let x = 0; x < S; x += 256) {
    seam(x + 1, y0, x + 1, y1);
    for (const by of [y0 + 22, y1 - 22]) for (const bx of [x + 18, x + 238]) bolt(bx, by);
  }
  seam(0, y0 + 2, S, y0 + 2);
  seam(0, y1 - 3, S, y1 - 3);
  // ---- vent: louvre panels
  [y0, y1] = STRIPS.vent;
  c.fillStyle = '#ffffff';
  c.fillRect(0, y0, S, y1 - y0);
  for (let x = 0; x < S; x += 256) {
    seam(x + 1, y0, x + 1, y1);
    c.fillStyle = 'rgba(30,32,36,0.25)';
    c.fillRect(x + 28, y0 + 16, 200, y1 - y0 - 32);
    for (let y = y0 + 22; y < y1 - 22; y += 11) {
      c.fillStyle = 'rgba(12,13,15,0.85)';
      c.fillRect(x + 34, y, 188, 6);
      c.fillStyle = 'rgba(255,255,255,0.55)';
      c.fillRect(x + 34, y + 6, 188, 2);
      h.fillStyle = '#202020';
      h.fillRect(x + 34, y, 188, 6);
      h.fillStyle = '#c0c0c0';
      h.fillRect(x + 34, y + 6, 188, 3);
    }
    for (const [bx, by] of [[x + 16, y0 + 14], [x + 240, y0 + 14], [x + 16, y1 - 14], [x + 240, y1 - 14]]) bolt(bx, by, 3);
  }
  // ---- hazard stripes
  [y0, y1] = STRIPS.hazard;
  c.save();
  c.beginPath();
  c.rect(0, y0, S, y1 - y0);
  c.clip();
  c.fillStyle = '#f2b705';
  c.fillRect(0, y0, S, y1 - y0);
  c.fillStyle = '#17181a';
  for (let x = -256; x < S + 256; x += 64) {
    c.beginPath();
    c.moveTo(x, y1);
    c.lineTo(x + 32, y1);
    c.lineTo(x + 32 + (y1 - y0), y0);
    c.lineTo(x + (y1 - y0), y0);
    c.fill();
  }
  c.restore();
  // ---- stencil band
  [y0, y1] = STRIPS.stencil;
  c.fillStyle = '#ffffff';
  c.fillRect(0, y0, S, y1 - y0);
  wear(y0, y1, 30);
  drawEmblem(c, 48, (y0 + y1) / 2, 30, '#2f3338');
  stencil('MERIDIAN LAUNCH COMPLEX  ·  LC-1  ·  PN 0417-A  ·  CAUTION', (y0 + y1) / 2, 40, '#2f3338');
  seam(0, y0 + 2, S, y0 + 2);
  seam(0, y1 - 3, S, y1 - 3);
  // ---- ribs
  [y0, y1] = STRIPS.rib;
  c.fillStyle = '#ffffff';
  c.fillRect(0, y0, S, y1 - y0);
  for (let x = 0; x < S; x += 32) {
    c.fillStyle = 'rgba(20,22,26,0.3)';
    c.fillRect(x, y0, 5, y1 - y0);
    c.fillStyle = 'rgba(255,255,255,0.6)';
    c.fillRect(x + 5, y0, 2, y1 - y0);
    const g = h.createLinearGradient(x, 0, x + 32, 0);
    g.addColorStop(0, '#404040');
    g.addColorStop(0.5, '#c0c0c0');
    g.addColorStop(1, '#404040');
    h.fillStyle = g;
    h.fillRect(x, y0, 32, y1 - y0);
  }
  // ---- safety orange band with stencils
  [y0, y1] = STRIPS.orange;
  c.fillStyle = '#e8601c';
  c.fillRect(0, y0, S, y1 - y0);
  c.fillStyle = '#f4f4f0';
  c.fillRect(0, y0 + 10, S, 5);
  c.fillRect(0, y1 - 15, S, 5);
  stencil('NO STEP  ·  LIFT POINT  ·  KEEP CLEAR  ·  NO STEP  ·  LIFT POINT', (y0 + y1) / 2, 38, '#f4f4f0');
  wear(y0, y1, 40);
  // ---- plain with rivet rows
  [y0, y1] = STRIPS.plain;
  c.fillStyle = '#ffffff';
  c.fillRect(0, y0, S, y1 - y0);
  wear(y0, y1, 60);
  for (let x = 16; x < S; x += 64) {
    bolt(x, y0 + 14, 3);
    bolt(x, y1 - 14, 3);
  }
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(heightToNormal(hv, 2.2));
  for (const t of [map, normalMap]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 8;
  }
  sheet = { map, normalMap };
  return sheet;
}

function canvasTex(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void, repeat = true): THREE.CanvasTexture {
  const [cv, c] = makeCanvas(size, size);
  draw(c, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function grimeTex(): THREE.Texture {
  return canvasTex(512, (c, s) => {
    const r = rng(23);
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 260; i++) {
      const x = r() * s;
      const len = 30 + r() * 220;
      const g = c.createLinearGradient(0, 0, 0, len);
      g.addColorStop(0, `rgba(58,50,40,${0.05 + r() * 0.16})`);
      g.addColorStop(1, 'rgba(58,50,40,0)');
      c.fillStyle = g;
      c.save();
      c.translate(x, r() * s * 0.7);
      c.fillRect(0, 0, 2 + r() * 9, len);
      c.restore();
    }
    for (let i = 0; i < 500; i++) {
      c.fillStyle = `rgba(40,38,34,${r() * 0.07})`;
      c.beginPath();
      c.arc(r() * s, r() * s, 2 + r() * 22, 0, Math.PI * 2);
      c.fill();
    }
  });
}

function asphaltTex(): THREE.Texture {
  return canvasTex(256, (c, s) => {
    const r = rng(9);
    c.fillStyle = '#3a3b3d';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const v = 30 + Math.floor(r() * 60);
      c.fillStyle = `rgb(${v},${v},${v + 2})`;
      c.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2);
    }
  });
}

function fabricTex(): THREE.Texture {
  return canvasTex(64, (c, s) => {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 4) {
      for (let x = 0; x < s; x += 4) {
        c.fillStyle = (x + y) % 8 === 0 ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.06)';
        c.fillRect(x, y, 2, 2);
      }
    }
  });
}

function chainTex(): THREE.Texture {
  return canvasTex(128, (c, s) => {
    c.clearRect(0, 0, s, s);
    c.strokeStyle = 'rgba(175,180,186,1)';
    c.lineWidth = 3;
    for (let i = -s; i < s * 2; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + s, s);
      c.moveTo(i + s, 0);
      c.lineTo(i, s);
      c.stroke();
    }
  });
}

function emblemTex(): THREE.Texture {
  const [cv, c] = makeCanvas(512, 256);
  drawEmblem(c, 128, 128, 88, '#2f3338');
  c.fillStyle = '#2f3338';
  c.font = '800 54px "Arial Narrow", "Segoe UI", Arial, sans-serif';
  c.textBaseline = 'middle';
  c.fillText('MERIDIAN', 244, 104);
  c.font = '700 26px "Segoe UI", Arial, sans-serif';
  c.fillText('LAUNCH COMPLEX', 246, 156);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ------------------------------------------------------------------ library
let lib: Record<KitMat, THREE.Material> | null = null;

export function LIB(): Record<KitMat, THREE.Material> {
  if (lib) return lib;
  const P = PALETTE;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const panel = panelTextures();
  const brushed = brushedTextures();
  const foam = foamTextures();
  const concrete = concreteTextures();
  const trim = trimSheet();
  const grime = grimeTex();
  const ns = new THREE.Vector2(0.6, 0.6);
  lib = {
    enamelWhite: std({ color: P.enamel, map: panel.map, normalMap: panel.normalMap, roughness: 0.4, metalness: 0.08 }),
    paintGray: std({ color: P.lightGray, roughness: 0.55, metalness: 0.25 }),
    graphite: std({ color: P.graphite, roughness: 0.6, metalness: 0.35 }),
    brushedSteel: std({ color: P.steel, map: brushed.map, normalMap: brushed.normalMap, roughness: 0.36, metalness: 0.92 }),
    darkMetal: std({ color: P.darkMetal, roughness: 0.46, metalness: 0.85 }),
    rubber: std({ color: P.rubber, roughness: 0.92, metalness: 0 }),
    glass: std({ color: 0x0a0e13, roughness: 0.08, metalness: 0.7, envMapIntensity: 1.6 }),
    glassClear: std({ color: 0x9fb4c4, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.14, depthWrite: false }),
    screen: std({ color: 0x06121a, emissive: P.blue, emissiveIntensity: 1.5, roughness: 0.3 }),
    warnLight: std({ color: 0x3a1c00, emissive: 0xff8a1f, emissiveIntensity: 3.5, roughness: 0.4 }),
    lampWarm: std({ color: 0xffffff, emissive: 0xffe2b8, emissiveIntensity: 3.2, roughness: 0.6 }),
    ledStrip: std({ color: 0xffffff, emissive: 0xdfeeff, emissiveIntensity: 2.2, roughness: 0.5 }),
    concrete: std({ color: P.concrete, map: concrete.map, normalMap: concrete.normalMap, roughness: 0.9, metalness: 0, normalScale: new THREE.Vector2(0.5, 0.5) }),
    asphalt: std({ color: 0xb0b0b0, map: asphaltTex(), roughness: 0.95, metalness: 0 }),
    foamOrange: std({ color: 0xffffff, map: foam.map, normalMap: foam.normalMap, roughness: 0.95, metalness: 0 }),
    hazard: std({ color: 0xffffff, map: hazardTexture(), roughness: 0.6, metalness: 0.1 }),
    fabric: std({ color: 0x3a3e44, map: fabricTex(), roughness: 1, metalness: 0 }),
    safetyOrange: std({ color: P.orange, roughness: 0.5, metalness: 0.2 }),
    safetyYellow: std({ color: P.yellow, roughness: 0.5, metalness: 0.3 }),
    emergencyRed: std({ color: P.red, roughness: 0.5, metalness: 0.15 }),
    accentBlue: std({ color: 0x1c4f6e, emissive: P.blue, emissiveIntensity: 0.35, roughness: 0.45, metalness: 0.2 }),
    enamelGrime: std({ color: 0xdcdcd4, map: grime, roughness: 0.62, metalness: 0.05 }),
    grayGrime: std({ color: 0x8e949a, map: grime, roughness: 0.7, metalness: 0.2 }),
    trim: std({ color: 0xffffff, map: trim.map, normalMap: trim.normalMap, normalScale: ns, roughness: 0.5, metalness: 0.1 }),
    trimGray: std({ color: P.lightGray, map: trim.map, normalMap: trim.normalMap, normalScale: ns, roughness: 0.55, metalness: 0.25 }),
    trimGraphite: std({ color: 0x565c64, map: trim.map, normalMap: trim.normalMap, normalScale: ns, roughness: 0.6, metalness: 0.35 }),
    // capsule interior: the same enamel, darker albedo (outside lights shine through the hull unshadowed)
    cabinWhite: std({ color: 0x7c7f82, map: panel.map, normalMap: panel.normalMap, roughness: 0.5, metalness: 0.05 }),
    cabinGray: std({ color: 0x45494e, roughness: 0.6, metalness: 0.2 }),
    chainlink: std({ color: 0xffffff, map: chainTex(), transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.4 }),
    emblem: std({ color: 0xffffff, map: emblemTex(), transparent: true, alphaTest: 0.3, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
  };
  for (const [k, m] of Object.entries(lib)) m.name = k;
  return lib;
}

// ------------------------------------------------------- downloaded models
const NAME_MAP: Array<[RegExp, KitMat]> = [
  [/glass|window|visor/i, 'glass'], [/screen|display|monitor/i, 'screen'], [/rubber|tyre|tire|hose/i, 'rubber'],
  [/hazard|stripe/i, 'hazard'], [/concrete|cement/i, 'concrete'], [/fabric|cloth|seat|cushion/i, 'fabric'],
  [/steel|alu|chrome|metal/i, 'brushedSteel'], [/light|lamp|emis/i, 'lampWarm'], [/orange/i, 'safetyOrange'],
  [/yellow/i, 'safetyYellow'], [/red/i, 'emergencyRed'], [/white|paint|body/i, 'enamelWhite'],
];
const COLOR_MAP: Array<[number, KitMat]> = [
  [PALETTE.enamel, 'enamelWhite'], [PALETTE.lightGray, 'paintGray'], [PALETTE.graphite, 'graphite'], [PALETTE.rubber, 'rubber'],
  [PALETTE.orange, 'safetyOrange'], [PALETTE.yellow, 'safetyYellow'], [PALETTE.red, 'emergencyRed'], [0x1c4f6e, 'accentBlue'],
];

/**
 * Makes a downloaded model (.glb scene) match the kit: every material is
 * replaced by the closest library material (by name, then by colour), the
 * model is scaled so its largest side is `size` metres (0 = keep) and its
 * pivot moved to the centre of its footprint on the ground.
 */
export function conformModel(root: THREE.Object3D, size = 0): THREE.Object3D {
  const L = LIB();
  const tmp = new THREE.Color();
  const pick = (m: THREE.Material): THREE.Material => {
    const s = m as THREE.MeshStandardMaterial;
    for (const [re, key] of NAME_MAP) if (re.test(m.name)) return L[key];
    if (s.transparent && s.opacity < 0.6) return L.glassClear;
    if (s.emissive && s.emissive.getHex() !== 0 && (s.emissiveIntensity ?? 1) > 0.5) return s.emissive.r > s.emissive.b * 1.4 ? L.warnLight : L.screen;
    if (!s.color) return L.paintGray;
    if ((s.metalness ?? 0) > 0.6) return s.color.getHSL({ h: 0, s: 0, l: 0 }).l > 0.35 ? L.brushedSteel : L.darkMetal;
    let best: KitMat = 'paintGray';
    let bd = Infinity;
    for (const [hex, key] of COLOR_MAP) {
      tmp.setHex(hex);
      const d = (tmp.r - s.color.r) ** 2 + (tmp.g - s.color.g) ** 2 + (tmp.b - s.color.b) ** 2;
      if (d < bd) {
        bd = d;
        best = key;
      }
    }
    return L[best];
  };
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(pick) : pick(mesh.material);
    mesh.castShadow = mesh.receiveShadow = true;
  });
  const box = new THREE.Box3().setFromObject(root);
  const dim = box.getSize(new THREE.Vector3());
  const k = size > 0 ? size / Math.max(dim.x, dim.y, dim.z, 1e-6) : 1;
  const c = box.getCenter(new THREE.Vector3());
  const wrap = new THREE.Group();
  root.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  wrap.add(root);
  wrap.scale.setScalar(k);
  return wrap;
}
