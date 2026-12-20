import { isTauri } from '@tauri-apps/api/core';
import { projectSaves, useProjectStore } from '@/stores/projectStore';
import { serializeProjectBackup } from './projectBackup';

let capture: (() => void) | undefined;

export function registerCanvasCapture(callback: () => void) {
  capture = callback;
  return () => { if (capture === callback) capture = undefined; };
}

export async function saveBeforeExit() {
  const projectId = useProjectStore.getState().currentProjectId;
  // Cover changes made during an in-flight write, including the canvas debounce window.
  for (;;) {
    capture?.();
    const snapshot = useProjectStore.getState().currentProject;
    if (!await projectSaves.flushAll()) return false;
    if (useProjectStore.getState().currentProjectId !== projectId) return false;
    capture?.();
    if (snapshot === useProjectStore.getState().currentProject && (!projectId || !projectSaves.hasChanges(projectId))) return true;
  }
}

export function installProjectSaveGuard() {
  const onUnload = (event: BeforeUnloadEvent) => {
    capture?.();
    const id = useProjectStore.getState().currentProjectId;
    if (!isTauri() && id && projectSaves.hasChanges(id)) {
      event.preventDefault();
      event.returnValue = true;
    }
  };
  window.addEventListener('beforeunload', onUnload);
  let disposed = false;
  let closing = false;
  let unlisten: (() => void) | undefined;
  if (isTauri()) {
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      if (disposed) return;
      unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
        if (closing || disposed) { event.preventDefault(); return; }
        closing = true;
        try {
          if (!await saveBeforeExit()) event.preventDefault();
        } catch (error) {
          event.preventDefault();
          console.error('Could not save before window close', error);
        } finally {
          closing = false;
        }
      });
      if (disposed) unlisten();
    }).catch((error) => console.error('Could not register window close handler', error));
  }
  return () => {
    disposed = true;
    unlisten?.();
    window.removeEventListener('beforeunload', onUnload);
  };
}

export function downloadProjectBackup() {
  capture?.();
  const project = useProjectStore.getState().currentProject;
  if (!project) return;
  const blob = new Blob([serializeProjectBackup(project)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${project.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 64)}-${Date.now()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
