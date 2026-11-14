/**
 * The physical shop: no UI. Label cards on the shelves (one atlas texture, one mesh),
 * the wall money counter, and the refund pad with its lever.
 */
import * as THREE from 'three';
import { audio } from '../core/audio';
import { bus } from '../core/events';
import { store } from '../core/store';
import { tween, ease } from '../core/tween';
import { dissolvePart } from '../building/sellFx';
import { price, refundValue } from '../economy/economy';
import { PART_LIST } from '../parts/catalog';
import type { PartView } from '../parts/partFactory';
import type { PartDef } from '../parts/types';
import type { MissionLab } from './missionLab';
import { Panel, wrapText } from './panel';

const COLS = 8;
const ROWS = 7;
const CW = 512;
const CH = 292;
const CARD_W = 0.37;
const CARD_H = (CARD_W * CH) / CW;

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Kid-friendly 0..1 bars of a part: push, weight, fuel, efficiency. */
export function iconBars(def: PartDef): Array<[string, number, string]> {
  const max = (f: (p: PartDef) => number) => Math.max(...PART_LIST.map(f), 1e-6);
  const push = def.engine?.thrustVac ?? 0;
  const weight = def.dryMass + (def.tank?.fuelMass ?? 0);
  const fuel = def.tank?.fuelMass ?? 0;
  const eff = def.engine?.ispVac ?? 0;
  const k = (v: number, m: number) => (v > 0 ? Math.max(0.08, Math.sqrt(v / m)) : 0);
  return [
    ['PUSH', k(push, max((p) => p.engine?.thrustVac ?? 0)), '#ff7043'],
    ['WEIGHT', k(weight, max((p) => p.dryMass + (p.tank?.fuelMass ?? 0))), '#8d99a6'],
    ['FUEL', k(fuel, max((p) => p.tank?.fuelMass ?? 0)), '#ffb74d'],
    ['EFFICIENCY', eff > 0 ? Math.max(0.08, (eff - 200) / 260) : 0, '#66bb6a'],
  ];
}

export class Shop {
  private atlas: HTMLCanvasElement;
  private atlasTex: THREE.CanvasTexture;
  private counter: Panel;
  private shown = -1;
  private drawn = -1;
  private tickT = 0;
  private lever: THREE.Mesh;
  private pads: THREE.InstancedMesh;
  private pulling = false;

  constructor(private lab: MissionLab) {
    const scene = lab.scene;
    // ---- label cards: one quad per pedestal, all in one mesh
    this.atlas = document.createElement('canvas');
    this.atlas.width = COLS * CW;
    this.atlas.height = ROWS * CH;
    this.atlasTex = new THREE.CanvasTexture(this.atlas);
    this.atlasTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasTex.anisotropy = 8;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const tilt = 0.45;
    lab.pedestals.forEach((p, i) => {
      const s = p.slot;
      const f = new THREE.Vector3(Math.sin(s.ry), 0, Math.cos(s.ry));
      const r = new THREE.Vector3(Math.cos(s.ry), 0, -Math.sin(s.ry)).multiplyScalar(CARD_W / 2);
      const u = new THREE.Vector3(0, Math.cos(tilt), 0).addScaledVector(f, -Math.sin(tilt)).multiplyScalar(CARD_H / 2);
      const c = new THREE.Vector3(s.x, s.y - 0.13, s.z).addScaledVector(f, 0.31);
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      const u0 = col / COLS, u1 = (col + 1) / COLS, v1 = 1 - row / ROWS, v0 = 1 - (row + 1) / ROWS;
      const b = pos.length / 3;
      for (const [sx, sy, uu, vv] of [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]] as const) {
        pos.push(c.x + r.x * sx + u.x * sy, c.y + r.y * sx + u.y * sy, c.z + r.z * sx + u.z * sy);
        uv.push(uu, vv);
      }
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.atlasTex, toneMapped: false })));

    // ---- money counter over the window
    const m = lab.room.money;
    this.counter = new Panel(5.2, 1.0, 1040, 200);
    this.counter.mesh.position.set(m.x, m.y, m.z);
    scene.add(this.counter.mesh);

    // ---- refund pad: glow discs under the parts, lever on the post
    const r = lab.room.refund;
    this.pads = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8 }), 24);
    this.pads.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(24 * 3), 3);
    this.pads.count = 0;
    this.pads.frustumCulled = false;
    scene.add(this.pads);
    const arm = new THREE.CylinderGeometry(0.018, 0.018, 0.42, 8).translate(0, 0.21, 0);
    const ball = new THREE.SphereGeometry(0.05, 12, 10).translate(0, 0.44, 0);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute([...arm.toNonIndexed().getAttribute('position').array, ...ball.toNonIndexed().getAttribute('position').array], 3));
    lg.computeVertexNormals();
    this.lever = new THREE.Mesh(lg, new THREE.MeshStandardMaterial({ color: 0xd9342b, roughness: 0.5 }));
    this.lever.position.set(r.x + 1.0, 1.0, r.z);
    this.lever.rotation.x = -0.6;
    scene.add(this.lever);
    lab.presses.push({
      pos: new THREE.Vector3(r.x + 1.0, 1.36, r.z - 0.25),
      r: 0.16,
      label: () => {
        const list = lab.onRefundPad();
        const sum = list.reduce((a, l) => a + refundValue(store.state.items[l.uid]), 0);
        return list.length ? `Refund lever - pull: ${money(sum)} back for ${list.length} part(s)` : 'Refund lever - put parts on the round pad first';
      },
      press: (hand) => {
        hand.thump();
        this.pull();
      },
    });

    // ---- shop rules
    lab.pay = (def) => {
      const p = price(def);
      const s = store.state;
      if (s.difficulty !== 'sandbox') {
        if (s.credits < p) return null;
        s.credits -= p;
      }
      return p;
    };
    lab.pedestalLabel = (def) => `${def.name} - press: buy for ${money(price(def))}`;
    bus.on('state-loaded', () => this.drawCards());
    this.drawCards();
  }

  /** Paints every label card (EASY: icon bars, HARD: real numbers). */
  drawCards(): void {
    const c = this.atlas.getContext('2d')!;
    const hard = store.state.difficulty === 'hard';
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, this.atlas.width, this.atlas.height);
    this.lab.pedestals.forEach((p, i) => {
      const def = p.def;
      const x = (i % COLS) * CW;
      const y = Math.floor(i / COLS) * CH;
      c.save();
      c.translate(x, y);
      c.fillStyle = '#fdfdfb';
      c.fillRect(0, 0, CW, CH);
      c.fillStyle = '#24364a';
      c.fillRect(0, 0, CW, 62);
      c.fillStyle = '#ffffff';
      c.textBaseline = 'middle';
      c.textAlign = 'left';
      c.font = "700 30px 'Segoe UI', sans-serif";
      let name = def.name;
      while (c.measureText(name).width > 340 && name.length > 4) name = name.slice(0, -2);
      c.fillText(name === def.name ? name : `${name}…`, 14, 32);
      c.textAlign = 'right';
      c.fillStyle = '#ffd166';
      c.fillText(money(price(def)), CW - 14, 32);
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.fillStyle = '#26323d';
      c.font = "500 21px 'Segoe UI', sans-serif";
      const ty = wrapText(c, def.description, 14, 90, CW - 28, 25, 2);
      if (hard) {
        c.font = "600 20px Consolas, monospace";
        c.fillStyle = '#0d47a1';
        const rows: string[] = [`Dry mass ${(def.dryMass / 1000).toFixed(2)} t   Size ${def.size}`];
        if (def.tank) rows.push(`Fuel ${(def.tank.fuelMass / 1000).toFixed(1)} t ${def.tank.fuelType}`);
        if (def.engine) rows.push(`Thrust ${def.engine.thrustSL}-${def.engine.thrustVac} kN`, `Isp ${def.engine.ispSL}-${def.engine.ispVac} s ${def.engine.fuelType}`);
        rows.slice(0, 3).forEach((t, k) => c.fillText(t, 14, Math.max(ty, 140) + 6 + k * 25));
      } else {
        iconBars(def).forEach(([label, v, color], k) => {
          const bx = 14 + (k % 2) * 250;
          const by = Math.max(ty, 140) - 6 + Math.floor(k / 2) * 38;
          c.font = "700 15px 'Segoe UI', sans-serif";
          c.fillStyle = '#5b6875';
          c.fillText(label, bx, by + 12);
          c.fillStyle = '#e3e8ed';
          c.fillRect(bx + 104, by, 130, 14);
          c.fillStyle = color;
          c.fillRect(bx + 104, by, 130 * Math.min(1, v), 14);
        });
      }
      c.fillStyle = '#1565c0';
      c.font = "italic 500 17px 'Segoe UI', sans-serif";
      wrapText(c, `NASA: ${def.realWorld}`, 14, CH - 40, CW - 28, 20, 2);
      c.strokeStyle = '#c9d1d9';
      c.lineWidth = 4;
      c.strokeRect(2, 2, CW - 4, CH - 4);
      c.restore();
    });
    this.atlasTex.needsUpdate = true;
  }

  update(dt: number): void {
    // counter ticks towards the real balance
    const s = store.state;
    const target = s.credits;
    if (this.shown < 0) this.shown = target;
    if (this.shown !== target) {
      const step = Math.max(1, Math.abs(target - this.shown) * Math.min(1, dt * 6));
      this.shown = Math.abs(target - this.shown) <= step ? target : this.shown + Math.sign(target - this.shown) * step;
      this.tickT -= dt;
      if (this.tickT <= 0) {
        this.tickT = 0.06;
        audio.tick(0.5);
      }
    }
    const v = Math.round(this.shown);
    if (v !== this.drawn) {
      this.drawn = v;
      const spent = s.budget - v;
      this.counter.redraw((c) => {
        c.fillStyle = '#0c1620';
        c.fillRect(0, 0, 1040, 200);
        c.textBaseline = 'middle';
        c.textAlign = 'left';
        c.fillStyle = '#7fdcff';
        c.font = "700 44px 'Segoe UI', sans-serif";
        c.fillText('MISSION BUDGET', 36, 70);
        c.fillStyle = '#9db4c4';
        c.font = "500 30px 'Segoe UI', sans-serif";
        c.fillText(`spent ${money(spent)} of ${money(s.budget)}`, 36, 136);
        c.textAlign = 'right';
        c.fillStyle = v < s.budget * 0.15 ? '#ff6b5e' : '#58e08a';
        c.font = "700 120px Consolas, monospace";
        c.fillText(money(v), 1008, 104);
      });
    }
    // refund pad glow: green = full refund, yellow = was attached (80 %)
    const list = this.lab.onRefundPad();
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    list.slice(0, 24).forEach((l, i) => {
      const r = Math.max(0.05, l.def.radius * (1 / 20) * 1.8);
      const p = l.obj.position;
      this.pads.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0.086, p.z), new THREE.Quaternion(), new THREE.Vector3(r, 1, r)));
      this.pads.setColorAt(i, col.set(store.state.items[l.uid]?.everAttached ? 0xffd23f : 0x3ddc84));
    });
    this.pads.count = Math.min(24, list.length);
    this.pads.instanceMatrix.needsUpdate = true;
    this.pads.instanceColor!.needsUpdate = true;
  }

  /** Pull the lever: everything on the pad dissolves and the money comes back. */
  pull(): void {
    if (this.pulling) return;
    this.pulling = true;
    audio.release(0.6);
    tween(0.25, (k) => (this.lever.rotation.x = -0.6 + 1.2 * k), {
      ease: ease.outCubic,
      done: () => tween(0.5, (k) => (this.lever.rotation.x = 0.6 - 1.2 * k), { ease: ease.inOutCubic, done: () => (this.pulling = false) }),
    });
    const list = this.lab.onRefundPad();
    if (!list.length) {
      audio.error();
      return;
    }
    const s = store.state;
    list.forEach((l, i) => {
      s.credits += refundValue(s.items[l.uid]);
      const group = this.lab.takeLoose(l);
      const view: PartView = { uid: l.uid, def: l.def, group, shroud: null, pick: new THREE.Mesh() };
      dissolvePart(this.lab.scene, view, i * 0.12);
    });
    audio.sell();
    bus.emit('credits-changed');
  }
}
