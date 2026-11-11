/**
 * All sound is generated with the Web Audio API - no audio files.
 * The context is created lazily on the first user gesture.
 */
import { CONFIG } from '../config';
import { settings } from './settings';
import { bus } from './events';

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambientStarted = false;
  private elevatorGain: GainNode | null = null;
  private elevatorOsc: OscillatorNode | null = null;

  constructor() {
    bus.on('settings-changed', () => this.applyVolume());
  }

  /** Call from a user gesture (click / key press). Safe to call repeatedly. */
  ensure(): void {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.applyVolume();
        const len = this.ctx.sampleRate * 2;
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  private applyVolume(): void {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(settings.volume, this.ctx.currentTime, 0.05);
  }

  // ---------------------------------------------------------------- helpers
  private tone(
    type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0,
  ): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private burst(freq: number, q: number, dur: number, gain: number, delay = 0, type: BiquadFilterType = 'bandpass'): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.02);
  }

  // ----------------------------------------------------------------- sounds
  click(): void {
    this.tone('sine', 880, 620, 0.06, 0.12);
  }

  /** Soft detent tick (scroll rotation). level 0..1 */
  tick(level = 1): void {
    this.tone('sine', 1500 + (1 - level) * 400, 1300, 0.022, 0.035 * level);
  }

  /** Latch letting go when a part is detached. size 0..1. */
  release(size = 0.5): void {
    const s = Math.min(1, Math.max(0, size));
    this.burst(2400 - s * 800, 2, 0.05, 0.22);
    this.tone('sine', 180 - s * 60, 320 - s * 80, 0.12, 0.2);
    this.tone('triangle', 900 - s * 200, 1200 - s * 200, 0.08, 0.04, 0.02);
  }

  buy(): void {
    this.tone('triangle', 660, 660, 0.12, 0.12);
    this.tone('triangle', 990, 990, 0.2, 0.12, 0.09);
    this.tone('sine', 1320, 1320, 0.3, 0.06, 0.18);
  }

  sell(): void {
    this.tone('triangle', 880, 880, 0.1, 0.1);
    this.tone('triangle', 587, 587, 0.2, 0.1, 0.08);
  }

  /** Soft rising "whoosh" of a part dissolving into the hologram. size 0..1. */
  whoosh(size = 0.5): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime;
    const dur = 0.55;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(380 - size * 120, t);
    f.frequency.exponentialRampToValueAtTime(2600 - size * 600, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
    // faint shimmering glide on top
    this.tone('sine', 420, 1500, 0.45, 0.025, 0.05);
  }

  error(): void {
    this.tone('square', 170, 150, 0.09, 0.05);
    this.tone('square', 150, 130, 0.12, 0.05, 0.11);
  }

  pickup(): void {
    this.tone('sine', 260, 520, 0.12, 0.09);
    this.burst(1800, 1.2, 0.1, 0.05);
  }

  drop(size = 0.5): void {
    this.tone('sine', 110 - size * 40, 45, 0.22, 0.25 + size * 0.2);
    this.burst(500, 0.8, 0.08, 0.12);
  }

  /** The satisfying "clunk" when a part locks into place. size 0..1. */
  clunk(size = 0.5): void {
    const s = Math.min(1, Math.max(0, size));
    this.burst(1100 - s * 500, 1.5, 0.07, 0.5);
    this.tone('sine', 120 - s * 50, 42, 0.24, 0.55);
    this.tone('sine', 523 - s * 160, 510 - s * 160, 0.3, 0.07, 0.01);
    this.tone('sine', 787 - s * 220, 770 - s * 220, 0.22, 0.045, 0.01);
    this.burst(3200, 3, 0.04, 0.12, 0.05);
  }

  scan(): void {
    this.tone('sine', 500, 1900, 0.5, 0.035);
    this.tone('triangle', 1000, 3800, 0.5, 0.012);
  }

  deliver(): void {
    this.burst(300, 0.7, 0.5, 0.08, 0, 'lowpass');
    this.tone('sine', 70, 55, 0.5, 0.12);
    this.drop(0.4);
  }

  /** Low hum + distant ventilation. Starts once. */
  startAmbient(): void {
    if (!this.ctx || !this.master || !this.noise || this.ambientStarted) return;
    this.ambientStarted = true;
    const level = CONFIG.audio.ambientLevel;
    const out = this.ctx.createGain();
    out.gain.value = level;
    out.connect(this.master);

    for (const [freq, g] of [[55, 0.5], [110.4, 0.16], [164.2, 0.05]] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const gain = this.ctx.createGain();
      gain.gain.value = g;
      osc.connect(gain).connect(out);
      osc.start();
    }
    // Ventilation: slowly breathing low-passed noise.
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const vg = this.ctx.createGain();
    vg.gain.value = 0.55;
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.18;
    lfo.connect(lfoGain).connect(vg.gain);
    src.connect(lp).connect(vg).connect(out);
    src.start();
    lfo.start();

    // Elevator motor (silent until used).
    const motor = this.ctx.createOscillator();
    motor.type = 'sawtooth';
    motor.frequency.value = 62;
    const mlp = this.ctx.createBiquadFilter();
    mlp.type = 'lowpass';
    mlp.frequency.value = 300;
    this.elevatorGain = this.ctx.createGain();
    this.elevatorGain.gain.value = 0;
    motor.connect(mlp).connect(this.elevatorGain).connect(this.master);
    motor.start();
    this.elevatorOsc = motor;
  }

  /** Lift motor hum. 0 = stopped, 1 = full speed (pitch rises a little with speed). */
  setElevator(level: number): void {
    if (!this.elevatorGain || !this.ctx || !this.elevatorOsc) return;
    const l = Math.min(1, Math.abs(level));
    const t = this.ctx.currentTime;
    this.elevatorGain.gain.setTargetAtTime(Math.pow(l, 0.7) * 0.075, t, 0.12);
    this.elevatorOsc.frequency.setTargetAtTime(48 + l * 22, t, 0.15);
  }

  /** Soft clunk of the lift brakes engaging. */
  liftStop(): void {
    this.tone('sine', 95, 50, 0.3, 0.22);
    this.burst(700, 1.1, 0.09, 0.09);
    this.tone('triangle', 330, 300, 0.12, 0.025, 0.02);
  }
}

export const audio = new AudioSystem();
