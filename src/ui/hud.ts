/** Heads-up display: centre dot + label, credits, mini stats, hints, toasts. */
import { CONFIG } from '../config';
import { bus } from '../core/events';
import { credits, formatCredits } from '../economy/economy';
export interface Prompt { text: string; tone: 'none' | 'hover' | 'ok' | 'bad' }
import type { RocketStats } from '../sim/stats';
import { el, fmtDv } from './format';

export class Hud {
  readonly root: HTMLDivElement;
  private cross: HTMLDivElement;
  private label: HTMLDivElement;
  private creditValue: HTMLDivElement;
  private creditBox: HTMLDivElement;
  private rangeFill: HTMLDivElement;
  private rangeText: HTMLElement;
  private twrFill: HTMLDivElement;
  private twrText: HTMLElement;
  private balText: HTMLElement;
  private sym: HTMLDivElement;
  private hint: HTMLDivElement;
  private toast: HTMLDivElement;
  private fps: HTMLDivElement;
  private resume: HTMLDivElement;
  private stamina: HTMLDivElement;
  private staminaFill: HTMLDivElement;
  private toastTimer = 0;
  private mini!: HTMLDivElement;
  private lastStamina = '';
  private lastPrompt = '';
  private hintTimer: number | undefined;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud off');
    this.cross = el('div', 'crosshair', '<div class="dot"></div>');
    this.label = el('div', 'label');
    this.cross.append(this.label);

    this.creditBox = el('div', 'credits panel', '<div class="value"></div><div class="caption">CREDITS</div>');
    this.creditValue = this.creditBox.querySelector('.value')!;

    const mini = el('div', 'mini panel');
    const max = CONFIG.physics.rangeBarMax;
    const ticks = CONFIG.physics.targets
      .map((t) => `<div class="tick" style="left:${(t.dv / max) * 100}%"><span>${t.label}</span></div>`)
      .join('');
    mini.innerHTML = `
      <div class="row range"><div class="head"><span>RANGE</span><b data-k="range">-</b></div>
        <div class="bar"><div class="fill" data-k="rangeFill"></div>${ticks}</div></div>
      <div class="row"><div class="head"><span>LIFT-OFF</span><b data-k="twr">-</b></div>
        <div class="bar"><div class="fill" data-k="twrFill"></div><div class="tick" style="left:40%"></div></div></div>
      <div class="row"><div class="head"><span>BALANCE</span><b data-k="bal">-</b></div></div>`;
    const q = (k: string) => mini.querySelector(`[data-k="${k}"]`) as HTMLElement;
    this.rangeFill = q('rangeFill') as HTMLDivElement;
    this.rangeText = q('range');
    this.twrFill = q('twrFill') as HTMLDivElement;
    this.twrText = q('twr');
    this.balText = q('bal');

    this.sym = el('div', 'sym panel hidden');
    this.hint = el('div', 'hint panel',
      '<kbd>WASD</kbd> move &nbsp; <kbd>E</kbd> use / pick up / drop &nbsp; <kbd>Click</kbd> attach / press button &nbsp; <kbd>R</kbd> detach &nbsp; <kbd>Wheel</kbd> rotate &nbsp; <kbd>Q</kbd> symmetry &nbsp; <kbd>Esc</kbd> menu');
    this.toast = el('div', 'toast panel');
    this.fps = el('div', 'fps panel hidden');
    this.resume = el('div', 'resume hidden', 'CLICK TO RESUME');

    this.stamina = el('div', 'stamina', '<div class="fill"></div>');
    this.staminaFill = this.stamina.querySelector('.fill') as HTMLDivElement;
    this.root.append(this.cross, this.creditBox, mini, this.sym, this.hint, this.toast, this.fps, this.resume, this.stamina);
    this.mini = mini;
    parent.append(this.root);

    bus.on('credits-changed', () => this.updateCredits(true));
    bus.on('state-loaded', () => this.updateCredits(false));
    bus.on('toast', (t) => this.showToast(t.text, t.kind ?? 'info'));
  }

  /** In flight: no money box, no lab key hints. */
  setFlight(on: boolean): void {
    this.creditBox.style.display = on ? 'none' : '';
    this.hint.style.display = on ? 'none' : '';
  }

  /** Story mode hides money and shows a shorter hint. */
  setStory(story: boolean): void {
    this.creditBox.classList.toggle('hidden', story);
    this.hint.innerHTML = story
      ? '<kbd>WASD</kbd> move &nbsp; <kbd>Shift</kbd> sprint &nbsp; <kbd>E</kbd> use / pick up &nbsp; <kbd>1-4</kbd> / <kbd>Wheel</kbd> item &nbsp; <kbd>Q</kbd> drop &nbsp; <kbd>F</kbd> flashlight &nbsp; <kbd>Esc</kbd> menu'
      : '<kbd>WASD</kbd> move &nbsp; <kbd>E</kbd> grab / let go &nbsp; <kbd>Click</kbd> press button &nbsp; <kbd>R</kbd>+mouse / <kbd>Wheel</kbd> twist &nbsp; <kbd>Tab</kbd> build menu &nbsp; <kbd>Esc</kbd> menu';
  }

  /**
   * Stamina line: `k` 0..1 = how much is left, `alpha` 0..1 = visibility.
   * Shrinks from both sides toward the centre; soft orange when low.
   */
  setStamina(k: number, alpha: number, low: boolean): void {
    const key = `${k.toFixed(3)}|${alpha.toFixed(2)}|${low}`;
    if (key === this.lastStamina) return;
    this.lastStamina = key;
    this.stamina.style.opacity = alpha.toFixed(2);
    this.staminaFill.style.transform = `scaleX(${Math.max(0, Math.min(1, k)).toFixed(3)})`;
    this.stamina.classList.toggle('low', low);
  }

  /** The mini stats panel (hidden in the dark story areas until the board is powered). */
  setMiniVisible(v: boolean): void {
    this.mini.classList.toggle('hidden', !v);
  }

  /** Persistent key help at the bottom (crane booth, cockpit); null = the normal hint. */
  setKeyHelp(html: string | null): void {
    if (html === this.keyHelp) return;
    this.keyHelp = html;
    if (html) {
      this.savedHint ??= this.hint.innerHTML;
      this.hint.innerHTML = html;
      this.hint.classList.remove('fade');
    } else if (this.savedHint !== null) {
      this.hint.innerHTML = this.savedHint;
      this.savedHint = null;
      this.hint.classList.add('fade');
    }
  }

  private keyHelp: string | null = null;
  private savedHint: string | null = null;

  setVisible(v: boolean): void {
    this.root.classList.toggle('off', !v);
  }

  /** Restart the fade timer for the controls hint. */
  showHint(): void {
    this.hint.classList.remove('fade');
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hint.classList.add('fade'), CONFIG.ui.hintFadeSeconds * 1000);
  }

  setResumeVisible(v: boolean): void {
    this.resume.classList.toggle('hidden', !v);
  }

  setPrompt(p: Prompt): void {
    const key = `${p.tone}|${p.text}`;
    if (key === this.lastPrompt) return;
    this.lastPrompt = key;
    this.cross.className = `crosshair ${p.tone === 'none' ? '' : p.tone}`;
    if (p.text) this.label.textContent = p.text;
    this.label.classList.toggle('show', !!p.text);
  }

  setSymmetry(n: number | null): void {
    this.sym.classList.toggle('hidden', n === null);
    if (n !== null) this.sym.textContent = `SYMMETRY ${n}x`;
  }

  updateCredits(bump: boolean): void {
    this.creditValue.textContent = formatCredits(credits());
    if (bump) {
      this.creditBox.classList.remove('bump');
      void this.creditBox.offsetWidth;
      this.creditBox.classList.add('bump');
    }
  }

  setStats(s: RocketStats): void {
    const P = CONFIG.physics;
    this.rangeFill.style.width = `${Math.min(100, (s.totalDeltaV / P.rangeBarMax) * 100)}%`;
    this.rangeText.textContent = s.partCount ? fmtDv(s.totalDeltaV) : '-';
    // TWR bar: 0 .. 2.5, tick at 1.0
    this.twrFill.style.width = `${Math.min(100, (s.twr / 2.5) * 100)}%`;
    const tone = s.twr < P.twrRed ? 'bad' : s.twr < P.twrYellow ? 'warn' : 'good';
    const colors = { bad: CONFIG.colors.badCss, warn: CONFIG.colors.warnCss, good: CONFIG.colors.goodCss };
    this.twrFill.style.background = colors[tone];
    this.twrText.textContent = s.hasEngine ? s.twr.toFixed(2) : '-';
    this.twrText.className = s.hasEngine ? tone : '';
    if (!s.partCount) {
      this.balText.textContent = '-';
      this.balText.className = '';
    } else if (s.stable) {
      this.balText.textContent = 'Stable';
      this.balText.className = 'good';
    } else if (s.gimbalAssist) {
      this.balText.textContent = 'Needs gimbal';
      this.balText.className = 'warn';
    } else {
      this.balText.textContent = 'Unstable';
      this.balText.className = 'bad';
    }
  }

  showToast(text: string, kind: 'info' | 'bad' | 'good'): void {
    this.toast.textContent = text;
    this.toast.className = `toast panel show ${kind === 'info' ? '' : kind}`;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), 2400);
  }

  setFps(text: string | null, alarm = false): void {
    this.fps.classList.toggle('hidden', text === null);
    this.fps.classList.toggle('bad', alarm);
    if (text !== null) this.fps.textContent = text;
  }
}
