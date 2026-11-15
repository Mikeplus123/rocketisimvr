import { describe, expect, it } from 'vitest';
import { engineCutoff, engineVoice, fitPlan, makeLoop, syncStart, trimBounds, trimSilence } from './dsp';
import { EVENTS, FD_LINES, REGISTRY } from './registry';

const sine = (n: number, rate: number, hz: number, phase = 0): Float32Array => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate + phase));

describe('trim', () => {
  it('cuts silence at both ends over all channels', () => {
    const a = new Float32Array(1000);
    const b = new Float32Array(1000);
    a.fill(0.5, 100, 600);
    b.fill(0.5, 200, 900);
    b[50] = 0.001; // under the threshold
    expect(trimBounds([a, b])).toEqual({ start: 100, end: 900 });
    const t = trimSilence([a, b]);
    expect(t[0].length).toBe(800);
    expect(t[0][0]).toBe(0.5);
    expect(t[1][799]).toBe(0.5);
  });
  it('all silence gives an empty buffer', () => {
    expect(trimSilence([new Float32Array(100)])[0].length).toBe(0);
  });
});

describe('loop', () => {
  const rate = 1000;
  it('is one overlap shorter and seamless at the wrap', () => {
    // a ramp is the worst case for a naive loop: the jump at the wrap is ~1.0
    const ramp = Float32Array.from({ length: 2000 }, (_, i) => i / 2000);
    const out = makeLoop([ramp], rate, 0.3)[0];
    expect(out.length).toBe(1700);
    // wrap: last sample -> first sample continues the original material (c[1699] -> ~c[1700])
    expect(Math.abs(out[0] - out[out.length - 1])).toBeLessThan(0.01);
    // after the overlap the sound is untouched
    expect(out[300]).toBeCloseTo(ramp[300], 6);
    expect(out[1000]).toBe(ramp[1000]);
  });
  it('keeps the level of a steady tone through the crossfade (equal power)', () => {
    const noiseLike = Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i * 12.9898) * Math.cos(i * 78.233));
    const out = makeLoop([noiseLike], rate, 0.3)[0];
    const rms = (a: Float32Array, s: number, e: number): number => Math.sqrt(a.slice(s, e).reduce((t, v) => t + v * v, 0) / (e - s));
    expect(rms(out, 0, 300) / rms(noiseLike, 1000, 3000)).toBeGreaterThan(0.8);
    expect(rms(out, 0, 300) / rms(noiseLike, 1000, 3000)).toBeLessThan(1.25);
  });
  it('short buffers use at most half as overlap', () => {
    expect(makeLoop([sine(100, rate, 50)], rate, 0.3)[0].length).toBe(50);
  });
});

describe('fit', () => {
  it('loops when too short', () => {
    const p = fitPlan(2, 9);
    expect(p.loop).toBe(true);
    expect(p.duration).toBe(9);
    expect(p.passes).toBeCloseTo(9 / 1.7, 5);
  });
  it('cuts with a fade-out when too long', () => {
    const p = fitPlan(10, 4);
    expect(p).toMatchObject({ loop: false, duration: 4, fade: 0.25 });
    expect(fitPlan(4, 4).fade).toBe(0);
    expect(fitPlan(10, 0.4).fade).toBeCloseTo(0.1);
  });
});

describe('sync + live parameters', () => {
  it('lands the sync point on the event', () => {
    // "liftoff" is spoken 10 s into the file; the event is 12 s away
    expect(syncStart(112, 10, 100)).toEqual({ when: 102, offset: 0 });
    // event only 4 s away: start now, 6 s into the file
    expect(syncStart(104, 10, 100)).toEqual({ when: 100, offset: 6 });
  });
  it('engine is muffled in thin air and only rumbles in vacuum', () => {
    expect(engineCutoff(1)).toBeCloseTo(18000, 0);
    expect(engineCutoff(0)).toBeCloseTo(140, 5);
    expect(engineCutoff(0.05)).toBeLessThan(600);
    expect(engineVoice(0).gain).toBe(0);
    expect(engineVoice(1)).toEqual({ gain: 1, rate: 1.2 });
    expect(engineVoice(0.5).rate).toBeCloseTo(0.975);
  });
});

describe('registry', () => {
  it('has every slot and valid events', () => {
    const need = [
      'countdown_t60', 'countdown_t10', 'ignition', 'engine_loop', 'maxq_rattle', 'stage_thump', 'booster_sep', 'engine_cutoff', 'wind_loop',
      'cabin_fan_loop', 'master_alarm', 'switch_click', 'guard_flip', 'button_press', 'quindar', 'part_grab', 'snap_click', 'part_impact',
      'throw_whoosh', 'ui_tick', 'airlock_hiss', 'hatch', 'suit_breath_loop', 'gas_puff', 'mission_complete', 'failure',
    ];
    for (const id of need) expect(REGISTRY).toHaveProperty(id);
    for (const k of FD_LINES) expect(REGISTRY).toHaveProperty(`fd_line_${k}`);
    for (const list of Object.values(EVENTS)) for (const e of list) expect(REGISTRY).toHaveProperty(e.replace(/^-/, ''));
    for (const d of Object.values(REGISTRY)) expect(d.volume).toBeGreaterThan(0);
  });
});
