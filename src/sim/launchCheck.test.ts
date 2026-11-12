import { describe, expect, it } from 'vitest';
import { getDef } from '../parts/catalog';
import { TreeBuilder } from '../building/treeBuilder';
import { launchCheck } from './launchCheck';
import { computeStats, emptyStats } from './stats';

const check = (build: (b: TreeBuilder) => void) => {
  const b = new TreeBuilder(getDef);
  build(b);
  return launchCheck(computeStats(b.tree, getDef));
};

describe('launch check', () => {
  it('needs a rocket', () => {
    const c = launchCheck(emptyStats());
    expect(c.ready).toBe(false);
    expect(c.blocking[0]).toContain('No rocket');
  });

  it('lets a complete rocket roll out', () => {
    const c = check((b) => {
      const e = b.root('engine-spark');
      const [tank] = b.stackUp(e, ['tank-kero-s', 'computer-basic', 'nose-s']);
      b.radial(tank, 'fin', 3, -1.1);
    });
    expect(c.ready).toBe(true);
    expect(c.blocking).toHaveLength(0);
    expect(c.cautions).toHaveLength(0);
  });

  it('says what is missing', () => {
    expect(check((b) => b.stackUp(b.root('tank-kero-s'), ['computer-basic', 'nose-s'])).blocking).toContain('No engine');
    expect(check((b) => b.stackUp(b.root('engine-spark'), ['tank-kero-s', 'nose-s'])).blocking).toContain('No flight computer');
    const dry = check((b) => b.stackUp(b.root('engine-spark'), ['computer-basic', 'nose-s']));
    expect(dry.ready).toBe(false);
    expect(dry.blocking.join(' ')).toContain('No thrust');
  });

  it('allows flying a rocket that is too heavy or unstable (that is how you learn)', () => {
    const heavy = check((b) => b.stackUp(b.root('engine-spark'), ['tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'computer-basic', 'nose-s']));
    expect(heavy.ready).toBe(true);
    expect(heavy.cautions.join(' ')).toContain('will not lift off');
    const unstable = check((b) => {
      const e = b.root('engine-thumper');
      const st = b.stackUp(e, ['sep-stack-s', 'engine-spark', 'tank-kero-s', 'computer-basic']);
      b.radial(st[2], 'fin', 4, 1.0);
    });
    expect(unstable.ready).toBe(true);
    expect(unstable.cautions.length).toBeGreaterThan(0);
  });
});
