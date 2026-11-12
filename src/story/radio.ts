/**
 * Handheld radio: a queue of subtitle lines with generated static and squelch
 * (no voice files). Dr. Ruiz is the only voice; the facility PA and the
 * player's own thoughts use the same subtitle line with another speaker tag.
 */
import { CONFIG } from '../config';
import { storyAudio } from '../core/storyAudio';
import { el } from '../ui/format';

export type Speaker = 'ruiz' | 'pa' | 'self' | 'note';

export interface RadioLine {
  who: Speaker;
  text: string;
  /** Seconds on screen (default: from the text length). */
  dur?: number;
}

const NAMES: Record<Speaker, string> = {
  ruiz: 'DR. RUIZ  ·  RADIO',
  pa: 'FACILITY PA',
  self: '',
  note: '',
};

export class Radio {
  private root: HTMLDivElement;
  private who: HTMLDivElement;
  private text: HTMLDivElement;
  private queue: RadioLine[] = [];
  private current: RadioLine | null = null;
  private timer = 0;
  private gap = 0;
  /** Lines said once (by key) are not repeated. */
  private said = new Set<string>();
  /** Without the handheld radio, Dr. Ruiz cannot be heard (lines are dropped). */
  hasRadio = () => true;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'subtitles');
    this.who = el('div', 'who');
    this.text = el('div', 'line');
    this.root.append(this.who, this.text);
    parent.append(this.root);
  }

  get busy(): boolean {
    return !!this.current || this.queue.length > 0;
  }

  /** Queue lines. Ruiz lines are dropped when the player has no radio. */
  say(lines: RadioLine | RadioLine[], key?: string): void {
    if (key) {
      if (this.said.has(key)) return;
      this.said.add(key);
    }
    const arr = Array.isArray(lines) ? lines : [lines];
    for (const l of arr) if (l.who !== 'ruiz' || this.hasRadio()) this.queue.push(l);
  }

  /** Urgent line: replaces whatever is being said. */
  interrupt(lines: RadioLine | RadioLine[]): void {
    this.queue = [];
    this.current = null;
    this.timer = 0;
    this.gap = 0;
    this.say(lines);
  }

  /** Remembered keys (saved with the story so calls are not repeated after loading). */
  get saidKeys(): string[] {
    return [...this.said];
  }

  restoreKeys(keys: string[]): void {
    this.said = new Set(keys);
  }

  clear(): void {
    this.queue = [];
    this.current = null;
    this.root.classList.remove('show');
    storyAudio.setRadio(0);
  }

  update(dt: number): void {
    if (this.current) {
      this.timer -= dt;
      storyAudio.setRadio(this.current.who === 'ruiz' ? 1 : 0);
      if (this.timer <= 0) {
        if (this.current.who === 'ruiz' && !(this.queue[0]?.who === 'ruiz')) storyAudio.squelchOff();
        this.current = null;
        this.root.classList.remove('show');
        storyAudio.setRadio(0);
        this.gap = 0.35;
      }
      return;
    }
    if (this.gap > 0) {
      this.gap -= dt;
      return;
    }
    const next = this.queue.shift();
    if (!next) return;
    this.current = next;
    this.timer = next.dur ?? Math.max(2.4, next.text.length * CONFIG.story.subtitleCharTime);
    if (next.who === 'ruiz') storyAudio.squelch();
    this.who.textContent = NAMES[next.who];
    this.who.classList.toggle('hidden', !NAMES[next.who]);
    this.text.textContent = next.text;
    this.root.className = `subtitles show ${next.who}`;
  }
}
