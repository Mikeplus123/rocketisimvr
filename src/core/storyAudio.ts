/**
 * Story / horror sound design, all generated with Web Audio (no files):
 * radio squelch + speech static, wind, electrical buzz, distant metal groans,
 * breaker pops, alarms, sparks, footsteps per surface and breathing.
 * Built on the shared AudioSystem context (created on the first user gesture).
 */
import { audio } from './audio';

export type Surface = 'concrete' | 'metal' | 'grass' | 'gravel';

interface Loop {
  gain: GainNode;
  filter?: BiquadFilterNode;
  osc?: OscillatorNode;
}

class StoryAudio {
  private loops: Record<string, Loop> = {};
  private out: GainNode | null = null;

  private get ctx(): AudioContext | null {
    return audio.ctx;
  }

  /** Output bus of every story loop (fades with pause). */
  private bus(): GainNode | null {
    const ctx = this.ctx;
    if (!ctx || !audio.master) return null;
    if (!this.out) {
      this.out = ctx.createGain();
      this.out.connect(audio.master);
    }
    return this.out;
  }

  /** Mute all loops (pause menu, flight) or bring them back. */
  mute(m: boolean): void {
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.15);
  }

  private noiseLoop(name: string, type: BiquadFilterType, freq: number, q: number): Loop | null {
    if (this.loops[name]) return this.loops[name];
    const ctx = this.ctx;
    const out = this.bus();
    if (!ctx || !out || !audio.noise) return null;
    const src = ctx.createBufferSource();
    src.buffer = audio.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(out);
    src.start(0, Math.random() * 1.5);
    return (this.loops[name] = { gain: g, filter: f });
  }

  private set(loop: Loop | null, level: number, tc = 0.25): void {
    if (loop && this.ctx) loop.gain.gain.setTargetAtTime(Math.max(0, level), this.ctx.currentTime, tc);
  }

  /** Silence every loop (leaving story mode). */
  stopAll(): void {
    for (const l of Object.values(this.loops)) this.set(l, 0, 0.2);
  }

  // ------------------------------------------------------------ loops
  /** Outdoor wind 0..1, gusting by itself. */
  setWind(level: number): void {
    const l = this.noiseLoop('wind', 'bandpass', 380, 0.7);
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    const gust = 0.65 + 0.35 * Math.sin(t * 0.37) * Math.sin(t * 0.13 + 1.3);
    this.set(l, level * 0.22 * gust, 0.6);
    l.filter!.frequency.setTargetAtTime(260 + 320 * gust, t, 0.8);
  }

  /** 50 Hz electrical hum of powered equipment 0..1. */
  setBuzz(level: number): void {
    const ctx = this.ctx;
    const out = this.bus();
    if (!ctx || !out) return;
    let l = this.loops.buzz;
    if (!l) {
      const g = ctx.createGain();
      g.gain.value = 0;
      for (const [f, a] of [[50, 0.5], [100, 0.35], [150, 0.18], [250, 0.06]] as const) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = a;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 600;
        o.connect(lp).connect(og).connect(g);
        o.start();
      }
      g.connect(out);
      l = this.loops.buzz = { gain: g };
    }
    this.set(l, level * 0.035, 0.08);
  }

  /** Radio static bed under a transmission 0..1. */
  setRadio(level: number): void {
    const l = this.noiseLoop('radio', 'bandpass', 1900, 1.4);
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    // speech-like amplitude flutter
    const flutter = level > 0 ? 0.55 + 0.45 * Math.abs(Math.sin(t * 9.1) * Math.sin(t * 3.7 + 0.4)) : 0;
    this.set(l, level * 0.09 * flutter, 0.03);
  }

  /** Low heavy breathing when out of stamina, 0..1. */
  setBreathing(level: number): void {
    const l = this.noiseLoop('breath', 'bandpass', 900, 0.9);
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    // ~0.55 Hz breath cycle: in (quieter) / out (louder)
    const ph = (t * 0.55) % 1;
    const env = ph < 0.42 ? Math.sin((ph / 0.42) * Math.PI) * 0.55 : Math.sin(((ph - 0.42) / 0.58) * Math.PI);
    this.set(l, level * 0.11 * env, 0.05);
    l.filter!.frequency.setTargetAtTime(ph < 0.42 ? 1300 : 750, t, 0.1);
  }

  /** Generator engine drone 0..1. */
  setGenerator(level: number): void {
    const ctx = this.ctx;
    const out = this.bus();
    if (!ctx || !out) return;
    let l = this.loops.gen;
    if (!l) {
      const g = ctx.createGain();
      g.gain.value = 0;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 31;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 180;
      lp.Q.value = 2;
      const am = ctx.createOscillator();
      am.frequency.value = 7.5;
      const amg = ctx.createGain();
      amg.gain.value = 0.35;
      const level = ctx.createGain();
      level.gain.value = 0.6;
      am.connect(amg).connect(level.gain);
      o.connect(lp).connect(level).connect(g);
      o.start();
      am.start();
      g.connect(out);
      l = this.loops.gen = { gain: g, osc: o };
    }
    this.set(l, level * 0.2, 0.4);
  }

  /** Crane motor whine 0..1. */
  setMotor(level: number): void {
    const ctx = this.ctx;
    const out = this.bus();
    if (!ctx || !out) return;
    let l = this.loops.motor;
    if (!l) {
      const g = ctx.createGain();
      g.gain.value = 0;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 70;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 500;
      o.connect(lp).connect(g);
      o.start();
      g.connect(out);
      l = this.loops.motor = { gain: g, osc: o };
    }
    const lv = Math.min(1, Math.abs(level));
    this.set(l, lv * 0.06, 0.1);
    l.osc!.frequency.setTargetAtTime(60 + lv * 50, ctx.currentTime, 0.15);
  }

  /** Ringing ears 0..1 (two close high tones beating against each other). */
  setRinging(level: number): void {
    const ctx = this.ctx;
    const out = this.bus();
    if (!ctx || !out) return;
    let l = this.loops.ring;
    if (!l) {
      if (level <= 0) return;
      const g = ctx.createGain();
      g.gain.value = 0;
      for (const f of [4180, 4236, 6270]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = f > 6000 ? 0.25 : 0.5;
        o.connect(og).connect(g);
        o.start();
      }
      g.connect(out);
      l = this.loops.ring = { gain: g };
    }
    this.set(l, level * 0.03, 0.3);
  }

  /** Fire: a low roar 0..1 (the crackles are one-shots fired by the scene). */
  setFire(level: number): void {
    const l = this.noiseLoop('fire', 'lowpass', 420, 0.6);
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.set(l, level * 0.2 * (0.8 + 0.2 * Math.sin(t * 6.3) * Math.sin(t * 2.1)), 0.15);
  }

  // ------------------------------------------------------------ one-shots
  /** One heartbeat (lub-dub), felt more than heard. */
  heartbeat(level = 1): void {
    if (level <= 0.02) return;
    audio.tone('sine', 62, 38, 0.16, 0.5 * level);
    audio.tone('sine', 54, 34, 0.2, 0.36 * level, 0.24);
  }

  /** A heavy impact / distant explosion: thump with a long low tail. */
  boom(level = 1): void {
    audio.tone('sine', 90, 24, 1.4, 0.7 * level);
    audio.burst(160, 0.5, 1.6, 0.45 * level, 0, 'lowpass');
    audio.burst(900, 0.7, 0.25, 0.25 * level);
  }

  /** One click of a hand ratchet. */
  ratchet(): void {
    audio.burst(3200 + Math.random() * 500, 5, 0.025, 0.22);
    audio.tone('square', 210, 160, 0.03, 0.04);
  }

  /** A chain-link gate rattling on its rollers. */
  rattle(level = 1): void {
    for (let i = 0; i < 4; i++) audio.burst(1500 + Math.random() * 2500, 2.5, 0.03, 0.06 * level, Math.random() * 0.15);
    audio.tone('sawtooth', 70, 60, 0.18, 0.03 * level);
  }

  /** Radio keyed: squelch burst and a short beep. */
  squelch(): void {
    audio.burst(2600, 0.8, 0.16, 0.12);
    audio.tone('sine', 1250, 1250, 0.07, 0.05, 0.12);
  }

  /** Radio released: shorter squelch tail. */
  squelchOff(): void {
    audio.burst(3200, 1, 0.09, 0.08);
  }

  /** Facility klaxon: n two-tone cycles. */
  alarm(cycles = 3): void {
    for (let i = 0; i < cycles; i++) {
      audio.tone('square', 620, 620, 0.42, 0.045, i * 0.9);
      audio.tone('square', 470, 470, 0.42, 0.045, i * 0.9 + 0.45);
    }
  }

  /** Breakers tripping: loud thump + crack + the hum dying. */
  breakerPop(): void {
    audio.burst(3500, 0.6, 0.05, 0.5);
    audio.tone('sine', 140, 40, 0.35, 0.5);
    audio.burst(220, 0.7, 0.4, 0.2, 0.02, 'lowpass');
    audio.tone('sawtooth', 100, 30, 0.9, 0.04, 0.05);
  }

  /** A single breaker lever / toggle switch thrown. */
  lever(on: boolean): void {
    audio.burst(on ? 2400 : 1800, 2, 0.05, 0.25);
    audio.tone('sine', on ? 180 : 120, on ? 90 : 60, 0.14, 0.25);
  }

  /** Distant metal groan / creak of the building, randomised. */
  groan(level = 0.5): void {
    const ctx = this.ctx;
    const out = this.bus();
    if (!ctx || !out) return;
    const t = ctx.currentTime;
    const dur = 1.6 + Math.random() * 2.4;
    const f0 = 55 + Math.random() * 90;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * (0.75 + Math.random() * 0.5), t + dur);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 300 + Math.random() * 500;
    bp.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05 * level, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(bp).connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Electric sparks: a few crackles. */
  sparks(level = 1): void {
    const n = 3 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) audio.burst(3000 + Math.random() * 3000, 1.5, 0.02 + Math.random() * 0.04, 0.12 * level, Math.random() * 0.35);
    audio.tone('sawtooth', 120, 90, 0.25, 0.03 * level);
  }

  /** Pick-up of a story item (softer than the hangar pickup). */
  pickup(): void {
    audio.tone('sine', 330, 440, 0.1, 0.06);
    audio.burst(1500, 1.2, 0.06, 0.04);
  }

  /** Flashlight click. */
  flashClick(): void {
    audio.burst(4200, 3, 0.02, 0.18);
    audio.tone('triangle', 2200, 1800, 0.03, 0.03);
  }

  /** Low stinger for scary moments. */
  stinger(): void {
    audio.tone('sawtooth', 70, 52, 2.2, 0.06);
    audio.tone('sine', 466, 440, 1.6, 0.025, 0.05);
    audio.burst(120, 0.5, 1.2, 0.08, 0, 'lowpass');
  }

  /** Repair sparks / grinder bursts at the workbench. */
  weld(): void {
    audio.burst(5000 + Math.random() * 2000, 2, 0.06, 0.08);
    audio.tone('sawtooth', 240 + Math.random() * 60, 200, 0.08, 0.015);
  }

  /** Card reader accepted / door unlock. */
  unlock(): void {
    audio.tone('sine', 880, 880, 0.08, 0.06);
    audio.tone('sine', 1320, 1320, 0.14, 0.06, 0.09);
    audio.burst(600, 0.8, 0.25, 0.15, 0.25, 'lowpass');
    audio.tone('sine', 70, 40, 0.4, 0.2, 0.25);
  }

  /**
   * One footstep. Surface sets the character, `heavy` (0..1) = sprint weight.
   * Pitch and volume are randomised slightly every step.
   */
  footstep(surface: Surface, heavy = 0): void {
    const r = () => 0.9 + Math.random() * 0.2;
    const v = (0.75 + heavy * 0.5) * (0.85 + Math.random() * 0.3);
    switch (surface) {
      case 'metal':
        audio.burst(1600 * r(), 3, 0.05, 0.14 * v);
        audio.tone('triangle', 410 * r(), 380, 0.22, 0.03 * v);
        audio.tone('sine', 980 * r(), 940, 0.16, 0.012 * v, 0.005);
        audio.tone('sine', 90, 50, 0.1, 0.12 * v);
        break;
      case 'grass':
        audio.burst(900 * r(), 0.7, 0.12, 0.07 * v, 0, 'lowpass');
        audio.burst(2600 * r(), 1.2, 0.07, 0.03 * v, 0.02);
        audio.tone('sine', 70, 45, 0.08, 0.06 * v);
        break;
      case 'gravel':
        for (let i = 0; i < 4; i++) audio.burst(2200 * r() + i * 300, 2.5, 0.03, 0.05 * v, i * 0.018 + Math.random() * 0.01);
        audio.tone('sine', 80, 45, 0.08, 0.08 * v);
        break;
      default:
        audio.burst(2100 * r(), 1.6, 0.035, 0.1 * v);
        audio.tone('sine', 110 * r(), 55, 0.07, 0.12 * v);
    }
  }
}

export const storyAudio = new StoryAudio();
