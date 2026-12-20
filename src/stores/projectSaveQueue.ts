import { create } from 'zustand';
import type { Project } from './projectStore';

type Status = 'saving' | 'failed' | 'saved';
export const useProjectSaveStatus = create<Record<string, Status>>(() => ({}));

export function createProjectSaveQueue(
  write: (project: Project) => Promise<void>,
  writeViewport: (project: Project) => Promise<void> = write
) {
  const pending = new Map<string, { project: Project; viewportOnly: boolean }>();
  const active = new Map<string, Promise<boolean>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const failures = new Map<string, number>();
  const discarded = new Set<string>();
  const status = (id: string, value: Status) => {
    if (useProjectSaveStatus.getState()[id] !== value) useProjectSaveStatus.setState({ [id]: value });
  };
  function cancelTimer(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }
  function schedule(id: string, delay: number) {
    cancelTimer(id);
    const timer = setTimeout(() => {
      const run = () => {
        if (timers.get(id) !== timer) return;
        timers.delete(id);
        void flush(id);
      };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1200 });
      else run();
    }, delay);
    timers.set(id, timer);
  }
  async function flush(id: string): Promise<boolean> {
    cancelTimer(id);
    while (pending.has(id) || active.has(id)) {
      const running = active.get(id);
      if (running) {
        if (!await running) return false;
        continue;
      }
      const { project, viewportOnly } = pending.get(id)!;
      pending.delete(id);
      const job = Promise.resolve().then(() => (viewportOnly ? writeViewport : write)(project)).then(() => {
        failures.delete(id);
        if (!discarded.has(id)) status(id, pending.has(id) ? 'saving' : 'saved');
        return true;
      }).catch((error) => {
        console.error('Failed to persist project record', error);
        if (!discarded.has(id)) {
          // A newer edit always wins over the snapshot that failed.
          const newer = pending.get(id);
          // A subsequent pan must never demote a failed full save to a viewport write.
          pending.set(id, { project: newer?.project ?? project, viewportOnly: viewportOnly && (newer?.viewportOnly ?? true) });
          const attempts = (failures.get(id) ?? 0) + 1;
          failures.set(id, attempts);
          status(id, 'failed');
          if (attempts <= 4) schedule(id, 1000 * 2 ** (attempts - 1));
        }
        return false;
      }).finally(() => {
        active.delete(id);
        discarded.delete(id);
      });
      active.set(id, job);
      if (!await job) return false;
      cancelTimer(id);
    }
    return true;
  }
  return {
    enqueue(project: Project, delay: number) {
      pending.set(project.id, { project, viewportOnly: false });
      if (!failures.has(project.id)) status(project.id, 'saving');
      if (delay <= 0) void flush(project.id);
      else schedule(project.id, delay);
    },
    enqueueViewport(project: Project, delay: number) {
      const viewportOnly = pending.get(project.id)?.viewportOnly ?? true;
      pending.set(project.id, { project, viewportOnly });
      if (!failures.has(project.id)) status(project.id, 'saving');
      if (viewportOnly && !failures.has(project.id)) schedule(project.id, delay);
    },
    flush,
    async flushAll() {
      const ids = new Set([...pending.keys(), ...active.keys()]);
      const results = await Promise.all([...ids].map(flush));
      return results.every(Boolean) && !pending.size && !active.size;
    },
    hasChanges: (id: string) => pending.has(id) || active.has(id),
    discard(id: string) {
      cancelTimer(id);
      pending.delete(id);
      failures.delete(id);
      if (active.has(id)) discarded.add(id);
      return active.get(id);
    },
  };
}
