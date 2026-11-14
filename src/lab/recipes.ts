/** Ready-made rockets: debug samples and the "suggested rocket" ghosts of the missions. */
import { TreeBuilder } from '../building/treeBuilder';
import type { RocketTree } from '../building/rocketTree';
import { getDef } from '../parts/catalog';

export type Recipe = 'small' | 'orbital' | 'heavy' | 'crew';

export function buildRecipe(kind: Recipe, makeUid?: (defId: string) => string): RocketTree {
  const b = new TreeBuilder(getDef, makeUid);
  if (kind === 'heavy') {
    const e = b.root('engine-spark');
    b.stackUp(e, ['tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'tank-kero-s', 'computer-basic', 'nose-s']);
  } else if (kind === 'small') {
    const e = b.root('engine-spark');
    const [tank] = b.stackUp(e, ['tank-kero-s', 'computer-basic', 'nose-s']);
    b.radial(tank, 'fin', 3, -1.1);
  } else {
    const e = b.root('engine-hammer');
    const top = kind === 'crew' ? ['capsule'] : ['computer-advanced', 'fairing-m'];
    const st = b.stackUp(e, ['tank-kero-m', 'tank-kero-m', 'sep-stack-m', 'engine-frost', 'tank-hydro-m', ...top]);
    b.radial(st[0], 'fin', 4, -2.0, Math.PI / 4);
    const seps = b.radial(st[0], 'sep-radial', 2, 0.6, Math.PI / 2);
    seps.forEach((sp) => {
      const [th] = b.radial(sp, 'engine-thumper', 1, 0);
      b.stack(th, 'nose-s');
    });
    b.radial(st[4], 'rcs', 4, 2.4, Math.PI / 4);
    if (kind !== 'crew') b.stack(st[6], 'sat-small');
  }
  return b.tree;
}
