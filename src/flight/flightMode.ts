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
import { Autopilot, flyToOrbit } from '../sim/flight/autopilot';
import { FlightSim, type FlightEvent } from '../sim/flight/flightSim';
import type { RocketStats } from '../sim/stats';
import { CARDS, CardMemory, describeEvent } from './callouts';
import { CAM_LABEL, FlightCameras, type CamMode } from './cameras';
import { DebriefUI } from './debriefUI';
import { FlightHud } from './flightHud';
import { FlightScene } from './flightScene';
import { Boarding } from './boarding';
import { GROUND_DROP, SUN_INERTIAL, setSunNight } from './frame';
import { MapView } from './mapView';
import { HANGAR_DISTANCE } from './padSite';
import { CABIN_LAYER, Deck, type DeckHost } from './deck';
import type { XRSystem } from '../xr/xr';
import type { WalkWorld } from '../player/controller';
import { storyAudio } from '../core/storyAudio';

export type FlightState = 'idle' | 'rollout' | 'boarding' | 'countdown' | 'flying' | 'ending' | 'debrief';
export type FlightView = 'hangar' | 'flight' | 'map';

export interface FlightHost {
  render: RenderSystem;
  input: Input;
  ui: HTMLElement;
  environment: THREE.Texture;
  debug: boolean;
  xr: XRSystem;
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
    cockpit: DeckHost;
    /** Mission control lines go to the radio (Dr. Ruiz) instead of the HUD. */
    say(text: string, tone: 'info' | 'good' | 'warn' | 'bad'): void;
    /** Called for every sim event (act logic). */
    onEvent(ev: FlightEvent, sim: FlightSim): void;
    /** Outdoor wind 0..1 while boarding (0 = sealed in the capsule). */
    ambience(wind: number): void;
    /** Screen fade to black (k = 1) over `secs`; `white` = the debrief fade. */
    fade(k: number, secs: number, white?: boolean): void;
    /** The flight is over: debrief in the lab (in-world board). */
    report?(sim: FlightSim, corridor: number): void;
  };
}

/** Rollout cutscene: end of shot 1 (VAB doors, tracks), shot 2 (wide with the tower), total. */
const CUTS = [0, 5, 10, 14.5, 19.5];
const ROLL_TOTAL = 25;
const COUNT_FROM = 10;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _up = new THREE.Vector3();
const _m4 = new THREE.Matrix4();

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
  private holdT = 0;
  private ideal: Array<[number, number]> = [];
  private guide: Autopilot | null = null;
  /** Cockpit flight: the debrief happens on the board in the lab. */
  private boardFlight = false;
  private slow = false;
  private whiteOut = false;
  private givenUp = false;
  private orbitT = 0;
  /** Missions switch this off and end the flight themselves. */
  autoEnd = true;
  /** Tests: lowest time warp of a cockpit flight. */
  debugWarp = 1;
  private beepT = 0;
  private corridorOn = 0;
  private corridorAll = 0;
  private floodsOn = 0;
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
  cockpit: Deck | null = null;
  private storyFlight = false;
  private storyMode = false;
  boarding: Boarding | null = null;
  /** Seconds since the clamps let go. */
  private relT = 0;
  /** Debug: a fixed camera in the pad frame instead of the usual one. */
  private debugShot: { p: THREE.Vector3; t: THREE.Vector3; fov: number } | null = null;
  /** Debug (F9 in ?debug, or __game.feedFull): show one cockpit camera feed full screen. */
  debugFeed: number | null = null;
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
      if (e.code === 'F9' && this.host.debug && this.cockpitActive) this.debugFeed = this.debugFeed === null ? 0 : this.debugFeed >= 4 ? null : this.debugFeed + 1;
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
    return this.map.visible ? 'map' : 'flight';
  }

  // ---------------------------------------------------------------- start
  start(tree: RocketTree, stats: RocketStats, skipRollout = false, story = false): void {
    this.cinematic = null;
    this.fs.earth.sunOverride = null;
    this.tree = cloneTree(tree);
    this.stats = stats;
    this.storyFlight = story && !!this.host.story;
    this.boardFlight = this.storyFlight;
    this.slow = this.whiteOut = this.givenUp = false;
    this.orbitT = 0;
    this.storyMode = this.storyFlight;
    setSunNight(this.storyFlight);
    this.fs.setNight(this.storyFlight ? 1 : 0);
    this.sim = new FlightSim(this.tree, getDef);
    this.fs.earth.setStorm(0);
    this.fs.earth.setCity(1);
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
    this.dropBoarding();
    this.relT = 0;
    this.holdT = 0;
    this.floodsOn = 0;
    // the flight camera rides in the player rig for the whole flight (pad frame, cabin or free scene)
    this.host.xr.useCamera(this.fs.camera);
    this.rigTo(this.fs.site?.group ?? this.fs.scene);
    this.debugShot = null;
    this.debugFeed = null;
    if (this.fs.camera.near !== 0.2) {
      this.fs.camera.near = 0.2;
      this.fs.camera.updateProjectionMatrix();
    }
    if (this.storyFlight) this.hud.setVisible(false);
    if (skipRollout) {
      if (this.storyFlight) this.enterCockpit();
      this.beginCountdown();
    } else {
      this.state = 'rollout';
      this.hud.setInstruments(false);
      this.hud.setCaption('');
      this.hud.setHint('');
      this.fs.site?.floods.forEach((l) => (l.intensity = 0));
      audio.rumbleShort(4);
      audio.swell(ROLL_TOTAL);
      storyAudio.mute(false);
      storyAudio.setWind(0.45);
    }
  }

  retry(): void {
    if (this.tree && this.stats) this.start(this.tree, this.stats, true, this.storyMode);
  }

  /** Parents the player rig (camera + controllers) and resets it. */
  private rigTo(parent: THREE.Object3D): void {
    const rig = this.host.xr.rig;
    parent.add(rig);
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
  }

  private dropBoarding(): void {
    this.boarding?.dispose();
    this.boarding = null;
  }

  /** VR walking during the walk to the capsule. */
  get walkWorld(): WalkWorld | null {
    return this.state === 'boarding' ? this.boarding : null;
  }

  /** Story: the player is in the seat; the cabin is built into the capsule. */
  private enterCockpit(): void {
    const sim = this.sim!;
    this.cockpit ??= new Deck(this.fs, this.host.story!.cockpit);
    const crew = sim.vehicle.list.filter((p) => p.def.crew);
    const seats = crew.reduce((n, p) => n + p.def.crew!.seats, 0);
    const top = crew.find((p) => p.def.crew!.seats > 0) ?? crew[0];
    this.cockpit.begin(sim, top?.uid ?? null, Math.max(1, seats));
    this.computeIdeal();
    this.guide = new Autopilot(sim);
    this.corridorOn = this.corridorAll = 0;
    this.hud.setVisible(false);
  }

  /** The cockpit is in use (the player sits in the capsule). */
  get cockpitActive(): boolean {
    return !!this.cockpit && this.storyFlight && (this.state === 'countdown' || this.state === 'flying');
  }

  /** Leave the flight for good (back to the hangar). */
  exit(): void {
    this.cockpit?.end();
    this.dropBoarding();
    this.host.xr.rig.removeFromParent();
    this.host.xr.rig.position.set(0, 0, 0);
    this.host.xr.rig.rotation.set(0, 0, 0);
    this.host.xr.useCamera(this.host.hangar.camera);
    this.host.story?.fade(0, 0);
    storyAudio.setWind(0);
    storyAudio.setMotor(0);
    this.host.story?.ambience(0);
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
    if (this.state === 'rollout' || this.state === 'boarding' || this.state === 'countdown') {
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
      fs.site.rolloutLight.intensity = 0;
      fs.site.setVabDoors(1);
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
      this.count = 60;
      this.say('T minus 60. Switches on, left to right.');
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
        simDt = dt;
        // skip: hold Space / a trigger for a moment
        const hold = controls && (input.isDown('stage') || this.host.xr.hands.some((h) => h.press));
        this.holdT = hold ? this.holdT + dt : 0;
        if (this.holdT > 0.8) this.t = ROLL_TOTAL;
      }
      this.rolloutMove();
      if (this.t >= ROLL_TOTAL) this.endRollout();
    } else if (this.state === 'boarding') {
      if (!paused) simDt = dt;
    } else if (this.state === 'countdown' && this.cockpit && this.storyFlight) {
      if (!paused) {
        this.storyCountdown(dt, sim, controls);
        simDt = dt;
      }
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
          this.deckFlight(dt, sim);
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
        // cockpit flights: a short slow-motion moment, then white
        simDt = dt * (this.slow ? 0.3 : 1);
        if (this.slow && this.cockpit && this.storyFlight) sim.advance(dt * 0.3, 1);
        if (this.slow && !this.whiteOut && this.endTimer < 0.9) {
          this.whiteOut = true;
          this.host.story?.fade(1, 0.8, true);
        }
        if (this.endTimer <= 0) this.showDebrief();
      }
    }

    if (!paused) this.handleEvents(sim);

    // ---- scene + camera
    if (this.state !== 'rollout') fs.root.position.set(0, 0, 0);
    if (!paused) this.padSequence(dt, sim);
    fs.update(sim, paused ? 0 : dt, simDt, this.visualTime);
    fs.updateMoon(sim);
    if (this.cinematic !== null) {
      if (!paused) this.cinematic += dt;
      this.endingShot(this.cinematic);
    } else if (this.state === 'rollout') {
      this.rolloutCamera();
    } else if (this.state === 'boarding' && this.boarding) {
      const look = controls ? input.consumeLook() : { x: 0, y: 0 };
      input.consumeWheel();
      const vr = this.host.xr.presenting;
      if (vr && fs.site) {
        fs.site.group.worldToLocal(this.host.xr.head(_a));
        this.boarding.syncHead(_a.x, _a.z);
      }
      const r = this.boarding.update(paused ? 0 : dt, controls && !paused, input, look, vr);
      if (!vr) this.boarding.place(fs.camera);
      if (r === 'enter') this.boardCapsule();
    } else if (this.cockpit && this.storyFlight && this.state !== 'debrief') {
      // story: the pilot's eye inside the capsule
      const look = controls ? input.consumeLook() : { x: 0, y: 0 };
      input.consumeWheel();
      if (this.autopilot && this.state === 'flying' && !paused) this.autopilot.update(dt * this.warpUsed);
      this.cockpit.noMalfunctions = !!this.autopilot;
      this.cockpit.update(paused ? 0 : dt, controls && !paused && !this.autopilot, input, look, this.state === 'flying');
      const rumble = this.shake(sim, dt, paused) * (this.state === 'flying' ? 1 : 0.35 + 0.65 * Math.min(1, this.igniteT / 2));
      if (this.debugShot) this.placeShot();
      else this.cockpit.placeCamera(fs.camera, rumble, this.visualTime);
      // the cabin is on layer 1: hidden for outside views
      fs.camera.layers.mask = this.debugShot ? 1 : 1 | (1 << CABIN_LAYER);
    } else {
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
    const before = Math.ceil(this.count);
    // real launch rule: not ready at T-10 = automatic hold
    const hold = !c.countdownGo && this.count <= 10;
    if (hold && !c.holding) {
      this.say('Holding at T minus ten. Finish the switches.', 'warn');
      audio.warning();
    } else if (!hold && c.holding && this.count > 0) this.say('Systems are go. Resuming the count.', 'good');
    c.holding = hold || (this.count <= 0 && !c.ignited);
    if (!hold) this.count = Math.max(0, this.count - dt);
    if (c.ignited && this.count > 3) this.count = 3;
    const n = Math.ceil(this.count);
    if (n < before) {
      if (n <= 10 && n > 0) audio.countTick();
      if (n === 45) this.say('T minus 45. Main power, then fuel pumps.');
      if (n === 30) this.say('T minus 30. Guidance and comms next.');
      if (n === 20) this.say('T minus 20. Arm the engines.');
      if (n === 10 && c.countdownGo) this.say('Go for launch. Flip the guard, press IGNITION.', 'good');
      if (n === 5) this.say('Five. Water on the pad.');
    }
    c.countdownLeft = this.count;
    if (c.ignited) this.igniteT += dt;
    sim.advance(dt, 1);
    if (this.count <= 0) {
      if (!c.ignited) {
        if (!this.holdSaid) {
          this.holdSaid = true;
          this.say('Holding at zero. Flip the guard and press IGNITION.', 'warn');
        }
        return;
      }
      if (this.igniteT > 2.2) {
        sim.release();
        this.state = 'flying';
        audio.countTick(true);
        this.shakeKick = 1;
        this.say('Lift-off! Follow the rings with the wheel.', 'good');
      }
    }
  }

  // ------------------------------------------------------------ cockpit flight
  /** Ideal ascent for THIS rocket: the gravity-turn autopilot flown ahead of time on a copy. Pitch (deg) by altitude. */
  private computeIdeal(): void {
    this.ideal = [];
    try {
      const ghost = new FlightSim(cloneTree(this.tree!), getDef);
      flyToOrbit(ghost, 700);
      let top = -1;
      for (const t of ghost.telemetry) {
        if (t.alt > top + 150) {
          top = t.alt;
          this.ideal.push([t.alt, t.pitch]);
        }
      }
    } catch (err) {
      console.warn('ideal ascent failed', err);
    }
    if (this.ideal.length < 4) this.ideal = [[0, 90], [1500, 88], [12000, 60], [40000, 30], [90000, 8], [180000, 0]];
  }

  private idealPitch(alt: number): number {
    const p = this.ideal;
    if (alt <= p[0][0]) return p[0][1];
    for (let i = 1; i < p.length; i++) {
      if (alt <= p[i][0]) {
        const k = (alt - p[i - 1][0]) / Math.max(1, p[i][0] - p[i - 1][0]);
        return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k;
      }
    }
    return p[p.length - 1][1];
  }

  /** Everything the cabin shows instead of a HUD: corridor, stress glow, fuel tubes, stage / boost lights. */
  private deckFlight(dt: number, sim: FlightSim): void {
    const c = this.cockpit!;
    const v = sim.vehicle;
    const E = CONFIG.flight.earth;
    // stress: the cabin glows orange, then red (Max-Q): easing the lever down lowers it
    c.stress += (THREE.MathUtils.clamp((sim.stress - 0.45) / 0.5, 0, 1) - c.stress) * Math.min(1, dt * 4);
    if (sim.stress > 0.7) {
      this.sayOnce('ease', 'Max-Q! The air is pushing hard. Ease the thrust lever back.', 'warn');
      if (!this.said.has('card:maxq')) {
        this.said.add('card:maxq');
        c.note(CARDS.maxq);
      }
    }
    // fuel per stage
    const fracs: number[] = [];
    for (const g of v.groups) {
      let f = 0;
      for (const t of g.tanks) if (v.parts[t].attached) f += v.parts[t].fuel;
      if (g.capacity > 0 && g.tanks.some((t) => v.parts[t].attached)) fracs.push(f / g.capacity);
    }
    c.setFuel(fracs);
    if (c.stageGlow) {
      this.beepT -= dt;
      if (this.beepT <= 0) {
        this.beepT = 1.3;
        audio.warning();
      }
      if (!v.hasNextStage) c.stageGlow = false;
    }
    // guidance cuts the engines once the arc is high enough; BOOST at the top closes the orbit
    if (!c.coast && !sim.inOrbit && sim.alt > 70_000 && sim.orbit.apoAlt >= 180_000) {
      c.coast = true;
      sim.progradeAllowed = true;
      sim.input.sas = 'prograde';
      this.say('Engines off. Coast up to the top of the arc.', 'good');
      c.note(CARDS.apoapsis ?? CARDS.orbit);
    }
    // the orbit burn must be centred on the top of the arc: a weak engine has to start minutes early
    const lead = this.guide ? this.guide.insertLead() : 30;
    c.boostHere = c.coast && !sim.inOrbit && sim.altCom > E.spaceAlt && (sim.orbit.timeToApo < lead + 4 || sim.vVert < 0);
    if (c.boostHere) this.sayOnce('boost', 'BOOST now! Hold it until the path closes into a ring.', 'good');
    if (c.coast && !sim.inOrbit) {
      // burning: along the horizon, nose a little up while falling; coasting: nose along the path
      sim.input.targetAng = c.boostHeld && this.guide ? this.guide.insertAngle() : null;
      if (!c.boostHere && sim.orbit.timeToApo < lead + 25) this.sayOnce('ready', 'Coming up on the top of the arc. Hand on BOOST.');
    } else if (c.coast) sim.input.targetAng = null;
    // the path is closed with a little margin: BOOST switches itself off
    if (c.coast && sim.inOrbit && sim.orbit.periAlt > E.orbitPeriapsis + 10_000) c.boostBlocked = true;
    // no way to orbit any more: do not make the player wait for the ground
    if (this.state === 'flying' && !this.givenUp && !sim.inOrbit && sim.vVert < 0 && sim.stats.maxAlt > 80_000 && sim.alt < 70_000) {
      this.givenUp = true;
      this.say('We are falling back into the air. This flight is over.', 'bad');
      this.finishSoon(2.6, true);
    }
    // orbit: a moment to enjoy it, then home for the debrief (missions decide for themselves)
    if (this.autoEnd && c.boostBlocked && sim.inOrbit && this.state === 'flying') {
      this.orbitT += dt;
      if (this.orbitT > 14) this.finishSoon(2.2, true);
    }
    // fast-forward the quiet coast up to the burn
    const quiet = c.coast && !c.boostHeld && !sim.inOrbit && sim.orbit.timeToApo > lead + 30 && sim.q < 20;
    c.warp = Math.max(this.debugWarp, quiet ? 4 : 1);
    if (c.coast && c.boostHeld && !v.canStillThrust()) this.sayOnce('dry', v.hasNextStage ? 'This engine is done. Press STAGE, then BOOST again.' : 'No fuel left to boost.', 'warn');
    // corridor rings in the window
    // above the thick air the flight computer keeps the nose on the path; the player watches the globe
    if (sim.alt > 45_000 && sim.input.sas !== 'prograde' && c.sw[2]) {
      sim.progradeAllowed = true;
      sim.input.sas = 'prograde';
      this.sayOnce('guided', 'Guidance has the nose now. Watch the globe: STAGE when it glows.', 'good');
    }
    const powered = !c.coast && sim.alt > 250 && sim.alt < 45_000 && sim.thrust > 0;
    if (powered) {
      const step = Math.max(500, sim.alt * 0.22);
      const errs: number[] = [];
      for (let i = 0; i < 6; i++) errs.push(sim.pitchDeg - this.idealPitch(sim.alt + (i + 1) * step));
      c.setCorridor(errs);
      this.corridorAll += dt;
      if (Math.abs(sim.pitchDeg - this.idealPitch(sim.alt)) < 5) this.corridorOn += dt;
    } else c.setCorridor(null);
    this.host.xr.extraVignette = THREE.MathUtils.clamp((sim.gForce - 2.6) / 3.5, 0, 0.55);
  }

  /** Share of the powered ascent flown inside the corridor (0..1) and whether orbit was reached. */
  get report(): { corridor: number; orbit: boolean } {
    return { corridor: this.corridorAll > 5 ? this.corridorOn / this.corridorAll : 0, orbit: !!this.sim?.inOrbit };
  }

  // -------------------------------------------------------------- rollout
  /** Shot index of the cutscene at time t. */
  private shot(): number {
    let i = 0;
    while (i < CUTS.length - 1 && this.t >= CUTS[i + 1]) i++;
    return i;
  }

  /** Where the crawler is along the crawlerway (pad frame x): each shot shows a slow stretch of the trip. */
  private rolloutX(): number {
    const t = this.t;
    if (t < CUTS[1]) return -HANGAR_DISTANCE - 16 + 22 * smooth(t / CUTS[1]) ** 1.2;
    if (t < CUTS[2]) return -150 + 28 * ((t - CUTS[1]) / (CUTS[2] - CUTS[1]));
    return -9 * (1 - smooth((t - CUTS[2]) / 3.5));
  }

  /** Cutscene, the moving parts: hangar doors slide open, the crawler carries the rocket out, floodlights come on one by one. */
  private rolloutMove(): void {
    const fs = this.fs;
    const site = fs.site!;
    const x = this.rolloutX();
    site.mobile.position.x = x;
    site.crawler.visible = true;
    fs.root.position.set(x, 0, 0);
    site.setVabDoors(smooth(this.t / 3));
    site.rolloutLight.intensity = this.t < CUTS[1] ? 1800 * fs.night : 0;
    let on = 0;
    site.floods.forEach((l, i) => {
      const k = smooth((this.t - (CUTS[2] + 0.6 + i * 1.3)) / 0.35);
      l.intensity = 14000 * k;
      if (k > 0) on++;
    });
    if (on > this.floodsOn) {
      this.floodsOn = on;
      audio.clunk(0.9);
    }
    // dip to black on every cut (this is also how the fixed VR viewpoints change)
    const near = Math.min(...CUTS.slice(1).map((c) => Math.abs(this.t - c)), ROLL_TOTAL - this.t, this.t + 0.2);
    this.host.story?.fade(near < 0.28 ? 1 : 0, 0.25);
  }

  /**
   * Five shots in the pad frame: hangar doors, the crawler at night, floodlights, a slow pass
   * up the rocket, the wide shot with the tower and the stars. Desktop: slow camera moves.
   * VR: the viewpoint of each shot is fixed (the head is still tracked), cuts are fades.
   */
  private rolloutCamera(): void {
    const fs = this.fs;
    const site = fs.site!;
    const xr = this.host.xr;
    const vr = xr.presenting;
    const i = this.shot();
    const end = i + 1 < CUTS.length ? CUTS[i + 1] : ROLL_TOTAL;
    const k = vr ? 0.5 : smooth((this.t - CUTS[i]) / (end - CUTS[i]));
    const x = site.mobile.position.x;
    const G = -GROUND_DROP;
    const len = fs.rocketLength;
    const mid = len * 0.5;
    let fov = 50;
    if (i === 0) {
      _a.set(-HANGAR_DISTANCE + 30 - 3 * k, G + 0.9, 13.6);
      _b.set(x + 4, G + 9 + mid * 0.5 * k, 0);
      fov = 52;
    } else if (i === 1) {
      _a.set(-108, G + 2.5, -40 + 4 * k);
      _b.set(x, mid * 0.7, 0);
      fov = 46;
    } else if (i === 2) {
      _a.set(-60 + 6 * k, G + 3, 46);
      _b.set(x * 0.5, mid, -6);
      fov = 44;
    } else if (i === 3) {
      _a.set(17, G + 4 + len * 0.85 * k, 15);
      _b.set(0, _a.y + 2.5, 0);
      fov = 42;
    } else {
      _a.set(84 - 10 * k, G + 2, 104 - 10 * k);
      _b.set(0, mid * 1.1, -4);
      fov = 36 - 4 * k;
    }
    if (vr) {
      // stand at the viewpoint, turned towards the subject; the headset does the looking
      xr.rig.position.set(_a.x, Math.max(G, _a.y - 1.6), _a.z);
      xr.rig.rotation.set(0, Math.atan2(-(_b.x - _a.x), -(_b.z - _a.z)), 0);
    } else {
      const cam = fs.camera;
      cam.position.copy(_a);
      cam.quaternion.setFromRotationMatrix(_m4.lookAt(_a, _b, _up.set(0, 1, 0)));
      if (Math.abs(cam.fov - fov) > 0.005) {
        cam.fov = fov;
        cam.updateProjectionMatrix();
      }
    }
  }

  private endRollout(): void {
    if (this.storyFlight) this.beginBoarding();
    else this.beginCountdown();
  }

  // ------------------------------------------------------------- boarding
  /** Story: the player walks to the capsule (tower elevator, crew access arm). */
  private beginBoarding(): void {
    const fs = this.fs;
    const site = fs.site!;
    const story = this.host.story!;
    this.state = 'boarding';
    site.mobile.position.x = 0;
    site.crawler.visible = false;
    site.rolloutLight.intensity = 0;
    site.setVabDoors(1);
    fs.root.position.set(0, 0, 0);
    site.setNight(fs.night);
    this.dropBoarding();
    const b = (this.boarding = new Boarding(site, {
      prompt: (text) => story.cockpit.prompt(text),
      ruiz: (text) => story.cockpit.ruiz(text),
      self: (text) => story.cockpit.self(text),
      ambience: (wind) => story.ambience(wind),
      hands: () => story.cockpit.hands(),
    }));
    // the player stands on the road to the pad: rig in the pad frame
    this.rigTo(site.group);
    if (this.host.xr.presenting) this.host.xr.place(b.pos.x, b.pos.y, b.pos.z, b.yaw);
    story.fade(1, 0);
    story.fade(0, 1.2);
    story.cockpit.keyHelp('<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk &nbsp; <kbd>Mouse</kbd> look &nbsp; <kbd>E</kbd> / <kbd>Click</kbd> use');
  }

  /** Through the hatch: fade, the hatch closes with a heavy thud, the player is in the seat. */
  private boardCapsule(): void {
    const story = this.host.story!;
    story.fade(1, 0.3);
    story.cockpit.prompt('');
    window.setTimeout(() => {
      if (this.state !== 'boarding') return;
      this.dropBoarding();
      story.ambience(0);
      this.enterCockpit();
      this.beginCountdown();
      audio.clunk(1);
      audio.rumbleShort(0.9);
      story.fade(0, 1.4);
    }, 520);
  }

  /** Pad machinery for this frame: access arm, hold-down clamps, umbilicals, deluge water. */
  private padSequence(dt: number, sim: FlightSim): void {
    const site = this.fs.site;
    if (!site) return;
    const counting = this.state === 'countdown' && (!this.storyFlight || !!this.cockpit?.countdownGo);
    let crew = 0;
    if (counting) crew = this.storyFlight ? smooth((12 - this.count) / 4) : smooth((8 - this.count) / 3);
    else if (this.state !== 'rollout' && this.state !== 'boarding' && this.state !== 'countdown') crew = 1;
    const gone = this.state === 'flying' || this.state === 'ending' || this.state === 'debrief';
    if (this.state === 'flying') this.relT += dt;
    const rel = gone ? this.relT : 0;
    site.setCrewArm(crew);
    site.setClamps(smooth(rel / 0.4));
    site.setUmbilicals(smooth(rel / 1.5));
    this.fs.delugeOn = (counting && this.count < 5) || (this.state === 'flying' && sim.alt < 70);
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
    if (this.storyFlight) {
      this.host.story?.onEvent(ev, sim);
      const c = this.cockpit;
      for (const co of d.callouts) this.say(co.text, co.tone);
      if (c && d.card && CARDS[d.card] && this.cards.take(d.card)) c.note(CARDS[d.card]);
      if (c && (ev.type === 'fuel-out' || ev.type === 'booster-out' || ev.type === 'meco') && sim.vehicle.hasNextStage) c.stageGlow = true;
      if (c && ev.type === 'stage-sep') c.sepT = 5;
      if (c && ev.type === 'orbit') {
        c.coast = true;
        c.note(CARDS.orbit);
        this.say('Orbit! You are falling around the Earth. Pull SEAT RELEASE to float.', 'good');
      }
    } else {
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
        if (this.boardFlight && this.state === 'flying') this.finishSoon(1.8, true);
        else this.showDebrief();
        break;
      default:
        break;
    }
  }

  /** @param stay keep the view in the cabin (nothing blew up) */
  private finishSoon(delay: number, stay = false): void {
    if (this.state !== 'flying') return;
    this.state = 'ending';
    this.endTimer = this.boardFlight ? Math.min(delay, 2.6) : delay;
    this.slow = this.boardFlight;
    this.map.setVisible(false);
    if (this.storyFlight && this.cockpit && !stay) {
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
    if (this.boardFlight && this.host.story?.report) {
      this.host.story.report(sim, this.report.corridor);
      return;
    }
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
    if (this.state === 'rollout') this.endRollout();
  }

  /** Debug / tests: skip the rollout and the walk, straight to the countdown (in the seat for story flights). */
  skipToCountdown(): void {
    if (this.state !== 'rollout' && this.state !== 'boarding') return;
    this.dropBoarding();
    this.host.story?.fade(0, 0);
    this.fs.site?.setNight(this.fs.night);
    if (this.storyFlight) {
      this.host.story!.ambience(0);
      this.enterCockpit();
    }
    this.beginCountdown();
  }

  /** Debug: fixed camera at a point of the pad frame looking at another (null = off). */
  setShot(p: [number, number, number] | null, t: [number, number, number] = [0, 0, 0], fov = 50): void {
    this.debugShot = p ? { p: new THREE.Vector3(...p), t: new THREE.Vector3(...t), fov } : null;
  }

  private placeShot(): void {
    const site = this.fs.site;
    const s = this.debugShot;
    if (!site || !s) return;
    const cam = this.fs.camera;
    site.group.localToWorld(_a.copy(s.p));
    site.group.localToWorld(_b.copy(s.t));
    if (cam.near !== 0.2) {
      cam.near = 0.2;
      cam.updateProjectionMatrix();
    }
    FlightCameras.place(cam, _a, _b, s.fov, _up.set(0, 1, 0).transformDirection(site.group.matrixWorld));
  }

  /** Debug / tests: skip the countdown and lift off now. */
  liftoffNow(): void {
    const sim = this.sim;
    if (!sim) return;
    this.skipToCountdown();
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
