/**
 * Story brain: storm timer, radio calls, notes, flags and endings. Systems of
 * the individual phases (field, power, scavenging, crane, cockpit) report to
 * it; it never touches the 3D world directly.
 */
import { CONFIG } from '../config';
import { storyAudio } from '../core/storyAudio';
import type { StoryState } from '../core/state';
import { store } from '../core/store';
import { StoryUI } from '../ui/storyUI';
import { Radio, type RadioLine } from './radio';
import { META, SCRIPT } from './script';

export interface StoryHost {
  /** The storm timer ran out before launch. */
  onStormHit(): void;
}

export class StoryDirector {
  readonly radio: Radio;
  readonly ui: StoryUI;
  private ambientTimer = 8;

  constructor(parent: HTMLElement, private host: StoryHost) {
    this.ui = new StoryUI(parent);
    this.radio = new Radio(this.ui.root);
    this.radio.hasRadio = () => !!this.s?.flags.radio;
  }

  get s(): StoryState | null {
    return store.state.story ?? null;
  }

  get active(): boolean {
    return !!this.s;
  }

  flag(name: string): boolean {
    return !!this.s?.flags[name];
  }

  setFlag(name: string, v = true): void {
    if (this.s) this.s.flags[name] = v;
  }

  /**
   * Plays a scripted call once per story run. The call's META decides its
   * priority, how long it may wait and where it is still relevant.
   */
  call(key: string, force = false): void {
    const s = this.s;
    const lines = SCRIPT[key];
    if (!s || !lines) return;
    if (!force && s.flags[`said:${key}`]) return;
    const m = META[key] ?? {};
    // Ruiz lines need the radio; don't mark them as said if they can't be heard yet
    if (lines.some((l) => l.who === 'ruiz') && !s.flags.radio && !m.open) {
      const own = lines.filter((l) => l.who !== 'ruiz');
      if (own.length) this.radio.say(own);
      return;
    }
    s.flags[`said:${key}`] = true;
    const loc = m.loc;
    this.radio.say(lines, {
      pri: m.pri ?? 1,
      ttl: m.ttl ?? 30,
      valid: loc ? () => this.s?.location === loc : undefined,
    }, !!m.open);
  }

  say(lines: RadioLine | RadioLine[]): void {
    this.radio.say(lines);
  }

  /** New story or continued story. */
  begin(): void {
    this.radio.clear();
    this.ui.hideEnding();
    this.ui.hideNote();
    this.ui.setFade(0, 0);
  }

  findNote(id: string): void {
    const s = this.s;
    if (!s) return;
    if (!s.notes.includes(id)) s.notes.push(id);
    this.ui.showNote(id);
  }

  /** Remaining time is below the last warning threshold -> urgent styling. */
  get urgent(): boolean {
    return (this.s?.timeLeft ?? 1e9) < 120;
  }

  /**
   * @param running the storm clock runs (playing, not in a menu)
   * @param indoors facility ambience (groans) vs. the field (wind)
   */
  update(dt: number, running: boolean, paused = false): void {
    this.radio.update(paused ? 0 : dt);
    const s = this.s;
    if (!s) {
      this.ui.setTimer(null);
      return;
    }
    if (running && s.location !== 'flight') {
      const before = s.timeLeft;
      s.timeLeft = Math.max(0, s.timeLeft - dt);
      for (const w of CONFIG.story.warnings) {
        if (before > w && s.timeLeft <= w) {
          storyAudio.alarm(w <= 120 ? 4 : 2);
          this.call(`warn-${w}`);
        }
      }
      if (before > 0 && s.timeLeft <= 0) this.host.onStormHit();
      // distant groans of the building / the land
      this.ambientTimer -= dt;
      if (this.ambientTimer <= 0) {
        this.ambientTimer = 9 + Math.random() * 16;
        storyAudio.groan(s.location === 'field' ? 0.35 : 0.8);
      }
    }
    this.ui.setTimer(s.flags.radio && s.location !== 'flight' ? s.timeLeft : null, this.urgent);
  }
}
