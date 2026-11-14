/** Main menu and pause menu (blueprint-style DOM overlay). */
import { CONFIG, type Quality, type StoryDifficulty } from '../config';
import { audio } from '../core/audio';
import { hasSave, type SaveSlot } from '../core/save';
import { settings, updateSettings } from '../core/settings';
import { el } from './format';

export interface MenuCallbacks {
  onNewStory(d: StoryDifficulty): void;
  onNewSandbox(): void;
  onContinue(slot: SaveSlot): void;
  onResume(): void;
  onQuit(): void;
  onRestartFlight(): void;
  onEndFlight(): void;
  onReturnToHangar(): void;
}

type Page = 'home' | 'story' | 'sandbox' | 'settings' | 'controls';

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
  ['Look', 'Mouse'],
  ['Move', 'W A S D'],
  ['Sprint (stamina)', 'Shift'],
  ['Flashlight on / off (Story)', 'F'],
  ['Read found note again / close note', 'E / Esc'],
  ['Use terminal / launch console / pick up / drop', 'E'],
  ['Attach held part', 'Left click'],
  ['Detach part from rocket', 'R'],
  ['Cycle symmetry (1x - 4x)', 'Q'],
  ['Rotate side-mounted part (15\u00b0)', 'Mouse wheel'],
  ['Fine rotation (3\u00b0)', 'Shift + wheel'],
  ['Lift: start / stop / reverse', 'Click UP or DOWN on the lift console'],
  ['Close shop', 'Tab / Esc'],
  ['Pause menu', 'Esc'],
  ['FPS + part check (debug)', 'F3'],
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
    this.root.className = 'overlay menu story-title';
  }

  showPause(context: 'hangar' | 'flight' = 'hangar'): void {
    this.inFlight = context === 'flight';
    this.mode = 'pause';
    this.go('home');
    this.root.className = 'overlay menu pause';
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
        el('div', 'title', this.mode === 'main' ? 'LAST<b>LIGHT</b>' : 'PAUSED'),
        el('div', 'subtitle', this.mode === 'main' ? 'THE SECOND WAVE IS COMING' : this.inFlight ? 'FLIGHT IN PROGRESS' : 'GAME PAUSED'),
      );
      if (this.mode === 'main') {
        c.append(el('div', 'tagline', 'A solar storm has killed the grid. Build a rocket from what you can scavenge and fly to the Moon before the second wave hits.'));
      }
      c.append(el('div', 'rule'));
      if (this.mode === 'main') {
        c.append(
          this.button('Story', () => this.go('story'), 'Wake up in the dark. Restore power, scavenge parts, build and fly.'),
          this.button('Mission Lab (Sandbox)', () => this.go('sandbox'), 'Design room: build a 1:20 model on the hologram table, the full-size rocket mirrors it. Unlimited parts, no story, no timer.'),
        );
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
      // main menu = Story / Mission Lab / Settings; the key list lives under Settings there
      if (this.mode !== 'main') c.append(this.button('Controls', () => this.go('controls')));
      if (this.mode === 'pause' && !this.inFlight) c.append(this.button('Save & Quit to Menu', () => this.cb.onQuit()));
    } else if (page === 'story') {
      const m = (d: StoryDifficulty) => Math.round(CONFIG.story.stormTimer[d] / 60);
      c.append(el('div', 'section-title', 'STORY'));
      c.append(
        this.button('Continue', () => this.cb.onContinue('story'), 'Resume your last story save.', !hasSave('story')),
        this.button('New story - Normal', () => this.cb.onNewStory('normal'),
          `${m('normal')} minutes until the second wave. Some damaged parts, occasional power surges.`),
        this.button('New story - Hard', () => this.cb.onNewStory('hard'),
          `${m('hard')} minutes. Less diesel, more damaged parts, more surges and in-flight malfunctions.`),
        this.button('Back', () => this.go('home')),
      );
    } else if (page === 'sandbox') {
      c.append(el('div', 'section-title', 'MISSION LAB'));
      c.append(
        this.button('Continue', () => this.cb.onContinue('sandbox'), 'Back to your Mission Lab design.', !hasSave('sandbox')),
        this.button('New design', () => this.cb.onNewSandbox(), 'Empty build table, unlimited parts, the launch console goes straight to the pad.'),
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
