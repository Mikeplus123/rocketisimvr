/**
 * Game orchestrator: owns every system, the mode state machine
 * (menu / playing / shop / paused) and the frame update order.
 */
import * as THREE from 'three';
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
import { Assembly } from './building/assembly';
import { PartViews } from './building/partViews';
import { RocketView } from './building/rocketView';
import { Delivery } from './economy/delivery';
import { CATALOG, PART_LIST, getDef } from './parts/catalog';
import { holoTime } from './parts/hologram';
import { renderPartIcons } from './parts/icons';
import { warmUpParts } from './parts/partFactory';
import { PlayerController } from './player/controller';
import { InteractionSystem } from './player/interaction';
import { computeStats, emptyStats, type RocketStats } from './sim/stats';
import { Hud } from './ui/hud';
import { Menus } from './ui/menus';
import { ShopUI } from './ui/shopUI';
import { WallDisplay } from './ui/wallDisplay';
import type { CircleCollider } from './world/colliders';
import { World } from './world/world';

export type Mode = 'menu' | 'playing' | 'shop' | 'paused';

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
  readonly player: PlayerController;
  readonly hud: Hud;
  readonly menus: Menus;
  readonly shop: ShopUI;
  readonly wall: WallDisplay;
  readonly loop: Loop;
  private showFps = false;
  private fpsTimer = 0;
  private saveTimer = 0;
  private dirty = false;
  private menuT = 0;
  private looseCircles: CircleCollider[] = [];
  private flyPath: THREE.CatmullRomCurve3;
  private quality = settings.quality;

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.render = new RenderSystem(canvas);
    this.input = new Input(canvas);
    this.input.fakeLock = new URLSearchParams(location.search).has('debug');
    const { scene, camera, renderer } = this.render;

    this.interaction = new InteractionSystem(camera);
    this.world = new World(scene, renderer, this.interaction, () => this.openShop());
    this.world.circles = () => this.looseCircles;
    this.views = new PartViews(scene);
    this.interaction.partTargets = () => this.views.pickTargets();
    this.rocketView = new RocketView(scene, this.views);
    this.player = new PlayerController(camera);
    this.delivery = new Delivery(scene, this.views, this.world.crane, (k) => this.player.addShake(0.02 + k * 0.03));
    this.assembly = new Assembly({
      scene, camera, input: this.input, interaction: this.interaction,
      views: this.views, rocketView: this.rocketView, player: this.player,
    });
    this.wall = new WallDisplay(scene);

    // Build every part once and render the shop icons before the first frame.
    warmUpParts(PART_LIST.map((p) => p.id));
    renderPartIcons(renderer, this.world.lighting.environment);

    this.hud = new Hud(ui);
    this.shop = new ShopUI(ui, (item) => this.delivery.deliver(item), () => this.closeShop());
    this.menus = new Menus(ui, {
      onNewGame: (d) => this.startNew(d),
      onContinue: () => this.continueGame(),
      onResume: () => this.resume(),
      onQuit: () => this.quitToMenu(),
    });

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
      this.refreshCircles();
      this.dirty = true;
    });
    bus.on('settings-changed', () => {
      if (settings.quality !== this.quality) {
        this.quality = settings.quality;
        this.render.applyQuality(settings.quality);
      }
    });
    this.input.onLockChange((locked) => {
      if (!locked && this.mode === 'playing') this.pause();
    });
    canvas.addEventListener('click', () => {
      audio.ensure();
      if (this.mode === 'playing' && !this.input.locked) void this.input.requestLock();
    });
    window.addEventListener('keydown', (e) => {
      audio.ensure();
      if (e.code !== 'Escape') return;
      if (this.mode === 'shop') this.closeShop();
      else if (this.mode === 'paused') {
        if (!this.menus.back()) this.resume();
      } else if (this.mode === 'menu') this.menus.back();
      else if (this.mode === 'playing') this.pause();
    });
    window.addEventListener('beforeunload', () => {
      if (this.mode !== 'menu') this.save();
    });
  }

  private refreshCircles(): void {
    const s = store.state;
    this.looseCircles = Object.entries(s.loose)
      .filter(([uid]) => s.items[uid])
      .map(([uid, l]) => ({ x: l.x, z: l.z, r: Math.min(2, CATALOG[s.items[uid].defId]?.radius ?? 0.5) }));
  }

  private recompute(): void {
    this.stats = computeStats(store.state.rocket, getDef);
    this.wall.render(this.stats);
    this.hud.setStats(this.stats);
  }

  // ------------------------------------------------------------- state
  /** Replace the whole game state and rebuild everything derived from it. */
  private installState(state: GameState): void {
    store.state = state;
    this.views.clear();
    this.assembly.reset();
    this.world.elevator.reset();
    this.delivery.placeAll();
    this.rocketView.sync([], true);
    this.refreshCircles();
    this.recompute();
    const sp = CONFIG.world.spawn;
    this.player.setPose(sp.x, sp.z, sp.yaw);
    bus.emit('state-loaded');
  }

  startNew(difficulty: Difficulty): void {
    clearSave();
    this.installState(newGameState(difficulty));
    this.enterPlay();
    this.save();
  }

  continueGame(): void {
    const saved = loadGame();
    if (!saved) return;
    try {
      // drop anything that refers to parts this build does not know
      for (const item of Object.values(saved.items)) getDef(item.defId);
      this.installState(saved);
    } catch {
      this.installState(newGameState('sandbox'));
      bus.emit('toast', { text: 'Save file was incompatible - started a new sandbox', kind: 'bad' });
    }
    this.enterPlay();
  }

  /** Writes the state to localStorage. A held part is saved as lying at the player's feet. */
  save(): void {
    const s = store.state;
    const held = this.assembly.heldUid;
    if (held && s.items[held]) {
      const copy = JSON.parse(JSON.stringify(s)) as GameState;
      copy.loose[held] = { x: this.player.position.x, z: this.player.position.z - 2, rotY: 0, pad: -1 };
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
    this.hud.setVisible(true);
    this.hud.showHint();
    void this.input.requestLock();
  }

  pause(): void {
    if (this.mode !== 'playing') return;
    this.mode = 'paused';
    this.input.exitLock();
    this.menus.showPause();
    this.save();
  }

  resume(): void {
    if (this.mode !== 'paused') return;
    this.menus.hide();
    this.mode = 'playing';
    void this.input.requestLock();
  }

  quitToMenu(): void {
    this.save();
    this.mode = 'menu';
    this.hud.setVisible(false);
    this.menus.showMain();
  }

  openShop(): void {
    if (this.mode !== 'playing') return;
    this.mode = 'shop';
    this.input.exitLock();
    this.shop.open();
  }

  closeShop(): void {
    if (this.mode !== 'shop') return;
    this.shop.close();
    this.mode = 'playing';
    void this.input.requestLock();
  }

  // --------------------------------------------------------------- frame
  private tick(dt: number, time: number): void {
    holoTime.value = time;
    updateTweens(dt);
    const active = this.mode === 'playing' && this.input.locked;

    if (this.mode === 'menu') this.flyCamera(dt);
    else this.player.update(dt, this.input, this.world, active);

    if (active) this.interaction.update();
    this.assembly.update(dt, active);
    this.world.update(dt, time);
    this.rocketView.update(dt);

    if (this.mode === 'shop' && this.input.wasPressed('close')) this.closeShop();
    if (this.input.wasPressed('fps')) {
      this.showFps = !this.showFps;
      if (!this.showFps) this.hud.setFps(null);
    }

    // HUD
    this.hud.setPrompt(active ? this.assembly.prompt : { text: '', tone: 'none' });
    const held = this.assembly.heldDef();
    this.hud.setSymmetry(held && (held.radialAttach || this.assembly.symmetry > 1) ? this.assembly.symmetry : null);
    this.hud.setResumeVisible(this.mode === 'playing' && !this.input.locked);
    if (this.showFps) {
      this.fpsTimer -= dt;
      if (this.fpsTimer <= 0) {
        this.fpsTimer = 0.25;
        const info = this.render.renderer.info.render;
        this.hud.setFps(
          `${this.loop.fps.toFixed(0)} FPS   ${this.loop.frameMs.toFixed(1)} ms   worst ${this.loop.worstMs.toFixed(0)} ms\n` +
          `${info.calls} draws   ${(info.triangles / 1000).toFixed(0)}k tris   ${this.render.currentQuality}`,
        );
      }
    }

    this.render.render(dt);
    this.input.endFrame();

    // autosave
    this.saveTimer += dt;
    if (this.saveTimer > CONFIG.ui.autosaveSeconds) {
      this.saveTimer = 0;
      if (this.dirty && this.mode !== 'menu') this.save();
    }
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
      sample: (kind: 'small' | 'orbital' = 'orbital') => this.assembly.buildSample(kind),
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
      hold: (defId: string) => {
        const s = store.state;
        const uid = `i${s.nextUid++}`;
        s.items[uid] = { uid, defId, paid: getDef(defId).cost, everAttached: false };
        const v = this.views.ensure(uid, defId);
        v.group.position.copy(this.render.camera.position);
        this.assembly.heldUid = uid;
        this.views.unpickable.add(uid);
      },
      press: (a: Parameters<Input['simulatePress']>[0]) => this.input.simulatePress(a),
      /** Fast-forward animations (slow software renderers in CI). */
      skip: (seconds: number) => {
        for (let t = 0; t < seconds; t += 0.04) {
          updateTweens(0.04);
          this.world.crane.update(0.04);
          this.rocketView.update(0.04);
        }
      },
      stats: () => this.stats,
      fps: () => ({ fps: this.loop.fps, ms: this.loop.frameMs, worst: this.loop.worstMs, calls: this.render.renderer.info.render.calls, tris: this.render.renderer.info.render.triangles }),
    };
    (window as unknown as { __game: typeof api }).__game = api;
  }
}
