/**
 * Is the rocket allowed to roll out? Only things that make a launch
 * pointless block it (nothing to launch, no engine, no flight computer, no
 * thrust). Everything else - too heavy, unstable, an engine without fuel -
 * is allowed, because finding out what happens is how the player learns.
 *
 * Pure function, no Three.js.
 */
import type { RocketStats } from './stats';

export interface LaunchCheck {
  ready: boolean;
  /** What is missing (launch impossible). */
  blocking: string[];
  /** Problems the player may still fly with. */
  cautions: string[];
}

export function launchCheck(stats: RocketStats): LaunchCheck {
  const blocking: string[] = [];
  const cautions: string[] = [];
  if (stats.partCount === 0) {
    blocking.push('No rocket: build one on the assembly mount');
    return { ready: false, blocking, cautions };
  }
  if (!stats.hasEngine) blocking.push('No engine');
  if (!stats.hasComputer) blocking.push('No flight computer');
  if (stats.hasEngine && stats.liftoffThrust <= 0) blocking.push('No thrust at lift-off: the first engines have no fuel');
  for (const w of stats.warnings) {
    if (w.id === 'no-engine' || w.id === 'no-computer') continue;
    if (w.id === 'low-twr') {
      if (stats.liftoffThrust > 0) cautions.push(`Thrust is below weight (${stats.twr.toFixed(2)}): it will not lift off`);
      continue;
    }
    cautions.push(w.text);
  }
  return { ready: blocking.length === 0, blocking, cautions };
}
