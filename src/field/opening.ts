/**
 * The opening (docs/STORY.md): event gated, not dialogue gated.
 *   1. Black, heartbeat, ringing ears; blink awake inside the crashed car.
 *   2. Smoke, then a small fire under the hood. The driver door is jammed:
 *      hold E to shove it, three times, each with a camera kick.
 *   3. Outside, a power pole groans and falls across the road in a shower of
 *      sparks. The car's radio crackles: first contact. Fire keeps growing.
 *   4. Badge in the glovebox.
 *   5. On the walk: a transformer blows in the distance, a burning satellite
 *      fragment hits the field, the facility's lights die section by section.
 * Progress lives in story flags, so a continued save resumes at the right beat.
 */
import * as THREE from 'three';
import { audio } from '../core/audio';
import { storyAudio } from '../core/storyAudio';
import type { StoryState } from '../core/state';
import type { Sedan } from '../kit/car';
import { makeCanvas } from '../parts/textures';
import type { PlayerController } from '../player/controller';
import type { Interactable } from '../player/interaction';
import type { StoryDirector } from '../story/storyDirector';
import type { AuroraSky } from './aurora';

export interface OpeningHost {
  scene: THREE.Scene;
  sedan: Sedan;
  story: StoryDirector;
  player: PlayerController;
  aurora: AuroraSky;
  hemi: THREE.HemisphereLight;
  /** Facility light sprites in the distance (switched off one by one). */
  glows: THREE.Sprite[];
  /** Everything that needs power at the gate (lamp light, lamp head glow). */
  gateLights(on: number): void;
  addInteractable(i: Interactable): void;
  /** Spark burst + flash at a world position. */
  spark(x: number, y: number, z: number, level: number): void;
  /** Shows / hides the crashed satellite. */
  satellite(visible: boolean): void;
}

/** Soft round sprite for smoke / flame points. */
let puffTex: THREE.CanvasTexture | null = null;
function puff(): THREE.CanvasTexture {
  if (puffTex) return puffTex;
  const [c, ctx] = makeCanvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  puffTex = new THREE.CanvasTexture(c);
  return puffTex;
}

/** A small pool of rising points (smoke or flames). */
class Puffs {
  readonly points: THREE.Points;
  private vel: Float32Array;
  private life: Float32Array;
  private next = 0;
  constructor(private n: number, size: number, additive: boolean, private c0: THREE.Color, private c1: THREE.Color, private ttl: number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-999), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.points = new THREE.Points(g, new THREE.PointsMaterial({
      size, map: puff(), vertexColors: true, transparent: true, opacity: additive ? 0.9 : 0.5, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: !additive,
    }));
    this.points.frustumCulled = false;
  }

  emit(p: THREE.Vector3, spread: number, up: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const pos = this.points.geometry.attributes.position.array as Float32Array;
    pos[i * 3] = p.x + (Math.random() - 0.5) * spread;
    pos[i * 3 + 1] = p.y + Math.random() * 0.1;
    pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * spread;
    this.vel[i * 3] = (Math.random() - 0.5) * 0.3 + 0.25;
    this.vel[i * 3 + 1] = up * (0.7 + Math.random() * 0.6);
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.3;
    this.life[i] = 1;
  }

  update(dt: number): void {
    const pos = this.points.geometry.attributes.position;
    const col = this.points.geometry.attributes.color;
    const p = pos.array as Float32Array;
    const c = col.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt / this.ttl;
      const k = Math.max(0, this.life[i]);
      p[i * 3] += this.vel[i * 3] * dt;
      p[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      p[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      // young = c0, old = c1, fading out at both ends
      const a = Math.min(1, (1 - k) * 6) * k;
      c[i * 3] = (this.c1.r + (this.c0.r - this.c1.r) * k) * a;
      c[i * 3 + 1] = (this.c1.g + (this.c0.g - this.c1.g) * k) * a;
      c[i * 3 + 2] = (this.c1.b + (this.c0.b - this.c1.b) * k) * a;
      if (k <= 0) p[i * 3 + 1] = -999;
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }
}

const POLE = { x: -6.6, z: 1.2, h: 9.5 };

export class Opening {
  /** Seconds since waking (fresh start only). */
  private t = 0;
  private fresh = false;
  private shoves = 0;
  private charge = 0;
  private cool = 0;
  private doorAngle = 0;
  private doorWant = 0;
  private exitT = -1;
  private outT = -1;
  private poleT = -1;
  private pole = new THREE.Group();
  private fire = 0;
  private fireOn = false;
  private fireLight = new THREE.PointLight(0xff7a30, 0, 14, 2);
  private smoke: Puffs;
  private flames: Puffs;
  private emitT = 0;
  private crackleT = 0;
  private beatT = 0;
  private contactT = -1;
  private gloveWant = 0;
  private flash = new THREE.PointLight(0x9fc8ff, 0, 0, 0);
  private flashK = 0;
  private flashSprite: THREE.Sprite;
  private boomT = -1;
  private satT = -1;
  private sat: THREE.Sprite;
  private satFrom = new THREE.Vector3(150, 190, -260);
  private satTo = new THREE.Vector3(24, 0.5, -52);
  private outT2 = -1;
  private glowBase: number[] = [];
  private hemiBase: number;
  private hoodW = new THREE.Vector3();
  private seatEye = new THREE.Vector3();
  private outPos = new THREE.Vector3();
  /** 0..1 while the player holds E on the door (progress ring). */
  holdK: number | null = null;
  private pushing = false;

  constructor(private h: OpeningHost) {
    const sc = h.scene;
    this.hemiBase = h.hemi.intensity;
    this.smoke = new Puffs(90, 1.3, false, new THREE.Color(0.32, 0.31, 0.3), new THREE.Color(0.1, 0.1, 0.1), 3.4);
    this.flames = new Puffs(70, 0.5, true, new THREE.Color(1, 0.75, 0.25), new THREE.Color(0.9, 0.15, 0.02), 0.7);
    sc.add(this.smoke.points, this.flames.points, this.fireLight, this.flash);
    this.buildPole();
    const mk = (color: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff(), color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      sc.add(s);
      return s;
    };
    this.flashSprite = mk(0x9fd0ff);
    this.flashSprite.position.set(-90, 9, -150);
    this.flashSprite.scale.setScalar(70);
    this.sat = mk(0xffb060);
    this.sat.scale.setScalar(14);
    this.glowBase = h.glows.map((g) => (g.material as THREE.SpriteMaterial).opacity);

    const sedan = h.sedan;
    sedan.group.updateMatrixWorld(true);
    this.hoodW.copy(sedan.hood).applyMatrix4(sedan.group.matrixWorld);
    this.seatEye.copy(sedan.eye).applyMatrix4(sedan.group.matrixWorld);
    this.outPos.set(-1.75, 0, -0.25).applyMatrix4(sedan.group.matrixWorld);
    this.fireLight.position.copy(this.hoodW).add(new THREE.Vector3(0, 0.5, 0));

    // the jammed driver door
    const doorHit = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.9, 1.1), new THREE.MeshBasicMaterial({ visible: false }));
    doorHit.position.set(0.1, 0.85, 0.56);
    sedan.door.add(doorHit);
    h.addInteractable({
      targets: [doorHit],
      range: 2.2,
      label: () => {
        const s = h.story.s;
        if (!s || s.flags.outOfCar) return '';
        if (this.fresh && this.t < 7) return '';
        return this.exitT >= 0 ? '' : `[Hold E] Shove the door  (${this.shoves}/3)`;
      },
      onHold: (dt) => this.shove(dt),
    });
    // the glovebox
    const gloveHit = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.22), new THREE.MeshBasicMaterial({ visible: false }));
    gloveHit.position.set(0, 0.08, 0.06);
    sedan.glovebox.add(gloveHit);
    h.addInteractable({
      targets: [gloveHit],
      range: 3.4,
      label: () => (h.story.flag('gloveOpen') ? '' : '[E] Open the glovebox'),
      onInteract: () => {
        if (h.story.flag('gloveOpen')) return;
        h.story.setFlag('gloveOpen');
        this.gloveWant = 1.3;
        storyAudio.lever(true);
        audio.burst(700, 1, 0.12, 0.12, 0.05, 'lowpass');
        h.story.call('gloveboxOpen');
      },
    });
  }

  private buildPole(): void {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b5a48, roughness: 0.95 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.6, metalness: 0.2 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      this.pole.add(mesh);
      return mesh;
    };
    add(new THREE.CylinderGeometry(0.12, 0.17, POLE.h, 10), wood, 0, POLE.h / 2, 0);
    add(new THREE.BoxGeometry(0.14, 0.14, 2.6), wood, 0, POLE.h - 0.6, 0);
    add(new THREE.BoxGeometry(0.1, 0.1, 1.8), wood, 0, POLE.h - 1.5, 0);
    for (const oz of [-1.1, 0, 1.1]) add(new THREE.CylinderGeometry(0.06, 0.08, 0.26, 8), dark, 0, POLE.h - 0.4, oz);
    // a pole-mounted transformer makes it top heavy
    add(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 12), dark, 0.42, POLE.h - 2.4, 0);
    // dangling wire ends
    for (const oz of [-1.1, 1.1]) {
      const w = add(new THREE.CylinderGeometry(0.014, 0.014, 3.2, 4), dark, 0, POLE.h - 2.0, oz);
      w.rotation.z = 0.12;
    }
    this.pole.position.set(POLE.x, 0, POLE.z);
    this.h.scene.add(this.pole);
  }

  /** A new story, or a continued one: place everything for the beat the flags say. */
  begin(s: StoryState, fresh: boolean): void {
    const h = this.h;
    this.fresh = fresh && !s.flags.outOfCar;
    this.t = 0;
    this.shoves = 0;
    this.charge = 0;
    this.exitT = this.outT = this.poleT = this.contactT = this.satT = this.boomT = this.outT2 = -1;
    this.fireOn = !!s.flags.outOfCar;
    this.fire = s.flags.outOfCar ? 0.4 : 0;
    this.doorAngle = this.doorWant = s.flags.outOfCar ? 1.15 : 0;
    h.sedan.door.rotation.y = -this.doorAngle;
    this.gloveWant = s.flags.gloveOpen ? 1.3 : 0;
    h.sedan.glovebox.rotation.x = this.gloveWant;
    this.pole.rotation.x = 0;
    this.pole.rotation.z = s.flags.poleDown ? -1.5 : 0;
    this.pole.position.y = s.flags.poleDown ? 0.16 : 0;
    h.satellite(!!s.flags.satFallen);
    this.setLights(s.flags.lightsOut ? 0 : 1);
    h.story.ui.setBlink(1, 0);
    storyAudio.setRinging(0);
    if (!s.flags.outOfCar) {
      h.player.sit({ eye: this.seatEye, yaw: h.sedan.group.rotation.y + 0.1, pitch: -0.05, yawRange: 2.0, pitchMin: -1.0, pitchMax: 0.9 });
      if (this.fresh) h.story.ui.setBlink(0, 16);
    } else if (s.flags.poleDown && !s.flags.contact) this.contactT = 1;
  }

  /** Dev: straight to "standing outside, pole down, first contact made". */
  skip(s: StoryState): void {
    s.flags.outOfCar = s.flags.poleDown = s.flags.contact = true;
    this.begin(s, false);
    this.h.player.sit(null);
  }

  /** How open the facility / gate lights are (0 = all dark). */
  private setLights(k: number): void {
    this.h.glows.forEach((g, i) => ((g.material as THREE.SpriteMaterial).opacity = this.glowBase[i] * k));
    this.h.gateLights(k);
  }

  private shove(dt: number): void {
    const h = this.h;
    if (this.exitT >= 0 || this.cool > 0 || (this.fresh && this.t < 7)) return;
    this.pushing = true;
    this.charge += dt / 0.5;
    this.holdK = Math.min(1, this.charge);
    if (this.charge < 1) return;
    this.charge = 0;
    this.cool = 0.55;
    this.holdK = null;
    this.shoves++;
    const last = this.shoves >= 3;
    // metal bang, the car rocks, the camera is thrown towards the door and back
    audio.burst(420, 0.7, 0.18, 0.55, 0, 'lowpass');
    audio.burst(2600, 1.5, 0.05, 0.3);
    audio.tone('sine', 95, 50, 0.3, 0.4);
    if (last) storyAudio.groan(1.2);
    h.player.rig.kick(-0.03, 0.09 + this.shoves * 0.02, -0.02);
    h.player.rig.addShake(0.035 + this.shoves * 0.012);
    this.doorWant = last ? 1.15 : this.shoves === 1 ? 0.06 : 0.17;
    if (!this.fireOn) this.startFire();
    if (last) {
      this.exitT = 0;
      h.story.call('doorOpen');
    }
  }

  private startFire(): void {
    this.fireOn = true;
    audio.burst(900, 0.6, 0.5, 0.2, 0, 'lowpass');
  }

  /** While the pole is coming down the player is kept back from the road. */
  get minZ(): number | null {
    return this.poleT >= 0 && !this.h.story.flag('poleDown') ? 4.2 : null;
  }

  /** The blink: no interaction yet. */
  get waking(): boolean {
    return this.fresh && this.t < 6.5;
  }

  objective(s: StoryState): string | null {
    if (!s.flags.outOfCar) return this.fresh && this.t < 8 ? '' : 'Get out of the car';
    if (!s.flags.contact) return '';
    if (!s.flags.radio) return 'The car radio is alive - take it';
    if (!s.flags.keycard) return 'Your badge is in the glovebox';
    return null;
  }

  update(dt: number, time: number, p: THREE.Vector3, active: boolean): void {
    const h = this.h;
    const s = h.story.s;
    if (!s) return;
    const run = active ? dt : 0;
    this.cool = Math.max(0, this.cool - run);
    if (!this.pushing && this.charge > 0) {
      // let go: the charge drains
      this.charge = Math.max(0, this.charge - run * 2);
      this.holdK = this.charge > 0.02 ? this.charge : null;
    }
    this.pushing = false;

    // ---- 1. waking up
    if (this.fresh && !s.flags.outOfCar) {
      this.t += run;
      const t = this.t;
      const seg = (a: number, b: number, v0: number, v1: number) => v0 + (v1 - v0) * THREE.MathUtils.smoothstep(t, a, b);
      let open = 0;
      if (t < 3.6) open = seg(2.6, 3.4, 0, 0.35);
      else if (t < 4.3) open = seg(3.6, 4.2, 0.35, 0);
      else if (t < 5.6) open = seg(4.3, 5.2, 0, 0.7);
      else if (t < 6.0) open = seg(5.6, 5.95, 0.7, 0.12);
      else open = seg(6.0, 7.4, 0.12, 1);
      h.story.ui.setBlink(open, 16 * (1 - THREE.MathUtils.smoothstep(t, 5.5, 9.5)));
      storyAudio.setRinging(1 - THREE.MathUtils.smoothstep(t, 5, 15));
      this.beatT -= run;
      if (this.beatT <= 0 && t < 13) {
        this.beatT = 0.82 + t * 0.012;
        storyAudio.heartbeat(1 - THREE.MathUtils.smoothstep(t, 6, 13));
        if (t < 5 && Math.random() < 0.5) audio.burst(1800, 1.2, 0.2, 0.03, 0.3);
      }
      if (t > 6.3) h.story.call('wake');
      if (t > 10) h.story.call('carSmoke');
      if (t > 15 && this.shoves === 0) h.story.call('doorJam');
      if (t > 16 && !this.fireOn) this.startFire();
    } else if (!s.flags.outOfCar && !this.fresh) {
      // continued save inside the car: no blink, the door still has to be shoved
      this.t = 99;
      if (!this.fireOn) this.startFire();
    }

    // ---- 2. door and climbing out
    this.doorAngle += (this.doorWant - this.doorAngle) * Math.min(1, dt * (this.doorWant > 1 ? 5 : 16));
    h.sedan.door.rotation.y = -this.doorAngle;
    h.sedan.glovebox.rotation.x += (this.gloveWant - h.sedan.glovebox.rotation.x) * Math.min(1, dt * 9);
    if (this.exitT >= 0 && !s.flags.outOfCar) {
      this.exitT += run;
      if (this.exitT > 0.55 && !h.player.rig.cinematic) {
        // slide out through the door (position only: the view stays the player's)
        let ct = 0;
        const from = this.seatEye.clone();
        const to = this.outPos.clone();
        to.y = 1.72;
        h.player.rig.cinematic = (cam, cdt) => {
          ct += cdt;
          const k = Math.min(1, ct / 0.9);
          const e = k * k * (3 - 2 * k);
          cam.position.lerpVectors(from, to, e);
          cam.position.y += Math.sin(e * Math.PI) * -0.12;
          cam.rotation.set(h.player.pitch, h.player.yaw, 0, 'YXZ');
          if (k >= 1) {
            h.player.sit(null);
            h.player.setPose(to.x, to.z, h.player.yaw, h.player.pitch);
            h.story.setFlag('outOfCar');
            this.outT = 0;
            storyAudio.setRinging(0);
            return false;
          }
          return true;
        };
      }
    }

    // ---- 3. the pole, then first contact
    if (this.outT >= 0 && !s.flags.poleDown) {
      this.outT += run;
      if (this.outT > 1.0 && this.poleT < 0) {
        this.poleT = 0;
        storyAudio.groan(1.6);
        storyAudio.groan(1.2);
        h.story.call('poleFall');
      }
    }
    if (this.poleT >= 0 && !s.flags.poleDown) {
      this.poleT += run;
      const t = this.poleT;
      if (t < 1.3) {
        // it leans, shudders and the wires snap
        this.pole.rotation.z = -0.03 * t + Math.sin(t * 22) * 0.006 * t;
        if (Math.random() < run * 5) h.spark(POLE.x, POLE.h - 0.5, POLE.z + (Math.random() - 0.5) * 2.2, 0.5);
      } else {
        const k = Math.min(1, (t - 1.3) / 1.9);
        this.pole.rotation.z = -0.04 - (1.5 - 0.04) * k * k * k;
        this.pole.position.y = 0.16 * k;
        if (Math.random() < run * 9) {
          const a = -this.pole.rotation.z;
          h.spark(POLE.x + Math.sin(a) * (POLE.h - 0.5), Math.cos(a) * (POLE.h - 0.5) + 0.2, POLE.z + (Math.random() - 0.5) * 2.2, 0.7);
        }
        if (k >= 1) {
          s.flags.poleDown = true;
          // impact: bang, long rumble, big shake, sparks along the cross arm
          storyAudio.boom(1);
          audio.burst(300, 0.6, 0.5, 0.6, 0, 'lowpass');
          audio.burst(3000, 1, 0.08, 0.35);
          h.player.rig.addShake(0.3);
          h.player.rig.kick(0.05, 0, -0.04);
          for (let i = 0; i < 6; i++) h.spark(POLE.x + POLE.h - 0.6, 0.3, POLE.z - 1.3 + i * 0.5, 1);
          this.contactT = 0;
        }
      }
    }
    if (this.contactT >= 0 && !s.flags.contact) {
      this.contactT += run;
      if (this.contactT > 2.6) {
        s.flags.contact = true;
        storyAudio.squelch();
        h.story.call('firstContact');
      }
    }

    // ---- fire under the hood: grows, faster once the player is out; never quite out of control before the items are taken
    if (this.fireOn) {
      const cap = s.flags.radio && s.flags.keycard ? 1 : 0.8;
      this.fire = Math.min(cap, this.fire + (run / (s.flags.outOfCar ? 70 : 140)));
      if (this.fire > 0.55) h.story.call('fireGrows');
      const d = p.distanceTo(this.hoodW);
      storyAudio.setFire(Math.max(0, 1 - d / 22) * (0.25 + 0.75 * this.fire));
      this.fireLight.intensity = (6 + 46 * this.fire) * (0.75 + 0.25 * Math.sin(time * 17) * Math.sin(time * 7.3));
      this.emitT -= dt;
      if (this.emitT <= 0) {
        this.emitT = 0.045;
        const n = 1 + Math.floor(this.fire * 3);
        for (let i = 0; i < n; i++) this.flames.emit(this.hoodW, 0.25 + this.fire * 0.7, 1.1 + this.fire);
        this.smoke.emit(this.hoodW, 0.4 + this.fire * 0.6, 1.2);
      }
      this.crackleT -= dt;
      if (this.crackleT <= 0 && d < 20) {
        this.crackleT = 0.08 + Math.random() * 0.5 * (1.2 - this.fire);
        audio.burst(2500 + Math.random() * 3500, 3, 0.012 + Math.random() * 0.02, 0.05 * (1 - d / 22) * (0.4 + this.fire));
      }
    } else if (this.fresh && this.t > 8.5) {
      // smoke only
      this.emitT -= dt;
      if (this.emitT <= 0) {
        this.emitT = 0.12;
        this.smoke.emit(this.hoodW, 0.4, 0.9);
      }
      storyAudio.setFire(0);
    } else storyAudio.setFire(0);
    this.smoke.update(dt);
    this.flames.update(dt);

    // ---- 5. the walk
    if (s.flags.outOfCar) {
      if (s.flags.radio && p.z < 0) h.story.call('walk1');
      if (p.z < -22 && !s.flags.transformer) {
        s.flags.transformer = true;
        this.flashK = 1;
        this.boomT = 1.6;
      }
      if (p.z < -58 && !s.flags.satFallen && this.satT < 0) this.satT = 0;
      if (p.z < -100 && !s.flags.lightsOut && this.outT2 < 0) {
        this.outT2 = 0;
        h.story.call('lightsOut');
      }
    }
    // transformer: blue-white flash on the horizon, the bang arrives later
    if (this.flashK > 0) {
      this.flashK = Math.max(0, this.flashK - run / 1.1);
      const f = this.flashK * this.flashK * (0.6 + 0.4 * Math.sin(time * 60));
      (this.flashSprite.material as THREE.SpriteMaterial).opacity = f;
      h.hemi.intensity = this.hemiBase * (1 + 5 * f);
    } else h.hemi.intensity = this.hemiBase;
    if (this.boomT > 0) {
      this.boomT -= run;
      if (this.boomT <= 0) {
        storyAudio.boom(0.7);
        h.story.call('transformer');
      }
    }
    // satellite: a burning streak, then the impact in the field to the right of the road
    if (this.satT >= 0 && !s.flags.satFallen) {
      this.satT += run;
      const k = Math.min(1, this.satT / 2.6);
      this.sat.position.lerpVectors(this.satFrom, this.satTo, k * k);
      const m = this.sat.material as THREE.SpriteMaterial;
      m.opacity = 0.5 + 0.5 * Math.sin(time * 40);
      this.sat.scale.setScalar(10 + 16 * k);
      if (this.satT < 0.1) audio.tone('sawtooth', 900, 120, 2.5, 0.05);
      if (k >= 1) {
        s.flags.satFallen = true;
        m.opacity = 0;
        h.satellite(true);
        this.flashK = 0.7;
        storyAudio.boom(1);
        h.player.rig.addShake(0.22);
        for (let i = 0; i < 4; i++) h.spark(this.satTo.x + (Math.random() - 0.5) * 3, 0.4, this.satTo.z + (Math.random() - 0.5) * 3, 1);
        h.story.call('satelliteFall');
      }
    }
    // lights out, section by section, under an aurora pulse
    if (this.outT2 >= 0 && !s.flags.lightsOut) {
      this.outT2 += run;
      const n = h.glows.length;
      const gone = Math.floor(this.outT2 / 0.7);
      h.glows.forEach((g, i) => {
        const on = i >= gone;
        const mat = g.material as THREE.SpriteMaterial;
        if (!on && mat.opacity > 0) {
          mat.opacity = 0;
          audio.tone('sine', 90, 45, 0.25, 0.12);
          audio.burst(2000, 1, 0.03, 0.06);
        }
      });
      h.aurora.material.uniforms.uStrength.value = 1 + 1.6 * Math.sin(Math.min(1, this.outT2 / (n * 0.7 + 2)) * Math.PI);
      if (gone > n) {
        h.gateLights(0);
        audio.tone('sine', 70, 35, 0.4, 0.2);
      }
      if (gone > n + 2) {
        s.flags.lightsOut = true;
        h.aurora.material.uniforms.uStrength.value = 1.15;
      }
    }
  }
}
