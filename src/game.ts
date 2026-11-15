/**
 * Game orchestrator: menu -> Mission Lab (build) -> flight. Story mode lives on the
 * branch `archive/story-mode` (tag `story-mode-final`).
 */
import { inputLock } from './core/inputLock';
import { progress } from './core/progress';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CONFIG, type Difficulty } from './config';
import { audio } from './core/audio';
import { bus } from './core/events';
import { Input } from './core/input';
import { Loop } from './core/loop';
import { RenderSystem } from './core/renderer';
import { clearSave, loadGame, saveGame } from './core/save';
import { settings } from './core/settings';
import { newGameState, type GameState } from './core/state';
import { store } from './core/store';
import { updateTweens } from './core/tween';
import { buildRecipe, type Recipe } from './lab/recipes';
import { TreeBuilder } from './building/treeBuilder';
import { PART_LIST, getDef } from './parts/catalog';
import { holoTime } from './parts/hologram';
import { warmUpParts } from './parts/partFactory';
import { PlayerController } from './player/controller';
import { FlightMode } from './flight/flightMode';
import type { CamMode } from './flight/cameras';
import { launchCheck } from './sim/launchCheck';
import { computeStats, emptyStats, type RocketStats } from './sim/stats';
import { Hud } from './ui/hud';
import { Menus } from './ui/menus';
import { LAB_SPAWN, MissionLab } from './lab/missionLab';
import { TABLE } from './lab/room';
import { DEBRIEF_POSE } from './lab/debrief';
import { equipment, missionOf } from './lab/missions';
import { diagnose, type FailureContext, type FlightReport } from './sim/flight/failure';
import type { FlightSim } from './sim/flight/flightSim';
import { XRSystem } from './xr/xr';
import { DebugPanel, VRMenu, type MenuAction } from './xr/vrMenu';
import { crewModules, Interior } from './crew/interior';
import { hasSave } from './core/save';

const _dir = new THREE.Vector3();

export type Mode = 'menu' | 'playing' | 'paused' | 'flight';

export class Game {
  mode: Mode = 'menu';
  stats: RocketStats = emptyStats();
  readonly render: RenderSystem;
  readonly input: Input;
  readonly player: PlayerController;
  readonly hud: Hud;
  readonly menus: Menus;
  readonly loop: Loop;
  readonly environment: THREE.Texture;
  readonly xr: XRSystem;
  readonly vrMenu: VRMenu;
  readonly debugPanel = new DebugPanel();
  private vrMenuPending = false;
  private lab: MissionLab | null = null;
  /** Walk-through preview of the crew modules (null = in the lab). */
  private inside: Interior | null = null;
  private loadingEl: HTMLElement;
  private warming = 0;
  private showFps = false;
  private fpsTimer = 0;
  private saveTimer = 0;
  private dirty = false;
  private menuT = 0;
  private quality = settings.quality;
  private timeScale = 1;
  /** Created on the first launch (it generates the Earth textures). */
  private flightMode: FlightMode | null = null;
  private pausedFrom: 'playing' | 'flight' = 'playing';
  private readonly debug = new URLSearchParams(location.search).has('debug');

  constructor(canvas: HTMLCanvasElement, private ui: HTMLElement) {
    this.render = new RenderSystem(canvas);
    this.input = new Input(canvas);
    this.input.fakeLock = this.debug;
    const { camera, renderer } = this.render;
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.loadingEl = document.createElement('div');
    this.loadingEl.className = 'loading-screen';
    this.loadingEl.innerHTML = '<div>LOADING</div><small>preparing shaders</small>';
    ui.appendChild(this.loadingEl);
    this.player = new PlayerController(camera);
    this.xr = new XRSystem(renderer, camera);
    warmUpParts(PART_LIST.map((p) => p.id));

    this.hud = new Hud(ui);
    this.hud.setStory(false);
    const menuCb: ConstructorParameters<typeof Menus>[1] = {
      onNew: (d) => this.startNew(d),
      onContinue: () => this.continueGame(),
      onResume: () => this.resume(),
      onQuit: () => this.quitToMenu(),
      onRestartFlight: () => {
        this.resume();
        this.flightMode?.retry();
      },
      onEndFlight: () => {
        this.resume();
        this.flightMode?.endFlight();
      },
      onReturnToHangar: () => {
        this.resume();
        this.flightMode?.exit();
      },
    };
    this.menus = new Menus(ui, menuCb);
    this.xr.onSupported = () => {
      menuCb.onEnterVR = () => void this.enterVR();
      this.menus.refresh();
    };
    this.xr.onSessionChange = (on) => this.onXR(on);
    this.vrMenu = new VRMenu((a) => this.vrAction(a));
    this.render.applyQuality(settings.quality);
    this.bindEvents(canvas);
    store.state = newGameState('normal');
    this.ensureLab().load();
    this.menus.showMain();
    this.loop = new Loop((dt, time) => this.tick(dt, time), (fn) => void renderer.setAnimationLoop(fn));
    this.loop.start();
    this.exposeDebug();
    void this.warmup();
  }

  private bindEvents(canvas: HTMLCanvasElement): void {
    bus.on('rocket-changed', () => {
      this.recompute();
      this.dirty = true;
    });
    bus.on('credits-changed', () => {
      this.dirty = true;
    });
    bus.on('settings-changed', () => {
      if (settings.quality !== this.quality) {
        this.quality = settings.quality;
        this.render.applyQuality(settings.quality);
      }
    });
    this.input.onLockChange((locked) => {
      if (locked || this.xr.presenting || this.xr.entering) return;
      if (this.mode === 'playing') this.pause();
      else if (this.mode === 'flight' && this.flightMode?.wantsLock) this.pause();
    });
    canvas.addEventListener('click', () => {
      audio.ensure();
      if ((this.mode === 'playing' || (this.mode === 'flight' && this.flightMode?.wantsLock)) && !this.input.locked) void this.input.requestLock();
    });
    window.addEventListener('keydown', (e) => {
      audio.ensure();
      if (e.code !== 'Escape') return;
      if (this.mode === 'paused') {
        if (!this.menus.back()) this.resume();
      } else if (this.mode === 'menu') this.menus.back();
      else if (this.mode === 'playing') this.pause();
      else if (this.mode === 'flight' && this.flightMode?.wantsLock) this.pause();
    });
    window.addEventListener('beforeunload', () => {
      if (this.mode !== 'menu') this.save();
    });
  }

  private recompute(): RocketStats {
    this.stats = computeStats(store.state.rocket, getDef);
    this.hud.setStats(this.stats);
    return this.stats;
  }

  // ---------------------------------------------------------------- VR
  /** Menu "Enter VR": starts (or continues / resumes) the game inside the headset. */
  async enterVR(): Promise<void> {
    audio.ensure();
    await this.xr.enter(); // must start inside the click; the in-world menu opens when the session is up
  }

  /** In-world menu buttons. */
  private vrAction(a: MenuAction): void {
    if (a === 'exit') {
      this.xr.exit();
      return;
    }
    if (a === 'recenter') {
      const h = this.xr.head(_dir);
      this.xr.recenter(this.inFlight || this.inside ? this.xr.headYaw() : Math.atan2(-(TABLE.x - h.x), -(TABLE.z - h.z)));
      this.vrMenuPending = true;
      return;
    }
    this.vrMenu.hide();
    if (a === 'lab') {
      this.resume();
      this.flightMode?.exit();
    } else if (a === 'resume') {
      if (this.mode === 'paused') this.resume();
      else if (this.mode === 'menu') {
        if (hasSave()) this.continueGame();
        else this.startNew('normal');
      }
    } else {
      if (this.mode === 'paused') this.resume();
      if (this.flightMode?.active) this.flightMode.exit();
      this.startNew(a === 'hard' ? 'hard' : 'normal');
    }
  }

  private openVrMenu(scene: THREE.Object3D, cam: THREE.Camera, page: 'home' | 'settings' = 'home'): void {
    if (this.mode === 'playing' || this.mode === 'flight') this.pause();
    this.vrMenu.inGame = this.mode === 'paused';
    this.vrMenu.inFlight = this.mode === 'paused' && this.pausedFrom === 'flight';
    this.vrMenu.show(scene, cam, page);
  }

  /** Per frame in the headset: B / Y menu, laser clicks, wrist debug panel (hold X). */
  private vrUi(dt: number, scene: THREE.Object3D, cam: THREE.Camera): void {
    if (!this.xr.presenting) return;
    const hands = this.xr.hands;
    if (this.vrMenuPending && cam.position.lengthSq() > 1e-6) {
      this.vrMenuPending = false;
      this.openVrMenu(scene, cam);
    } else if (this.xr.left.altHold || this.xr.watchTap) {
      this.openVrMenu(scene, cam, 'settings');
    } else if (hands.some((h) => h.altDown)) {
      if (!this.vrMenu.open) this.openVrMenu(scene, cam);
      else if (this.mode !== 'menu') {
        this.vrMenu.hide();
        this.resume();
      }
    }
    if (this.xr.left.menuHold) {
      this.debugPanel.toggle(scene);
      this.xr.left.thump();
    }
    this.xr.lasersOn = this.vrMenu.open;
    this.vrMenu.update(hands);
    const info = this.render.renderer.info.render;
    this.debugPanel.update(dt, scene, this.xr.left, this.xr.head(_dir), this.loop.fps, info.calls, info.triangles);
  }

  private onXR(on: boolean): void {
    this.render.setXR(on);
    const pl = this.player;
    this.input.suspended = on;
    if (on) {
      this.input.exitLock();
      this.hud.setResumeVisible(false);
      // start at the lab entrance facing the build table (or where the player already is inside the modules)
      if (this.inside) this.xr.place(pl.position.x, 0, pl.position.z, pl.yaw);
      else if (!this.inFlight) this.xr.place(LAB_SPAWN.x, 0, LAB_SPAWN.z, LAB_SPAWN.yaw);
      this.vrMenuPending = true;
      const sc = this.inside?.scene ?? this.ensureLab().scene;
      void this.render.renderer.compileAsync(sc, this.render.camera);
    } else {
      this.vrMenu.hide();
      pl.setPose(pl.position.x, pl.position.z, pl.yaw);
      if (this.mode === 'playing' || this.mode === 'flight') this.pause();
    }
  }

  /** Playing with live input (pointer locked, or in the headset). */
  private get live(): boolean {
    return this.xr.presenting || this.input.locked;
  }

  // ------------------------------------------------------------- state
  private installState(state: GameState): void {
    store.state = state;
    this.recompute();
    bus.emit('state-loaded');
    this.enterLab(true);
  }

  startNew(difficulty: Difficulty): void {
    clearSave();
    this.installState(newGameState(difficulty));
    this.enterPlay();
    this.save();
    void this.warmup();
  }

  continueGame(): void {
    const saved = loadGame();
    if (!saved) return;
    try {
      for (const item of Object.values(saved.items)) getDef(item.defId);
      this.installState(saved);
    } catch {
      this.installState(newGameState('normal'));
      bus.emit('toast', { text: 'Save file was incompatible - started a new design', kind: 'bad' });
    }
    this.enterPlay();
    void this.warmup();
  }

  /** Compiles every shader of the lab behind a loading screen (nothing compiles mid-game). */
  private async warmup(): Promise<void> {
    const id = ++this.warming;
    this.loadingEl.classList.add('show');
    try {
      const lab = this.ensureLab();
      lab.scene.updateMatrixWorld(true);
      await this.render.renderer.compileAsync(lab.scene, this.render.camera);
    } catch (err) {
      console.warn('shader warm-up failed', err);
    }
    if (id === this.warming) this.loadingEl.classList.remove('show');
  }

  save(): void {
    saveGame(store.state);
    this.dirty = false;
  }

  private ensureLab(): MissionLab {
    if (!this.lab) {
      this.lab = new MissionLab({
        camera: this.render.camera,
        renderer: this.render.renderer,
        environment: this.environment,
        launch: () => this.launch(),
        changed: () => {
          this.dirty = true;
          return this.recompute();
        },
        prompt: (text) => this.hud.setPrompt(text ? { text, tone: 'hover' } : { text: '', tone: 'none' }),
        inside: () => this.enterInterior(),
        retry: () => this.launch(true),
        moveTo: (x, z, yaw) => {
          this.player.setPose(x, z, yaw);
          if (this.xr.presenting) {
            this.xr.fade(1, 0);
            this.xr.place(x, 0, z, yaw);
            this.xr.fade(0, 0.5);
          }
        },
      });
    }
    return this.lab;
  }

  /** Lab sign: walk through the inside of the crew modules that are on the rocket. */
  enterInterior(): void {
    if (!crewModules(store.state.rocket).length) {
      audio.error();
      bus.emit('toast', { text: 'Put a crew capsule on the rocket first', kind: 'bad' });
      return;
    }
    this.inside?.dispose();
    const it = (this.inside = new Interior(store.state.rocket, this.environment, -1));
    void this.render.renderer.compileAsync(it.scene, this.render.camera);
    const z = Math.min(it.length - 0.6, it.rooms[0].z1 - 0.35);
    this.player.setPose(0, z, 0);
    if (this.xr.presenting) this.xr.place(0, 0, z, 0);
    audio.scan();
  }

  private leaveInterior(): void {
    this.inside?.dispose();
    this.inside = null;
    this.enterLab();
  }

  private enterLab(reload = false): void {
    const lab = this.ensureLab();
    if (reload) lab.load();
    else lab.rebuild();
    this.player.sit(null);
    this.player.setPose(LAB_SPAWN.x, LAB_SPAWN.z, LAB_SPAWN.yaw);
    if (this.xr.presenting) this.xr.place(LAB_SPAWN.x, 0, LAB_SPAWN.z, LAB_SPAWN.yaw);
    this.render.setView(lab.scene, this.render.camera);
  }

  // -------------------------------------------------------------- modes
  private enterPlay(): void {
    audio.ensure();
    audio.startAmbient();
    this.mode = 'playing';
    this.menus.hide();
    this.hud.setVisible(true);
    this.hud.showHint();
    if (!this.xr.presenting) void this.input.requestLock();
  }

  pause(): void {
    if (this.mode === 'flight') {
      this.pausedFrom = 'flight';
      this.mode = 'paused';
      this.input.exitLock();
      this.flightMode?.setPaused(true);
      this.menus.showPause('flight');
      return;
    }
    if (this.mode !== 'playing') return;
    this.pausedFrom = 'playing';
    this.mode = 'paused';
    this.input.exitLock();
    this.menus.showPause();
    this.save();
  }

  resume(): void {
    if (this.mode !== 'paused') return;
    this.menus.hide();
    this.mode = this.pausedFrom;
    if (this.mode === 'flight') this.flightMode?.setPaused(false);
    if (!this.xr.presenting) void this.input.requestLock();
  }

  quitToMenu(save = true): void {
    if (save) this.save();
    this.mode = 'menu';
    this.hud.setVisible(false);
    this.menus.showMain();
  }

  // -------------------------------------------------------------- flight
  private get flight(): FlightMode {
    if (!this.flightMode) {
      this.flightMode = new FlightMode({
        render: this.render,
        input: this.input,
        ui: this.ui,
        environment: this.environment,
        debug: this.debug,
        xr: this.xr,
        hangar: { camera: this.render.camera, setDoors: () => {}, setRollout: () => {} },
        isSandbox: () => true,
        onExit: () => this.leaveFlight(),
        story: {
          cockpit: {
            xr: this.xr,
            hands: () => this.xr.hands,
            labCamera: this.render.camera,
            prompt: (text) => this.hud.setPrompt(text ? { text, tone: 'hover' } : { text: '', tone: 'none' }),
            keyHelp: (html) => this.hud.setKeyHelp(html),
            seatRelease: () => false,
            ruiz: (text) => this.radio(text),
            self: (text) => this.radio(text),
          },
          say: (text) => this.radio(text),
          onEvent: () => {},
          ambience: () => {},
          fade: (k, secs, white) => this.xr.fade(k, secs, white),
          report: (sim, corridor) => this.flightReport(sim, corridor),
        },
      });
    }
    return this.flightMode;
  }

  /** Mission control / crew line: on the cockpit's subtitle strip when seated, else a toast. */
  private radio(text: string): void {
    const f = this.flightMode;
    if (f?.cockpit && f.cockpitActive) f.cockpit.say(text);
    else bus.emit('toast', { text, kind: 'info' });
  }

  /** LAUNCH console: roll the rocket out to the pad (if it is allowed to fly). */
  launch(skipRollout = false): boolean {
    if (this.mode !== 'playing') return false;
    const lab = this.ensureLab();
    const ft = lab.flightTree();
    const stats = ft.fell || ft.dry ? computeStats(ft.tree, getDef) : this.stats;
    if (ft.fell) bus.emit('toast', { text: `${ft.fell} unlocked part(s) fell off on the pad!`, kind: 'bad' });
    if (ft.dry) bus.emit('toast', { text: `${ft.dry} engine(s) have no fuel hose and will not fire`, kind: 'bad' });
    const check = launchCheck(stats);
    if (!check.ready) {
      audio.error();
      bus.emit('toast', { text: `Not ready for launch: ${check.blocking[0]}`, kind: 'bad' });
      return false;
    }
    this.save();
    audio.scan();
    this.mode = 'flight';
    this.hud.setVisible(true);
    this.hud.setMiniVisible(false);
    this.hud.setFlight(true);
    this.hud.setPrompt({ text: '', tone: 'none' });
    this.flown = { stats, fell: ft.fellList, dry: ft.dryList };
    lab.showDebrief(null);
    this.flight.start(ft.tree, stats, skipRollout, true);
    return true;
  }

  private flown: { stats: RocketStats; fell: Array<{ uid: string; name: string }>; dry: Array<{ uid: string; name: string }> } | null = null;
  /** Extra facts for the next debrief, set by the mission in flight. */
  reportExtra: Partial<FailureContext> = {};

  /** Flight over: white-out, back in the lab standing in front of the DEBRIEF BOARD. */
  private flightReport(sim: FlightSim, corridor: number): void {
    const lab = this.ensureLab();
    const m = missionOf(store.state);
    // verdict of the flight state machine (supplies, power, Moon, bonus star)
    const fsm = this.flightMode?.cockpit?.fsm;
    if (fsm) {
      if (fsm.failure === 'supplies') this.reportExtra.suppliesOut = true;
      if (fsm.failure === 'power') this.reportExtra.batteryOut = true;
      if (fsm.state === 'COMPLETE' && fsm.goal === 'moon') this.reportExtra.goalReached = true;
      if (fsm.state === 'COMPLETE' && fsm.goal === 'orbit') {
        const fl = this.flightMode!.cockpit!.flags;
        this.reportExtra.bonus = fsm.evaDone && !!fl.bolt && !!fl.photo;
      }
    }
    this.render.second = null;
    this.render.secondCamera = null;
    // mission board in the lab: the ticks of this flight; a completed mission unlocks the next
    const ck = this.flightMode?.cockpit;
    if (ck) lab.showObjectives(ck.fsm, ck.flags);
    if (fsm?.state === 'COMPLETE') progress.complete(m.id);
    const report = diagnose(sim, {
      hangar: this.flown?.stats ?? this.stats,
      getDef,
      parts: PART_LIST,
      fell: this.flown?.fell,
      dry: this.flown?.dry,
      mission: { name: m.name, crew: m.crew, days: m.days },
      equipment: equipment(store.state),
      corridor,
      ...this.reportExtra,
    });
    this.reportExtra = {};
    this.lastReport = report;
    const samples = sim.telemetry.map((t): [number, number, number] => [t.t, t.downrange, t.alt]);
    this.flightMode?.exit();
    lab.showDebrief(report, samples);
    this.player.setPose(DEBRIEF_POSE.x, DEBRIEF_POSE.z, DEBRIEF_POSE.yaw);
    if (this.xr.presenting) this.xr.place(DEBRIEF_POSE.x, 0, DEBRIEF_POSE.z, DEBRIEF_POSE.yaw);
    this.xr.fade(1, 0, true);
    this.xr.fade(0, 1.4, true);
    if (report.ok) audio.scan();
    else audio.error();
  }

  lastReport: FlightReport | null = null;

  private leaveFlight(): void {
    this.mode = 'playing';
    this.menus.hide();
    this.hud.setVisible(true);
    this.hud.setMiniVisible(true);
    this.hud.setFlight(false);
    this.hud.setKeyHelp(null);
    this.enterLab();
    void this.input.requestLock();
  }

  private get inFlight(): boolean {
    return !!this.flightMode?.active && (this.mode === 'flight' || (this.mode === 'paused' && this.pausedFrom === 'flight'));
  }

  // --------------------------------------------------------------- frame
  private tick(rawDt: number, time: number): void {
    const dt = rawDt * this.timeScale;
    holoTime.value = time;
    updateTweens(dt);
    this.input.captureFlightKeys = this.mode === 'flight';
    if (this.input.wasPressed('fps')) {
      this.showFps = !this.showFps;
      if (!this.showFps) {
        this.hud.setFps(null);
        this.flightMode?.hud.setFps(null);
      }
    }
    // cutscenes and fades: no lasers, hover labels or interaction
    inputLock.set('fade', this.xr.faded > 0.5);
    if (!this.inFlight) inputLock.unlock('cutscene');
    let draw = true;
    if (this.inFlight) {
      const f = this.flightMode!;
      const paused = this.mode === 'paused';
      const active = !paused && this.live && !this.vrMenu.open;
      this.xr.update(dt, this.input, f.walkWorld, active);
      f.update(dt, paused, active);
      if (f.cockpit && f.cockpitActive) f.cockpit.renderMonitors(this.render.renderer, dt);
      this.render.second = f.active ? f.secondScene : null;
      this.render.secondCamera = this.render.second ? f.fs.camera : null;
      this.vrUi(dt, f.fs.scene, f.fs.camera);
      if (f.active) {
        // in the capsule: pass 1 = the space scene (km, floating origin), pass 2 = the cockpit
        if (this.render.second && f.space) this.render.setView(f.space.scene, f.space.camera);
        else this.render.setView(f.fs.scene, f.fs.camera);
        draw = f.view !== 'map';
      }
    } else {
      const lab = this.ensureLab();
      if (this.inside && this.mode !== 'menu') {
        this.insideFrame(dt, time);
        if (this.showFps) this.fpsOverlay(rawDt);
        this.render.render(dt);
        this.input.endFrame();
        return;
      }
      const active = this.mode === 'playing' && this.live && !this.vrMenu.open;
      const vr = this.xr.presenting;
      this.xr.attach(lab.scene);
      this.xr.update(dt, this.input, lab, active);
      if (vr) {
        // the head is the player
        this.xr.head(this.player.position).y = 0;
        this.render.camera.getWorldDirection(_dir);
        this.player.yaw = Math.atan2(-_dir.x, -_dir.z);
      } else if (this.mode === 'menu') this.menuCamera(dt);
      else this.player.update(dt, this.input, lab, active);
      lab.update(dt, active, this.xr.hands);
      this.vrUi(dt, lab.scene, this.render.camera);
      this.hud.setResumeVisible(this.mode === 'playing' && !this.live);
      this.render.setView(lab.scene, this.render.camera);
      this.render.camera.updateMatrixWorld();
      this.saveTimer += dt;
      if (this.saveTimer > CONFIG.ui.autosaveSeconds) {
        this.saveTimer = 0;
        if (this.dirty && this.mode !== 'menu') this.save();
      }
    }
    if (this.showFps) this.fpsOverlay(rawDt);
    audio.follow(this.render.viewCamera);
    if (draw) this.render.render(dt);
    this.input.endFrame();
  }

  /** One frame inside the crew modules (walk-through preview). */
  private insideFrame(dt: number, time: number): void {
    const it = this.inside!;
    const active = this.mode === 'playing' && this.live && !this.vrMenu.open;
    this.xr.attach(it.scene);
    this.xr.update(dt, this.input, it, active);
    if (!this.xr.presenting) this.player.update(dt, this.input, it, active);
    it.update(time);
    const text = 'Your crew modules - Tab (VR: X) to go back to the lab';
    this.hud.setPrompt({ text, tone: 'hover' });
    this.xr.left.label = text;
    this.hud.setResumeVisible(this.mode === 'playing' && !this.live);
    this.render.setView(it.scene, this.render.camera);
    this.render.camera.updateMatrixWorld();
    this.vrUi(dt, it.scene, this.render.camera);
    if (active && this.xr.hands.some((h) => h.menuDown)) this.leaveInterior();
  }

  /** Main menu backdrop: a slow look around the lab. */
  private menuCamera(dt: number): void {
    this.menuT += dt;
    const cam = this.render.camera;
    const a = Math.sin(this.menuT * 0.12) * 0.5;
    cam.position.set(Math.sin(a) * 4.2, 1.9, 0.6 + Math.cos(a) * 4.2);
    cam.lookAt(0, 1.5, -3);
  }

  private fpsOverlay(rawDt: number): void {
    this.fpsTimer -= rawDt;
    if (this.fpsTimer > 0) return;
    this.fpsTimer = 0.25;
    const info = this.render.renderer.info.render;
    const text = `${this.loop.fps.toFixed(0)} FPS   ${this.loop.frameMs.toFixed(1)} ms   worst ${this.loop.worstMs.toFixed(0)} ms\n` +
      `${info.calls} draws   ${(info.triangles / 1000).toFixed(0)}k tris   ${this.render.currentQuality}`;
    if (this.inFlight) this.flightMode!.hud.setFps(text);
    else this.hud.setFps(text);
  }

  /** Debug: a rocket with every kind of crew module. */
  crewSample(): void {
    const s = store.state;
    s.items = {};
    s.loose = {};
    s.hoses = {};
    const b = new TreeBuilder(getDef, (defId) => {
      const uid = `i${s.nextUid++}`;
      s.items[uid] = { uid, defId, paid: 0, everAttached: true };
      return uid;
    });
    const e = b.root('engine-hammer');
    b.stackUp(e, ['tank-kero-m', 'science-lab', 'airlock', 'cupola', 'habitat', 'command-deck', 'capsule-2']);
    s.rocket = b.tree;
    this.ensureLab().load();
  }

  /** Debug: a ready-made rocket on the table. */
  sample(kind: Recipe = 'orbital'): void {
    const s = store.state;
    s.items = {};
    s.loose = {};
    s.hoses = {};
    s.rocket = buildRecipe(kind, (defId) => {
      const uid = `i${s.nextUid++}`;
      s.items[uid] = { uid, defId, paid: 0, everAttached: true };
      return uid;
    });
    this.ensureLab().load();
  }

  private exposeDebug(): void {
    if (!this.debug) return;
    const api = {
      game: this,
      store,
      start: (d: Difficulty = 'normal') => this.startNew(d),
      sample: (kind: Recipe = 'orbital') => this.sample(kind),
      lab: () => this.lab,
      inside: () => this.enterInterior(),
      hand: () => this.xr.desk,
      loading: () => this.loadingEl.classList.contains('show'),
      launch: (skipRollout = false) => this.launch(skipRollout),
      flight: () => this.flightMode,
      flightSkip: () => this.flightMode?.skipRollout(),
      flightBoard: () => this.flightMode?.skipToCountdown(),
      flightShot: (p: [number, number, number] | null, t?: [number, number, number], fov?: number) => this.flightMode?.setShot(p, t, fov),
      flightLiftoff: () => this.flightMode?.liftoffNow(),
      flightAutopilot: (on = true) => this.flightMode?.setAutopilot(on),
      flightCam: (mode: CamMode, yaw?: number, pitch?: number, dist?: number) => this.flightMode?.setCamera(mode, yaw, pitch, dist),
      flightWarp: (n: number) => this.flightMode?.setWarp(n),
      flightEnd: () => this.flightMode?.endFlight(),
      flightExit: () => this.flightMode?.exit(),
      flightOrbit: (alt = 200_000) => {
        const f = this.flightMode;
        if (!f?.sim) return;
        f.liftoffNow();
        const sim = f.sim;
        const r = CONFIG.flight.earth.radius + alt;
        const v = Math.sqrt(CONFIG.flight.earth.mu / r);
        const th = sim.theta - 0.6;
        sim.input.throttle = 0;
        sim.setState(r * Math.cos(th), r * Math.sin(th), -v * Math.sin(th), v * Math.cos(th));
      },
      pose: (x: number, z: number, yaw: number, pitch = 0, y = 0) => this.player.setPose(x, z, yaw, pitch, y),
      timeScale: (k: number) => {
        this.timeScale = k;
      },
      /** Advance the game by `seconds` in fixed steps (deterministic tests). */
      step: (seconds: number) => {
        for (let t = 0; t < seconds - 1e-6; t += 1 / 60) this.tick(1 / 60, this.loop.time + t);
      },
      fps: () => ({ fps: this.loop.fps, ms: this.loop.frameMs, calls: this.render.renderer.info.render.calls, tris: this.render.renderer.info.render.triangles }),
    };
    (window as unknown as { __game: typeof api }).__game = api;
  }
}
