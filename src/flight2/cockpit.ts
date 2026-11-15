/**
 * The crew capsule cockpit: the flight is flown from here.
 * Owns the flight state machine (single source of truth), the countdown, the Flight Director,
 * the physical controls and the screens. Physics stays in FlightSim: this only writes
 * `sim.input`, calls `sim.ignite()` / `sim.stage()` and adds gusts.
 *
 * Rendering: the cabin is its own scene (pass 2, drawn after clearing depth) whose root copies
 * the capsule's world matrix every frame. The VR camera is never moved by code: shake moves the cabin.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { audio } from '../core/audio';
import type { Input } from '../core/input';
import { inputLock } from '../core/inputLock';
import { Autopilot } from '../sim/flight/autopilot';
import type { FlightSim } from '../sim/flight/flightSim';
import { predictPath } from '../sim/flight/orbit';
import type { DeckHost } from '../flight/deck';
import { CameraFeeds } from '../flight/feeds';
import type { FlightScene } from '../flight/flightScene';
import { buildCockpit, type CockpitModel } from './cockpitModel';
import { Director, STATE_LINE } from './director';
import { Countdown, FlightFSM, SPACE_ALT, type Actions, type FlightState, type MissionGoal, type Snapshot } from './fsm';
import { ASSIST, Q_GREEN, gustAccel, targetPitch, warpFor, WARPS, type Assist, type Difficulty } from './guidance';
import { MISSION_TITLE, objectivesFor, type ObjectiveFlags } from './objectives';
import type { SpaceScene } from '../space/spaceScene';
import { InfoCard } from '../space/infoCard';
import { NASA_OBJECTS } from '../space/nasaObjects';
import { Dwell } from '../space/spaceMath';
import { AIM_CONE } from '../interact/aim';
import { ZeroG } from '../zerog/zerog';
import { moonPosition } from '../sim/flight/flightSim';
import { drain, goodFlyby, lunarState, phaseNow, tliPlan, waitForWindow, type Resources } from './moon';
import { FlightScreen, GlassDisplay, ObjectivesScreen, StripScreen, type HudModel, type MapMarker } from './screens';

const _m = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _col = new THREE.Color();
const _e = new THREE.Euler();
const ZERO = new THREE.Vector3();
const wrapDeg = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

export class Cockpit {
  /** Pass 2 scene (cockpit / cabin), rendered over the space scene with the same camera. */
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();
  readonly model: CockpitModel;
  fsm = new FlightFSM('orbit');
  countdown = new Countdown();
  readonly director = new Director();
  goal: MissionGoal = 'orbit';
  difficulty: Difficulty = 'easy';
  // ---- surface used by FlightMode
  ignited = false;
  warp = 1;
  noMalfunctions = true;
  coast = false;
  stageGlow = false;
  sepT = 0;
  stress = 0;
  /** Extra map markers and flags from the mission layer (TLI WINDOW, BRAKE HERE). */
  extraMarkers: MapMarker[] = [];
  flags: ObjectiveFlags = { switches: false, ignited: false };
  /** Crew supplies and battery, 0..1 (mission layer). */
  supplies = 1;
  battery = 1;
  /** Moon state from the mission layer. */
  moonCaptured = false;
  reachesMoon = false;
  moon: { x: number; y: number; r: number } | null = null;
  /** Pulled SEAT RELEASE in ORBIT: return true when the zero-g cabin takes over. */
  onSeatRelease: () => boolean = () => false;
  /** Called once when the flight ends (COMPLETE or FAILED). */
  onOver: (state: FlightState) => void = () => {};
  /** The player is out of the seat (zero-g cabin / EVA own the camera and the hands). */
  unseated = false;

  /** Pass 1 scene (set by FlightMode): aim at a satellite for 0.3 s to get its card. */
  space: SpaceScene | null = null;
  /** Zero-g cabin + spacewalk (takes over after SEAT RELEASE). */
  readonly zerog: ZeroG;
  private card = new InfoCard(0.3);
  private dwell = new Dwell();
  private mount = new THREE.Group();
  private sim: FlightSim | null = null;
  private guide: Autopilot | null = null;
  private feeds: CameraFeeds;
  private screen = new FlightScreen();
  private strip = new StripScreen();
  private objectives = new ObjectivesScreen();
  private glass: GlassDisplay;
  private actions: Actions = {};
  private time = 0;
  private yaw = 0;
  private pitch = 0;
  private igniteT = 0;
  private drawT = 0;
  private beepT = 0;
  private orbitT = 0;
  private coastT = 0;
  private keyPitch = 0;
  private seed = Math.random() * 100;
  private buzzT = 0;
  private syncSaid = false;
  private overSent = false;
  private seatWas = false;
  private assist: Assist = ASSIST.easy;
  /** Seconds the "grab the stick or use the thumbsticks" line stays up before POWER is asked for. */
  private introT = 0;
  // ---- Moon mission
  /** Crew supplies / power of this rocket (mission layer); null = not counted. */
  resources: Resources | null = null;
  private moonT = 0;
  private mapNote = '';
  private moonPath: number[] | null = null;
  private warpStopIn = Infinity;
  private windowIn = Infinity;
  private lastSimT = 0;
  private transferT0 = 0;
  private tMin = Infinity;
  private minDist = Infinity;
  /** Mid-course correction: +1 = burn prograde, -1 = retrograde, 0 = none needed. */
  private corrDir = 0;
  private corrT = 0;
  private corrOff: number | null = null;
  private corrBurn = 0;

  constructor(private fs: FlightScene, private host: DeckHost) {
    this.model = buildCockpit();
    this.root.matrixAutoUpdate = false;
    this.root.add(this.model.group, this.model.rings, this.card.mesh);
    this.scene.add(this.root);
    this.feeds = new CameraFeeds(fs);
    this.zerog = new ZeroG(this.model, this.scene);
    this.onSeatRelease = () => {
      this.zerog.enter();
      this.unseated = true;
      this.model.controls.releaseAll();
      return true;
    };
    this.glass = new GlassDisplay(this.model.hudDist, this.model.hudHalfH);
    const mat = (m: THREE.Mesh): THREE.MeshBasicMaterial => m.material as THREE.MeshBasicMaterial;
    mat(this.model.screen).map = this.screen.tex;
    mat(this.model.strip).map = this.strip.tex;
    mat(this.model.objectives).map = this.objectives.tex;
    mat(this.model.hud).map = this.glass.tex;
    for (const m of [this.model.screen, this.model.strip, this.model.objectives, this.model.hud]) mat(m).color.set(0xffffff);
    this.director.onSay = (key, line) => {
      this.strip.set(line.text, line.tone);
      audio.event('radio');
      audio.play(`fd_line_${key}`);
    };
    this.wire();
  }

  // ------------------------------------------------------------------ controls -> logic
  private wire(): void {
    const m = this.model;
    m.sw.forEach((s, i) => {
      s.onChange = (on, hand) => {
        if (!this.countdown.flip(i, on)) {
          // out of order: it flicks back
          s.set(!on, undefined, true);
          audio.play('ui_tick');
          hand?.pulse(0.5, 80);
          return;
        }
        const next = this.countdown.next;
        if (next === 1) this.director.say('fuel');
        else if (next === 2) this.director.say('arm');
        else if (next === -1) this.director.say('ignition');
      };
    });
    m.guardIgnition.onOpen = (open) => (m.ignition.enabled = open);
    m.guardStage.onOpen = (open) => (m.stage.enabled = open);
    m.ignition.onPress = () => this.pressIgnition();
    m.stage.onPress = () => this.pressStage();
  }

  private pressIgnition(): void {
    const sim = this.sim;
    if (!sim || this.ignited) return;
    if (!this.countdown.go) {
      this.director.say('hold');
      return;
    }
    this.ignited = true;
    this.flags.ignited = true;
    sim.ignite();
    audio.event('ignition');
    this.director.say('throttle_up');
  }

  private pressStage(): void {
    const sim = this.sim;
    if (!sim || !sim.liftedOff) return;
    if (sim.stage()) {
      audio.event('staging');
      this.sepT = 5;
      if (this.fsm.reached('TLI')) this.flags.stageDropped = true;
      for (const h of this.host.hands()) h.pulse(1, 150);
    }
  }

  // ------------------------------------------------------------------ life cycle
  get countdownGo(): boolean {
    return this.countdown.go;
  }
  get countdownLeft(): number {
    return this.countdown.t;
  }
  get holding(): boolean {
    return this.countdown.holding;
  }
  get active(): boolean {
    return !!this.sim;
  }

  begin(sim: FlightSim, capsuleUid: string | null, _seats = 1, goal: MissionGoal = 'orbit', difficulty: Difficulty = 'easy'): void {
    this.sim = sim;
    this.goal = goal;
    this.difficulty = difficulty;
    this.assist = ASSIST[difficulty];
    this.fsm = new FlightFSM(goal);
    this.countdown = new Countdown();
    this.guide = new Autopilot(sim);
    this.ignited = this.coast = this.stageGlow = this.syncSaid = this.overSent = this.unseated = this.seatWas = false;
    this.warp = 1;
    this.stress = this.igniteT = this.orbitT = this.coastT = this.yaw = this.pitch = this.sepT = 0;
    this.flags = { switches: false, ignited: false };
    this.supplies = this.battery = 1;
    this.moonCaptured = this.reachesMoon = false;
    this.extraMarkers = [];
    this.actions = {};
    this.moon = null;
    this.moonPath = null;
    this.mapNote = '';
    this.warpStopIn = this.windowIn = Infinity;
    this.moonT = this.corrDir = this.corrT = this.corrBurn = 0;
    this.corrOff = null;
    this.tMin = this.minDist = Infinity;
    this.lastSimT = sim.time;
    const m = this.model;
    m.sw.forEach((s) => s.set(false, undefined, true));
    for (const g of [m.guardIgnition, m.guardStage]) {
      g.setValue(0, undefined, true);
      g.grabEnd();
    }
    m.ignition.enabled = m.stage.enabled = false;
    m.throttle.setValue(0, undefined, true);
    m.warp.setValue(0, undefined, true);
    sim.input.throttle = 0;
    sim.input.pitch = 0;
    sim.input.sas = 'hold';
    sim.input.targetAng = null;
    sim.setAssist(this.assist.hold);
    sim.stressLimit = this.assist.stressLimit;
    // mount on the capsule: seat forward (-z) = the nose (+Y), seat up (+y) = capsule -X; the eye is the capsule origin
    const g = capsuleUid ? this.fs.partGroup(capsuleUid) : null;
    (g ?? this.fs.body).add(this.mount);
    this.mount.position.set(0, 0, 0);
    this.mount.quaternion.setFromRotationMatrix(_m.makeBasis(_a.set(0, 0, 1), _b.set(-1, 0, 0), _c.set(0, -1, 0)));
    const cam = this.fs.camera;
    const xr = this.host.xr;
    xr.useCamera(cam);
    this.root.add(xr.rig);
    xr.rig.position.set(0, 0, 0);
    xr.rig.rotation.set(0, 0, 0);
    if (xr.presenting) xr.sit(ZERO, 0);
    if (cam.near !== 0.03) {
      cam.near = 0.03;
      cam.fov = 72;
      cam.updateProjectionMatrix();
    }
    this.feeds.select(3);
    (m.monitor.material as THREE.MeshBasicMaterial).color.set(0xffffff);
    this.zerog.reset();
    this.fsm.start();
    // VR: say once how to fly (stick or thumbsticks), then ask for POWER
    this.introT = xr.presenting ? 4 : 0;
    this.director.say(this.introT > 0 ? 'controls' : 'power');
    audio.event('countdown_start');
    this.draw();
  }

  end(): void {
    if (!this.sim) return;
    this.sim.disturb = 0;
    this.sim = null;
    this.model.controls.releaseAll();
    const xr = this.host.xr;
    this.root.remove(xr.rig);
    xr.sit(null);
    xr.rig.position.set(0, 0, 0);
    xr.rig.rotation.set(0, 0, 0);
    xr.extraVignette = 0;
    const cam = this.fs.camera;
    this.fs.scene.add(xr.rig);
    cam.position.set(0, 0, 0);
    cam.quaternion.identity();
    this.mount.removeFromParent();
    this.model.rings.visible = false;
    this.host.prompt('');
    audio.event('flight_end');
  }

  /** Old radio lines are dropped: the Flight Director owns the strip (one line at a time). */
  say(_text: string): void {}
  note(_card: unknown): void {}

  // ------------------------------------------------------------------ countdown (clamped on the pad)
  /** One countdown frame; true = release the clamps now. */
  countdownStep(dt: number, sim: FlightSim): boolean {
    const cd = this.countdown;
    if (this.introT > 0) {
      this.introT -= dt;
      if (this.introT <= 0 && this.director.key === 'controls') this.director.say(cd.next === 0 ? 'power' : cd.next === 1 ? 'fuel' : cd.next === 2 ? 'arm' : 'ignition');
    }
    const crossed = cd.step(dt, this.ignited);
    this.flags.switches = cd.go;
    if (crossed > 0 && cd.t <= 10 && cd.t > 0 && !audio.hasFile('countdown_t10')) audio.countTick();
    if (cd.go && cd.t <= 10 && !this.syncSaid) {
      this.syncSaid = true;
      // the spoken count is scheduled so "liftoff" lands on T-0
      audio.play('countdown_t10', { syncIn: cd.t });
    }
    if (cd.holding && cd.t > 0) this.director.say('hold', true);
    else if (cd.go && !this.ignited && cd.t <= 10) this.director.say('ignition', true);
    if (this.ignited) this.igniteT += dt;
    sim.input.throttle = this.ignited ? this.model.throttle.value : 0;
    sim.advance(dt, 1);
    this.fsm.update(this.snapshot(sim), {}, dt);
    this.afterState();
    audio.setFlight(this.ignited ? sim.throttle : 0, 1, 0);
    // clamps release once the engines are up and thrust beats the weight
    if (this.ignited && cd.t <= 0 && this.igniteT > 2.2 && sim.twr > 1.02) {
      for (const h of this.host.hands()) h.pulse(1, 400);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ flight
  private snapshot(sim: FlightSim): Snapshot {
    const v = sim.vehicle;
    return {
      met: sim.met, alt: sim.alt, vVert: sim.vVert, thrust: sim.thrust, twr: sim.twr, throttle: sim.throttle,
      apoAlt: sim.orbit.apoAlt, periAlt: sim.orbit.periAlt, liftedOff: sim.liftedOff, ignited: this.ignited,
      canThrust: v.canStillThrust(), hasNextStage: v.hasNextStage, aoa: Math.abs(sim.aoa), q: sim.q,
      broke: sim.result?.outcome === 'breakup', crashed: sim.result?.outcome === 'crash',
      supplies: this.supplies, battery: this.battery,
      moonDist: sim.moonDistance, moonCaptured: this.moonCaptured, reachesMoon: this.reachesMoon,
    };
  }

  private lastState: FlightState = 'PRELAUNCH';
  private afterState(): void {
    const s = this.fsm.state;
    if (s === this.lastState) return;
    this.lastState = s;
    const line = STATE_LINE[s];
    if (line && !(line === 'power' && this.introT > 0)) this.director.say(line);
    if (s === 'COAST') this.coast = true;
    if (s === 'COMPLETE') audio.event('complete');
    if (s === 'FAILED') audio.event('failed');
    if (this.fsm.over && !this.overSent) {
      this.overSent = true;
      this.onOver(s);
    }
  }

  /** One flight frame (after `sim.advance`). */
  flightStep(dt: number, sim: FlightSim): void {
    const A = this.assist;
    const m = this.model;
    const state = this.fsm.state;
    // ---- controls -> sim. The seat's up is the capsule's west side: stick forward = nose down in the window = lean east.
    sim.input.throttle = m.throttle.value;
    const cmd = THREE.MathUtils.clamp(m.stick.pitch + this.keyPitch, -1, 1);
    sim.input.pitch = Math.abs(cmd) > 0.04 ? cmd : 0;
    sim.input.targetAng = null;
    // easy: the flight computer holds prograde while coasting with the stick centred
    const auto = A.hold && (state === 'COAST' || state === 'ORBIT' || state === 'TLI');
    sim.progradeAllowed = auto;
    sim.input.sas = auto ? 'prograde' : 'hold';
    // disturbances: gusts scale with dynamic pressure (the rocket's own balance is in the sim's aerodynamics)
    sim.disturb = sim.q > 200 ? gustAccel(sim.q, sim.met, A, this.seed) : 0;

    if (this.goal === 'moon') this.moonStep(dt, sim);
    this.fsm.update(this.snapshot(sim), this.actions, dt);
    this.actions = {};
    this.afterState();
    const st = this.fsm.state;

    // ---- Max-Q: keep the needle green
    const stress = sim.stress / A.stressLimit;
    this.stress += (THREE.MathUtils.clamp((stress - 0.45) / 0.5, 0, 1) - this.stress) * Math.min(1, dt * 4);
    if (st === 'ASCENT' && sim.q > 8000 && stress > 0.45) this.director.say('maxq', true);
    if (st === 'ASCENT' && stress > Q_GREEN) this.director.say('throttle_back');
    const dens = sim.airDensity / 1.225;
    audio.setFlight(sim.thrust > 0 ? sim.throttle : 0, dens, Math.min(1, stress));
    this.host.xr.extraVignette = THREE.MathUtils.clamp((sim.gForce - 2.6) / 3.5, 0, 0.55);

    // ---- STAGE flashes when the stage is empty
    const v = sim.vehicle;
    this.stageGlow = sim.liftedOff && !this.fsm.over && !v.canStillThrust() && v.hasNextStage && st !== 'ORBIT' && st !== 'CABIN' && st !== 'EVA';
    if (this.stageGlow) {
      this.director.say('stage');
      this.beepT -= dt;
      if (this.beepT <= 0) {
        this.beepT = 1.3;
        audio.play('master_alarm', { duration: 0.5 });
      }
    }

    // ---- coast: time-warp lever, BOOST HERE half a burn before the top
    const quiet = sim.thrust <= 0 && sim.alt > SPACE_ALT && (st === 'COAST' || st === 'ORBIT' || st === 'TRANSFER' || st === 'CABIN');
    let warp = quiet ? warpFor(m.warp.value, st === 'TRANSFER' ? WARPS.length - 1 : 3) : 1;
    if (!quiet && m.warp.value > 0 && !m.warp.heldBy) m.warp.setValue(0, undefined, true);
    if (st === 'COAST') {
      this.coastT += dt;
      const lead = this.guide ? this.guide.insertLead() : 30;
      const toApo = sim.orbit.timeToApo;
      const here = toApo < lead + 6 || sim.vVert < 0;
      if (here) this.director.say('circularize');
      else if (this.coastT > 7) this.director.say('prograde', true);
      // never warp past the burn
      while (warp > 1 && toApo - lead - 8 < warp * 0.6) warp = WARPS[Math.max(0, WARPS.indexOf(warp) - 1)];
    }
    // never warp past the TLI window or the braking burn
    while (warp > 1 && this.warpStopIn < warp * 0.8) warp = WARPS[Math.max(0, WARPS.indexOf(warp) - 1)];
    this.warp = this.unseated ? 1 : warp;

    // ---- orbit: seat release goes live
    if (st === 'ORBIT') {
      this.orbitT += dt;
      if (this.orbitT > 5) this.director.say('seat_release', true);
      const pulled = m.seat.value > 0.9;
      if (pulled && !this.seatWas) {
        if (this.onSeatRelease()) this.actions.seatRelease = true;
        else if (this.goal === 'orbit') this.actions.endMission = true;
      }
      this.seatWas = pulled;
      // back from the cabin / spacewalk and strapped in: the orbit mission is done
      if (this.goal === 'orbit' && this.fsm.reached('CABIN') && !this.unseated) this.actions.endMission = true;
      // nobody pulled it: the orbit mission ends by itself after a look out of the window
      if (this.goal === 'orbit' && this.orbitT > 60) this.actions.endMission = true;
    }
  }

  /** To the Moon: TLI window, path to the Moon, coast resources, mid-course correction, braking, capture. */
  private moonStep(dt: number, sim: FlightSim): void {
    const M = CONFIG.flight.moon;
    const E = CONFIG.flight.earth;
    const st = this.fsm.state;
    const [mx, my] = moonPosition(sim.time);
    this.moon = { x: mx, y: my, r: M.radius };
    const simDt = sim.time - this.lastSimT;
    this.lastSimT = sim.time;
    this.warpStopIn = Infinity;
    this.moonT -= dt;
    const refresh = this.moonT <= 0;
    if (refresh) this.moonT = st === 'TLI' ? 0.3 : 1;
    if (st === 'ORBIT' || st === 'CABIN' || st === 'EVA') {
      if (!refresh) {
        this.warpStopIn = this.windowIn - 30;
        return;
      }
      const r0 = Math.hypot(sim.x, sim.y);
      const plan = tliPlan(r0, M.distance, M.period, E.mu);
      const wShip = sim.orbitalSpeed / r0;
      const wait = waitForWindow(phaseNow(sim.x, sim.y, mx, my), plan.phase, wShip, (2 * Math.PI) / M.period);
      const lap = (2 * Math.PI) / (wShip - (2 * Math.PI) / M.period);
      const a = Math.atan2(sim.y, sim.x) + wShip * wait;
      this.extraMarkers = [{ x: Math.cos(a) * r0, y: Math.sin(a) * r0, label: 'TLI WINDOW', color: '#ffd24a' }];
      const open = wait < 45 || wait > lap - 25;
      this.mapNote = open ? `TLI WINDOW OPEN: burn prograde, about ${Math.round(plan.dv)} m/s` : `TLI WINDOW in ${Math.floor(wait / 60)}:${String(Math.floor(wait % 60)).padStart(2, '0')}`;
      this.moonPath = null;
      this.windowIn = open ? 0 : wait;
      this.warpStopIn = this.windowIn - 30;
      if (st === 'ORBIT' && open) this.director.say('tli');
      return;
    }
    if (st !== 'TLI' && st !== 'TRANSFER') return;
    if (refresh) {
      const pred = sim.predictMoon(6);
      this.minDist = pred.minDist;
      this.tMin = pred.tMin;
      this.reachesMoon = pred.minDist < 4e7;
      this.moonPath = pred.path.flat();
      this.extraMarkers = this.reachesMoon ? [{ x: pred.moonAt[0], y: pred.moonAt[1], label: 'BRAKE HERE', color: '#ff8a4a' }] : [];
      this.mapNote = `CLOSEST TO MOON ${Math.round((pred.minDist - M.radius) / 1000).toLocaleString('en-US')} km${st === 'TLI' && this.reachesMoon ? ': cut the engine' : ''}`;
    }
    if (st !== 'TRANSFER') {
      this.transferT0 = sim.time;
      return;
    }
    // ---- coast: supplies and battery count down
    if (this.resources) {
      const d = drain(this.supplies, this.battery, simDt, this.resources, this.fs.frame.sunlight);
      this.supplies = d.supplies;
      this.battery = d.battery;
    }
    if (!sim.vehicle.hasNextStage) this.flags.stageDropped = true;
    const [m2x, m2y] = moonPosition(sim.time + 1);
    const ls = lunarState(sim.x, sim.y, sim.vx, sim.vy, mx, my, m2x - mx, m2y - my, M.mu, M.radius);
    this.moonCaptured = ls.captured;
    if (sim.moonDistance < M.radius + 500) this.fsm.fail('crashed');
    const toGo = this.tMin - sim.time;
    // ---- one mid-course correction, half way
    const half = sim.time > this.transferT0 + 0.4 * (this.tMin - this.transferT0);
    if (half && !this.flags.corrected && toGo > 3000) {
      if (goodFlyby(this.minDist, M.radius)) {
        this.flags.corrected = true;
        this.corrDir = 0;
      } else {
        this.director.say('correction');
        this.warpStopIn = 0;
        this.corrT -= dt;
        if (this.corrT <= 0) {
          // which way helps? Try 1 m/s prograde, then put the state back
          this.corrT = 3;
          const v = Math.hypot(sim.vx, sim.vy);
          const ox = sim.vx;
          const oy = sim.vy;
          sim.vx += sim.vx / v;
          sim.vy += sim.vy / v;
          const pro = sim.predictMoon(6).minDist;
          sim.vx = ox;
          sim.vy = oy;
          const goal = M.radius + 3_000_000;
          this.corrDir = Math.abs(pro - goal) < Math.abs(this.minDist - goal) ? 1 : -1;
        }
      }
    } else if (this.flags.corrected) this.corrDir = 0;
    // ---- braking burn at the closest approach
    if (this.flags.corrected || !half) this.warpStopIn = Math.min(this.warpStopIn, toGo - 240);
    if (toGo < 420 || ls.captured) {
      this.corrDir = 0;
      if (!ls.captured) this.director.say('brake');
      this.warpStopIn = 0;
    }
  }

  /** Zero-g cabin / EVA report back into the state machine. */
  act(a: Actions): void {
    Object.assign(this.actions, a);
  }

  // ------------------------------------------------------------------ per frame
  update(dt: number, controls: boolean, input: Input, look: { x: number; y: number }, _flying: boolean): void {
    const sim = this.sim;
    if (!sim) return;
    this.time += dt;
    const xr = this.host.xr;
    const hands = this.host.hands();
    const live = controls && !inputLock.locked && !this.unseated;
    if (!this.unseated) {
      for (const h of hands) {
        h.label = '';
        h.laser = 0;
      }
    }
    if (!xr.presenting && live) {
      this.yaw = THREE.MathUtils.clamp(this.yaw - look.x * 0.0022, -1.3, 1.3);
      this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * 0.0022, -1.0, 0.9);
    }
    if (live && xr.presenting) this.thumbsticks(dt, hands);
    this.model.controls.update(dt, hands, live);
    if (this.unseated) {
      // floating: the cabin, the airlock and the spacewalk own the hands
      const z = this.zerog;
      z.update(dt, hands, input, look, controls && !inputLock.locked, { root: this.root, camera: this.fs.camera, vr: xr.presenting, alt: sim.alt, earthRadius: CONFIG.flight.earth.radius });
      for (const ev of z.events) {
        if (ev === 'hatchOpen') this.act({ hatchOpen: true });
        else if (ev === 'hatchClosed') this.act({ hatchClosed: true });
        else {
          this.act({ backInSeat: true });
          this.unseated = false;
          this.yaw = this.pitch = 0;
        }
      }
      z.events.length = 0;
      this.flags.bolt = z.bolt.done;
      this.flags.photo = z.photo;
      if (!xr.presenting) this.host.prompt(hands[0]?.label || z.hint);
    }
    this.keyPitch = 0;
    if (live && !xr.presenting) this.keys(dt, input);
    if (!xr.presenting && !this.unseated) this.host.prompt(live ? hands[0]?.label ?? '' : '');
    this.director.update(dt);
    this.infoCards(dt, live);
    this.sepT = Math.max(0, this.sepT - dt);
    const feed = this.sepT > 0 ? 2 : !sim.liftedOff || sim.alt < 150 ? 3 : sim.alt < 12_000 ? 5 : 0;
    if (feed !== this.feeds.selected) this.feeds.select(feed);
    this.visuals(dt, sim);
    this.drawT += dt;
    if (this.drawT >= 0.1) {
      this.drawT = 0;
      this.draw();
    }
  }

  /** NASA object under the aim (mouse dot or VR ray) for 0.3 s: its card appears by the window, in the cabin. */
  private infoCards(dt: number, live: boolean): void {
    let aimed: string | null = null;
    let from: THREE.Vector3 | null = null;
    if (live && this.space) {
      for (const h of this.host.hands()) {
        if (!h.connected || h.holding) continue;
        const id = this.space.pick(_a.copy(h.dir).applyMatrix3(this.fs.frame.toInertial), h.xr ? AIM_CONE : 0.012);
        if (id) {
          aimed = id;
          from = h.dir;
        }
      }
    }
    const was = this.card.mesh.visible;
    const show = this.dwell.update(aimed, dt);
    if (!show) {
      this.card.hide();
      return;
    }
    this.card.show(NASA_OBJECTS[show]);
    if (!was && from) {
      // placed once, 0.55 m along the aim, in the capsule frame (not head-locked)
      this.fs.camera.getWorldPosition(_b);
      _c.copy(_b).addScaledVector(from, 0.55);
      this.card.mesh.position.copy(this.root.worldToLocal(_c));
      this.card.mesh.lookAt(this.root.worldToLocal(_b));
    }
  }

  /** Seated fallback, always on: left thumbstick up / down = throttle, right thumbstick = steering. */
  private thumbsticks(dt: number, hands: readonly { id: string; connected: boolean; stickX: number; stickY: number }[]): void {
    const m = this.model;
    const dz = (v: number): number => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
    const L = hands.find((h) => h.id === 'left' && h.connected);
    const R = hands.find((h) => h.id === 'right' && h.connected);
    // stick up (negative Y on a gamepad) = more throttle; the lever stays where it is left
    const up = L ? -dz(L.stickY) : 0;
    if (up && !m.throttle.heldBy) m.throttle.setValue(m.throttle.value + up * dt * 0.6);
    // right stick moves the control stick itself (forward = pitch +), only while no hand holds it
    if (R && !m.stick.heldBy) m.stick.pad(-dz(R.stickY), dz(R.stickX));
  }

  /** Desktop keyboard shortcuts for the same controls. */
  private keys(dt: number, input: Input): void {
    const m = this.model;
    const up = (input.isDown('throttleUp') ? 1 : 0) - (input.isDown('throttleDown') ? 1 : 0);
    if (up) m.throttle.setValue(m.throttle.value + up * dt * 0.7);
    if (input.wasPressed('throttleFull')) m.throttle.setValue(1);
    if (input.wasPressed('throttleCut')) m.throttle.setValue(0);
    this.keyPitch = (input.isDown('pitchEast') ? 1 : 0) - (input.isDown('pitchWest') ? 1 : 0);
    (['sw1', 'sw2', 'sw3'] as const).forEach((k, i) => {
      if (input.wasPressed(k)) m.sw[i].poke();
    });
    if (input.wasPressed('cover')) (this.ignited ? m.guardStage : m.guardIgnition).poke();
    if (input.wasPressed('stage')) {
      const g = this.ignited ? m.guardStage : m.guardIgnition;
      if (!g.open) g.poke();
      else (this.ignited ? m.stage : m.ignition).poke();
    }
    if (input.wasPressed('warpUp')) m.warp.setValue(Math.min(1, m.warp.value + 0.25));
    if (input.wasPressed('warpDown')) m.warp.setValue(Math.max(0, m.warp.value - 0.25));
    if (input.wasPressed('boost') && this.fsm.state === 'ORBIT') m.seat.setValue(1);
  }

  private visuals(_dt: number, sim: FlightSim): void {
    const m = this.model;
    const cd = this.countdown;
    const blink = Math.sin(this.time * 9) > 0;
    // switch lamps: on = green, next = pulsing amber
    for (let i = 0; i < 3; i++) m.lamps.setColorAt(i, _col.set(cd.on[i] ? 0x35ff7a : i === cd.next && blink ? 0xffb020 : 0x20262c));
    m.sw.forEach((s, i) => {
      s.hot = i === cd.next;
      // only the pulsing "next" switch takes touch-flicks; the others need a trigger press
      s.flickable = s.hot;
      const a = m.arrows[i];
      a.visible = s.hot && !this.unseated;
      if (a.visible) {
        a.position.y = 0.062 + Math.sin(this.time * 6) * 0.006;
        a.scale.setScalar(1 + 0.2 * Math.max(0, Math.sin(this.time * 9)));
      }
    });
    m.lamps.setColorAt(3, _col.set(this.fsm.seatReleaseActive ? (blink ? 0x35ff7a : 0x1c8f45) : 0x20262c));
    m.seat.enabled = this.fsm.seatReleaseActive;
    m.lamps.instanceColor!.needsUpdate = true;
    // IGNITION glows when armed, STAGE flashes when the stage is empty
    m.capIgnition.color.set(this.ignited ? 0x3a2a12 : cd.go ? (blink ? 0xffb030 : 0xc87a10) : 0x5a4016);
    m.capStage.color.set(this.stageGlow ? (blink ? 0xff3a20 : 0x601008) : 0x9aa0a6);
    // cabin glows orange, then red, when the Q needle is over
    const s = this.stress;
    m.palette.glow.color.setRGB(1, 1 - 0.55 * s, 1 - 0.85 * s);
    m.lights.hemi.color.setRGB(0.9 + 0.1 * s, 0.93 - 0.45 * s, 1 - 0.75 * s);
    // corridor rings outside the window: gold when on track
    const powered = this.fsm.state === 'ASCENT' && sim.thrust > 0 && sim.alt > 250 && sim.alt < 60_000 && !this.unseated;
    m.rings.visible = powered || this.corrOff !== null;
    if (!powered && this.corrOff !== null) {
      const on = Math.abs(this.corrOff) < 8;
      if (on && sim.thrust > 0) this.corrBurn += _dt;
      // a short burn through the ring is the correction
      if (this.corrBurn > 0.6) {
        this.flags.corrected = true;
        this.corrBurn = 0;
      }
      for (let i = 0; i < 6; i++) {
        const d = 22;
        const k = i === 0 ? 2.2 : 0;
        _m.makeScale(k, k, k).setPosition(0, Math.tan(THREE.MathUtils.degToRad(THREE.MathUtils.clamp(this.corrOff, -60, 60))) * d, -d);
        m.rings.setMatrixAt(i, _m);
        m.rings.setColorAt(i, _col.set(on ? 0xffc83a : 0x6fd0ff));
      }
      m.rings.instanceMatrix.needsUpdate = true;
      m.rings.instanceColor!.needsUpdate = true;
    }
    if (powered) {
      const on = Math.abs(sim.pitchDeg - targetPitch(sim.alt)) <= this.assist.zone;
      const step = Math.max(500, sim.alt * 0.22);
      for (let i = 0; i < 6; i++) {
        const off = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(targetPitch(sim.alt + (i + 1) * step) - sim.pitchDeg, -40, 40));
        const d = 14 + i * 10;
        _m.makeScale(1.8 + i * 0.3, 1.8 + i * 0.3, 1.8 + i * 0.3).setPosition(0, Math.tan(off) * d, -d);
        m.rings.setMatrixAt(i, _m);
        m.rings.setColorAt(i, _col.set(on ? 0xffc83a : 0x6fd0ff));
      }
      m.rings.instanceMatrix.needsUpdate = true;
      m.rings.instanceColor!.needsUpdate = true;
    }
  }

  /** Redraw the canvases (10 fps). */
  private draw(): void {
    const sim = this.sim;
    if (!sim) return;
    const E = CONFIG.flight.earth;
    const st = this.fsm.state;
    const v = sim.vehicle;
    const fuel: number[] = [];
    for (const g of v.groups) {
      let f = 0;
      for (const t of g.tanks) if (v.parts[t].attached) f += v.parts[t].fuel;
      if (g.capacity > 0 && g.tanks.some((t) => v.parts[t].attached)) fuel.push(f / g.capacity);
    }
    const markers: MapMarker[] = [...this.extraMarkers];
    const o = sim.orbit;
    if ((st === 'ASCENT' || st === 'COAST') && o.apoAlt > SPACE_ALT && Number.isFinite(o.ra)) {
      markers.push({ x: Math.cos(o.argPe + Math.PI) * o.ra, y: Math.sin(o.argPe + Math.PI) * o.ra, label: 'BOOST HERE', color: '#5dff9b' });
    }
    this.screen.draw({
      state: st, met: sim.met, count: sim.liftedOff ? null : this.countdown.t, hold: this.countdown.holding && !sim.liftedOff,
      alt: sim.alt, speed: sim.alt > 40_000 ? sim.orbitalSpeed : sim.surfaceSpeed, g: sim.gForce, stress: sim.stress / this.assist.stressLimit,
      throttle: sim.throttle, fuel, apoAlt: o.apoAlt, periAlt: o.periAlt, warp: this.warp, supplies: this.supplies, battery: this.battery,
      path: this.moonPath ?? (sim.liftedOff ? predictPath(o, E.mu, E.radius, 120).path : []), shipX: sim.x, shipY: sim.y, earthR: E.radius,
      moon: this.moon, markers, focus: this.director.current?.gauge ?? '', note: this.goal === 'moon' ? this.mapNote : '',
    });
    // glass display: degrees above the nose in the window (a steeper direction sits higher)
    const flying = sim.liftedOff && !this.fsm.over;
    const hud: HudModel = { flightPath: null, target: null, prograde: null, retrograde: null, onTrack: false, zone: this.assist.zone };
    if (flying) {
      if (st === 'ASCENT' && sim.alt < 75_000) {
        hud.target = targetPitch(sim.alt) - sim.pitchDeg;
        hud.onTrack = Math.abs(hud.target) <= this.assist.zone;
      }
      if (sim.surfaceSpeed > 15) hud.flightPath = wrapDeg(sim.progradeDeg - sim.pitchDeg);
      if (sim.alt > 30_000) {
        // near the Moon the markers show the speed relative to the Moon (that is what the brake burn kills)
        let vx = sim.vx;
        let vy = sim.vy;
        if (st === 'TRANSFER' && sim.moonDistance < 6e7) {
          const [ax, ay] = moonPosition(sim.time);
          const [bx, by] = moonPosition(sim.time + 1);
          vx -= bx - ax;
          vy -= by - ay;
        }
        const proDeg = 90 - THREE.MathUtils.radToDeg(Math.atan2(vy, vx) - sim.theta);
        hud.prograde = wrapDeg(proDeg - sim.pitchDeg);
        hud.retrograde = wrapDeg(hud.prograde + 180);
      }
    }
    // mid-course correction: one target ring on the prograde / retrograde marker, gold when the nose is on it
    this.corrOff = this.corrDir === 0 || hud.prograde === null || hud.retrograde === null ? null : this.corrDir > 0 ? hud.prograde : hud.retrograde;
    this.glass.draw(hud);
    this.objectives.set(MISSION_TITLE[this.goal], objectivesFor(this.goal, this.fsm, this.flags));
  }

  /** Camera feed on the monitor: one 256 px target at 10 fps, only while the monitor is in view. */
  renderMonitors(renderer: THREE.WebGLRenderer, dt: number): void {
    const sim = this.sim;
    if (!sim || this.unseated) return;
    const cam = this.fs.camera;
    this.model.monitor.getWorldPosition(_a).sub(cam.getWorldPosition(_b)).normalize();
    if (cam.getWorldDirection(_c).dot(_a) < 0.35) return;
    this.feeds.render(renderer, dt, sim);
    (this.model.monitor.material as THREE.MeshBasicMaterial).map = this.feeds.texture(0);
  }

  /** Copy the capsule frame, place the desktop camera, shake the CABIN (never the VR camera). */
  placeCamera(cam: THREE.PerspectiveCamera, shake: number, time: number): void {
    const xr = this.host.xr;
    this.mount.updateWorldMatrix(true, false);
    this.root.matrix.copy(this.mount.matrixWorld);
    this.root.matrixWorldNeedsUpdate = true;
    const vr = xr.presenting;
    if (!vr && !this.unseated) {
      cam.position.set(0, 0, 0);
      cam.quaternion.setFromEuler(_e.set(this.pitch, this.yaw, 0, 'YXZ'));
    }
    // shake = the cabin moves round the player: max 3 mm in VR, more on desktop
    const amp = Math.min(1, shake) * (vr ? 0.003 : 0.012);
    this.model.group.position.set(Math.sin(time * 67) * amp, Math.sin(time * 53 + 1) * amp, Math.sin(time * 41) * amp * 0.5);
    if (this.unseated) {
      // floating: the cabin moves round the player (the VR camera is never moved by code)
      const p = this.zerog.body.pos;
      this.model.group.position.set(-p[0], -p[1], -p[2]);
      if (!vr) {
        cam.position.set(0, 0, 0);
        cam.quaternion.setFromEuler(_e.set(this.zerog.pitch, this.zerog.yaw, 0, 'YXZ'));
      }
    }
    if (vr) {
      this.buzzT -= 1;
      if (shake > 0.15 && this.buzzT <= 0) {
        this.buzzT = 6;
        for (const h of this.host.hands()) h.pulse(Math.min(0.8, shake * 0.4), 60);
      }
    }
    this.scene.updateMatrixWorld(true);
  }
}
