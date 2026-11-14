/**
 * Game orchestrator: owns every system, the mode state machine
 * (menu / playing / shop / paused) and the frame update order.
 */
import * as THREE from 'three';
import { CONFIG, type Difficulty, type StoryDifficulty } from './config';
import { audio } from './core/audio';
import { bus } from './core/events';
import { Input } from './core/input';
import { Loop } from './core/loop';
import { RenderSystem } from './core/renderer';
import { clearSave, loadGame, saveGame, slotOf, type SaveSlot } from './core/save';
import { storyAudio } from './core/storyAudio';
import { StoryDirector } from './story/storyDirector';
import { Flashlight } from './story/flashlight';
import { FIELD, FieldWorld } from './field/fieldWorld';
import { FacilityStory } from './facility/facilityStory';
import { isHeavy } from './facility/scavenge';
import { CraneStation } from './facility/craneStation';
import { TreeBuilder } from './building/treeBuilder';
import { isEmpty } from './building/rocketTree';
import { moonPosition, type FlightEvent, type FlightSim } from './sim/flight/flightSim';
import { settings } from './core/settings';
import { isStory, newGameState, type GameState } from './core/state';
import { store } from './core/store';
import { updateTweens } from './core/tween';
import { Assembly } from './building/assembly';
import { PartLifecycle } from './building/partLifecycle';
import { PartViews } from './building/partViews';
import { RocketView } from './building/rocketView';
import { Delivery } from './economy/delivery';
import { PART_LIST, getDef } from './parts/catalog';
import { holoTime } from './parts/hologram';
import { renderPartIcons } from './parts/icons';
import { warmUpParts } from './parts/partFactory';
import { PlayerController } from './player/controller';
import { InteractionSystem } from './player/interaction';
import { Inventory, KEY_ITEMS } from './player/inventory';
import { Viewmodel } from './player/viewmodel';
import { InventoryHud } from './ui/inventoryHud';
import { FlightMode } from './flight/flightMode';
import type { CamMode } from './flight/cameras';
import { launchCheck } from './sim/launchCheck';
import { computeStats, emptyStats, type RocketStats } from './sim/stats';
import { Hud } from './ui/hud';
import { Menus } from './ui/menus';
import { ShopUI } from './ui/shopUI';
import { WallDisplay } from './ui/wallDisplay';
import { World } from './world/world';
import { ARRIVAL } from './facility/wing';
import { LAB_SPAWN, MissionLab } from './lab/missionLab';

const NL2 = String.fromCharCode(10, 10);

export type Mode = 'menu' | 'playing' | 'shop' | 'paused' | 'flight';

export class Game {
  mode: Mode = 'menu';
  stats: RocketStats = emptyStats();
  readonly render: RenderSystem;
  readonly input: Input;
  readonly interaction: InteractionSystem;
  readonly world: World;
  readonly views: PartViews;
  readonly rocketView: RocketView;
  readonly delivery: Delivery;
  readonly assembly: Assembly;
  readonly life: PartLifecycle;
  readonly player: PlayerController;
  readonly hud: Hud;
  readonly menus: Menus;
  readonly shop: ShopUI;
  readonly wall: WallDisplay;
  readonly loop: Loop;
  readonly story: StoryDirector;
  readonly flashlight = new Flashlight();
  /** Story: four item slots, the item in hand (viewmodel overlay) and its small HUD. */
  readonly inventory = new Inventory();
  readonly viewmodel = new Viewmodel();
  private invHud!: InventoryHud;
  private beamDir = new THREE.Vector3();
  private lastYaw = 0;
  private lastPitch = 0;
  /** Story logic of the facility (power, carts, scavenging). Hidden in sandbox. */
  readonly facility: FacilityStory;
  /** Story: the assembly crane and its control booth. */
  readonly crane: CraneStation;
  private advisorSaid = new Map<string, number>();
  private wallTimer = 0;
  /** Act 0 field scene (created when the story first needs it). */
  private field: FieldWorld | null = null;
  /** Sandbox = the Mission Lab (own compact scene). */
  private lab: MissionLab | null = null;
  /** Fading between the field and the facility: input blocked. */
  private transition = false;
  private loadingEl!: HTMLElement;
  private warming = 0;
  private showFps = false;
  private fpsTimer = 0;
  private saveTimer = 0;
  private dirty = false;
  private menuT = 0;
  private flyPath: THREE.CatmullRomCurve3;
  private quality = settings.quality;
  private timeScale = 1;
  private auditTimer = 0;
  /** Created on the first launch (it generates the Earth textures). */
  private flightMode: FlightMode | null = null;
  private pausedFrom: 'playing' | 'flight' = 'playing';
  private readonly debug = new URLSearchParams(location.search).has('debug');

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.render = new RenderSystem(canvas);
    this.input = new Input(canvas);
    this.input.fakeLock = new URLSearchParams(location.search).has('debug');
    const { scene, camera, renderer } = this.render;

    this.interaction = new InteractionSystem(camera);
    this.world = new World(scene, renderer, this.interaction, () => this.openShop(), () => this.launch());
    this.flashlight.reserve(scene);
    this.loadingEl = document.createElement('div');
    this.loadingEl.className = 'loading-screen';
    this.loadingEl.innerHTML = '<div>LOADING</div><small>preparing shaders</small>';
    ui.appendChild(this.loadingEl);
    this.world.circles = (feetY) => this.life.playerObstacles(feetY);
    this.world.onReveal = () => {
      storyAudio.stinger();
      storyAudio.groan(1.4);
      this.story.setFlag('revealed');
      window.setTimeout(() => this.story.call('reveal'), 2500);
    };
    this.views = new PartViews(scene);
    this.interaction.partTargets = () => this.views.pickTargets();
    this.rocketView = new RocketView(scene, this.views);
    this.player = new PlayerController(camera);
    this.delivery = new Delivery(scene, this.world.crane, (k) => this.player.addShake(0.02 + k * 0.03));
    this.life = new PartLifecycle({ scene, views: this.views, rocketView: this.rocketView, delivery: this.delivery });
    this.assembly = new Assembly({
      scene, camera, input: this.input, interaction: this.interaction,
      views: this.views, rocketView: this.rocketView, player: this.player, life: this.life,
      liftDy: () => this.world.elevator.lastDy,
    });
    this.wall = new WallDisplay(scene);
    this.facility = new FacilityStory({
      story: null as unknown as StoryDirector,
      world: this.world,
      life: this.life,
      views: this.views,
      interaction: this.interaction,
      camera,
      inventory: this.inventory,
      playerPos: () => this.player.position,
    });

    // Build every part once and render the shop icons before the first frame.
    warmUpParts(PART_LIST.map((p) => p.id));
    renderPartIcons(renderer, this.world.lighting.environment);

    this.hud = new Hud(ui);
    this.shop = new ShopUI(ui, {
      buy: (defId) => this.life.buy(defId),
      sell: (uid) => this.life.sell(uid),
      close: () => this.closeShop(),
    });
    this.story = new StoryDirector(ui, {
      onStormHit: () => this.stormHit(),
    });
    (this.facility as unknown as { h: { story: StoryDirector } }).h.story = this.story;
    this.crane = new CraneStation({
      scene, renderer, crane: this.world.crane, input: this.input, player: this.player, interaction: this.interaction,
      life: this.life, views: this.views, rocketView: this.rocketView, assembly: this.assembly,
      powered: () => this.facility.power.powered('crane'),
      setLoad: (kw) => {
        this.facility.power.extra.crane = kw;
      },
      say: (text) => this.story.say({ who: 'self', text }),
      call: (key) => this.story.call(key),
    });
    scene.add(this.crane.group);
    this.crane.register(this.interaction);
    for (const c of this.crane.colliders()) this.world.addCollider(c.x, c.z, c.w, c.d);
    this.wall.storyChecklist = (st) => this.actChecklist(st);
    this.assembly.partAction = (uid) => (store.state.story ? this.facility.partAction(uid) : null);
    this.assembly.detachGuard = (uid) => {
      const item = store.state.items[uid];
      if (!store.state.story || !item) return null;
      return isHeavy(getDef(item.defId)) ? 'too heavy to detach by hand (crane)' : null;
    };
    this.menus = new Menus(ui, {
      onNewStory: (d) => this.startNew(d),
      onNewSandbox: () => this.startNew('sandbox'),
      onContinue: (slot) => this.continueGame(slot),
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
    });

    this.invHud = new InventoryHud(this.story.ui.root);
    this.viewmodel.external = (id) => this.facility.viewModel(id);
    this.render.setOverlay(this.viewmodel.scene, this.viewmodel.camera);
    this.render.onQualityChange((q) => this.world.applyQuality(q));
    this.render.applyQuality(settings.quality);

    this.flyPath = new THREE.CatmullRomCurve3([
      new THREE.Vector3(3, 3.2, 40), new THREE.Vector3(17, 8, 14), new THREE.Vector3(19, 19, -16),
      new THREE.Vector3(4, 30, -34), new THREE.Vector3(-18, 16, -22), new THREE.Vector3(-15, 5, 18),
    ], true, 'catmullrom', 0.5);

    this.bindEvents(canvas);
    this.installState(newGameState('sandbox'));
    this.menus.showMain();
    this.loop = new Loop((dt, time) => this.tick(dt, time));
    this.loop.start();
    this.exposeDebug();
  }

  // ------------------------------------------------------------ wiring
  private bindEvents(canvas: HTMLCanvasElement): void {
    bus.on('rocket-changed', () => {
      this.recompute();
      this.dirty = true;
    });
    bus.on('credits-changed', () => {
      this.wall.render(this.stats);
      this.dirty = true;
    });
    bus.on('inventory-changed', () => {
      this.dirty = true;
    });
    bus.on('settings-changed', () => {
      if (settings.quality !== this.quality) {
        this.quality = settings.quality;
        this.render.applyQuality(settings.quality);
      }
    });
    this.input.onLockChange((locked) => {
      if (locked) return;
      if (this.lab?.pickerOpen) return;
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
      if (this.story.ui.noteOpen) {
        this.story.ui.hideNote();
        return;
      }
      if (this.mode === 'shop') this.closeShop();
      else if (this.mode === 'paused') {
        if (!this.menus.back()) this.resume();
      } else if (this.mode === 'menu') this.menus.back();
      else if (this.mode === 'playing') this.pause();
      else if (this.mode === 'flight' && this.flightMode?.wantsLock) this.pause();
    });
    window.addEventListener('beforeunload', () => {
      if (this.mode !== 'menu') this.save();
    });
  }

  private recompute(): void {
    this.stats = computeStats(store.state.rocket, getDef);
    this.advise();
    this.wall.render(this.stats);
    this.hud.setStats(this.stats);
    this.world.launchConsole.set(launchCheck(this.stats));
  }

  // ------------------------------------------------------------- state
  /** Replace the whole game state and rebuild everything derived from it. */
  private installState(state: GameState): void {
    store.state = state;
    this.inventory.clear();
    this.assembly.reset();
    this.world.elevator.reset();
    this.parkLiftLoad(state);
    this.life.install();
    const story = !!state.story;
    this.world.setStory(story);
    this.world.revealed = !!state.story?.flags.revealed;
    this.facility.setActive(story);
    this.crane.group.visible = story;
    if (story) {
      this.facility.sync();
      this.crane.reset();
    } else {
      this.crane.reset();
      this.crane.release_();
    }
    this.recompute();
    const sp = CONFIG.world.spawn;
    this.player.setPose(sp.x, sp.z, sp.yaw);
    bus.emit('state-loaded');
  }

  /**
   * The player always starts on the floor, so the lift starts parked (a raised
   * lift could not be called down from the ground). Parts that were saved on
   * the raised deck come down with it.
   */
  private parkLiftLoad(state: GameState): void {
    const lift = state.liftHeight ?? 0;
    const el = this.world.elevator;
    if (lift > 0) {
      for (const l of Object.values(state.loose)) {
        if (l.y !== undefined && el.inside(l.x, l.z) && l.y >= lift + 0.2) l.y -= lift;
      }
    }
    state.liftHeight = 0;
  }

  startNew(difficulty: Difficulty): void {
    const state = newGameState(difficulty);
    clearSave(slotOf(state));
    this.installState(state);
    this.enterPlay();
    if (!state.story) this.enterLab();
    if (state.story) {
      // the opening: wake up inside the crashed car
      this.placeStoryPlayer();
      this.ensureField().opening.begin(state.story, true);
      this.story.ui.setFade(0, 0);
    }
    this.save();
    void this.warmup();
  }

  /**
   * Compiles every shader of the scenes this mode uses behind a loading screen, so walking
   * into a room never compiles anything (zones only toggle .visible, light counts are fixed).
   */
  private async warmup(): Promise<void> {
    const id = ++this.warming;
    this.loadingEl.classList.add('show');
    const r = this.render.renderer;
    const cam = this.render.camera;
    try {
      this.render.scene.updateMatrixWorld(true);
      if (!store.state.story && this.lab) await r.compileAsync(this.lab.scene, cam);
      else await r.compileAsync(this.render.scene, cam);
      if (this.field && store.state.story?.location === 'field') await r.compileAsync(this.field.scene, cam);
    } catch (err) {
      console.warn('shader warm-up failed', err);
    }
    if (id === this.warming) this.loadingEl.classList.remove('show');
  }

  /** Puts the player where the story says (saved pose, field spawn or facility door). */
  private placeStoryPlayer(): void {
    const s = store.state.story;
    if (!s) return;
    if (s.location === 'field') {
      const f = this.ensureField();
      f.sync(s);
      f.opening.begin(s, false);
      this.flashlight.attach(f.scene, (o, d, m) => f.beam(o, d, m));
      if (s.flags.outOfCar) {
        if (s.pose) this.player.setPose(s.pose.x, s.pose.z, s.pose.yaw, 0, s.pose.y);
        else this.player.setPose(FIELD.spawn.x, FIELD.spawn.z, FIELD.spawn.yaw);
      }
    } else {
      this.player.sit(null);
      this.story.ui.setBlink(1, 0);
      this.render.setView(null, null);
      this.flashlight.attach(this.render.scene, (o, d, m) => this.world.beam(o, d, m));
      if (s.pose) this.player.setPose(s.pose.x, s.pose.z, s.pose.yaw, 0, s.pose.y);
    }
    this.flashlight.on = !!s.flags.flashlight && s.flashlight > 0;
  }

  private ensureLab(): MissionLab {
    if (!this.lab) {
      this.lab = new MissionLab({
        camera: this.render.camera,
        input: this.input,
        environment: this.world.lighting.environment,
        launch: () => this.launch(),
        changed: () => {
          this.recompute();
          this.dirty = true;
          return this.stats;
        },
        prompt: (text) => this.hud.setPrompt(text ? { text, tone: 'hover' } : { text: '', tone: 'none' }),
        requestLock: () => void this.input.requestLock(),
        exitLock: () => this.input.exitLock(),
      });
    }
    return this.lab;
  }

  /** Sandbox: into the Mission Lab, the model and the hall rocket built from the saved tree. */
  private enterLab(): void {
    const lab = this.ensureLab();
    lab.rebuild();
    this.player.sit(null);
    this.player.setPose(LAB_SPAWN.x, LAB_SPAWN.z, LAB_SPAWN.yaw);
    this.render.setView(lab.scene, this.render.camera);
  }

  private get inLab(): boolean {
    return this.mode !== 'menu' && !store.state.story && !this.inFlight;
  }

  /** One frame of the Mission Lab. */
  private labFrame(dt: number, time: number): void {
    const lab = this.ensureLab();
    holoTime.value = time;
    updateTweens(dt);
    const active = this.mode === 'playing' && this.input.locked && !lab.pickerOpen;
    this.player.update(dt, this.input, lab, active);
    lab.update(dt, active);
    this.hud.setResumeVisible(this.mode === 'playing' && !this.input.locked && !lab.pickerOpen);
    this.render.setView(lab.scene, this.render.camera);
    this.render.camera.updateMatrixWorld();
  }

  private ensureField(): FieldWorld {
    if (!this.field) {
      this.field = new FieldWorld(this.render.camera, {
        story: this.story,
        player: this.player,
        onFlashlight: () => {
          this.flashlight.on = true;
        },
        onEnterFacility: () => this.enterFacility(),
        beamState: () => ({ on: this.flashlight.on, pos: this.flashlight.light.position, dir: this.render.camera.getWorldDirection(this.beamDir) }),
      });
      this.flashlight.reserve(this.field.scene);
    }
    return this.field;
  }

  /**
   * Through the staff entrance. The vestibule exists in both scenes at matching coordinates, so
   * the hand-over happens behind its closed outer door: same position, same view, no fade, no teleport.
   */
  private enterFacility(): void {
    const s = store.state.story;
    if (!s || this.transition) return;
    const p = this.player.position;
    const walked = s.location === 'field' && p.z < FIELD.door.z;
    s.location = 'facility';
    s.pose = undefined;
    this.facility.populate(s);
    this.render.setView(null, null);
    this.flashlight.attach(this.render.scene, (o, d, m) => this.world.beam(o, d, m));
    this.player.sit(null);
    if (walked) this.player.setPose(p.x + FIELD.toFacility.x, p.z + FIELD.toFacility.z, this.player.yaw, this.player.pitch);
    else this.player.setPose(ARRIVAL.x, ARRIVAL.z, ARRIVAL.yaw);
    audio.ambientMute(false);
    storyAudio.setWind(0.25);
    storyAudio.setBuzz(0);
    storyAudio.setFire(0);
    this.story.ui.setFade(0, 0);
    this.story.call('facilityEnter');
    this.save();
  }

  /** The storm wave arrived before launch: bad ending, retry from the act checkpoint. */
  private stormHit(): void {
    if (this.mode !== 'playing') return;
    this.mode = 'menu';
    this.input.exitLock();
    storyAudio.breakerPop();
    storyAudio.stinger();
    this.story.ui.setFade(1, 2.5);
    const d = store.state.difficulty as StoryDifficulty;
    window.setTimeout(() => {
      this.hud.setVisible(false);
      this.story.ui.showEnding('THE SECOND WAVE',
        'The sky turned white, then black. Every light in the facility died, and the generator with them.' + NL2 +
        'With no rocket in the air, nothing could reach the Artemis base. The window is closed.' + NL2 +
        'Real launches have windows too: miss it and you wait - for the Moon to come round, or for the weather. Tonight there was no next time.',
        [
          { text: 'Try again', desc: 'Start the story again on the same difficulty.', onClick: () => this.startNew(d) },
          { text: 'Main menu', onClick: () => this.quitToMenu(false) },
        ]);
      this.story.ui.setFade(0, 0.6);
    }, 2600);
  }

  continueGame(slot: SaveSlot): void {
    const saved = loadGame(slot);
    if (!saved) return;
    try {
      // drop anything that refers to parts this build does not know
      for (const item of Object.values(saved.items)) getDef(item.defId);
      this.installState(saved);
      if (saved.story) this.placeStoryPlayer();
      else this.enterLab();
    } catch {
      this.installState(newGameState('sandbox'));
      bus.emit('toast', { text: 'Save file was incompatible - started a new sandbox', kind: 'bad' });
    }
    this.enterPlay();
    void this.warmup();
  }

  /** Writes the state to localStorage. A held part is saved where it is (it drops on load). */
  save(): void {
    const s = store.state;
    if (s.story) {
      s.story.pose = { x: this.player.position.x, y: this.player.position.y, z: this.player.position.z, yaw: this.player.yaw };
      this.facility.persist();
    }
    s.liftHeight = this.world.elevator.height;
    const held = this.life.heldUid;
    if (held && s.items[held]) {
      const copy = JSON.parse(JSON.stringify(s)) as GameState;
      // saved where it is in the hands; on load it simply falls onto what is below
      const v = this.views.get(held);
      const p = v ? v.group.position : this.player.position;
      copy.loose[held] = { x: p.x, z: p.z, y: v ? Math.max(0, p.y - v.def.height / 2) : p.y, rotY: this.player.yaw, pad: -1 };
      saveGame(copy);
    } else {
      saveGame(s);
    }
    this.dirty = false;
  }

  // -------------------------------------------------------------- modes
  private enterPlay(): void {
    audio.ensure();
    audio.startAmbient();
    this.mode = 'playing';
    this.menus.hide();
    this.shop.close();
    const story = isStory(store.state);
    this.hud.setStory(story);
    this.hud.setMiniVisible(!story);
    this.hud.setVisible(true);
    this.hud.showHint();
    this.story.begin();
    this.story.ui.setVisible(story);
    storyAudio.mute(false);
    if (!story) storyAudio.stopAll();
    void this.input.requestLock();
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
    storyAudio.mute(true);
    this.save();
  }

  resume(): void {
    if (this.mode !== 'paused') return;
    this.menus.hide();
    this.mode = this.pausedFrom;
    storyAudio.mute(false);
    if (this.mode === 'flight') this.flightMode?.setPaused(false);
    void this.input.requestLock();
  }

  // -------------------------------------------------------------- flight
  private get flight(): FlightMode {
    if (!this.flightMode) {
      this.flightMode = new FlightMode({
        render: this.render,
        input: this.input,
        ui: this.hud.root.parentElement as HTMLElement,
        environment: this.world.lighting.environment,
        debug: this.debug,
        hangar: {
          camera: this.render.camera,
          setDoors: (k) => this.world.doors.set(k),
          setRollout: (dz) => this.setRollout(dz),
        },
        isSandbox: () => store.state.difficulty === 'sandbox',
        onExit: () => this.leaveFlight(),
        story: {
          cockpit: {
            act: () => store.state.story?.act ?? 1,
            modules: () => store.state.story?.installed ?? [],
            difficulty: () => (store.state.difficulty === 'hard' ? 'hard' : 'normal'),
            damage: (uid) => store.state.items[uid]?.damage ?? 0,
            call: (key) => this.story.call(key),
            ruiz: (text) => this.story.say({ who: 'ruiz', text }),
            self: (text) => this.story.say({ who: 'self', text }),
            prompt: (text) => this.hud.setPrompt(text ? { text, tone: 'hover' } : { text: '', tone: 'none' }),
            keyHelp: (html) => this.hud.setKeyHelp(html),
          },
          say: (text) => this.story.say({ who: 'ruiz', text }),
          onEvent: (ev, sim) => this.storyFlightEvent(ev, sim),
          ambience: (wind) => {
            storyAudio.mute(wind <= 0);
            if (wind > 0) {
              storyAudio.setGenerator(0);
              storyAudio.setBuzz(0);
            }
            storyAudio.setWind(wind);
          },
          fade: (k, secs) => this.story.ui.setFade(k, secs),
        },
      });
    }
    return this.flightMode;
  }

  /** Rollout cinematic, first shot: the mount carries the rocket towards the doors. */
  private setRollout(dz: number): void {
    const m = CONFIG.world.mount;
    this.world.mount.position.z = m.z + dz;
    this.rocketView.group.position.copy(this.rocketView.origin);
    this.rocketView.group.position.z += dz;
  }

  /** Story: can the player climb in? Explains (by radio) what is missing. */
  private storyLaunchReady(): boolean {
    const s = store.state.story!;
    if (!Object.values(store.state.rocket.nodes).some((n) => n.defId === 'capsule')) {
      this.story.call('needCapsule', true);
      return false;
    }
    if (!this.facility.cockpitReady()) {
      this.story.call('needModules', true);
      return false;
    }
    if (!launchCheck(this.stats).ready) {
      this.story.call('needReady', true);
      return false;
    }
    if (!this.facility.power.powered('launch')) {
      this.story.call('needLaunchPower', true);
      return false;
    }
    void s;
    return true;
  }

  /** Story flight events: Dr. Ruiz's calls and the act logic. */
  private storyFlightEvent(ev: FlightEvent, sim: FlightSim): void {
    switch (ev.type) {
      case 'liftoff':
        this.story.call('liftoff', true);
        break;
      case 'high-q':
        this.story.call('maxQ', true);
        break;
      case 'maxq':
        this.story.call('maxQPast', true);
        break;
      case 'fuel-out':
        if (!sim.inOrbit && !sim.vehicle.hasNextStage) this.story.call('noFuelSuborbital', true);
        else if (sim.vehicle.hasNextStage) this.story.call('staging');
        break;
      case 'booster-out':
      case 'meco':
        this.story.call('staging');
        break;
      case 'space':
        this.story.call('space', true);
        break;
      case 'orbit':
        this.story.call('orbitReached', true);
        this.onStoryOrbit(sim);
        break;
      default:
        break;
    }
  }

  /** Act 1 complete: safe in orbit. The transfer planning begins (act 2). */
  private onStoryOrbit(sim: FlightSim): void {
    const s = store.state.story;
    if (!s || s.act >= 2) return;
    s.act = 2;
    s.flags.orbit = true;
    void sim;
    window.setTimeout(() => this.story.call('act2'), 9000);
    this.save();
  }

  private storyEndT = 0;
  private strandedT = 0;
  private endingShown = false;

  /** Per frame of a story flight: act 2 goals and the endings. */
  private storyFlightFrame(dt: number): void {
    const f = this.flightMode;
    const s = store.state.story;
    const sim = f?.sim;
    if (!f || !s || !sim || this.endingShown) return;
    const c = f.cockpit;
    // good ending cinematic
    if (f.cinematic !== null) {
      this.storyEndT += dt;
      if (this.storyEndT > 34) this.showGoodEnding();
      return;
    }
    if (s.act < 2 || !f.isStoryFlight || sim.phase !== 'flight') return;
    if (c?.prediction && c.prediction.minDist < CONFIG.story.transmitRange && sim.burning > 0) this.story.call('tliOnTarget');
    if (sim.moonDistance < CONFIG.story.transmitRange * 2) this.story.call('nearMoon');
    if (sim.moonDistance < CONFIG.story.transmitRange) {
      // the restart signal
      this.story.call('transmit', true);
      s.act = 3;
      s.flags.transmitted = true;
      this.storyEndT = 0;
      f.startEnding();
      storyAudio.squelch();
      this.ruizEndingLines();
      this.save();
      return;
    }
    // bad endings out in space
    if (c && c.dose > CONFIG.story.radiation.limit) {
      this.badEnding('RADIATION', 'You stayed in the Van Allen belts too long. The dose was more than a body - and the capsule electronics - can take.\n\nThe belts are made of charged particles trapped by Earth\'s magnetic field. Apollo crews crossed them in a few hours on a fast path, so their dose stayed low. Time in the belts is what kills.');
      return;
    }
    const canBurn = sim.vehicle.canStillThrust();
    const lost = !canBurn && sim.altCom > CONFIG.flight.earth.atmosphereTop && c?.prediction && c.prediction.minDist > CONFIG.story.transmitRange;
    this.strandedT = lost ? this.strandedT + dt : 0;
    if (this.strandedT > 10) {
      this.badEnding('STRANDED', 'The tanks are dry and your path never comes close enough to the Moon. The capsule will circle the dark Earth for years.\n\nA trip to the Moon needs about 3.1 km/s more after reaching orbit - and the burn has to happen at the right point of the orbit, when the Moon will be waiting at the far end.');
    }
  }

  private ruizEndingLines(): void {
    ['end1', 'end2', 'end3', 'end4'].forEach((key, i) => window.setTimeout(() => this.story.call(key, true), 4000 + i * 7000));
  }

  private showGoodEnding(): void {
    if (this.endingShown) return;
    this.endingShown = true;
    this.story.ui.setFade(1, 2.5);
    window.setTimeout(() => {
      this.flightMode?.exit();
      this.input.exitLock();
      this.mode = 'menu';
      this.hud.setVisible(false);
      this.story.radio.clear();
      this.story.ui.setVisible(false);
      this.story.ui.setFade(0, 0.8);
      this.story.ui.showEnding('LAST LIGHT',
        'The restart signal reached the ground stations through the Artemis relay, and the grid came back one region at a time.' + NL2 +
        'In reality, NASA and NOAA watch the Sun every day so a storm like this is seen coming: SOHO has watched solar eruptions since 1995, ' +
        'DSCOVR sits 1.5 million km away toward the Sun and gives about 15 to 60 minutes of warning before a storm hits Earth, ' +
        'Parker Solar Probe flies through the Sun\'s outer atmosphere to learn how storms start, and NOAA\'s Space Weather Prediction Center ' +
        'turns all of this into forecasts and alerts for power grids, airlines and satellite operators.' + NL2 +
        'Thank you for playing.',
        [
          { text: 'Main menu', onClick: () => this.quitToMenu(false) },
        ], 'good');
    }, 2700);
  }

  /** A flight ended badly: explain why, retry from the launch pad (act checkpoint). */
  private badEnding(title: string, body: string): void {
    if (this.endingShown) return;
    this.endingShown = true;
    storyAudio.stinger();
    const f = this.flightMode;
    f?.setPaused(true);
    this.input.exitLock();
    this.mode = 'menu';
    this.story.ui.showEnding(title, body, [
      { text: 'Try again from the launch pad', desc: 'Same rocket, back on the pad (act 1 checkpoint).', onClick: () => this.retryStoryFlight() },
      { text: 'Back to the VAB', desc: 'The rocket stands as you built it; the storm clock runs again.', onClick: () => {
        this.story.ui.hideEnding();
        this.endingShown = false;
        f?.setPaused(false);
        f?.exit();
      } },
      { text: 'Main menu', onClick: () => this.quitToMenu(false) },
    ]);
  }

  private retryStoryFlight(): void {
    const s = store.state.story;
    if (s) s.act = Math.min(s.act, 1);
    this.story.ui.hideEnding();
    this.endingShown = false;
    this.mode = 'flight';
    this.flightMode?.setPaused(false);
    this.flightMode?.retry();
    void this.input.requestLock();
  }

  /** LAUNCH console: roll the rocket out to the pad (if it is allowed to fly). */
  launch(skipRollout = false): boolean {
    if (this.mode !== 'playing') return false;
    if (store.state.story && !this.storyLaunchReady()) {
      audio.error();
      return false;
    }
    const check = launchCheck(this.stats);
    if (!check.ready) {
      audio.error();
      bus.emit('toast', { text: `Not ready for launch: ${check.blocking[0]}`, kind: 'bad' });
      return false;
    }
    if (this.assembly.heldDef()) {
      audio.error();
      bus.emit('toast', { text: 'Put the part down first (E)', kind: 'bad' });
      return false;
    }
    this.save();
    audio.scan();
    this.mode = 'flight';
    const story = store.state.story;
    if (story) {
      // climb into the capsule: the cockpit flight starts on the pad
      story.location = 'flight';
      storyAudio.mute(true);
      this.story.ui.setObjective(null);
      this.story.ui.setItems(null);
      this.story.call('launchGo');
      this.story.ui.setFade(1, 0);
      window.setTimeout(() => this.story.ui.setFade(0, 1.5), 60);
      this.hud.setVisible(true);
      this.hud.setMiniVisible(false);
      this.hud.setPrompt({ text: '', tone: 'none' });
      this.endingShown = false;
      this.strandedT = 0;
      if (story.act < 1) story.act = 1;
      this.flight.start(store.state.rocket, this.stats, skipRollout, true);
      return true;
    }
    this.hud.setVisible(false);
    this.hud.setPrompt({ text: '', tone: 'none' });
    this.flight.start(store.state.rocket, this.stats, skipRollout);
    return true;
  }

  /** The flight is over: the rocket stands in the hangar exactly as it was built. */
  private leaveFlight(): void {
    this.render.setView(null, null);
    const st = store.state.story;
    if (st) {
      st.location = 'facility';
      storyAudio.mute(false);
      this.hud.setKeyHelp(null);
    }
    this.world.doors.set(0);
    this.setRollout(0);
    this.mode = 'playing';
    this.menus.hide();
    this.hud.setVisible(true);
    this.hud.showHint();
    const sp = CONFIG.world.launchConsole;
    if (!st) this.enterLab();
    else this.player.setPose(sp.x + 1.2, sp.z + 3.2, 0.5);
    void this.input.requestLock();
  }

  /** One frame of flight mode (also while its pause menu is open). Returns false when nothing 3D needs drawing. */
  private flightFrame(dt: number, time: number): boolean {
    const f = this.flightMode!;
    const paused = this.mode === 'paused';
    holoTime.value = time;
    updateTweens(dt);
    f.update(dt, paused, !paused);
    if (store.state.story) {
      this.story.update(dt, false, paused);
      if (f.cockpit && f.cockpitActive) f.cockpit.renderMonitors(this.render.renderer, dt);
      if (!paused) this.storyFlightFrame(dt);
    }
    if (!f.active) return true;
    const view = f.view;
    if (view === 'hangar') {
      this.world.update(dt, time);
      this.render.setView(null, null);
    } else {
      this.render.setView(f.fs.scene, f.fs.camera);
    }
    return view !== 'map';
  }

  quitToMenu(save = true): void {
    if (save) this.save();
    this.mode = 'menu';
    this.hud.setVisible(false);
    this.story.ui.hideEnding();
    this.story.ui.setVisible(false);
    this.story.radio.clear();
    storyAudio.stopAll();
    this.menus.showMain();
  }

  openShop(): void {
    if (this.mode !== 'playing') return;
    this.mode = 'shop';
    this.life.deferEffects = true;
    this.input.exitLock();
    this.shop.open(isStory(store.state));
  }

  closeShop(): void {
    if (this.mode !== 'shop') return;
    this.shop.close();
    this.mode = 'playing';
    this.life.deferEffects = false;
    this.life.flushSellEffects();
    void this.input.requestLock();
  }

  // --------------------------------------------------------------- frame
  /** Advances the whole simulation by dt (rendering happens separately). */
  private simulate(dt: number, time: number): boolean {
    holoTime.value = time;
    updateTweens(dt);
    const active = this.mode === 'playing' && this.input.locked;

    // world first (the lift moves), then everything that rides on it
    this.world.update(dt, time);
    this.rocketView.update(dt);
    this.life.env = this.world.physicsEnv(this.life.rocketCylinders());
    if (this.mode === 'menu') this.flyCamera(dt);
    else this.player.update(dt, this.input, this.world, active);
    const seated = this.crane.seated;
    this.input.captureFlightKeys = seated || this.mode === 'flight';
    if (store.state.story) this.crane.update(dt, active);

    if (active && !seated) this.interaction.update();
    if (store.state.story) this.inventoryFrame(dt, active && !seated && !this.assembly.heldDef());
    this.assembly.update(dt, active && !seated);
    this.life.update(dt);
    this.story.update(dt, this.mode === 'playing' && this.input.locked, this.mode !== 'playing');
    if (store.state.story) {
      this.flashlight.update(dt, this.render.camera, store.state.story, this.mode === 'playing');
      this.facility.update(dt, time, this.mode === 'playing' && this.input.locked);
      this.story.ui.setProgress(this.facility.repairProgress);
      this.story.ui.setObjective(this.facilityObjective());
      this.wallTimer -= dt;
      if (this.wallTimer <= 0) {
        this.wallTimer = 1.5;
        this.wall.render(this.stats);
      }
      // holograms flicker on emergency power
      this.wall.mesh.visible = Math.random() > 0.03 + 0.4 * this.facility.flicker;
      this.storyHud();
      if (active && this.input.wasPressed('flashlight') && !this.player.seat) this.flashlight.toggle(store.state.story);
      if (this.story.ui.noteOpen && this.input.wasPressed('interact')) this.story.ui.hideNote();
    }
    return active;
  }

  private get inField(): boolean {
    return this.mode !== 'menu' && store.state.story?.location === 'field';
  }

  /** One frame of Act 0 (the field). */
  private fieldFrame(dt: number, time: number): void {
    const f = this.ensureField();
    const s = store.state.story!;
    const playing = this.mode === 'playing' && this.input.locked;
    const noteOpen = this.story.ui.noteOpen;
    const active = playing && !noteOpen && !f.opening.waking && !this.transition;
    f.holdK = null;
    audio.ambientMute(true);
    this.player.update(dt, this.input, f, active);
    if (active) {
      f.interaction.update();
      const it = f.interaction.focus?.interactable;
      this.hud.setPrompt(it ? { text: it.label(), tone: 'hover' } : { text: '', tone: 'none' });
      if (it?.onInteract && this.input.wasPressed('interact')) {
        audio.click();
        it.onInteract();
      }
      if (it?.onHold && this.input.isDown('interact')) it.onHold(dt);
      if (this.input.wasPressed('flashlight')) this.flashlight.toggle(s);
    } else {
      this.hud.setPrompt({ text: '', tone: 'none' });
      if (noteOpen && this.input.wasPressed('interact')) this.story.ui.hideNote();
    }
    this.inventoryFrame(dt, active);
    f.update(dt, time, this.player.position, playing && !this.transition);
    this.flashlight.update(dt, this.render.camera, s, playing);
    this.story.ui.setProgress(f.holdK);
    this.story.ui.setObjective(f.objective(s) || null);
    this.storyHud();
    this.render.setView(f.scene, this.render.camera);
    this.render.camera.updateMatrixWorld();
  }

  /**
   * Story inventory: slot keys / wheel / Q, the viewmodel in the overlay pass and the small HUD.
   * @param input the player may switch and drop right now
   */
  private inventoryFrame(dt: number, input: boolean): void {
    const s = store.state.story;
    const inv = this.inventory;
    if (!s) return;
    inv.syncFlags(s.flags);
    if (input) {
      for (let i = 0; i < 4; i++) if (this.input.wasPressed(`slot${i + 1}` as 'slot1')) inv.select(i);
      const wheel = this.input.consumeWheel();
      if (wheel) inv.cycle(Math.sign(wheel));
      if (this.input.wasPressed('symmetry')) {
        const held = inv.held;
        if (!held) {
          /* empty hand */
        } else if (KEY_ITEMS.includes(held)) this.story.say({ who: 'self', text: 'Better keep that.' });
        else this.facility.dropCarry(false);
      }
    }
    const walking = this.mode === 'playing' && !this.player.seat;
    this.viewmodel.set(walking || this.player.seat ? inv.held : null);
    const yawRate = dt > 0 ? Math.atan2(Math.sin(this.player.yaw - this.lastYaw), Math.cos(this.player.yaw - this.lastYaw)) / dt : 0;
    const pitchRate = dt > 0 ? (this.player.pitch - this.lastPitch) / dt : 0;
    this.lastYaw = this.player.yaw;
    this.lastPitch = this.player.pitch;
    const inField = s.location === 'field';
    this.viewmodel.update(dt, {
      yawRate, pitchRate, bobY: this.player.rig.bobY, steps: this.player.rig.steps,
      move: Math.min(1, this.player.speed / CONFIG.player.walkSpeed),
      ambient: inField ? 0.35 : this.world.rig.ambient.intensity,
      flashOn: this.flashlight.on,
    });
    this.render.overlayOn = this.viewmodel.visible && this.mode !== 'menu';
    this.invHud.update(dt, this.mode === 'playing' ? inv : null, s.flashlight, this.flashlight.on);
  }

  /** The stats board's advisor speaks as Dr. Ruiz (new problems only, throttled). */
  private advise(): void {
    if (!store.state.story || !store.state.story.flags.radio) return;
    const now = performance.now() / 1000;
    const ids = new Set(this.stats.warnings.filter((w) => w.severity === 'error').map((w) => w.id));
    if (this.stats.partCount < 2) return;
    for (const id of ids) {
      const last = this.advisorSaid.get(id) ?? -1e9;
      if (now - last < 60) continue;
      this.advisorSaid.set(id, now);
      this.story.call(`adv-${id}`, true);
      return;
    }
    if (!ids.size && this.stats.totalDeltaV >= CONFIG.physics.targets[1].dv) this.story.call('adv-orbit-ok');
  }

  /** Act requirements shown on the stats board. */
  private actChecklist(st: RocketStats): Array<[string, boolean]> {
    const p = this.facility.power;
    return [
      ['Range: orbit', st.totalDeltaV >= CONFIG.physics.targets[1].dv],
      ['Lift-off > 1.2', st.twr >= CONFIG.physics.twrYellow],
      ['Stable', st.stable || st.gimbalAssist],
      ['Flight computer', !st.warnings.some((w) => w.id === 'no-computer') && st.partCount > 0],
      ['Crew capsule', Object.values(store.state.rocket.nodes).some((n) => n.defId === 'capsule')],
      ['Launch systems', p.powered('launch')],
    ];
  }

  /** What to do next in the facility (top-left objective line). */
  private facilityObjective(): string {
    const p = this.facility.power;
    const s = store.state.story!;
    if (p.tripped) return 'Reset the main breaker in the Power Room';
    if (!p.started) return p.cranking > 0 ? 'Starting the generator...' : 'Get the generator running (Power Room, east side)';
    if (!p.running && p.fuel <= 0) return 'The generator is dry: carry fuel cans to it';
    if (!p.switches.vabLights && !s.flags.firstLight) return 'Switch on the VAB lights at the breaker panel';
    if (p.running && p.fuel < 4) return 'Diesel is low: find fuel cans';
    if (this.facility.hands) return 'Carry the fuel can to the generator';
    if (!Object.keys(s.flags).some((k) => k === 'said:cartSent')) return 'Scavenge parts: Warehouse, Propulsion Lab, Storage Bunker';
    return 'Scavenge parts and build the rocket';
  }

  /** Item strip (flashlight battery, radio, keycard) and the stamina line. */
  private storyHud(): void {
    const s = store.state.story;
    if (!s) return;
    this.story.ui.setItems(null);
    if (s.flashlight < 0.15 && s.flags.flashlight) this.story.call('batteryLow');
    const st = this.player.staminaUi();
    this.hud.setStamina(st.k, this.mode === 'playing' ? st.alpha : 0, st.low);
  }

  private get inFlight(): boolean {
    return !!this.flightMode?.active && (this.mode === 'flight' || (this.mode === 'paused' && this.pausedFrom === 'flight'));
  }

  private tick(rawDt: number, time: number): void {
    const dt = rawDt * this.timeScale;
    if (this.inFlight || this.mode === 'menu' || !store.state.story) this.render.overlayOn = false;
    if (this.inFlight) {
      const draw = this.flightFrame(dt, time);
      if (this.input.wasPressed('fps')) {
        this.showFps = !this.showFps;
        this.flightMode!.hud.setFps(null);
      }
      if (this.showFps) {
        this.fpsTimer -= rawDt;
        if (this.fpsTimer <= 0) {
          this.fpsTimer = 0.25;
          const info = this.render.renderer.info.render;
          this.flightMode!.hud.setFps(
            `${this.loop.fps.toFixed(0)} FPS   ${this.loop.frameMs.toFixed(1)} ms   worst ${this.loop.worstMs.toFixed(0)} ms\n` +
            `${info.calls} draws   ${(info.triangles / 1000).toFixed(0)}k tris   ${this.render.currentQuality}`,
          );
        }
      }
      if (draw) this.render.render(dt);
      this.input.endFrame();
      return;
    }
    if (this.inLab) {
      this.labFrame(dt, time);
      if (this.input.wasPressed('fps')) {
        this.showFps = !this.showFps;
        if (!this.showFps) this.hud.setFps(null);
      }
      if (this.showFps) this.fpsOverlay(rawDt);
      this.render.render(dt);
      this.input.endFrame();
      this.saveTimer += dt;
      if (this.saveTimer > CONFIG.ui.autosaveSeconds) {
        this.saveTimer = 0;
        if (this.dirty) this.save();
      }
      return;
    }
    if (this.inField) {
      this.fieldFrame(dt, time);
      this.story.update(dt, this.mode === 'playing' && this.input.locked && !this.transition, this.mode !== 'playing');
      this.hud.setResumeVisible(this.mode === 'playing' && !this.input.locked);
      if (this.input.wasPressed('fps')) {
        this.showFps = !this.showFps;
        if (!this.showFps) this.hud.setFps(null);
      }
      if (this.showFps) this.fpsOverlay(rawDt);
      this.render.render(dt);
      this.input.endFrame();
      return;
    }
    const active = this.simulate(dt, time);

    if (this.mode === 'shop' && this.input.wasPressed('close')) this.closeShop();
    if (this.input.wasPressed('fps')) {
      this.showFps = !this.showFps;
      if (!this.showFps) this.hud.setFps(null);
    }

    // HUD
    const st = this.player.staminaUi();
    this.hud.setStamina(st.k, this.mode === 'playing' ? st.alpha : 0, st.low);
    this.hud.setKeyHelp(this.crane.seated
      ? '<kbd>WASD</kbd> move crane &nbsp; <kbd>R</kbd>/<kbd>F</kbd> hoist &nbsp; <kbd>Q</kbd>/<kbd>E</kbd> rotate hook &nbsp; <kbd>Space</kbd> grab / release &nbsp; <kbd>Tab</kbd> stand up'
      : null);
    if (this.crane.seated) this.hud.setPrompt(active && this.crane.prompt ? { text: this.crane.prompt, tone: 'hover' } : { text: '', tone: 'none' });
    else this.hud.setPrompt(active ? this.assembly.prompt : { text: '', tone: 'none' });
    const held = this.assembly.heldDef();
    this.hud.setSymmetry(held && (held.radialAttach || this.assembly.symmetry > 1) ? this.assembly.symmetry : null);
    this.hud.setResumeVisible(this.mode === 'playing' && !this.input.locked);
    if (this.showFps) {
      this.fpsTimer -= dt;
      if (this.fpsTimer <= 0) {
        this.fpsTimer = 0.25;
        const info = this.render.renderer.info.render;
        const a = this.life.audit();
        const ok = a.problems.length === 0 && a.items === a.inScene;
        this.hud.setFps(
          `${this.loop.fps.toFixed(0)} FPS   ${this.loop.frameMs.toFixed(1)} ms   worst ${this.loop.worstMs.toFixed(0)} ms\n` +
          `${info.calls} draws   ${(info.triangles / 1000).toFixed(0)}k tris   ${this.render.currentQuality}\n` +
          `PARTS  state ${a.items}   scene ${a.inScene}   ${ok ? 'OK' : 'MISMATCH'}\n` +
          `  rocket ${a.attached}  loose ${a.loose}  held ${a.held}  crate ${a.delivering}  selling ${a.dissolving}` +
          (a.problems.length ? `\n  ! ${a.problems.slice(0, 4).join('\n  ! ')}` : ''),
          !ok,
        );
      }
    }

    // debug runs: continuously verify that state and scene agree
    if (this.debug) {
      this.auditTimer -= rawDt;
      if (this.auditTimer <= 0) {
        this.auditTimer = 1;
        const a = this.life.audit();
        if (a.problems.length) console.error('[part audit] ' + a.problems.join('; '));
      }
    }

    this.world.shadowFast = this.crane.seated;
    this.crane.renderHookCam(dt);
    this.render.render(dt);
    this.input.endFrame();

    // autosave
    this.saveTimer += dt;
    if (this.saveTimer > CONFIG.ui.autosaveSeconds) {
      this.saveTimer = 0;
      if (this.dirty && this.mode !== 'menu') this.save();
    }
  }

  /** F3 overlay outside the hangar (frame times, draws). */
  private fpsOverlay(rawDt: number): void {
    this.fpsTimer -= rawDt;
    if (this.fpsTimer > 0) return;
    this.fpsTimer = 0.25;
    const info = this.render.renderer.info.render;
    this.hud.setFps(
      `${this.loop.fps.toFixed(0)} FPS   ${this.loop.frameMs.toFixed(1)} ms   worst ${this.loop.worstMs.toFixed(0)} ms` + String.fromCharCode(10) +
      `${info.calls} draws   ${(info.triangles / 1000).toFixed(0)}k tris   ${this.render.currentQuality}`,
    );
  }

  /** Slow camera fly-through behind the main menu. */
  private flyCamera(dt: number): void {
    this.menuT = (this.menuT + dt * 0.011) % 1;
    const cam = this.render.camera;
    this.flyPath.getPointAt(this.menuT, cam.position);
    const m = CONFIG.world.mount;
    cam.lookAt(m.x, 9 + Math.sin(this.menuT * Math.PI * 2) * 3, m.z);
    if (cam.fov !== CONFIG.player.baseFov) {
      cam.fov = CONFIG.player.baseFov;
      cam.updateProjectionMatrix();
    }
  }

  // --------------------------------------------------------------- debug
  /** Console / test hooks: `__game.sample()`, `__game.pose(...)` etc. */
  private exposeDebug(): void {
    const api = {
      game: this,
      store,
      start: (d: Difficulty = 'sandbox') => this.startNew(d),
      sample: (kind: 'small' | 'orbital' | 'heavy' = 'orbital') => this.assembly.buildSample(kind),
      // ---- flight (milestone 2A)
      launch: (skipRollout = false) => this.launch(skipRollout),
      flight: () => this.flightMode,
      flightSkip: () => this.flightMode?.skipRollout(),
      flightBoard: () => this.flightMode?.skipToCountdown(),
      feedFull: (i: number | null) => {
        if (this.flightMode) this.flightMode.debugFeed = i;
      },
      flightShot: (p: [number, number, number] | null, t?: [number, number, number], fov?: number) => this.flightMode?.setShot(p, t, fov),
      flightLiftoff: () => this.flightMode?.liftoffNow(),
      flightAutopilot: (on = true) => this.flightMode?.setAutopilot(on),
      flightCam: (mode: CamMode, yaw?: number, pitch?: number, dist?: number) => this.flightMode?.setCamera(mode, yaw, pitch, dist),
      flightWarp: (n: number) => this.flightMode?.setWarp(n),
      flightMap: (on: boolean) => this.flightMode?.map.setVisible(on),
      flightEnd: () => this.flightMode?.endFlight(),
      flightExit: () => this.flightMode?.exit(),
      /** Put the rocket straight into a circular orbit at this altitude (m). */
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
      /** Numbers for tests: where the flight is right now. */
      flightState: () => {
        const f = this.flightMode;
        const s = f?.sim;
        if (!f || !s) return null;
        return {
          state: f.state, phase: s.phase, met: s.met, alt: s.alt, speed: s.surfaceSpeed, orbital: s.orbitalSpeed, q: s.q, mach: s.mach,
          stress: s.stress, heat: s.heat, pitch: s.pitchDeg, throttle: s.throttle, inOrbit: s.inOrbit, apo: s.orbit.apoAlt, peri: s.orbit.periAlt,
          stages: s.stats.stagesFired, result: s.result, autopilot: f.autopilot?.phase ?? null, debris: s.debris.length, warp: s.allowedWarp(1000),
        };
      },
      pose: (x: number, z: number, yaw: number, pitch = 0, y = 0) => this.player.setPose(x, z, yaw, pitch, y),
      lift: (h: number) => {
        this.world.elevator.height = h;
      },
      openShop: () => this.openShop(),
      closeShop: () => this.closeShop(),
      shopTab: (t: Parameters<ShopUI['selectTab']>[0]) => this.shop.selectTab(t),
      menuTime: (t: number) => {
        this.menuT = t;
      },
      /** Buy a part for free-ish and put it straight into the player's hands. */
      hold: (defId: string) => this.life.giveToHands(defId, this.render.camera.position),
      buy: (defId: string) => this.life.buy(defId),
      sell: (uid: string) => this.life.sell(uid),
      audit: () => this.life.audit(),
      /** 0 freezes the simulation clock (deterministic screenshots), 1 = normal. */
      timeScale: (k: number) => {
        this.timeScale = k;
      },
      press: (a: Parameters<Input['simulatePress']>[0]) => this.input.simulatePress(a),
      holdKey: (a: Parameters<Input['simulateHold']>[0], down: boolean) => this.input.simulateHold(a, down),
      /** Advance the simulation by fixed 1/60 s steps (slow software renderers in CI). */
      step: (seconds: number) => {
        for (let t = 0; t < seconds - 1e-6; t += 1 / 60) {
          if (this.inFlight) this.flightFrame(1 / 60, this.loop.time + t);
          else if (this.inLab) this.labFrame(1 / 60, this.loop.time + t);
          else if (this.inField) {
            this.fieldFrame(1 / 60, this.loop.time + t);
            this.story.update(1 / 60, this.mode === 'playing');
          } else this.simulate(1 / 60, this.loop.time + t);
          this.input.endFrame();
        }
      },
      skip: (seconds: number) => api.step(seconds),
      stats: () => this.stats,
      /** Story debug (dev only): state, flags, skip the wake-up. */
      story: () => store.state.story,
      storyFlag: (name: string, v = true) => this.story.setFlag(name, v),
      skipWake: () => {
        const st = store.state.story;
        if (!st || st.location !== 'field') return;
        this.ensureField().opening.skip(st);
        this.player.setPose(FIELD.spawn.x, FIELD.spawn.z, FIELD.spawn.yaw);
      },
      flashlightOn: (on = true) => {
        this.flashlight.on = on;
      },
      facility: () => this.facility,
      field: () => this.field,
      /** Dev: sit in the crashed car's driver seat (false = stand up). */
      carSeat: (on = true) => {
        const f = this.ensureField();
        if (!on) return this.player.sit(null);
        f.sedan.group.updateMatrixWorld(true);
        const eye = f.sedan.eye.clone().applyMatrix4(f.sedan.group.matrixWorld);
        this.player.sit({ eye, yaw: f.sedan.group.rotation.y + 0.25, pitch: -0.12, yawRange: 2.4, pitchMin: -1.2, pitchMax: 1.0 });
      },
      powerUp: () => this.facility.debugPowerUp(),
      surge: (trip = false) => this.facility.surge(trip),
      /** Story: jump straight into the facility (skips the field). */
      /** Story debug: a rocket built only from scavengeable parts, with the crew capsule on top. */
      storySample: (kind: 'A' | 'B' | 'C' | 'F' = 'C') => {
        if (!isEmpty(store.state.rocket)) return;
        this.life.adoptRocket((newUid) => {
          const b = new TreeBuilder(getDef, newUid);
          if (kind === 'C' || kind === 'F') {
            // verified to reach the Moon: kerosene L core + 3 solids, Frost upper on 2 (C) or 1 (F) LH2 tanks
            const e = b.root('engine-hammer');
            const upper = kind === 'C' ? ['tank-hydro-m', 'tank-hydro-m'] : ['tank-hydro-m'];
            const st = b.stackUp(e, ['adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m', 'engine-frost', ...upper, 'capsule']);
            b.radial(st[1], 'fin', 4, -3.2, Math.PI / 4);
            const seps = b.radial(st[1], 'sep-radial', 3, 0.5, 0);
            seps.forEach((sp) => {
              const [th] = b.radial(sp, 'engine-thumper', 1, 0);
              b.stack(th, 'nose-s');
            });
          } else if (kind === 'A') {
            // kerosene first stage + 2 solid boosters, hydrogen upper stage
            const e = b.root('engine-hammer');
            const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', 'capsule']);
            b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
            const seps = b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2);
            seps.forEach((sp) => {
              const [th] = b.radial(sp, 'engine-thumper', 1, 0);
              b.stack(th, 'nose-s');
            });
          } else {
            // all kerosene: Hammer + big tank, Spark upper stage
            const e = b.root('engine-hammer');
            const st = b.stackUp(e, ['adapter-m-l', 'tank-kero-l', 'adapter-m-l', 'sep-stack-m', 'adapter-s-m', 'engine-spark', 'tank-kero-s', 'adapter-s-m', 'capsule']);
            b.radial(st[1], 'fin', 4, -3.0, Math.PI / 4);
            const seps = b.radial(st[1], 'sep-radial', 3, 0.0, 0);
            seps.forEach((sp) => {
              const [th] = b.radial(sp, 'engine-thumper', 1, 0);
              b.stack(th, 'nose-s');
            });
          }
          return b.tree;
        });
      },
      /** Story debug: cockpit modules installed and launch systems powered. */
      storyReady: () => {
        const s = store.state.story;
        if (!s) return;
        s.installed = ['seat', 'wheel', 'throttle', 'switches', 'camera', 'fuel', 'nav', 'guidance'];
        this.facility.sync();
        this.facility.debugPowerUp();
        const p = this.facility.power;
        for (const k of Object.keys(p.switches)) p.switches[k] = false;
        p.switches.launch = true;
        p.switches.vabLights = true;
      },
      cockpit: () => this.flightMode?.cockpit ?? null,
      /**
       * Debug TLI (never in normal play): from a parking orbit, wait for the burn
       * point, burn prograde until the prediction meets the Moon, then cut.
       */
      tliAssist: () => {
        const f = this.flightMode;
        const sim = f?.sim;
        const c = f?.cockpit;
        if (!sim || !c) return 'no flight';
        const st = store.state.story;
        if (st && st.act < 2) st.act = 2;
        const E = CONFIG.flight.earth;
        const dt = 1 / 60;
        sim.progradeAllowed = true;
        sim.input.sas = 'prograde';
        // circularize first if the ascent left a low periapsis: coast to apoapsis, burn prograde
        let circ = 0;
        if (sim.orbit.periAlt < E.orbitPeriapsis + 5000) {
          let gw = 0;
          while (gw++ < 200000 && !(sim.orbit.timeToApo < 8 || sim.vVert < 0)) sim.advance(dt, sim.orbit.timeToApo > 120 ? 50 : 4);
          sim.input.throttle = 1;
          sim.vehicle.ignite({ liquid: true, solid: false });
          for (let i = 0; i < 60 * 300 && sim.orbit.periAlt < E.orbitPeriapsis + 15000; i++) {
            sim.advance(dt, 1);
            circ += dt;
            if (sim.burning === 0 && sim.vehicle.hasNextStage) sim.stage();
            if (!sim.vehicle.canStillThrust()) break;
          }
          sim.input.throttle = 0;
          for (let i = 0; i < 60; i++) sim.advance(dt, 1);
        }
        const r0 = Math.hypot(sim.x, sim.y);
        const a = (r0 + CONFIG.flight.moon.distance) / 2;
        const tT = Math.PI * Math.sqrt(a ** 3 / E.mu);
        let guard = 0;
        // wait for the burn point (coast at 50x)
        while (guard++ < 200000) {
          const [mx, my] = moonPosition(sim.time + tT);
          const want = Math.atan2(my, mx) + Math.PI;
          const th = Math.atan2(sim.y, sim.x);
          const err = Math.atan2(Math.sin(want - th), Math.cos(want - th));
          if (Math.abs(err) < 0.02) break;
          sim.advance(dt, err > 0.2 ? 50 : 4);
        }
        // burn prograde until on target
        sim.progradeAllowed = true;
        sim.input.sas = 'prograde';
        sim.input.throttle = 1;
        sim.vehicle.ignite({ liquid: true, solid: false });
        let t = 0;
        for (let i = 0; i < 60 * 600; i++) {
          sim.advance(dt, 1);
          t += dt;
          if (sim.burning === 0 && sim.vehicle.hasNextStage) sim.stage();
          // main burn, cut a little short (the throttle needs ~0.3 s to close)
          if (sim.orbit.apoAlt > CONFIG.flight.moon.distance * 0.7 || !sim.orbit.bound) break;
          if (!sim.vehicle.canStillThrust()) break;
        }
        sim.input.throttle = 0;
        for (let i = 0; i < 90; i++) sim.advance(dt, 1);
        // trim: short low-throttle pulses until the prediction meets the Moon (a mid-course correction)
        let best = sim.predictMoon(7).minDist;
        for (let pulse = 0; pulse < 400 && best > CONFIG.story.transmitRange * 0.6; pulse++) {
          sim.input.throttle = 0.08;
          for (let i = 0; i < 12; i++) sim.advance(dt, 1);
          sim.input.throttle = 0;
          for (let i = 0; i < 40; i++) sim.advance(dt, 1);
          t += 52 * dt;
          if (sim.orbit.apoAlt > CONFIG.flight.moon.distance * 1.25 || !sim.orbit.bound) break;
          best = Math.min(best, sim.predictMoon(7).minDist);
        }
        sim.input.throttle = 0;
        return { circularize: Math.round(circ), orbit: sim.inOrbit || circ === 0, burn: Math.round(t), closest: Math.round(sim.predictMoon(7).minDist / 1000), fuelLeft: sim.vehicle.canStillThrust() };
      },
      cockpitSet: (field: string, value: unknown) => {
        const c = this.flightMode?.cockpit as unknown as Record<string, unknown> | null;
        if (c) c[field] = value;
      },
      crane: () => this.crane,
      craneSit: () => this.crane.sit(),
      craneTo: (x: number, z: number, hy: number) => this.crane.debugMoveTo(x, z, hy),
      toFacility: () => {
        const s = store.state.story;
        if (!s) return;
        s.flags.radio = s.flags.flashlight = s.flags.keycard = s.flags.gateOpen = s.flags.outOfCar = true;
        this.player.sit(null);
        this.story.ui.setBlink(1, 0);
        this.enterFacility();
      },
      lab: () => this.lab,
      loading: () => this.loadingEl.classList.contains('show'),
      fps: () => ({ fps: this.loop.fps, ms: this.loop.frameMs, worst: this.loop.worstMs, calls: this.render.renderer.info.render.calls, tris: this.render.renderer.info.render.triangles }),
    };
    (window as unknown as { __game: typeof api }).__game = api;
  }
}
