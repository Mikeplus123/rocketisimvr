/** Main menu and pause menu (blueprint-style DOM overlay). */
import type { Difficulty, Quality } from '../config';
import { audio } from '../core/audio';
import { hasSave } from '../core/save';
import { settings, updateSettings } from '../core/settings';
import { el } from './format';

export interface MenuCallbacks {
  onNew(d: Difficulty): void;
  onContinue(): void;
  /** Present when WebXR immersive-vr is supported. */
  onEnterVR?(): void;
  onResume(): void;
  onQuit(): void;
  onRestartFlight(): void;
  onEndFlight(): void;
  onReturnToHangar(): void;
}

type Page = 'home' | 'play' | 'settings' | 'controls';

const FLIGHT_CONTROLS: Array<[string, string]> = [
  ['Throttle up / down (smooth)', 'Shift / Ctrl'],
  ['Full throttle / cut engines', 'Z / X'],
  ['Tilt west / east', 'A / D'],
  ['Stage (drop the empty stage)', 'Space'],
  ['Prograde hold (Advanced computer)', 'T'],
  ['Map view', 'M'],
  ['Cycle camera', 'C'],
  ['Orbit the chase camera / zoom', 'Mouse / wheel'],
  ['Time warp slower / faster', '[ / ]'],
  ['End flight (when offered)', 'Enter'],
  ['Skip the rollout', 'Space'],
  ['Pause menu', 'Esc'],
];

const CONTROLS: Array<[string, string]> = [
  ['Look / move', 'Mouse / W A S D'],
  ['Grab / release a part', 'E'],
  ['Press a button (centre dot)', 'Left click'],
  ['Twist a held part', 'Hold R + mouse, or wheel'],
  ['Wrist menu (symmetry, undo, checklist)', 'Tab'],
  ['Pause menu', 'Esc'],
  ['FPS + draw calls', 'F3'],
  ['VR: grab', 'Grip'],
  ['VR: press / interact', 'Trigger'],
  ['VR: walk / teleport', 'Left stick'],
  ['VR: snap turn', 'Right stick'],
  ['VR: build menu / debug panel', 'X / hold X 1 s (left)'],
  ['VR: game menu (pause, settings, recenter)', 'B or Y'],
];

export class Menus {
  private root: HTMLDivElement;
  private col: HTMLDivElement;
  private mode: 'main' | 'pause' = 'main';
  private inFlight = false;
  private page: Page = 'home';

  constructor(parent: HTMLElement, private cb: MenuCallbacks) {
    this.root = el('div', 'overlay menu hidden');
    this.col = el('div', 'col');
    this.root.append(this.col, el('div', 'foot', 'NASA SPACE APPS CHALLENGE 2026  ·  SPACE MISSION DESIGN GAME'));
    parent.append(this.root);
    this.root.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) audio.click();
    });
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  showMain(): void {
    this.inFlight = false;
    this.mode = 'main';
    this.go('home');
    this.root.className = 'overlay menu';
  }

  showPause(context: 'hangar' | 'flight' = 'hangar'): void {
    this.inFlight = context === 'flight';
    this.mode = 'pause';
    this.go('home');
    this.root.className = 'overlay menu pause';
  }

  /** Re-render the current page (e.g. VR support became known). */
  refresh(): void {
    if (this.visible) this.go(this.page);
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  /** Esc: go back one page. Returns false if already on the first page. */
  back(): boolean {
    if (this.page === 'home') return false;
    this.go('home');
    return true;
  }

  private button(text: string, onClick: () => void, desc = '', disabled = false): HTMLButtonElement {
    const b = el('button', 'btn', text + (desc ? `<span class="desc">${desc}</span>` : ''));
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  private go(page: Page): void {
    this.page = page;
    const c = this.col;
    c.innerHTML = '';
    if (page === 'home') {
      c.append(
        el('div', 'title', this.mode === 'main' ? 'ROCKET<b>LAB</b>' : 'PAUSED'),
        el('div', 'subtitle', this.mode === 'main' ? 'BUILD IT. FLY IT. LIVE IN ORBIT.' : this.inFlight ? 'FLIGHT IN PROGRESS' : 'GAME PAUSED'),
      );
      if (this.mode === 'main') {
        c.append(el('div', 'tagline', 'Design a space mission: build a rocket by hand, manage your budget, fly it from the cockpit and live in orbit. Works in VR and on desktop.'));
      }
      c.append(el('div', 'rule'));
      if (this.mode === 'main') {
        c.append(this.button('Play', () => this.go('play'), 'Build a rocket in the Mission Lab and fly it.'));
      } else {
        c.append(this.button('Resume', () => this.cb.onResume()));
        if (this.inFlight) {
          c.append(
            this.button('Restart flight', () => this.cb.onRestartFlight(), 'Same rocket, back on the pad.'),
            this.button('End flight', () => this.cb.onEndFlight(), 'Stop here and see the debrief.'),
            this.button('Return to hangar', () => this.cb.onReturnToHangar(), 'The rocket comes back as you built it.'),
          );
        }
      }
      c.append(this.button('Settings', () => this.go('settings')));
      if (this.cb.onEnterVR) c.append(this.button('Enter VR', () => this.cb.onEnterVR!(), 'Put on your headset (Meta Quest 2 / 3).'));
      if (this.mode !== 'main') c.append(this.button('Controls', () => this.go('controls')));
      if (this.mode === 'pause' && !this.inFlight) c.append(this.button('Save & Quit to Menu', () => this.cb.onQuit()));
    } else if (page === 'play') {
      c.append(el('div', 'section-title', 'PLAY'));
      c.append(
        this.button('Continue', () => this.cb.onContinue(), 'Back to your rocket design.', !hasSave()),
        this.button('New mission - Easy', () => this.cb.onNew('normal'), 'Big budget, parts click together, fuel connects by itself, simple icons.'),
        this.button('New mission - Hard', () => this.cb.onNew('hard'), 'Tight budget, lock every part by hand, plug the fuel hoses, real numbers.'),
        this.button('Back', () => this.go('home')),
      );
    } else if (page === 'settings') {
      c.append(el('div', 'section-title', 'SETTINGS'));
      // graphics quality
      const gq = el('div', 'field', '<label><span>Graphics quality</span></label>');
      const seg = el('div', 'seg');
      (['low', 'medium', 'high'] as Quality[]).forEach((q) => {
        const b = this.button(q, () => {
          updateSettings({ quality: q });
          this.go('settings');
        });
        if (settings.quality === q) b.classList.add('active');
        seg.append(b);
      });
      gq.append(seg);
      c.append(gq);
      c.append(
        this.slider('Mouse sensitivity', 0.2, 3, 0.05, settings.sensitivity, (v) => updateSettings({ sensitivity: v }), (v) => `${v.toFixed(2)}x`),
      );
      const sm = el('div', 'field', '<label><span>Mouse smoothing</span></label>');
      const smSeg = el('div', 'seg');
      for (const on of [true, false]) {
        const b = this.button(on ? 'On' : 'Off', () => {
          updateSettings({ mouseSmoothing: on });
          this.go('settings');
        });
        if (settings.mouseSmoothing === on) b.classList.add('active');
        smSeg.append(b);
      }
      sm.append(smSeg);
      c.append(sm);
      c.append(this.slider('Head bob intensity', 0, 1, 0.01, settings.headBob, (v) => updateSettings({ headBob: v }), (v) => `${Math.round(v * 100)}%`));
      c.append(this.slider('Volume', 0, 1, 0.01, settings.volume, (v) => updateSettings({ volume: v }), (v) => `${Math.round(v * 100)}%`));
      c.append(this.slider('Effects', 0, 1, 0.01, settings.sfxVolume, (v) => updateSettings({ sfxVolume: v }), (v) => `${Math.round(v * 100)}%`));
      c.append(this.slider('Voice', 0, 1, 0.01, settings.voiceVolume, (v) => updateSettings({ voiceVolume: v }), (v) => `${Math.round(v * 100)}%`));
      c.append(this.slider('Ambient', 0, 1, 0.01, settings.ambientVolume, (v) => updateSettings({ ambientVolume: v }), (v) => `${Math.round(v * 100)}%`));
      c.append(this.slider('Music', 0, 1, 0.01, settings.musicVolume, (v) => updateSettings({ musicVolume: v }), (v) => `${Math.round(v * 100)}%`));
      const lc = el('div', 'field', '<label><span>Learning cards in flight</span></label>');
      const lcSeg = el('div', 'seg');
      for (const on of [true, false]) {
        const b = this.button(on ? 'On' : 'Off', () => {
          updateSettings({ learningCards: on });
          this.go('settings');
        });
        if (settings.learningCards === on) b.classList.add('active');
        lcSeg.append(b);
      }
      lc.append(lcSeg);
      c.append(lc);
      c.append(el('div', 'section-title', 'VR'));
      c.append(this.slider('VR resolution scale', 0.8, 1, 0.05, settings.xrScale, (v) => updateSettings({ xrScale: v }), (v) => `${Math.round(v * 100)}%`));
      c.append(this.choice('VR movement', [['Smooth walk', 'smooth'], ['Teleport', 'teleport']], settings.locomotion, (v) => updateSettings({ locomotion: v as 'smooth' | 'teleport' })));
      c.append(this.choice('Comfort vignette', [['On', 'on'], ['Off', 'off']], settings.vignette ? 'on' : 'off', (v) => updateSettings({ vignette: v === 'on' })));
      c.append(this.choice('VR posture', [['Standing', 'stand'], ['Seated (+0.4 m)', 'sit']], settings.seated ? 'sit' : 'stand', (v) => updateSettings({ seated: v === 'sit' })));
      c.append(this.choice('Snap turn', [['15°', '15'], ['30°', '30'], ['45°', '45']], String(settings.snapTurn), (v) => updateSettings({ snapTurn: Number(v) })));
      c.append(this.button('Controls', () => this.go('controls')), this.button('Back', () => this.go('home')));
    } else {
      c.append(el('div', 'section-title', 'CONTROLS'));
      const list = el('div', 'controls');
      const rows = this.inFlight ? FLIGHT_CONTROLS : CONTROLS;
      for (const [what, key] of rows) list.append(el('div', '', `<span>${what}</span><kbd>${key}</kbd>`));
      if (!this.inFlight) {
        list.append(el('div', 'sub', 'IN FLIGHT'));
        for (const [what, key] of FLIGHT_CONTROLS) list.append(el('div', '', `<span>${what}</span><kbd>${key}</kbd>`));
      }
      c.append(list, this.button('Back', () => this.go('home')));
    }
  }

  private choice(name: string, opts: Array<[string, string]>, cur: string, set: (v: string) => void): HTMLDivElement {
    const f = el('div', 'field', `<label><span>${name}</span></label>`);
    const seg = el('div', 'seg');
    for (const [text, v] of opts) {
      const b = this.button(text, () => {
        set(v);
        this.go('settings');
      });
      if (cur === v) b.classList.add('active');
      seg.append(b);
    }
    f.append(seg);
    return f;
  }

  private slider(
    name: string, min: number, max: number, step: number, value: number,
    onChange: (v: number) => void, fmt: (v: number) => string,
  ): HTMLDivElement {
    const f = el('div', 'field', `<label><span>${name}</span><span class="v">${fmt(value)}</span></label>`);
    const input = el('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      f.querySelector('.v')!.textContent = fmt(v);
      onChange(v);
    });
    f.append(input);
    return f;
  }
}
