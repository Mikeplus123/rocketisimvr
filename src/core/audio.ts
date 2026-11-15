/**
 * All sound is generated with the Web Audio API - no audio files.
 * The context is created lazily on the first user gesture.
 */
import type { Camera } from 'three';
import type { PlayOpts } from '../audio/engine';
import type { SoundId } from '../audio/registry';
import { CONFIG } from '../config';
import { settings } from './settings';
import { bus } from './events';

export class AudioSystem {
  // ---- file-based engine (src/audio), wired by installAudio(); no-ops until then
  onReady: () => void = () => {};
  play: (id: SoundId, o?: PlayOpts) => void = () => {};
  stop: (id: SoundId, fade?: number) => void = () => {};
  event: (name: string, o?: PlayOpts) => void = () => {};
  /** Live flight sound: throttle 0..1, air density / sea level, dynamic pressure / limit. */
  setFlight: (throttle: number, density: number, q: number) => void = () => {};
  hasFile: (id: SoundId) => boolean = () => false;
  /** Put the listener on this camera (every frame; works in VR). */
  follow: (camera: Camera) => void = () => {};
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  noise: AudioBuffer | null = null;
  private ambientStarted = false;
  private ambientOut: GainNode | null = null;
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
        this.onReady();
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
  tone(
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

  burst(freq: number, q: number, dur: number, gain: number, delay = 0, type: BiquadFilterType = 'bandpass'): void {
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
    this.ambientOut = out;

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

  /** The hangar hum is silent while the rocket is out flying. */
  ambientMute(muted: boolean): void {
    if (this.ambientOut && this.ctx) this.ambientOut.gain.setTargetAtTime(muted ? 0 : CONFIG.audio.ambientLevel, this.ctx.currentTime, 0.3);
  }

  // ----------------------------------------------------------------- flight
  private flight: {
    roar: GainNode; roarLp: BiquadFilterNode; crackle: GainNode; rumble: GainNode; wind: GainNode; windBp: BiquadFilterNode;
    sources: AudioScheduledSourceNode[]; out: GainNode;
  } | null = null;

  /** Starts the (silent) engine / wind loops; `flightUpdate` drives their levels. */
  flightStart(): void {
    if (!this.ctx || !this.master || !this.noise || this.flight) return;
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(this.master);
    const sources: AudioScheduledSourceNode[] = [];
    const noiseSrc = (offset: number) => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.start(0, offset);
      sources.push(s);
      return s;
    };
    // deep roar: low-passed noise
    const roarLp = ctx.createBiquadFilter();
    roarLp.type = 'lowpass';
    roarLp.frequency.value = 200;
    roarLp.Q.value = 0.4;
    const roar = ctx.createGain();
    roar.gain.value = 0;
    noiseSrc(0).connect(roarLp).connect(roar).connect(out);
    // crackle: mid noise chopped by a random stepped envelope (the tearing sound near the pad)
    const len = Math.floor(ctx.sampleRate * 3);
    const env = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = env.getChannelData(0);
    let level = 0;
    let hold = 0;
    for (let i = 0; i < len; i++) {
      if (hold-- <= 0) {
        level = Math.random() < 0.55 ? Math.random() ** 2.2 : 0;
        hold = Math.floor(ctx.sampleRate * (0.004 + Math.random() * 0.02));
      }
      d[i] = (Math.random() * 2 - 1) * level;
    }
    const cs = ctx.createBufferSource();
    cs.buffer = env;
    cs.loop = true;
    cs.start();
    sources.push(cs);
    const cbp = ctx.createBiquadFilter();
    cbp.type = 'bandpass';
    cbp.frequency.value = 900;
    cbp.Q.value = 0.5;
    const crackle = ctx.createGain();
    crackle.gain.value = 0;
    cs.connect(cbp).connect(crackle).connect(out);
    // cabin rumble: what travels through the structure, even in vacuum
    const rlp = ctx.createBiquadFilter();
    rlp.type = 'lowpass';
    rlp.frequency.value = 70;
    const rumble = ctx.createGain();
    rumble.gain.value = 0;
    noiseSrc(0.7).connect(rlp).connect(rumble).connect(out);
    // air rushing past
    const windBp = ctx.createBiquadFilter();
    windBp.type = 'bandpass';
    windBp.frequency.value = 700;
    windBp.Q.value = 0.6;
    const wind = ctx.createGain();
    wind.gain.value = 0;
    noiseSrc(1.3).connect(windBp).connect(wind).connect(out);
    this.flight = { roar, roarLp, crackle, rumble, wind, windBp, sources, out };
  }

  /**
   * @param power engine output 0..1 (thrust relative to the biggest this rocket had)
   * @param air   how much air carries sound, 0 (vacuum) .. 1 (sea level)
   * @param near  0..1: how close to the ground / pad (crackle)
   * @param q     dynamic pressure 0..1 (wind noise)
   * @param size  0..1 engine size (bigger = deeper)
   */
  flightUpdate(power: number, air: number, near: number, q: number, size: number): void {
    const f = this.flight;
    if (!f || !this.ctx) return;
    const t = this.ctx.currentTime;
    const p = Math.max(0, Math.min(1, power));
    const loud = 0.25 + 0.75 * size;
    f.roar.gain.setTargetAtTime(Math.pow(p, 0.7) * air * 0.85 * loud, t, 0.08);
    f.roarLp.frequency.setTargetAtTime(90 + (420 - 200 * size) * (0.3 + 0.7 * air) * (0.4 + 0.6 * p), t, 0.1);
    f.crackle.gain.setTargetAtTime(Math.pow(p, 0.8) * air * air * near * 0.5 * loud, t, 0.08);
    f.rumble.gain.setTargetAtTime(Math.pow(p, 0.6) * 0.5 * loud, t, 0.1);
    f.wind.gain.setTargetAtTime(Math.min(1, q) * 0.22, t, 0.15);
    f.windBp.frequency.setTargetAtTime(500 + 1100 * Math.min(1, q), t, 0.2);
  }

  /** Fade everything out (pause) or back in. */
  flightMute(muted: boolean): void {
    if (this.flight && this.ctx) this.flight.out.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.08);
  }

  flightStop(): void {
    const f = this.flight;
    if (!f || !this.ctx) return;
    this.flight = null;
    f.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
    window.setTimeout(() => {
      f.sources.forEach((s) => {
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
      });
      f.out.disconnect();
    }, 500);
  }

  /** Soft mission-control beep before a callout. */
  callout(tone: 'info' | 'good' | 'warn' | 'bad' = 'info'): void {
    if (tone === 'bad') {
      this.tone('square', 520, 500, 0.12, 0.05);
      this.tone('square', 390, 380, 0.2, 0.05, 0.14);
    } else if (tone === 'warn') {
      this.tone('sine', 760, 760, 0.09, 0.07);
      this.tone('sine', 760, 760, 0.09, 0.07, 0.14);
    } else if (tone === 'good') {
      this.tone('sine', 660, 660, 0.1, 0.07);
      this.tone('sine', 990, 990, 0.18, 0.07, 0.1);
    } else {
      this.tone('sine', 880, 880, 0.07, 0.06);
    }
  }

  /** Countdown tick (last = lift-off). */
  countTick(last = false): void {
    this.tone('sine', last ? 1320 : 880, last ? 1320 : 880, last ? 0.5 : 0.08, 0.08);
  }

  /** Explosive bolts letting go of a stage. */
  bang(size = 0.5, air = 1): void {
    const a = 0.25 + 0.75 * air;
    this.burst(1800, 0.7, 0.07, 0.5 * a);
    this.tone('sine', 150 - size * 60, 38, 0.35, 0.6 * (0.4 + 0.6 * a));
    this.burst(260, 0.8, 0.3, 0.3 * a, 0.02, 'lowpass');
  }

  /** The airframe groaning under load. */
  creak(level = 0.5): void {
    const f = 140 + Math.random() * 260;
    this.tone('sawtooth', f, f * (0.7 + Math.random() * 0.5), 0.18 + Math.random() * 0.25, 0.035 * (0.5 + level));
    this.burst(f * 6, 6, 0.08, 0.03 * (0.5 + level), 0.03);
  }

  /** Master-caution style warning tone (stress / heat). */
  warning(high = false): void {
    this.tone('square', high ? 1040 : 820, high ? 1040 : 820, 0.11, 0.035);
    this.tone('square', high ? 780 : 620, high ? 780 : 620, 0.11, 0.035, 0.14);
  }

  explosion(air = 1): void {
    const a = 0.3 + 0.7 * air;
    this.burst(180, 0.5, 1.6, 0.9 * a, 0, 'lowpass');
    this.burst(900, 0.6, 0.5, 0.5 * a);
    this.tone('sine', 90, 24, 1.2, 0.8 * a);
  }

  /** Heavy machinery: hangar doors, the crawler. */
  /** Soft music swell under the launch cutscene: a slow open chord. */
  swell(dur = 20): void {
    for (const [f, d] of [[110, 0], [164.8, 1.5], [220, 3], [329.6, 5], [440, 8]] as const) {
      this.tone('sine', f, f, dur - d, 0.035, d);
      this.tone('triangle', f * 1.003, f * 1.003, dur - d, 0.012, d);
    }
  }

  rumbleShort(dur = 2): void {
    this.burst(120, 0.6, dur, 0.16, 0, 'lowpass');
    this.tone('sawtooth', 48, 42, dur, 0.04);
  }

  /** Soft clunk of the lift brakes engaging. */
  liftStop(): void {
    this.tone('sine', 95, 50, 0.3, 0.22);
    this.burst(700, 1.1, 0.09, 0.09);
    this.tone('triangle', 330, 300, 0.12, 0.025, 0.02);
  }
}

export const audio = new AudioSystem();
