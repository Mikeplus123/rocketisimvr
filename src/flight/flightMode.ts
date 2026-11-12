/**
 * Flight mode: everything between pressing LAUNCH and the debrief.
 *
 *   rollout (cinematic) -> countdown -> flying -> ending (a short beat after a
 *   crash / break-up) -> debrief
 *
 * Owns the simulation of the current flight, the flight scene, cameras, HUD,
 * map, sound cues and the debrief screen. The hangar rocket is never touched:
 * the flight works on a copy of the rocket tree.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import type { RenderSystem } from '../core/renderer';
import { settings } from '../core/settings';
import type { RocketTree } from '../building/rocketTree';
import { cloneTree } from '../building/rocketTree';
import { getDef } from '../parts/catalog';
import { analyzeFlight } from '../sim/flight/analysis';
import { SEA_LEVEL_DENSITY } from '../sim/flight/atmosphere';
import { Autopilot } from '../sim/flight/autopilot';
import { FlightSim, type FlightEvent } from '../sim/flight/flightSim';
import type { RocketStats } from '../sim/stats';
import { CARDS, CardMemory, describeEvent } from './callouts';
import { CAM_LABEL, FlightCameras, type CamMode } from './cameras';
import { DebriefUI } from './debriefUI';
import { FlightHud } from './flightHud';
import { FlightScene } from './flightScene';
import { GROUND_DROP, SUN_INERTIAL } from './frame';
import { MapView } from './mapView';
import { HANGAR_DISTANCE } from './padSite';
import { Cockpit, type CockpitHost } from './cockpit';

export type FlightState = 'idle' | 'rollout' | 'countdown' | 'flying' | 'ending' | 'debrief';
export type FlightView = 'hangar' | 'flight' | 'map';

export interface FlightHost {
  render: RenderSystem;
  input: Input;
  ui: HTMLElement;
  environment: THREE.Texture;
  debug: boolean;
  hangar: {
    camera: THREE.PerspectiveCamera;
    /** 0 = doors as they stand while building, 1 = fully open. */
    setDoors(k: number): void;
    /** Moves the mount with the rocket this far towards the doors (m); 0 = home. */
    setRollout(dz: number): void;
  };
  isSandbox(): boolean;
  /** Flight is over: show the hangar again. */
  onExit(): void;
  /** Story mode: cockpit flight. */
  story?: {
    cockpit: CockpitHost;
    /** Mission control lines go to the radio (Dr. Ruiz) instead of the HUD. */
    say(text: string, tone: 'info' | 'good' | 'warn' | 'bad'): void;
    /** Called for every sim event (act logic). */
    onEvent(ev: FlightEvent, sim: FlightSim): void;
  };
}

const ROLL_HANGAR = 3.4;
const ROLL_TOTAL = 10.5;
const COUNT_FROM = 10;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export class FlightMode {
  state: FlightState = 'idle';
  sim: FlightSim | null = null;
  readonly fs: FlightScene;
  readonly cams = new FlightCameras();
  readonly hud: FlightHud;
  readonly map: MapView;
  readonly debrief: DebriefUI;
  private cards = new CardMemory();
  private tree: RocketTree | null = null;
  private stats: RocketStats | null = null;
  private t = 0;
  private count = COUNT_FROM;
  private lastTick = COUNT_FROM + 1;
  private warpIndex = 0;
  private warpUsed = 1;
  private pitch = 0;
  private stageLock = 0;
  private camTouched = false;
  private autoChase = false;
  private shakeKick = 0;
  private maxThrust = 1;
  private creakTimer = 0;
  private warnTimer = 0;
  private endTimer = 0;
  private apoWarned = false;
  private floorHint = false;
  private endHint = '';
  autopilot: Autopilot | null = null;
  private visualTime = 0;
  private said = new Set<string>();
  private paused = false;
  /** Story: the player flies from the cockpit (no autopilot, no HUD). */
  cockpit: Cockpit | null = null;
  private storyFlight = false;
  private holdSaid = false;
  private igniteT = 0;

  constructor(private host: FlightHost) {
    this.fs = new FlightScene(host.render.renderer, host.environment);
    this.hud = new FlightHud(host.ui);
    this.map = new MapView(host.ui, this.fs.earth.polarImage(host.render.renderer));
    this.debrief = new DebriefUI(host.ui, {
      onRetry: () => this.retry(),
      onHangar: () => this.exit(),
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' && this.state === 'flying' && this.endHint && this.sim && !this.paused) this.sim.end();
    });
  }

  get active(): boolean {
    return this.state !== 'idle';
  }

  /** The flight wants the mouse captured (not on the debrief screen). */
  get wantsLock(): boolean {
    return this.state !== 'idle' && this.state !== 'debrief';
  }

  get view(): FlightView {
    if (this.state === 'rollout' && this.t < ROLL_HANGAR) return 'hangar';
    return this.map.visible ? 'map' : 'flight';
  }

  // ---------------------------------------------------------------- start
  start(tree: RocketTree, stats: RocketStats, skipRollout = false, story = false): void {
    this.cinematic = null;
    this.fs.earth.sunOverride = null;
    this.tree = cloneTree(tree);
    this.stats = stats;
    this.storyFlight = story && !!this.host.story;
    if (this.storyFlight) skipRollout = true;
    this.sim = new FlightSim(this.tree, getDef);
    this.fs.earth.setStorm(this.storyFlight ? 1 : 0);
    this.fs.earth.setCity(this.storyFlight ? 0 : 1);
    this.holdSaid = false;
    this.igniteT = 0;
    const gq = CONFIG.graphics[this.host.render.currentQuality];
    this.fs.setShadows(gq.shadows, Math.min(2048, Math.max(1024, gq.shadowMap / 2)));
    this.fs.earth.setQuality(this.host.render.currentQuality);
    this.fs.begin(this.sim);
    this.cams.fit(this.sim.vehicle.length);
    this.cams.mode = 'ground';
    this.hud.reset(this.sim);
    this.hud.setVisible(true);
    this.map.reset();
    this.map.setVisible(false);
    this.debrief.hide();
    this.t = 0;
    this.count = skipRollout ? 5 : COUNT_FROM;
    this.lastTick = this.count + 1;
    this.warpIndex = 0;
    this.warpUsed = 1;
    this.pitch = 0;
    this.stageLock = 0;
    this.camTouched = false;
    this.autoChase = false;
    this.shakeKick = 0;
    this.maxThrust = Math.max(1, stats.liftoffThrust);
    this.apoWarned = false;
    this.floorHint = false;
    this.endHint = '';
    this.autopilot = null;
    this.said.clear();
    this.host.input.captureFlightKeys = true;
    this.paused = false;
    audio.flightStart();
    audio.ambientMute(true);
    this.cockpit?.end();
    if (this.storyFlight) {
      this.cockpit ??= new Cockpit(this.fs, this.host.story!.cockpit);
      const capsule = this.sim.vehicle.list.find((p) => p.def.id === 'capsule');
      this.cockpit.begin(this.sim, capsule?.uid ?? null);
      this.hud.setVisible(false);
    } else if (this.fs.camera.near !== 0.2) {
      this.fs.camera.near = 0.2;
      this.fs.camera.updateProjectionMatrix();
    }
    if (skipRollout) this.beginCountdown();
    else {
      this.state = 'rollout';
      this.hud.setInstruments(false);
      this.hud.setCaption('ROLLOUT TO THE LAUNCH PAD');
      this.hud.setHint('<kbd>Space</kbd> skip');
      audio.rumbleShort(3);
    }
  }

  retry(): void {
    if (this.tree && this.stats) this.start(this.tree, this.stats, true);
  }

  /** Leave the flight for good (back to the hangar). */
  exit(): void {
    this.cockpit?.end();
    this.cinematic = null;
    this.fs.earth.sunOverride = null;
    this.state = 'idle';
    this.sim = null;
    this.autopilot = null;
    this.hud.setVisible(false);
    this.map.setVisible(false);
    this.debrief.hide();
    this.host.input.captureFlightKeys = false;
    this.host.hangar.setDoors(0);
    this.host.hangar.setRollout(0);
    audio.flightStop();
    audio.ambientMute(false);
    this.host.onExit();
  }

  /** Pause menu: stop the flight here and show the debrief. */
  endFlight(): void {
    if (!this.sim) return;
    if (this.state === 'rollout' || this.state === 'countdown') {
      this.exit();
      return;
    }
    if (this.sim.phase !== 'ended') this.sim.end();
    this.showDebrief();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    audio.flightMute(paused);
  }

  private beginCountdown(): void {
    const fs = this.fs;
    this.state = 'countdown';
    this.t = 0;
    this.host.hangar.setDoors(0);
    this.host.hangar.setRollout(0);
    if (fs.site) {
      fs.site.mobile.position.x = 0;
      fs.site.crawler.visible = false;
    }
    fs.root.position.set(0, 0, 0);
    this.hud.setInstruments(true);
    this.hud.setCaption('');
    this.hud.setHint(
      '<kbd>Shift</kbd>/<kbd>Ctrl</kbd> throttle &nbsp; <kbd>Z</kbd> full &nbsp; <kbd>X</kbd> cut &nbsp; <kbd>A</kbd>/<kbd>D</kbd> tilt &nbsp; <kbd>Space</kbd> stage &nbsp; <kbd>T</kbd> prograde &nbsp; <kbd>M</kbd> map &nbsp; <kbd>C</kbd> camera &nbsp; <kbd>[</kbd> <kbd>]</kbd> warp &nbsp; <kbd>Esc</kbd> menu',
      22,
    );
    if (this.storyFlight) {
      this.hud.setVisible(false);
      this.count = COUNT_FROM;
      return;
    }
    this.say(`T-${this.count} - go for launch`);
  }

  private say(text: string, tone: 'info' | 'good' | 'warn' | 'bad' = 'info'): void {
    if (this.storyFlight && this.host.story) {
      this.host.story.say(text, tone);
      return;
    }
    this.hud.pushCallout({ text, tone });
    audio.callout(tone);
  }

  private sayOnce(key: string, text: string, tone: 'info' | 'good' | 'warn' | 'bad' = 'info'): void {
    if (this.said.has(key)) return;
    this.said.add(key);
    this.say(text, tone);
  }

  // --------------------------------------------------------------- update
  /**
   * @param dt frame time (s)
   * @param paused the pause menu is open: draw, but do not advance anything
   * @param controls the player may steer (pointer captured, no menu)
   */
  update(dt: number, paused: boolean, controls: boolean): void {
    const sim = this.sim;
    if (!sim || this.state === 'idle') return;
    const input = this.host.input;
    const fs = this.fs;
    if (!paused) this.visualTime += dt;
    let simDt = 0;

    if (this.state === 'rollout') {
      if (!paused) {
        this.t += dt;
        if (controls && input.wasPressed('stage')) this.t = ROLL_TOTAL;
      }
      this.rollout(dt);
      if (this.t >= ROLL_TOTAL) this.beginCountdown();
    } else if (this.state === 'countdown' && this.cockpit && this.storyFlight) {
      if (!paused) this.storyCountdown(dt, sim, controls);
    } else if (this.state === 'countdown') {
      if (!paused) {
        this.count -= dt;
        this.countdown();
        if (controls) this.readControls(dt, sim, false);
        const before = sim.time;
        sim.advance(dt, 1);
        simDt = sim.time - before;
        if (this.count <= 0) {
          sim.release();
          this.state = 'flying';
          this.hud.setCountdown(null);
          audio.countTick(true);
          this.shakeKick = 1;
        }
      }
    } else if (this.state === 'flying') {
      if (!paused) {
        if (this.storyFlight && this.cockpit && !this.autopilot) {
          const before = sim.time;
          this.warpUsed = sim.advance(dt, this.cinematic !== null ? 1 : this.cockpit.warp);
          simDt = sim.time - before;
        } else {
          if (controls) this.readControls(dt, sim, true);
          else sim.input.pitch = 0;
          if (this.autopilot) this.autopilot.update(dt * this.warpUsed);
          this.guardWarp(sim);
          const before = sim.time;
          this.warpUsed = sim.advance(dt, CONFIG.flight.warpLevels[this.warpIndex]);
          simDt = sim.time - before;
        }
      }
    } else if (this.state === 'ending') {
      if (!paused) {
        this.endTimer -= dt;
        simDt = dt;
        if (this.endTimer <= 0) this.showDebrief();
      }
    }

    if (!paused) this.handleEvents(sim);

    // ---- scene + camera
    if (this.state !== 'rollout') fs.root.position.set(0, 0, 0);
    fs.update(sim, paused ? 0 : dt, simDt, this.visualTime);
    fs.updateMoon(sim);
    if (this.cinematic !== null) {
      if (!paused) this.cinematic += dt;
      this.endingShot(this.cinematic);
    } else if (this.cockpit && this.storyFlight && this.state !== 'debrief') {
      // story: the pilot's eye inside the capsule
      const look = controls ? input.consumeLook() : { x: 0, y: 0 };
      input.consumeWheel();
      if (this.autopilot && this.state === 'flying' && !paused) this.autopilot.update(dt * this.warpUsed);
      this.cockpit.noMalfunctions = !!this.autopilot;
      this.cockpit.update(paused ? 0 : dt, controls && !paused && !this.autopilot, input, look, this.state === 'flying');
      this.cockpit.placeCamera(fs.camera, this.shake(sim, dt, paused) * (this.state === 'flying' ? 1 : 0.3), this.visualTime);
    } else if (this.state !== 'rollout') {
      const look = controls && !this.map.visible ? input.consumeLook() : { x: 0, y: 0 };
      const wheel = controls ? input.consumeWheel() : 0;
      if (this.map.visible) {
        if (wheel) this.map.wheel(wheel);
      }
      const groundOk = fs.frame.padPos.length() < 120_000 && !!fs.site;
      if (this.cams.mode === 'ground' && !groundOk) this.cams.mode = 'chase';
      this.cams.update(paused ? 0 : dt, fs, look, this.map.visible ? 0 : wheel, this.shake(sim, dt, paused), sim.thrust > 0 ? sim.gForce : 0);
    }
    this.frameSubject(this.state !== 'rollout' && this.state !== 'debrief' && !this.storyFlight ? 0.085 : 0);
    fs.updateSky(this.visualTime, window.innerHeight);

    // ---- HUD, map, sound
    if (this.state !== 'debrief' && !this.storyFlight) {
      this.hud.update(sim, paused ? 0 : dt, {
        warp: this.warpUsed,
        warpRequest: CONFIG.flight.warpLevels[this.warpIndex],
        camera: this.state === 'rollout' ? '' : CAM_LABEL[this.cams.mode],
        advanced: sim.vehicle.brainLevel >= 2,
        prograde: sim.input.sas === 'prograde',
        autopilot: !!this.autopilot,
        clock: this.state === 'countdown' ? -Math.max(0, this.count) : this.state === 'rollout' ? 0 : sim.met,
      });
      this.map.draw(sim, dt, this.warpUsed);
    }
    if (!paused) this.sound(sim, dt);
  }

  /**
   * The instruments cover the bottom of the screen, so the picture is shifted
   * up a little: the rocket sits above the attitude dial instead of behind it.
   */
  private frameSubject(shift: number): void {
    const cam = this.fs.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const y = Math.round(h * shift);
    const v = cam.view;
    if (y === 0) {
      if (v?.enabled) cam.clearViewOffset();
      return;
    }
    if (!v || !v.enabled || v.fullWidth !== w || v.fullHeight !== h || v.offsetY !== y) cam.setViewOffset(w, h, 0, y, w, h);
  }

  // --------------------------------------------------------- story countdown
  /**
   * Story: the countdown runs only once the engines are armed. The player
   * presses IGNITION at T-3; the rocket is released at T-0 once the engines
   * have spooled up. With no ignition the count holds at zero.
   */
  private storyCountdown(dt: number, sim: FlightSim, controls: boolean): void {
    const c = this.cockpit!;
    void controls;
    if (c.countdownGo) {
      const before = Math.ceil(this.count);
      this.count = Math.max(0, this.count - dt);
      const n = Math.ceil(this.count);
      if (n < before && n > 0) audio.countTick();
      if (n < before && n === 3 && !c.ignited) this.host.story!.say('T-3. Ignition.', 'info');
    }
    c.countdownLeft = this.count;
    if (c.ignited) this.igniteT += dt;
    const before = sim.time;
    sim.advance(dt, 1);
    void before;
    if (this.count <= 0 && c.countdownGo) {
      if (!c.ignited) {
        if (!this.holdSaid) {
          this.holdSaid = true;
          this.host.story!.say('We are at zero and holding. Ignition, now.', 'warn');
        }
        return;
      }
      if (this.igniteT > 2.2) {
        sim.release();
        this.state = 'flying';
        audio.countTick(true);
        this.shakeKick = 1;
      }
    }
  }

  // -------------------------------------------------------------- rollout
  private rollout(dt: number): void {
    const fs = this.fs;
    const h = this.host.hangar;
    const t = this.t;
    const mid = fs.rocketLength * 0.5;
    if (t < ROLL_HANGAR) {
      // inside: the doors slide open and the mount starts to move
      h.setDoors(smooth(t / 2.4));
      const dz = smooth((t - 1.0) / 3.2) ** 1.6 * 16;
      h.setRollout(dz);
      const k = smooth(t / ROLL_HANGAR);
      const m = CONFIG.world.mount;
      _a.set(11 - 3 * k, 5.5 + 2.5 * k, -44 + 4 * k);
      _b.set(m.x, Math.min(26, mid + 2), m.z + dz + 14);
      FlightCameras.place(h.camera, _a, _b, 62);
      return;
    }
    const site = fs.site!;
    const u = (t - ROLL_HANGAR) / (ROLL_TOTAL - ROLL_HANGAR);
    // time-lapse along the crawlerway: quick in the middle, a gentle arrival
    const x = -(HANGAR_DISTANCE - 80) * (1 - smooth(u) ** 0.85);
    site.mobile.position.x = x;
    site.crawler.visible = true;
    fs.root.position.set(x, 0, 0);
    site.group.updateMatrixWorld(true);
    const G = -GROUND_DROP;
    const base = fs.frame.padPos.y;
    const arrive = smooth((u - 0.55) / 0.45);
    // tracking shot beside the crawler, then pull back to the pad camera
    _a.set(x + 46 - 30 * u, base + G + 3 + 5 * u, 70 + 30 * u).lerp(_b.set(this.cams.groundPos.x, base + this.cams.groundPos.y, this.cams.groundPos.z), arrive);
    _b.set(x, base + mid * (0.8 - 0.25 * arrive), 0);
    FlightCameras.place(fs.camera, _a, _b, 58 - 26 * arrive);
    this.hud.setCaption(u < 0.75 ? 'ROLLOUT TO THE LAUNCH PAD  ·  time-lapse' : 'ON THE PAD');
    void dt;
  }

  // ------------------------------------------------------------ countdown
  private countdown(): void {
    const sim = this.sim!;
    const n = Math.max(0, Math.ceil(this.count));
    this.hud.setCountdown(n > 0 ? n : null);
    if (n < this.lastTick) {
      this.lastTick = n;
      if (n > 0) audio.countTick();
      if (n === 8) this.say('Swing arms retracting');
      if (n === 6) this.say('Flight computer has control');
      if (n === 4) this.say('Sound suppression water on the pad');
    }
    if (this.count <= 3 && sim.phase === 'prelaunch') sim.ignite();
    // swing arms move away during T-8 .. T-5
    const site = this.fs.site;
    if (site) {
      const k = smooth((8 - this.count) / 3);
      site.arms.forEach((arm, i) => (arm.rotation.y = (i % 2 ? 1 : -1) * k * 1.35));
    }
  }

  // ------------------------------------------------------------- controls
  private readControls(dt: number, sim: FlightSim, flying: boolean): void {
    const input = this.host.input;
    const inp = sim.input;
    // ---- throttle: smooth with Shift / Ctrl, instant with Z / X
    if (!this.autopilot) {
      let floor = 0;
      for (const p of sim.vehicle.list) {
        const e = p.def.engine;
        if (e && p.attached && p.thrust > 0 && e.throttleable && !e.restartable) floor = 0.1;
      }
      if (input.isDown('throttleUp')) inp.throttle = Math.min(1, inp.throttle + dt * 0.55);
      if (input.isDown('throttleDown')) {
        const next = inp.throttle - dt * 0.55;
        if (next < floor && inp.throttle >= floor) {
          inp.throttle = floor;
          if (!this.floorHint) {
            this.floorHint = true;
            this.say('This engine cannot restart: Ctrl stops at 10% - X shuts it down for good', 'warn');
          }
        } else inp.throttle = Math.max(0, next);
      }
      if (input.wasPressed('throttleFull')) inp.throttle = 1;
      if (input.wasPressed('throttleCut')) inp.throttle = 0;
    }
    if (!flying) return;

    // ---- pitch: holding A / D builds up a smooth turn rate
    if (!this.autopilot) {
      const want = (input.isDown('pitchEast') ? 1 : 0) - (input.isDown('pitchWest') ? 1 : 0);
      this.pitch += (want - this.pitch) * Math.min(1, dt * (want === 0 ? 7 : 3.2));
      inp.pitch = Math.abs(this.pitch) < 0.02 ? 0 : this.pitch;
      if (want !== 0 && inp.sas === 'prograde') inp.sas = 'hold';
    }

    // ---- staging, with a short lock so a double press cannot drop two stages
    this.stageLock = Math.max(0, this.stageLock - dt);
    if (input.wasPressed('stage') && !this.autopilot) {
      if (this.stageLock > 0) this.hud.stageFlash('WAIT', false);
      else if (!sim.vehicle.hasNextStage) this.hud.stageFlash('NO MORE STAGES', false);
      else if (sim.stage()) this.stageLock = 1.3;
    }

    if (input.wasPressed('prograde') && !this.autopilot) {
      if (sim.vehicle.brainLevel < 2) this.say('Prograde hold needs the Advanced Flight Computer', 'warn');
      else {
        inp.sas = inp.sas === 'prograde' ? 'hold' : 'prograde';
        this.say(inp.sas === 'prograde' ? 'Prograde hold: nose follows the direction of travel' : 'Stability hold');
      }
    }
    if (input.wasPressed('map')) {
      this.map.setVisible(!this.map.visible);
      audio.click();
    }
    if (input.wasPressed('camera') && !this.map.visible) {
      const m = this.cams.cycle(this.fs.frame.padPos.length() < 120_000);
      this.camTouched = true;
      this.say(`Camera: ${CAM_LABEL[m]}`);
    }
    const levels = CONFIG.flight.warpLevels;
    if (input.wasPressed('warpUp') && this.warpIndex < levels.length - 1) {
      this.warpIndex++;
      this.warpNote(sim);
    }
    if (input.wasPressed('warpDown') && this.warpIndex > 0) {
      this.warpIndex--;
      this.warpNote(sim);
    }
    if (this.host.debug && input.wasPressed('autopilot')) this.setAutopilot(!this.autopilot);
  }

  private warpNote(sim: FlightSim): void {
    const want = CONFIG.flight.warpLevels[this.warpIndex];
    const can = sim.allowedWarp(want);
    audio.tick(1);
    if (can < want) {
      this.sayOnce(`warp-${can}`, sim.burning > 0
        ? 'Time warp is limited to 4x while engines burn'
        : sim.altCom < CONFIG.flight.earth.spaceAlt ? 'Time warp is limited to 4x inside the atmosphere' : 'Faster time warp needs to be above the air (140 km)');
    }
  }

  /** Drop out of fast warp shortly before the highest point, so the burn there is not missed. */
  private guardWarp(sim: FlightSim): void {
    const want = CONFIG.flight.warpLevels[this.warpIndex];
    if (want <= 4 || sim.inOrbit || this.autopilot) {
      if (sim.vVert < 0) this.apoWarned = false;
      return;
    }
    const o = sim.orbit;
    if (sim.vVert > 0 && o.bound && o.timeToApo < 14 + want * 0.4 && !this.apoWarned && sim.vehicle.canStillThrust()) {
      this.apoWarned = true;
      this.warpIndex = 0;
      this.say(`Apoapsis in ${Math.round(o.timeToApo)} s - time warp off`);
    }
    if (sim.vVert < 0) this.apoWarned = false;
  }

  setAutopilot(on: boolean): void {
    if (!this.sim) return;
    this.autopilot = on ? new Autopilot(this.sim) : null;
    if (!on) this.sim.input.targetAng = null;
    this.say(on ? 'Debug autopilot ON' : 'Debug autopilot OFF');
  }

  // --------------------------------------------------------------- events
  private handleEvents(sim: FlightSim): void {
    const events = sim.drainEvents();
    for (const ev of events) this.onEvent(sim, ev);
    if (this.state !== 'flying') return;

    // ground camera first, then the chase camera once the rocket is on its way
    if (!this.autoChase && !this.camTouched && sim.met > 7 && sim.liftedOff) {
      this.autoChase = true;
      this.cams.mode = 'chase';
    }
    // offer to end the flight when nothing more can happen
    let hint = '';
    if (sim.inOrbit) hint = '<b class="good">ORBIT ACHIEVED</b> &nbsp; <kbd>Enter</kbd> end flight and see the debrief &nbsp;·&nbsp; or keep flying &nbsp; <kbd>M</kbd> map';
    else if (sim.stats.fuelOut && sim.liftedOff) hint = 'Out of fuel &nbsp; <kbd>Enter</kbd> end flight &nbsp;·&nbsp; <kbd>]</kbd> time warp to see where it comes down';
    else if (!sim.liftedOff && sim.met > 5 && (sim.onGround || sim.burning === 0)) hint = 'The rocket is not lifting off &nbsp; <kbd>Enter</kbd> end flight';
    if (hint !== this.endHint) {
      this.endHint = hint;
      if (!this.storyFlight) this.hud.setHint(hint);
    }
  }

  private onEvent(sim: FlightSim, ev: FlightEvent): void {
    const d = describeEvent(ev, sim);
    if (this.storyFlight) this.host.story?.onEvent(ev, sim);
    else {
      for (const c of d.callouts) this.say(c.text, c.tone);
      if (d.card && settings.learningCards && CARDS[d.card] && this.cards.take(d.card)) this.hud.showCard(CARDS[d.card]);
    }
    const air = Math.pow(Math.min(1, sim.airDensity / SEA_LEVEL_DENSITY), 0.4);
    switch (ev.type) {
      case 'stage-sep':
        this.fs.separationPuffs(sim, ev.info === 'radial' ? 'radial' : 'stack');
        audio.bang(0.6, air);
        this.shakeKick = Math.max(this.shakeKick, 0.8);
        this.hud.stageFlash(ev.info === 'radial' ? 'BOOSTER SEPARATION' : 'STAGE SEPARATION');
        break;
      case 'orbit':
        this.warpIndex = Math.min(this.warpIndex, 2);
        break;
      case 'breakup':
        this.fs.explode(sim, false);
        audio.explosion(air);
        this.shakeKick = 1.5;
        this.finishSoon(3.4);
        break;
      case 'crash':
        this.fs.explode(sim, true);
        audio.explosion(1);
        this.shakeKick = 1.5;
        this.finishSoon(3.4);
        break;
      case 'landed':
        this.finishSoon(1.6);
        break;
      case 'ended':
        this.showDebrief();
        break;
      default:
        break;
    }
  }

  private finishSoon(delay: number): void {
    if (this.state !== 'flying') return;
    this.state = 'ending';
    this.endTimer = delay;
    this.map.setVisible(false);
    if (this.storyFlight && this.cockpit) {
      // the cabin is gone: watch from outside
      this.cockpit.end();
      this.storyFlight = false;
      this.cams.mode = 'chase';
      this.fs.camera.near = 0.2;
      this.fs.camera.updateProjectionMatrix();
    }
    if (this.cams.mode === 'onboard') this.cams.mode = 'chase';
    this.hud.setHint('');
  }

  private showDebrief(): void {
    const sim = this.sim;
    if (!sim || !this.stats || this.state === 'debrief') return;
    this.state = 'debrief';
    this.map.setVisible(false);
    this.hud.setVisible(false);
    if (this.cockpit && this.storyFlight) this.cockpit.end();
    audio.flightUpdate(0, 0, 0, 0, 0);
    this.host.input.exitLock();
    this.debrief.show(analyzeFlight(sim, this.stats), sim.telemetry, sim.events, this.host.isSandbox());
  }

  // ------------------------------------------------------- shake and sound
  private shake(sim: FlightSim, dt: number, paused: boolean): number {
    if (paused) return 0;
    this.shakeKick = Math.max(0, this.shakeKick - dt * 1.6);
    if (this.fs.exploded) return this.shakeKick;
    const power = Math.min(1.2, sim.thrust / this.maxThrust);
    const air = Math.min(1, sim.airDensity / SEA_LEVEL_DENSITY);
    // loud and rough in thick air, a faint tremble in space
    return power * (0.12 + 0.6 * Math.sqrt(air)) + Math.min(1, sim.q / 45_000) * 0.8 + this.shakeKick;
  }

  private sound(sim: FlightSim, dt: number): void {
    if (this.state === 'debrief') return;
    const power = this.fs.exploded ? 0 : Math.min(1, sim.thrust / this.maxThrust);
    const rho = Math.min(1, sim.airDensity / SEA_LEVEL_DENSITY);
    // outside cameras hear through the air; the onboard camera only hears the structure
    const air = Math.pow(rho, 0.45) * (this.cams.mode === 'onboard' ? 0.35 : 1);
    const near = Math.max(0, 1 - sim.alt / 6000);
    const size = Math.min(1, this.maxThrust / 2.5e6);
    audio.flightUpdate(power, air, near, this.fs.exploded ? 0 : Math.min(1, sim.q / 50_000) * Math.sqrt(rho + 0.05), size);
    if (this.state !== 'flying') return;
    if (sim.stress > 0.6) {
      this.creakTimer -= dt * (1 + (sim.stress - 0.6) * 6);
      if (this.creakTimer <= 0) {
        this.creakTimer = 0.5 + Math.random() * 0.9;
        audio.creak(sim.stress);
      }
    }
    if (sim.stress > 0.85 || sim.heat > 0.85) {
      this.warnTimer -= dt;
      if (this.warnTimer <= 0) {
        this.warnTimer = 0.75;
        audio.warning(sim.heat > sim.stress);
      }
    }
  }

  // ---------------------------------------------------------------- debug
  /** Jump straight to the pad (skips the rollout). */
  skipRollout(): void {
    if (this.state === 'rollout') this.beginCountdown();
  }

  /** Debug / tests: skip the countdown and lift off now. */
  liftoffNow(): void {
    const sim = this.sim;
    if (!sim) return;
    if (this.state === 'rollout') this.beginCountdown();
    if (this.state === 'countdown') {
      sim.launch();
      this.state = 'flying';
      this.hud.setCountdown(null);
    }
  }

  setCamera(mode: CamMode, yaw?: number, pitch?: number, dist?: number): void {
    this.cams.mode = mode;
    this.camTouched = true;
    if (yaw !== undefined) this.cams.yaw = this.cams.yawT = yaw;
    if (pitch !== undefined) this.cams.pitch = this.cams.pitchT = pitch;
    if (dist !== undefined) this.cams.dist = this.cams.distT = dist;
  }

  /** Good ending: time since the restart signal was sent (null = not playing). */
  cinematic: number | null = null;

  /** The restart signal: leave the cockpit for the cinematic shot of the night side. */
  private endingPlaced = false;

  startEnding(): void {
    this.cinematic = 0;
    this.endingPlaced = false;
    if (this.cockpit) {
      this.cockpit.coast = false;
      this.cockpit.warp = 1;
    }
    this.cockpit?.end();
    this.fs.camera.near = 50;
    this.fs.camera.updateProjectionMatrix();
  }

  /**
   * The camera hangs above Earth's night side and drifts slowly while the grid
   * comes back, region by region (a sweep in longitude).
   */
  private endingShot(t: number): void {
    const fs = this.fs;
    const R = CONFIG.flight.earth.radius;
    // the flight is over: the view moves to a high orbit above Earth's night side
    const sim = this.sim!;
    if (!this.endingPlaced) {
      this.endingPlaced = true;
      const a = Math.atan2(-SUN_INERTIAL.y, -SUN_INERTIAL.x) + 0.35;
      const r = R * 3.4;
      const v = Math.sqrt(CONFIG.flight.earth.mu / r);
      sim.setState(r * Math.cos(a), r * Math.sin(a), -v * Math.sin(a), v * Math.cos(a));
      sim.input.throttle = 0;
    }
    const earth = fs.frame.toLocal(0, 0, 0, _a);
    const dist = earth.length();
    fs.camera.position.set(0, 0, 0);
    fs.camera.up.set(0, 0, 1);
    fs.camera.lookAt(earth.x + R * 0.25 * Math.sin(t * 0.05), earth.y, earth.z);
    const ang = THREE.MathUtils.radToDeg(2 * Math.asin(Math.min(1, R / dist)));
    const fov = ang * (1.35 - Math.min(1, t / 24) * 0.25);
    if (Math.abs(fs.camera.fov - fov) > 0.001) {
      fs.camera.fov = fov;
      fs.camera.updateProjectionMatrix();
    }
    void _b;
    const k = Math.min(1, Math.max(0, (t - 5) / 24));
    fs.earth.setCity(1, k * k * (3 - 2 * k) * Math.PI * 2.05);
    fs.earth.setStorm(1 - 0.6 * k);
  }

  /** Story: the flight is a cockpit flight. */
  get isStoryFlight(): boolean {
    return this.storyFlight;
  }

  setWarp(factor: number): void {
    const i = CONFIG.flight.warpLevels.indexOf(factor);
    if (i >= 0) this.warpIndex = i;
  }
}
