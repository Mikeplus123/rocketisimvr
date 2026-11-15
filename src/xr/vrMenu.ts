/**
 * In-world VR menu: a floating panel in front of the player, used with the laser +
 * trigger. Shown when the headset session starts and on B / Y. Also the wrist debug
 * panel (errors, warnings, FPS, draw calls; hold X for one second).
 */
import * as THREE from 'three';
import { hasSave } from '../core/save';
import { settings, updateSettings } from '../core/settings';
import { Panel } from '../lab/panel';
import type { Hand } from './hands';

export type MenuAction = 'easy' | 'hard' | 'resume' | 'exit' | 'recenter' | 'lab';

const W = 1000;
const H = 760;
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();

export class VRMenu {
  readonly panel = new Panel(1.0, 0.76, W, H);
  open = false;
  private page: 'home' | 'settings' = 'home';
  private hover: string | null = null;
  /** The game is running behind the menu (Resume makes sense). */
  inGame = false;
  inFlight = false;

  constructor(private act: (a: MenuAction) => void) {
    this.panel.mesh.visible = false;
    this.panel.mesh.renderOrder = 60;
    (this.panel.mesh.material as THREE.MeshBasicMaterial).depthTest = false;
  }

  /** Opens the menu 1.3 m in front of the head, upright, facing the player. */
  show(scene: THREE.Object3D, camera: THREE.Camera, page: 'home' | 'settings' = 'home'): void {
    this.open = true;
    this.page = page;
    scene.add(this.panel.mesh);
    camera.getWorldPosition(_p);
    camera.getWorldDirection(_d);
    _d.y = 0;
    if (_d.lengthSq() < 1e-6) _d.set(0, 0, -1);
    _d.normalize();
    this.panel.mesh.position.copy(_p).addScaledVector(_d, 1.3);
    this.panel.mesh.position.y = Math.max(0.9, _p.y - 0.1);
    this.panel.mesh.lookAt(_p.x, this.panel.mesh.position.y, _p.z);
    this.panel.mesh.visible = true;
    this.draw();
  }

  hide(): void {
    this.open = false;
    this.panel.mesh.visible = false;
  }

  /** Laser + trigger. Returns true while a hand points at the panel. */
  update(hands: Hand[]): void {
    if (!this.open) return;
    let hov: string | null = null;
    for (const hand of hands) {
      if (!hand.connected) continue;
      const hit = this.panel.hit(hand.origin, hand.dir, 6);
      hand.laser = hit ? hit.t : 4;
      hand.label = '';
      if (!hit?.id) continue;
      hov = hit.id;
      if (hand.pressDown) {
        hand.thump();
        this.press(hit.id);
        return;
      }
    }
    if (hov !== this.hover) {
      this.hover = hov;
      if (hov) hands.forEach((h) => h.tick());
      this.draw();
    }
  }

  private press(id: string): void {
    const cycle = <T>(list: T[], cur: T): T => list[(list.indexOf(cur) + 1) % list.length];
    switch (id) {
      case 'settings':
        this.page = 'settings';
        break;
      case 'back':
        this.page = 'home';
        break;
      case 'loco':
        updateSettings({ locomotion: settings.locomotion === 'smooth' ? 'teleport' : 'smooth' });
        break;
      case 'turn':
        updateSettings({ snapTurn: cycle([15, 30, 45], settings.snapTurn) });
        break;
      case 'vig':
        updateSettings({ vignette: !settings.vignette });
        break;
      case 'scale':
        updateSettings({ xrScale: cycle([0.7, 0.8, 0.9, 1], settings.xrScale) });
        break;
      case 'seated':
        updateSettings({ seated: !settings.seated });
        this.act('recenter');
        break;
      default:
        this.act(id as MenuAction);
        return;
    }
    this.draw();
  }

  private draw(): void {
    this.panel.redraw((c, p) => {
      c.fillStyle = 'rgba(8,16,24,0.96)';
      c.beginPath();
      c.roundRect(0, 0, W, H, 36);
      c.fill();
      c.strokeStyle = '#2a8fc0';
      c.lineWidth = 6;
      c.beginPath();
      c.roundRect(6, 6, W - 12, H - 12, 32);
      c.stroke();
      c.fillStyle = '#7fdcff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = "700 64px 'Segoe UI', sans-serif";
      c.fillText(this.page === 'home' ? 'ROCKET LAB' : 'SETTINGS', W / 2, 78);
      const btn = (id: string, row: number, text: string, col = 0, cols = 1) => {
        const bw = (W - 120 - (cols - 1) * 24) / cols;
        p.button(id, 60 + col * (bw + 24), 140 + row * 118, bw, 96, text, this.hover === id, '#17567a');
      };
      if (this.page === 'home') {
        if (this.inGame) btn('resume', 0, 'Resume');
        else btn('resume', 0, hasSave() ? 'Continue my rocket' : 'Play (Easy)');
        btn('easy', 1, 'New: Easy', 0, 2);
        btn('hard', 1, 'New: Hard', 1, 2);
        if (this.inFlight) btn('lab', 2, 'Back to the Lab');
        btn('settings', 3, 'Settings', 0, 2);
        btn('recenter', 3, 'Recenter', 1, 2);
        btn('exit', 4, 'Exit VR');
      } else {
        btn('loco', 0, `Movement: ${settings.locomotion === 'smooth' ? 'smooth walk' : 'teleport'}`);
        btn('turn', 1, `Snap turn: ${settings.snapTurn}°`, 0, 2);
        btn('vig', 1, `Vignette: ${settings.vignette ? 'on' : 'off'}`, 1, 2);
        btn('scale', 2, `Resolution: ${Math.round(settings.xrScale * 100)}% (next session)`);
        btn('seated', 3, settings.seated ? 'Playing seated (+0.4 m)' : 'Playing standing', 0, 2);
        btn('recenter', 3, 'Recenter', 1, 2);
        btn('back', 4, 'Back');
      }
      c.fillStyle = '#7f97a8';
      c.font = "500 26px 'Segoe UI', sans-serif";
      c.textAlign = 'center';
      c.fillText('point + trigger  ·  B / Y: menu  ·  hold Y or tap your watch: settings  ·  hold X: debug', W / 2, H - 20);
    });
  }
}

/** Wrist debug panel: last 15 error / warning lines + FPS and draw calls. */
export class DebugPanel {
  readonly panel = new Panel(0.34, 0.3, 680, 600);
  visible = false;
  private lines: string[] = [];
  private dirty = true;
  private t = 0;

  constructor() {
    this.panel.mesh.visible = false;
    this.panel.mesh.renderOrder = 70;
    const push = (kind: string, args: unknown[]) => {
      const text = args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
      this.lines.push(`${kind} ${text}`.slice(0, 160));
      if (this.lines.length > 15) this.lines.shift();
      this.dirty = true;
    };
    for (const kind of ['error', 'warn'] as const) {
      const orig = console[kind].bind(console);
      console[kind] = (...args: unknown[]) => {
        push(kind === 'error' ? 'E' : 'W', args);
        orig(...args);
      };
    }
    window.addEventListener('error', (e) => push('E', [`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`]));
    window.addEventListener('unhandledrejection', (e) => push('E', [`promise: ${String((e as PromiseRejectionEvent).reason)}`]));
  }

  get log(): string[] {
    return this.lines;
  }

  toggle(scene: THREE.Object3D): void {
    this.visible = !this.visible;
    this.panel.mesh.visible = this.visible;
    if (this.visible) scene.add(this.panel.mesh);
    this.dirty = true;
  }

  /** Follows the left wrist; redraws twice a second. */
  update(dt: number, scene: THREE.Object3D, left: Hand, head: THREE.Vector3, fps: number, calls: number, tris: number): void {
    if (!this.visible) return;
    if (this.panel.mesh.parent !== scene) scene.add(this.panel.mesh);
    this.panel.mesh.position.copy(left.pos).add(_p.set(0, 0.24, 0));
    this.panel.mesh.lookAt(head);
    this.t -= dt;
    if (this.t > 0 && !this.dirty) return;
    this.t = 0.5;
    this.dirty = false;
    this.panel.redraw((c) => {
      c.fillStyle = 'rgba(0,0,0,0.88)';
      c.fillRect(0, 0, 680, 600);
      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.font = '700 30px Consolas, monospace';
      c.fillStyle = fps < 60 ? '#ff6b5e' : '#58e08a';
      c.fillText(`${fps.toFixed(0)} FPS   ${calls} draws   ${(tris / 1000).toFixed(0)}k tris`, 14, 10);
      c.font = '500 20px Consolas, monospace';
      let y = 56;
      for (const l of this.lines) {
        c.fillStyle = l.startsWith('E') ? '#ff8a80' : '#ffd180';
        for (let i = 0; i < l.length && y < 590; i += 54) {
          c.fillText(l.slice(i, i + 54), 14, y);
          y += 24;
        }
      }
      if (!this.lines.length) {
        c.fillStyle = '#8fa4b0';
        c.fillText('no errors or warnings', 14, y);
      }
    });
  }
}
