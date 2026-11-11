/** Fuel tanks: white enamel for kerosene, orange foam for hydrogen. */
import { GeoBatch, box, cyl, lathe, pipe, xform } from '../geo';
import type { PartDef } from '../types';
import { band, boltCount, bolts, endCap, flange, label, segs, stringers, type BuiltPart } from './common';

interface TankStyle {
  skin: 'enamel' | 'foam';
  title: string;
  code: string;
  textColor: string;
}

function tank(def: PartDef, style: TankStyle): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const sk = 0.16 + r * 0.26; // ribbed skirt height at each end
  const seg = segs(r);
  const rs = r * 0.988;

  // barrel + ribbed skirts
  b.add(style.skin, lathe([[rs, y0 + sk - 0.03], [r, y0 + sk], [r, y1 - sk], [rs, y1 - sk + 0.03]], { segments: seg, uvScale: 2.5, sharp: 2 }));
  b.add('aluminum', lathe([[rs, y0], [rs, y0 + sk - 0.03]], { segments: seg, uvScale: 1 }));
  b.add('aluminum', lathe([[rs, y1 - sk + 0.03], [rs, y1]], { segments: seg, uvScale: 1 }));
  stringers(b, rs, y0 + 0.09, y0 + sk - 0.05);
  stringers(b, rs, y1 - sk + 0.05, y1 - 0.09);
  flange(b, r, y0 + 0.04);
  flange(b, r, y1 - 0.04);
  bolts(b, r + 0.035, y0 + 0.04, boltCount(r));
  bolts(b, r + 0.035, y1 - 0.04, boltCount(r));
  endCap(b, r, y1, true);
  endCap(b, r, y0, false);

  // paint bands
  if (style.skin === 'enamel') {
    band(b, r, y1 - sk - 0.3 * r - 0.12, 0.1 + r * 0.1, 'black');
    band(b, r, y0 + sk + 0.12, 0.05, 'black');
  } else {
    band(b, r, y1 - sk - 0.1, 0.08, 'enamelSmooth');
    band(b, r, y0 + sk + 0.1, 0.08, 'enamelSmooth');
  }

  // systems tunnel (cable raceway) down one side
  const rw = 0.1 + r * 0.06;
  b.add('enamelSmooth', xform(box(rw, def.height - 2 * sk - 0.5, 0.07), { z: r + 0.03 }).rotateY(2.3));
  // external feed line with standoffs on the other side
  const pr = 0.03 + r * 0.03;
  const out = r + pr + 0.05;
  const a = -1.2;
  const P = (rad: number, y: number): [number, number, number] => [Math.sin(a) * rad, y, Math.cos(a) * rad];
  b.add('aluminum', pipe([
    P(r - 0.06, y1 - sk - 0.12), P(out, y1 - sk - 0.3), P(out, y1 - sk - 0.7),
    P(out, y0 + sk + 0.7), P(out, y0 + sk + 0.3), P(r - 0.06, y0 + sk + 0.12),
  ], pr, 40, 10));
  const brackets = Math.max(2, Math.round((def.height - 2 * sk) / 1.1));
  for (let i = 0; i < brackets; i++) {
    const y = y0 + sk + 0.6 + ((def.height - 2 * sk - 1.2) * i) / Math.max(1, brackets - 1);
    b.add('darkMetal', xform(box(pr * 3, 0.05, pr * 2 + 0.08), { z: r + pr * 0.5 + 0.03, y }).rotateY(a));
  }
  // fill / drain valve on the lower skirt
  b.add('steel', xform(cyl(0.05 + r * 0.02, 0.05 + r * 0.02, 0.14, 12), { rx: Math.PI / 2, z: rs + 0.06, y: y0 + sk * 0.55 }).rotateY(0.9));
  b.add('red', xform(cyl(0.06 + r * 0.02, 0.06 + r * 0.02, 0.03, 12), { rx: Math.PI / 2, z: rs + 0.14, y: y0 + sk * 0.55 }).rotateY(0.9));

  // stencils
  const th = 0.14 + r * 0.16;
  const mid = (y0 + y1) / 2;
  label(b, style.title, r, mid + th * 1.1, 0.35, th, style.textColor);
  label(b, style.code, r, mid + th * 0.05, 0.35, th * 0.45, style.textColor);
  label(b, style.title, r, mid + th * 1.1, 0.35 + Math.PI, th, style.textColor);
  label(b, 'DANGER', r, y0 + sk + 0.3 + th * 0.4, -0.5, th * 0.5, '#b3261e', true);
  return { main: b };
}

export const kerosene = (code: string) => (def: PartDef) =>
  tank(def, { skin: 'enamel', title: 'FUEL', code: `${code}  RP-1 / LOX`, textColor: '#16181c' });

export const hydrogen = (code: string) => (def: PartDef) =>
  tank(def, { skin: 'foam', title: 'LH2', code: `${code}  CRYOGENIC`, textColor: '#f4f1ea' });
