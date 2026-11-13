/**
 * Handheld radio and subtitles: a priority queue of short lines with
 * generated static and squelch (no voice files). Dr. Ruiz is the only voice;
 * the facility PA and the player's own thoughts use the same subtitle line.
 *
 * Queue rules (docs/STORY.md):
 *  - a line always finishes before the next one starts;
 *  - the highest priority waiting call goes first (2 = event, 1 = normal, 0 = chatter);
 *  - Dr. Ruiz speaks at most once every QUIET seconds, except for events;
 *  - a call whose moment has passed (older than its ttl, or no longer valid
 *    where the player is now) is dropped, never played late;
 *  - the lines of one call stay together.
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

export interface SayOptions {
  /** Said once: a second call with the same key is ignored. */
  key?: string;
  pri?: number;
  /** Seconds the call may wait in the queue. */
  ttl?: number;
  /** Still relevant? Checked when its turn comes. */
  valid?: () => boolean;
}

interface Call {
  lines: RadioLine[];
  pri: number;
  expires: number;
  valid?: () => boolean;
  seq: number;
}

const NAMES: Record<Speaker, string> = {
  ruiz: 'DR. RUIZ  ·  RADIO',
  pa: 'FACILITY PA',
  self: '',
  note: '',
};

/** Minimum silence between two non-event Ruiz calls (s). */
const QUIET = 22;

export class Radio {
  private root: HTMLDivElement;
  private who: HTMLDivElement;
  private text: HTMLDivElement;
  private queue: Call[] = [];
  /** Remaining lines of the call being spoken. */
  private rest: RadioLine[] = [];
  private current: RadioLine | null = null;
  private timer = 0;
  private gap = 0;
  private clock = 0;
  private seq = 0;
  private lastRuiz = -1e9;
  /** Lines said once (by key) are not repeated. */
  private said = new Set<string>();
  /** Without the handheld radio, Dr. Ruiz cannot be heard (lines are dropped). */
  hasRadio = () => true;
  /** Dev: what was dropped and why. */
  readonly dropped: string[] = [];

  constructor(parent: HTMLElement) {
    this.root = el('div', 'subtitles');
    this.who = el('div', 'who');
    this.text = el('div', 'line');
    this.root.append(this.who, this.text);
    parent.append(this.root);
  }

  get busy(): boolean {
    return !!this.current || this.rest.length > 0 || this.queue.length > 0;
  }

  /** Queue a call. `open` = audible without the handheld radio (the car's radio). */
  say(lines: RadioLine | RadioLine[], opts: SayOptions | string = {}, open = false): void {
    const o: SayOptions = typeof opts === 'string' ? { key: opts } : opts;
    if (o.key) {
      if (this.said.has(o.key)) return;
      this.said.add(o.key);
    }
    const arr = (Array.isArray(lines) ? lines : [lines]).filter((l) => l.who !== 'ruiz' || open || this.hasRadio());
    if (!arr.length) return;
    const self = arr.every((l) => l.who === 'self');
    this.queue.push({
      lines: arr,
      pri: o.pri ?? (self ? 1.5 : 1),
      expires: this.clock + (o.ttl ?? (self ? 12 : 30)),
      valid: o.valid,
      seq: this.seq++,
    });
  }

  /** Urgent line: replaces whatever is being said. */
  interrupt(lines: RadioLine | RadioLine[]): void {
    this.queue = [];
    this.rest = [];
    this.current = null;
    this.timer = 0;
    this.gap = 0;
    this.say(lines, { pri: 2 });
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
    this.rest = [];
    this.current = null;
    this.root.classList.remove('show');
    storyAudio.setRadio(0);
  }

  /** The next call that may start now (and drops the ones whose moment has passed). */
  private pick(): Call | null {
    this.queue = this.queue.filter((c) => {
      const stale = this.clock > c.expires;
      const invalid = !!c.valid && !c.valid();
      if (stale || invalid) this.dropped.push(`${stale ? 'late' : 'moved on'}: ${c.lines[0].text}`);
      return !stale && !invalid;
    });
    if (this.dropped.length > 40) this.dropped.splice(0, this.dropped.length - 40);
    let best: Call | null = null;
    for (const c of this.queue) {
      const ruiz = c.lines.some((l) => l.who === 'ruiz');
      // non-event Ruiz calls wait for the quiet time
      if (ruiz && c.pri < 2 && this.clock - this.lastRuiz < QUIET) continue;
      if (!best || c.pri > best.pri || (c.pri === best.pri && c.seq < best.seq)) best = c;
    }
    if (best) this.queue.splice(this.queue.indexOf(best), 1);
    return best;
  }

  update(dt: number): void {
    this.clock += dt;
    if (this.current) {
      this.timer -= dt;
      storyAudio.setRadio(this.current.who === 'ruiz' ? 1 : 0);
      if (this.timer <= 0) {
        if (this.current.who === 'ruiz') {
          this.lastRuiz = this.clock;
          if (this.rest[0]?.who !== 'ruiz') storyAudio.squelchOff();
        }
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
    let next = this.rest.shift();
    if (!next) {
      const call = this.pick();
      if (!call) return;
      this.rest = call.lines.slice(1);
      next = call.lines[0];
    }
    this.current = next;
    this.timer = next.dur ?? Math.max(2.2, next.text.length * CONFIG.story.subtitleCharTime + 0.6);
    if (next.who === 'ruiz') storyAudio.squelch();
    this.who.textContent = NAMES[next.who];
    this.who.classList.toggle('hidden', !NAMES[next.who]);
    this.text.textContent = next.text;
    this.root.className = `subtitles show ${next.who}`;
  }
}
