import { describe, expect, it } from 'vitest';
import { checkLayout, REACH_MAX, REACH_MIN } from '../core/layoutTable';
import { COCKPIT_LAYOUT, cockpitHitZones, cockpitZoneSpecs } from './cockpitLayout';
import { zoneOverlaps, zoneReach } from '../interact/zones';
import { Countdown, FlightFSM, isOrbit, type Snapshot } from './fsm';
import { ASSIST, burnLead, circularizeDv, gustAccel, markerOffset, onTarget, qNeedle, targetPitch, warpFor } from './guidance';
import { Director, LINES, STATE_LINE } from './director';
import { FD_LINES } from '../audio/registry';

const snap = (o: Partial<Snapshot> = {}): Snapshot => ({
  met: 0, alt: 0, vVert: 0, thrust: 0, twr: 0, throttle: 0, apoAlt: 0, periAlt: -6e6, liftedOff: false, ignited: false,
  canThrust: true, hasNextStage: true, aoa: 0, q: 0, broke: false, crashed: false, supplies: 1, battery: 1,
  moonDist: 3.8e8, moonCaptured: false, reachesMoon: false, ...o,
});

describe('cockpit layout table', () => {
  it('passes: no overlaps, reach, labels face the eye, text height', () => {
    expect(checkLayout(COCKPIT_LAYOUT)).toEqual([]);
  });
  it('hit zones: every one reachable 0.30-0.75 m from the seated eye, no two overlap, as big as free space allows', () => {
    const specs = cockpitZoneSpecs();
    const r = cockpitHitZones();
    // every hand control has a zone (a button shares its guard's)
    const ids = specs.map((s) => s.id).sort();
    expect(ids).toEqual(['guard_ignition', 'guard_stage', 'seat', 'stick', 'sw_arm', 'sw_fuel', 'sw_power', 'throttle', 'warp']);
    for (const s of specs) {
      const { near, far } = zoneReach(s, r.get(s.id)!);
      expect(near, `${s.id} too close`).toBeGreaterThanOrEqual(REACH_MIN);
      expect(far, `${s.id} too far`).toBeLessThanOrEqual(REACH_MAX);
      // capped only by its neighbours: never bigger than it wants
      expect(r.get(s.id)!).toBeLessThanOrEqual(s.want + 1e-12);
    }
    expect(zoneOverlaps(specs, r)).toEqual([]);
    // still easy to hit (switches sit 6 cm apart, so the cap wins over the 6 cm minimum): ~5 cm, pairs ~8 cm, grabs >= 10 cm across
    for (const id of ['sw_power', 'sw_fuel', 'sw_arm']) expect(r.get(id)!).toBeGreaterThanOrEqual(0.024);
    for (const id of ['guard_ignition', 'guard_stage']) expect(r.get(id)!).toBeGreaterThanOrEqual(0.04);
    for (const id of ['throttle', 'warp', 'stick', 'seat']) expect(r.get(id)!).toBeGreaterThanOrEqual(0.05);
  });
  it('has every required control', () => {
    const ids = COCKPIT_LAYOUT.map((i) => i.id);
    for (const id of ['window', 'monitor', 'sw_power', 'sw_fuel', 'sw_arm', 'screen', 'ignition', 'guard_ignition', 'stage', 'guard_stage', 'throttle', 'stick', 'seat']) expect(ids).toContain(id);
    const get = (id: string) => COCKPIT_LAYOUT.find((i) => i.id === id)!;
    // window on top, monitor upper left, switches below it, guarded buttons right, throttle left, stick right, seat release centre bottom
    expect(get('window').pos[1]).toBeGreaterThan(get('screen').pos[1]);
    expect(get('monitor').pos[0]).toBeLessThan(-0.2);
    expect(get('sw_power').pos[1]).toBeLessThan(get('monitor').pos[1]);
    expect(get('sw_power').pos[0]).toBeLessThan(get('sw_fuel').pos[0]);
    expect(get('sw_fuel').pos[0]).toBeLessThan(get('sw_arm').pos[0]);
    expect(get('ignition').pos[0]).toBeGreaterThan(0.2);
    expect(get('throttle').pos[0]).toBeLessThan(0);
    expect(get('stick').pos[0]).toBeGreaterThan(0);
    expect(Math.abs(get('seat').pos[0])).toBeLessThan(0.01);
    expect(get('seat').pos[1]).toBeLessThan(get('screen').pos[1]);
  });
});

describe('countdown', () => {
  it('switches only in order, hold at T-10, resumes when go', () => {
    const c = new Countdown();
    expect(c.next).toBe(0);
    expect(c.flip(1, true)).toBe(false);
    expect(c.flip(0, true)).toBe(true);
    for (let i = 0; i < 60 * 60; i++) c.step(1 / 60, false);
    expect(c.t).toBeCloseTo(10, 5);
    expect(c.holding).toBe(true);
    expect(c.flip(1, true)).toBe(true);
    expect(c.flip(2, true)).toBe(true);
    expect(c.go).toBe(true);
    c.step(1, false);
    expect(c.holding).toBe(false);
    expect(c.t).toBeCloseTo(9, 5);
    for (let i = 0; i < 20; i++) c.step(1, false);
    expect(c.t).toBe(0);
    expect(c.holding).toBe(true); // waits for ignition at zero
  });
  it('ignition jumps the count to T-3', () => {
    const c = new Countdown();
    [0, 1, 2].forEach((i) => c.flip(i, true));
    c.t = 8;
    c.step(0.1, true);
    expect(c.t).toBe(3);
  });
});

describe('flight state machine', () => {
  it('walks PRELAUNCH -> ... -> ORBIT -> CABIN -> EVA -> CABIN -> ORBIT -> COMPLETE', () => {
    const f = new FlightFSM('orbit');
    f.start();
    expect(f.state).toBe('COUNTDOWN');
    f.update(snap({ ignited: true, throttle: 1, twr: 1.4, thrust: 1e6 }));
    expect(f.state).toBe('COUNTDOWN');
    f.update(snap({ liftedOff: true, thrust: 1e6, twr: 1.4, met: 1, alt: 5 }));
    expect(f.state).toBe('ASCENT');
    f.update(snap({ liftedOff: true, thrust: 1e6, alt: 60_000, met: 120, vVert: 900, apoAlt: 120_000 }));
    expect(f.state).toBe('ASCENT');
    f.update(snap({ liftedOff: true, thrust: 0, alt: 90_000, met: 200, vVert: 500, apoAlt: 180_000, periAlt: -2e6 }));
    expect(f.state).toBe('COAST');
    expect(f.seatReleaseActive).toBe(false);
    // burning at apoapsis stays COAST until periapsis > 150 km
    f.update(snap({ liftedOff: true, thrust: 5e5, alt: 180_000, met: 400, apoAlt: 181_000, periAlt: 149_000 }));
    expect(f.state).toBe('COAST');
    f.update(snap({ liftedOff: true, thrust: 5e5, alt: 180_000, met: 420, apoAlt: 182_000, periAlt: 151_000 }));
    expect(f.state).toBe('ORBIT');
    expect(f.seatReleaseActive).toBe(true);
    const o = snap({ liftedOff: true, alt: 180_000, met: 500, apoAlt: 182_000, periAlt: 151_000 });
    f.update(o, { seatRelease: true });
    expect(f.state).toBe('CABIN');
    f.update(o, { hatchOpen: true });
    expect(f.state).toBe('EVA');
    f.update(o, { hatchClosed: true });
    expect(f.state).toBe('CABIN');
    expect(f.evaDone).toBe(true);
    f.update(o, { backInSeat: true });
    f.update(o, { endMission: true });
    expect(f.state).toBe('COMPLETE');
    expect(f.progress).toBe(1);
    expect(f.history).toEqual(['PRELAUNCH', 'COUNTDOWN', 'ASCENT', 'COAST', 'ORBIT', 'CABIN', 'EVA', 'CABIN', 'ORBIT', 'COMPLETE']);
  });
  it('moon mission: ORBIT -> TLI -> TRANSFER -> LUNAR_ORBIT -> COMPLETE', () => {
    const f = new FlightFSM('moon');
    f.start();
    f.update(snap({ liftedOff: true, thrust: 1, alt: 10 }));
    const o = { liftedOff: true, alt: 200_000, met: 600, apoAlt: 200_000, periAlt: 190_000 };
    f.update(snap(o));
    expect(f.state).toBe('ORBIT');
    f.update(snap(o), { endMission: true });
    expect(f.state).toBe('ORBIT'); // the Moon mission does not end in Earth orbit
    f.update(snap({ ...o, thrust: 1e5 }));
    expect(f.state).toBe('TLI');
    // cut too early: back to ORBIT
    f.update(snap({ ...o, thrust: 0, reachesMoon: false }));
    expect(f.state).toBe('ORBIT');
    f.update(snap({ ...o, thrust: 1e5 }));
    f.update(snap({ ...o, thrust: 0, reachesMoon: true, apoAlt: 3.9e8 }));
    expect(f.state).toBe('TRANSFER');
    f.update(snap({ ...o, moonDist: 3e6, moonCaptured: true }));
    expect(f.state).toBe('LUNAR_ORBIT');
    for (let i = 0; i < 5; i++) f.update(snap({ ...o, moonDist: 3e6, moonCaptured: true }), {}, 1);
    expect(f.state).toBe('COMPLETE');
  });
  it('orbit condition is periapsis > 150 km', () => {
    expect(isOrbit(150_000)).toBe(false);
    expect(isOrbit(150_001)).toBe(true);
    expect(isOrbit(-100)).toBe(false);
  });
});

describe('failure detection on scripted inputs', () => {
  const run = (frames: Array<Partial<Snapshot>>, goal: 'orbit' | 'moon' = 'orbit', dt = 0.5): FlightFSM => {
    const f = new FlightFSM(goal);
    f.start();
    for (const fr of frames) f.update(snap(fr), {}, dt);
    return f;
  };
  const rep = (n: number, s: Partial<Snapshot>): Array<Partial<Snapshot>> => Array.from({ length: n }, () => s);
  const up = { liftedOff: true, met: 60, alt: 20_000, thrust: 1e6, twr: 1.5, throttle: 1, vVert: 300 };

  it('too weak to lift off', () => {
    const f = run(rep(12, { ignited: true, throttle: 1, twr: 0.8, thrust: 1e5 }));
    expect(f.failure).toBe('weak');
    expect(f.state).toBe('FAILED');
    // strong rocket still on the clamps: fine
    expect(run(rep(12, { ignited: true, throttle: 1, twr: 1.4 })).failure).toBeNull();
  });
  it('flipped in thick air', () => {
    expect(run([{ liftedOff: true }, ...rep(4, { ...up, q: 20_000, aoa: 2.4 })]).failure).toBe('flipped');
    // same angle in vacuum is harmless
    expect(run([{ liftedOff: true }, ...rep(4, { ...up, alt: 120_000, q: 0, aoa: 2.4 })]).failure).toBeNull();
  });
  it('broke apart at Max-Q and crashed', () => {
    expect(run([{ liftedOff: true }, { ...up, broke: true }]).failure).toBe('breakup');
    expect(run([{ liftedOff: true }, { ...up, crashed: true }]).failure).toBe('crashed');
  });
  it('out of fuel before orbit', () => {
    const f = run([{ liftedOff: true }, up, ...rep(8, { ...up, thrust: 0, canThrust: false, hasNextStage: false, alt: 60_000, apoAlt: 65_000, vVert: 50 })]);
    expect(f.failure).toBe('fuel');
  });
  it('stage not dropped', () => {
    const f = run([{ liftedOff: true }, up, { ...up, thrust: 0, canThrust: false, hasNextStage: true, alt: 50_000, vVert: -200 }]);
    expect(f.failure).toBe('stage');
  });
  it('supplies / power empty', () => {
    const o = { liftedOff: true, alt: 200_000, apoAlt: 2e5, periAlt: 1.9e5, met: 900 };
    expect(run([{ liftedOff: true, thrust: 1 }, o, { ...o, supplies: 0 }]).failure).toBe('supplies');
    expect(run([{ liftedOff: true, thrust: 1 }, o, { ...o, battery: 0 }]).failure).toBe('power');
  });
  it('missed the Moon', () => {
    const o = { liftedOff: true, alt: 200_000, apoAlt: 2e5, periAlt: 1.9e5, met: 900 };
    const f = run([
      { liftedOff: true, thrust: 1 }, o, { ...o, thrust: 1e5 }, { ...o, thrust: 0, reachesMoon: true },
      { ...o, moonDist: 2e8 }, { ...o, moonDist: 4e7 }, { ...o, moonDist: 6e7 }, { ...o, moonDist: 9e7 },
    ], 'moon');
    expect(f.history).toContain('TRANSFER');
    expect(f.failure).toBe('missed_moon');
  });
  it('a clean flight raises nothing', () => {
    const f = run([{ liftedOff: true }, up, { ...up, alt: 100_000, thrust: 0, apoAlt: 180_000 }, { ...up, alt: 180_000, periAlt: 160_000, apoAlt: 181_000 }]);
    expect(f.failure).toBeNull();
    expect(f.state).toBe('ORBIT');
  });
});

describe('guidance', () => {
  it('gravity-turn profile: straight up, then leans over to flat, never rises', () => {
    expect(targetPitch(0)).toBe(90);
    expect(targetPitch(900)).toBe(90);
    let last = 90;
    for (let alt = 0; alt <= 120_000; alt += 500) {
      const p = targetPitch(alt);
      expect(p).toBeLessThanOrEqual(last + 1e-9);
      last = p;
    }
    expect(targetPitch(10_000)).toBeGreaterThan(50);
    expect(targetPitch(10_000)).toBeLessThan(75);
    expect(targetPitch(40_000)).toBeLessThan(35);
    expect(targetPitch(75_000)).toBe(0);
  });
  it('easy = wider zone, weaker gusts, higher stress limit, stability assist', () => {
    expect(ASSIST.easy.zone).toBeGreaterThan(ASSIST.normal.zone);
    expect(ASSIST.easy.gust).toBeLessThan(ASSIST.normal.gust);
    expect(ASSIST.easy.stressLimit).toBeGreaterThan(ASSIST.normal.stressLimit);
    expect(ASSIST.easy.hold && !ASSIST.normal.hold).toBe(true);
    expect(onTarget(80, 10_000, ASSIST.easy) || onTarget(60, 10_000, ASSIST.easy)).toBe(true);
    expect(onTarget(targetPitch(10_000) + 7, 10_000, ASSIST.easy)).toBe(true);
    expect(onTarget(targetPitch(10_000) + 7, 10_000, ASSIST.normal)).toBe(false);
  });
  it('gusts scale with dynamic pressure and vanish in vacuum', () => {
    expect(gustAccel(0, 3, ASSIST.normal)).toBeCloseTo(0, 12);
    let lo = 0;
    let hi = 0;
    for (let t = 0; t < 60; t += 0.1) {
      lo = Math.max(lo, Math.abs(gustAccel(5_000, t, ASSIST.normal)));
      hi = Math.max(hi, Math.abs(gustAccel(30_000, t, ASSIST.normal)));
    }
    expect(hi).toBeGreaterThan(lo * 4);
    expect(hi).toBeLessThanOrEqual(ASSIST.normal.gust + 1e-9);
  });
  it('markers, needle, burn lead, warp', () => {
    expect(markerOffset(0, 0.7, 0.14)).toEqual({ y: 0, clamped: false });
    expect(markerOffset(5, 0.7, 0.14).y).toBeCloseTo(0.7 * Math.tan((5 * Math.PI) / 180), 6);
    expect(markerOffset(-60, 0.7, 0.14)).toEqual({ y: -0.14, clamped: true });
    expect(qNeedle(0.5).red).toBe(false);
    expect(qNeedle(0.9).red).toBe(true);
    // 180 x -6000 km arc is far from circular; a circular orbit needs 0
    const mu = 3.986e14;
    const R = 6.371e6;
    expect(circularizeDv(mu, R + 180_000, R + 180_000)).toBeCloseTo(0, 6);
    expect(circularizeDv(mu, R + 180_000, R - 2e6)).toBeGreaterThan(500);
    expect(burnLead(1000, 1e5, 2e4)).toBe(100);
    expect(warpFor(0)).toBe(1);
    expect(warpFor(1)).toBe(5000);
    expect(warpFor(1, 2)).toBe(100);
  });
});

describe('flight director', () => {
  it('has a what + why line for every key and state', () => {
    for (const k of FD_LINES) {
      expect(LINES[k].text.length).toBeGreaterThan(20);
      expect(LINES[k].text.length).toBeLessThan(100);
    }
    for (const k of Object.values(STATE_LINE)) expect(LINES[k!]).toBeDefined();
  });
  it('shows one line at a time and does not repeat once-lines', () => {
    const d = new Director();
    expect(d.say('maxq', true)).toBe(true);
    expect(d.say('maxq', true)).toBe(false);
    d.say('stage');
    expect(d.current).toBe(LINES.stage);
  });
});
