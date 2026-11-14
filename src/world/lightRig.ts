/**
 * Story lighting rig. A fixed pool of lights (so shaders never recompile):
 *   - 2 "key" spots with shadow maps: the ceiling light of the player's zone
 *     and of the nearest zone seen through an open doorway;
 *   - 6 small accent spots without shadows (aimed at the floor / benches);
 *   - the hemisphere fill, blended towards the ambient of the player's zone.
 * Lights of zones the player cannot see are simply not assigned, and the keys
 * are shadowed by thick walls, so nothing leaks through a wall.
 */
import * as THREE from 'three';
import { applyZoneGlow, ZONES, type LightDef, type Zone } from '../facility/zones';

interface Slot {
  light: THREE.SpotLight;
  def: LightDef | null;
  zone: Zone | null;
  k: number;
}

export interface Ambient {
  intensity: number;
  sky: THREE.Color;
}

const KEYS = 2;
const ACCENTS = 6;

export class LightRig {
  private keys: Slot[] = [];
  private accents: Slot[] = [];
  private frame = 0;
  readonly ambient: Ambient = { intensity: 0.07, sky: new THREE.Color(0x93b4c6) };
  private tmpColor = new THREE.Color();
  private active = false;

  constructor(scene: THREE.Scene) {
    const make = (shadow: boolean): Slot => {
      const light = new THREE.SpotLight(0xffffff, 0, 30, 1, 0.9, 2);
      if (shadow) {
        light.castShadow = true;
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.camera.near = 0.4;
        light.shadow.camera.far = 40;
        light.shadow.bias = -0.0012;
        light.shadow.normalBias = 0.04;
        light.shadow.autoUpdate = false;
      }
      scene.add(light, light.target);
      return { light, def: null, zone: null, k: 0 };
    };
    for (let i = 0; i < KEYS; i++) this.keys.push(make(true));
    for (let i = 0; i < ACCENTS; i++) this.accents.push(make(false));
  }

  /** Sandbox / menu: everything off. */
  setActive(on: boolean): void {
    this.active = on;
    if (on) return;
    for (const s of [...this.keys, ...this.accents]) {
      s.light.intensity = 0;
      s.def = null;
      s.k = 0;
    }
  }

  /**
   * @param own zone the player stands in
   * @param visible zones whose lights may be on (own zone first)
   * @param lit power level 0..1 per zone (already flickered)
   */
  update(dt: number, time: number, p: THREE.Vector3, own: Zone | null, visible: Zone[], lit: (z: Zone) => number, circuit: (id: string) => number = () => 0): void {
    if (!this.active) return;
    this.frame++;
    for (const z of ZONES) applyZoneGlow(z.id, lit(z), 0.75 + 0.25 * Math.sin(time * 2.1 + z.x0));

    // ---- candidates
    const keyWant: Array<{ def: LightDef; zone: Zone; score: number }> = [];
    const accWant: Array<{ def: LightDef; zone: Zone; score: number }> = [];
    for (const z of visible) {
      const k = lit(z);
      for (const def of z.lights) {
        if ((def.circuit ? circuit(def.circuit) : factor(def, k)) < 0.02) continue;
        const d = Math.hypot(def.x - p.x, def.z - p.z) + (z === own ? 0 : 60);
        (def.kind === 'key' ? keyWant : accWant).push({ def, zone: z, score: d });
      }
    }
    keyWant.sort((a, b) => a.score - b.score);
    accWant.sort((a, b) => a.score - b.score);
    const level = (d: LightDef, z: Zone) => (d.circuit ? circuit(d.circuit) : factor(d, lit(z)));
    this.assign(this.keys, keyWant.slice(0, KEYS), dt, time, level);
    this.assign(this.accents, accWant.slice(0, ACCENTS), dt, time, level);
    // shadow maps of the key lights: one of them per frame (the room is static apart from doors and parts)
    // rooms are static apart from doors and parts: each key's map refreshes ~5x a second, not every frame
    if (this.frame % 6 === 0) {
      const s = this.keys[(this.frame / 6) % KEYS];
      if (s.def && s.light.intensity > 0) s.light.shadow.needsUpdate = true;
    }

    // ---- ambient of the zone the player is in
    const z = own ?? ZONES[0];
    const k = lit(z);
    const want = z.amb[0] + (z.amb[1] - z.amb[0]) * k;
    const rate = 1 - Math.exp(-3.5 * dt);
    this.ambient.intensity += (want - this.ambient.intensity) * rate;
    this.tmpColor.setHex(z.ambColor[0]).lerp(new THREE.Color(z.ambColor[1]), k);
    this.ambient.sky.lerp(this.tmpColor, rate);
  }

  private assign(slots: Slot[], want: Array<{ def: LightDef; zone: Zone }>, dt: number, time: number, level: (d: LightDef, z: Zone) => number): void {
    const left = want.slice();
    for (const s of slots) {
      const i = s.def ? left.findIndex((w) => w.def === s.def) : -1;
      if (i >= 0) {
        left.splice(i, 1);
        s.k = Math.min(1, s.k + dt * 5);
      } else {
        s.k = Math.max(0, s.k - dt * 7);
      }
    }
    for (const s of slots) {
      if (s.k > 0 && s.def) continue;
      const w = left.shift();
      if (!w) {
        s.def = null;
        continue;
      }
      s.def = w.def;
      s.zone = w.zone;
      s.k = 0;
      const l = s.light;
      const d = w.def;
      l.position.set(d.x, d.y, d.z);
      l.target.position.set(d.tx, d.ty, d.tz);
      l.target.updateMatrixWorld();
      l.color.setHex(d.color);
      l.angle = d.angle;
      l.distance = d.range;
      l.penumbra = d.kind === 'key' ? 0.75 : 0.9;
      if (l.castShadow) {
        l.shadow.camera.far = d.range;
        l.shadow.needsUpdate = true;
      }
    }
    for (const s of slots) {
      if (!s.def || !s.zone) {
        s.light.intensity = 0;
        continue;
      }
      const d = s.def;
      let pulse = 1;
      if (d.pulse) {
        // slow breathing; pulse 1 = a hard blink (alarm lamps)
        const w = 0.5 + 0.5 * Math.sin(time * (d.pulse >= 1 ? 5.5 : 2.1) + d.x * 1.7 + d.z);
        pulse = d.pulse >= 1 ? (w > 0.55 ? 1 : 0.04) : 1 - d.pulse * w;
      }
      s.light.intensity = d.cd * level(d, s.zone) * s.k * pulse;
    }
  }
}

function factor(def: LightDef, lit: number): number {
  return def.when === 'always' ? 1 : def.when === 'lit' ? lit : 1 - lit;
}
