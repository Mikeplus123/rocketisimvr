/**
 * File-based audio engine on Web Audio. THREE.AudioListener rides on the camera, so positional
 * sounds work in VR. Game code only calls `audio.play(id)` / `audio.event(name)` (core/audio.ts).
 * Missing file = the `fallback` (old synthesised sound) or silence, with one console warning.
 */
import * as THREE from 'three';
import { engineCutoff, engineVoice, fitPlan, makeLoop, syncStart, trimSilence } from './dsp';
import { EVENTS, REGISTRY, type Bus, type SoundDef, type SoundId } from './registry';

export const MAX_VOICES = 24;
const DUCK = 0.35;

export interface PlayOpts {
  /** World position (positional sounds). */
  at?: THREE.Vector3;
  /** Extra gain 0..1 (e.g. impact velocity). */
  volume?: number;
  rate?: number;
  /** Seconds from now at which the sound's sync point must land. */
  syncIn?: number;
  /** fit mode: wanted length (s). */
  duration?: number;
}

interface Voice {
  id: SoundId;
  src: AudioBufferSourceNode;
  gain: GainNode;
  started: number;
  loop: boolean;
}

export class AudioEngine {
  readonly listener: THREE.AudioListener;
  readonly ctx: AudioContext;
  private buses: Record<Bus, GainNode>;
  private engineIn: BiquadFilterNode;
  private duck: GainNode;
  private buffers = new Map<SoundId, AudioBuffer | null>();
  private loopBuffers = new Map<SoundId, AudioBuffer>();
  private voices: Voice[] = [];
  private warned = new Set<string>();
  private duckUntil = 0;
  /** Called when a sound has no file (synth fallback). */
  fallback: (id: SoundId, o: PlayOpts) => void = () => {};

  constructor(ctx: AudioContext, out: AudioNode, private base = './') {
    this.ctx = ctx;
    THREE.AudioContext.setContext(ctx);
    this.listener = new THREE.AudioListener();
    const mk = (): GainNode => {
      const g = ctx.createGain();
      g.connect(out);
      return g;
    };
    this.buses = { sfx: mk(), voice: mk(), ambient: mk(), music: mk() };
    this.duck = ctx.createGain();
    this.duck.connect(this.buses.sfx);
    this.engineIn = ctx.createBiquadFilter();
    this.engineIn.type = 'lowpass';
    this.engineIn.frequency.value = 18000;
    this.engineIn.connect(this.duck);
  }

  setBusVolume(bus: Bus, v: number): void {
    this.buses[bus].gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Fetch + decode everything once (after the first user gesture). */
  preload(): void {
    for (const id of Object.keys(REGISTRY) as SoundId[]) void this.load(id);
  }

  private async load(id: SoundId): Promise<void> {
    if (this.buffers.has(id)) return;
    this.buffers.set(id, null);
    const def = REGISTRY[id];
    try {
      const res = await fetch(this.base + def.file);
      if (!res.ok || !(res.headers.get('content-type') ?? 'audio').match(/audio|ogg|octet/)) throw new Error('missing');
      const raw = await this.ctx.decodeAudioData(await res.arrayBuffer());
      // auto-trim silence at both ends
      const chans: Float32Array[] = [];
      for (let c = 0; c < raw.numberOfChannels; c++) chans.push(raw.getChannelData(c));
      const trimmed = trimSilence(chans);
      if (!trimmed[0].length) throw new Error('empty');
      this.buffers.set(id, this.toBuffer(trimmed, raw.sampleRate));
      if (def.mode !== 'oneshot') this.loopBuffers.set(id, this.toBuffer(makeLoop(trimmed, raw.sampleRate), raw.sampleRate));
    } catch {
      if (!this.warned.has(id)) {
        this.warned.add(id);
        if (this.warned.size === 1) console.warn('[audio] sound files missing in public/audio (silent / synth fallback); see docs/ASSETS_TODO.md');
      }
    }
  }

  private toBuffer(chans: Float32Array[], rate: number): AudioBuffer {
    const b = this.ctx.createBuffer(chans.length, chans[0].length, rate);
    chans.forEach((c, i) => b.getChannelData(i).set(c));
    return b;
  }

  has(id: SoundId): boolean {
    return !!this.buffers.get(id);
  }

  play(id: SoundId, o: PlayOpts = {}): void {
    const def: SoundDef | undefined = REGISTRY[id];
    if (!def) return;
    const buf = this.buffers.get(id);
    if (!buf) {
      this.fallback(id, o);
      return;
    }
    const now = this.ctx.currentTime;
    const loop = def.mode === 'loop';
    const mine = this.voices.filter((v) => v.id === id);
    if (loop && mine.length) return;
    const maxI = def.maxInstances ?? 8;
    while (mine.length >= maxI) this.kill(mine.shift()!, 0.03);
    while (this.voices.length >= MAX_VOICES) this.kill(this.voices.find((v) => !v.loop) ?? this.voices[0], 0.03);

    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    gain.gain.value = def.volume * (o.volume ?? 1);
    src.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (def.pitchRandom ?? 0));
    let node: AudioNode = gain;
    if (def.positional && o.at) {
      const pan = this.ctx.createPanner();
      pan.panningModel = 'HRTF';
      pan.distanceModel = 'inverse';
      pan.refDistance = 0.6;
      pan.maxDistance = 30;
      pan.positionX.value = o.at.x;
      pan.positionY.value = o.at.y;
      pan.positionZ.value = o.at.z;
      gain.connect(pan);
      node = pan;
    }
    node.connect(def.engine ? this.engineIn : this.buses[def.bus]);
    src.connect(gain);

    let when = now;
    let offset = 0;
    if (o.syncIn !== undefined) ({ when, offset } = syncStart(now + o.syncIn, def.syncPoint ?? 0, now));
    let stopAt = 0;
    if (loop) {
      src.buffer = this.loopBuffers.get(id) ?? buf;
      src.loop = true;
    } else if (def.mode === 'fit' && o.duration) {
      const plan = fitPlan(buf.duration, o.duration);
      src.buffer = plan.loop ? this.loopBuffers.get(id) ?? buf : buf;
      src.loop = plan.loop;
      stopAt = when + plan.duration;
      if (plan.fade > 0) {
        gain.gain.setValueAtTime(gain.gain.value, stopAt - plan.fade);
        gain.gain.linearRampToValueAtTime(0, stopAt);
      }
    } else src.buffer = buf;
    src.start(when, Math.min(offset, Math.max(0, buf.duration - 0.01)));
    if (stopAt) src.stop(stopAt + 0.02);
    const voice: Voice = { id, src, gain, started: now, loop: src.loop };
    this.voices.push(voice);
    src.onended = () => {
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
    };
    // voice ducks the engine
    if (def.bus === 'voice') {
      const end = when + (buf.duration - offset) + 0.2;
      this.duckUntil = Math.max(this.duckUntil, end);
      this.duck.gain.cancelScheduledValues(now);
      this.duck.gain.setTargetAtTime(DUCK, Math.max(now, when), 0.06);
      this.duck.gain.setTargetAtTime(1, this.duckUntil, 0.25);
    }
  }

  private kill(v: Voice, fade: number): void {
    const now = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0, now, Math.max(0.005, fade / 3));
    try {
      v.src.stop(now + fade + 0.02);
    } catch {
      /* already stopped */
    }
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  stop(id: SoundId, fade = 0.25): void {
    for (const v of this.voices.filter((x) => x.id === id)) this.kill(v, fade);
  }

  stopAll(): void {
    for (const v of [...this.voices]) this.kill(v, 0.1);
  }

  /** Named game event -> its sounds (registry EVENTS). */
  event(name: string, o: PlayOpts = {}): void {
    for (const e of EVENTS[name] ?? []) {
      if (e[0] === '-') this.stop(e.slice(1) as SoundId);
      else this.play(e as SoundId, o);
    }
  }

  private setVoice(id: SoundId, gain: number, rate = 1): void {
    const now = this.ctx.currentTime;
    for (const v of this.voices) {
      if (v.id !== id) continue;
      v.gain.gain.setTargetAtTime(REGISTRY[id].volume * gain, now, 0.08);
      v.src.playbackRate.setTargetAtTime(rate, now, 0.08);
    }
  }

  /** Live flight parameters: throttle 0..1, air density relative to sea level, dynamic pressure 0..1 of the limit. */
  setFlight(throttle: number, density: number, q: number): void {
    const e = engineVoice(throttle);
    this.setVoice('engine_loop', e.gain, e.rate);
    this.setVoice('wind_loop', Math.min(1, q * 1.2) * Math.min(1, density * 8), 0.8 + 0.4 * q);
    this.setVoice('maxq_rattle', Math.max(0, Math.min(1, (q - 0.6) / 0.4)));
    this.engineIn.frequency.setTargetAtTime(engineCutoff(density), this.ctx.currentTime, 0.1);
  }
}
