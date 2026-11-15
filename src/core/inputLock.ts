/** Global input lock: while set (cutscenes, fades) all lasers, hover labels and interaction overlays hide. */
const reasons = new Set<string>();

export const inputLock = {
  get locked(): boolean {
    return reasons.size > 0;
  },
  lock(reason: string): void {
    reasons.add(reason);
  },
  unlock(reason: string): void {
    reasons.delete(reason);
  },
  set(reason: string, on: boolean): void {
    if (on) reasons.add(reason);
    else reasons.delete(reason);
  },
  clear(): void {
    reasons.clear();
  },
};
