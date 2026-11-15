/** Completed missions (kept apart from the save slot: survives a new game). */
const KEY = 'rocketsim.progress.v1';

function read(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export const progress = {
  done(id: string): boolean {
    return read().includes(id);
  },
  complete(id: string): void {
    const list = read();
    if (list.includes(id)) return;
    list.push(id);
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch {
      /* private mode: progress is not kept */
    }
  },
};
