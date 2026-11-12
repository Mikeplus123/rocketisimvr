/**
 * Story overlays: storm timer, note reader, fade to black, ending screen,
 * item strip (flashlight battery / radio / keycard) and the stamina line.
 */
import { NOTES } from '../story/notes';
import { el } from './format';

export function fmtClock(s: number): string {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

export interface EndingButton {
  text: string;
  desc?: string;
  onClick(): void;
}

export class StoryUI {
  readonly root: HTMLDivElement;
  private timer: HTMLDivElement;
  private timerValue: HTMLElement;
  private note: HTMLDivElement;
  private fade: HTMLDivElement;
  private ending: HTMLDivElement;
  private items: HTMLDivElement;
  private stamina: HTMLDivElement;
  private staminaFill: HTMLDivElement;
  private objective: HTMLDivElement;
  private lastTimer = '';
  private lastItems = '';
  noteOpen = false;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'story-ui');
    this.timer = el('div', 'storm-timer hidden', '<span>STORM WAVE</span><b></b>');
    this.timerValue = this.timer.querySelector('b')!;
    this.note = el('div', 'note-reader hidden');
    this.fade = el('div', 'fade-black');
    this.ending = el('div', 'overlay ending hidden');
    this.items = el('div', 'story-items hidden');
    this.stamina = el('div', 'stamina', '<div class="fill"></div>');
    this.staminaFill = this.stamina.querySelector('.fill') as HTMLDivElement;
    this.objective = el('div', 'objective hidden');
    this.root.append(this.timer, this.items, this.objective, this.stamina, this.note, this.fade, this.ending);
    parent.append(this.root);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('off', !v);
  }

  setTimer(seconds: number | null, urgent = false): void {
    this.timer.classList.toggle('hidden', seconds === null);
    if (seconds === null) return;
    const t = fmtClock(seconds);
    if (t !== this.lastTimer) {
      this.lastTimer = t;
      this.timerValue.textContent = t;
    }
    this.timer.classList.toggle('urgent', urgent);
  }

  /** Small strip: what the player carries. */
  setItems(html: string | null): void {
    this.items.classList.toggle('hidden', html === null);
    if (html !== null && html !== this.lastItems) {
      this.lastItems = html;
      this.items.innerHTML = html;
    }
  }

  setObjective(text: string | null): void {
    this.objective.classList.toggle('hidden', !text);
    if (text && this.objective.textContent !== text) {
      this.objective.textContent = text;
      this.objective.classList.remove('pulse');
      void this.objective.offsetWidth;
      this.objective.classList.add('pulse');
    }
  }

  /**
   * Stamina line: `k` 0..1 = how much is left, `alpha` 0..1 = visibility.
   * Shrinks from both sides toward the centre; soft orange below 25 %.
   */
  setStamina(k: number, alpha: number, low: boolean): void {
    this.stamina.style.opacity = alpha.toFixed(3);
    this.staminaFill.style.transform = `scaleX(${Math.max(0, Math.min(1, k)).toFixed(4)})`;
    this.stamina.classList.toggle('low', low);
  }

  showNote(id: string): void {
    const n = NOTES[id];
    if (!n) return;
    this.note.innerHTML = `<div class="paper"><div class="src">${n.source}</div><h2>${n.title}</h2><p>${n.text}</p><div class="close">[E] / [Esc]  close</div></div>`;
    this.note.classList.remove('hidden');
    this.noteOpen = true;
  }

  hideNote(): void {
    this.note.classList.add('hidden');
    this.noteOpen = false;
  }

  /** Fade to black (1) or back (0) over `seconds`. */
  setFade(k: number, seconds = 0.8): void {
    this.fade.style.transition = `opacity ${seconds}s ease`;
    this.fade.style.opacity = String(k);
  }

  showEnding(title: string, body: string, buttons: EndingButton[], tone: 'bad' | 'good' = 'bad'): void {
    this.ending.className = `overlay ending ${tone}`;
    this.ending.innerHTML = '';
    const col = el('div', 'col');
    col.append(el('div', 'title', title), el('div', 'body', body), el('div', 'rule'));
    for (const b of buttons) {
      const btn = el('button', 'btn', b.text + (b.desc ? `<span class="desc">${b.desc}</span>` : ''));
      btn.addEventListener('click', () => b.onClick());
      col.append(btn);
    }
    this.ending.append(col);
  }

  hideEnding(): void {
    this.ending.className = 'overlay ending hidden';
  }

  get endingVisible(): boolean {
    return !this.ending.classList.contains('hidden');
  }
}
