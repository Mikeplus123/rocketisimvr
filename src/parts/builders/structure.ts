/** Structure: separators (hazard stripes), carbon adapters and interstage. */
import { GeoBatch, box, cyl, lathe, xform } from '../geo';
import { CONFIG } from '../../config';
import type { PartDef } from '../types';
import { boltCount, bolts, endCap, flange, label, segs, stringers, type BuiltPart } from './common';

export function stackSeparator(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(r);
  b.add('hazard', lathe([[r, y0 + 0.07], [r, y1 - 0.07]], { segments: seg, uvScale: 0.32 }));
  flange(b, r, y0 + 0.035, 0.07, 0.03);
  flange(b, r, y1 - 0.035, 0.07, 0.03);
  bolts(b, r + 0.03, y0 + 0.035, boltCount(r, 0.16), 0.016);
  bolts(b, r + 0.03, y1 - 0.035, boltCount(r, 0.16), 0.016);
  // pyro pushers around the ring
  const n = r > 1 ? 8 : 6;
  b.around('darkMetal', n, () => xform(box(0.16, def.height * 0.62, 0.07), { z: r + 0.03 }), 0.2);
  b.around('red', n, () => xform(cyl(0.028, 0.028, 0.03, 8), { rx: Math.PI / 2, z: r + 0.075 }), 0.2);
  endCap(b, r, y1, true, 'darkMetal', 0.05);
  endCap(b, r, y0, false, 'darkMetal', 0.05);
  return { main: b };
}

/** Sideways decoupler: base plate on the host (z = 0), outer plate at z ~ 0.24. */
export function radialSeparator(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const h = def.height;
  b.add('aluminum', xform(box(0.34, h, 0.05), { z: 0.01 }));
  b.add('hazard', xform(box(0.2, h * 0.55, 0.15), { z: 0.11 }));
  b.add('aluminum', xform(box(0.3, h * 0.86, 0.04), { z: 0.215 }));
  for (const y of [h * 0.36, -h * 0.36]) {
    b.add('darkMetal', xform(cyl(0.03, 0.03, 0.2, 10), { rx: Math.PI / 2, z: 0.12, y }));
    b.add('red', xform(cyl(0.04, 0.04, 0.03, 10), { rx: Math.PI / 2, z: 0.245, y }));
  }
  for (const [x, y] of [[0.13, h * 0.44], [-0.13, h * 0.44], [0.13, -h * 0.44], [-0.13, -h * 0.44]]) {
    b.add('steel', xform(cyl(0.018, 0.018, 0.03, 6), { rx: Math.PI / 2, x, y, z: 0.045 }));
  }
  return { main: b };
}

export function adapter(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const ad = def.structure!.adapter!;
  const rb = CONFIG.sizes[ad.bottom] / 2;
  const rt = CONFIG.sizes[ad.top] / 2;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(rb);
  b.add('carbon', lathe([[rb, y0 + 0.1], [rt, y1 - 0.1]], { segments: seg, uvScale: 1.2 }));
  b.add('aluminum', lathe([[rb, y0], [rb, y0 + 0.1]], { segments: seg }));
  b.add('aluminum', lathe([[rt, y1 - 0.1], [rt, y1]], { segments: seg }));
  flange(b, rb, y0 + 0.035);
  flange(b, rt, y1 - 0.035);
  bolts(b, rb + 0.035, y0 + 0.035, boltCount(rb));
  bolts(b, rt + 0.035, y1 - 0.035, boltCount(rt));
  // external longerons following the cone
  const slope = Math.atan2(rb - rt, def.height - 0.2);
  const len = Math.hypot(rb - rt, def.height - 0.2);
  const n = Math.round(rb * 9);
  b.around('aluminum', n, () => xform(box(0.045, len - 0.04, 0.04), { z: (rb + rt) / 2 + 0.018, rx: -slope }));
  endCap(b, rt, y1, true, 'darkMetal');
  endCap(b, rb, y0, false, 'darkMetal');
  return { main: b };
}

export function interstage(def: PartDef): BuiltPart {
  const b = new GeoBatch();
  const r = def.radius;
  const y0 = -def.height / 2;
  const y1 = def.height / 2;
  const seg = segs(r);
  b.add('carbon', lathe([[r, y0 + 0.2], [r, y1 - 0.2]], { segments: seg, uvScale: 1.2 }));
  b.add('aluminum', lathe([[r * 0.99, y0], [r * 0.99, y0 + 0.2]], { segments: seg }));
  b.add('aluminum', lathe([[r * 0.99, y1 - 0.2], [r * 0.99, y1]], { segments: seg }));
  stringers(b, r * 0.99, y0 + 0.07, y0 + 0.19);
  stringers(b, r * 0.99, y1 - 0.19, y1 - 0.07);
  flange(b, r, y0 + 0.035);
  flange(b, r, y1 - 0.035);
  bolts(b, r + 0.035, y0 + 0.035, boltCount(r));
  bolts(b, r + 0.035, y1 - 0.035, boltCount(r));
  // reinforcing hoops
  for (const y of [-0.45, 0.45]) b.add('aluminum', lathe([[r, y - 0.04], [r + 0.025, y - 0.03], [r + 0.025, y + 0.03], [r, y + 0.04]], { segments: seg }));
  // access hatches
  b.around('darkMetal', 4, () => xform(box(0.5, 0.42, 0.03), { z: r + 0.004 }), 0.4);
  b.around('aluminum', 4, () => xform(box(0.42, 0.34, 0.03), { z: r + 0.012 }), 0.4);
  label(b, 'INTERSTAGE', r, 0.72, 1.2, 0.16, '#e9edf0');
  label(b, 'NO STEP', r, -0.72, 1.2, 0.1, '#e9edf0', true);
  endCap(b, r, y1, true, 'darkMetal');
  endCap(b, r, y0, false, 'darkMetal');
  return { main: b };
}
