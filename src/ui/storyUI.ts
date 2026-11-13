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
  private objective: HTMLDivElement;
  private ring: HTMLDivElement;
  private ringArc: SVGCircleElement;
  private lids: HTMLDivElement;
  private lidTop: HTMLDivElement;
  private lidBottom: HTMLDivElement;
  private lastBlink = '';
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
    this.objective = el('div', 'objective hidden');
    this.ring = el('div', 'progress-ring hidden', '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" class="bg"/><circle cx="22" cy="22" r="18" class="fg"/></svg>');
    this.ringArc = this.ring.querySelector('.fg') as SVGCircleElement;
    this.lids = el('div', 'lids', '<div class="lid top"></div><div class="lid bottom"></div>');
    this.lidTop = this.lids.querySelector('.top') as HTMLDivElement;
    this.lidBottom = this.lids.querySelector('.bottom') as HTMLDivElement;
    this.root.append(this.lids, this.timer, this.items, this.objective, this.ring, this.note, this.fade, this.ending);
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

  /** Hold-to-repair progress ring around the centre dot (null = hidden). */
  setProgress(k: number | null): void {
    this.ring.classList.toggle('hidden', k === null);
    if (k !== null) this.ringArc.style.strokeDashoffset = String(113.1 * (1 - Math.max(0, Math.min(1, k))));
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

  /** Eyelids: `open` 0 (shut) .. 1 (wide open), with a blur of the world behind them (px). */
  setBlink(open: number, blur: number): void {
    const key = `${open.toFixed(3)}|${blur.toFixed(1)}`;
    if (key === this.lastBlink) return;
    this.lastBlink = key;
    const h = `${(1 - Math.min(1, Math.max(0, open))) * 52}%`;
    this.lidTop.style.height = h;
    this.lidBottom.style.height = h;
    this.lids.style.backdropFilter = blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : 'none';
    this.lids.style.display = open >= 1 && blur <= 0.2 ? 'none' : 'block';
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
