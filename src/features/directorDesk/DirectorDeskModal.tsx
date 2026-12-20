import { useEffect } from 'react';
import { X } from 'lucide-react';
import { DirectorDeskShell } from './app/layout/DirectorDeskShell';
import { DirectorCanvas } from './editor/canvas/DirectorCanvas';
import { initDirectorDeskHostBridge, clearDirectorDeskHostBridge, importHostPanorama } from './editor/io/hostBridge';
import { useDirectorStore } from './editor/store/directorStore';
import './styles.css';

function isEditableShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;

  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export interface DirectorDeskModalProps {
  open: boolean;
  instanceId?: string | null;
  panorama?: {
    edgeId?: string;
    sourceNodeId?: string;
    imageUrl: string;
    fileName?: string | null;
  } | null;
  onClose: () => void;
}

export function DirectorDeskModal({ open, instanceId, panorama, onClose }: DirectorDeskModalProps) {
  const viewMode = useDirectorStore((state) => state.viewMode);
  const setViewMode = useDirectorStore((state) => state.setViewMode);

  useEffect(() => {
    if (!open) return;
    initDirectorDeskHostBridge();
    useDirectorStore.getState().openScopedScene(instanceId || null);
    return () => {
      clearDirectorDeskHostBridge();
    };
  }, [instanceId, open]);

  useEffect(() => {
    if (!open || !panorama?.imageUrl) return;
    const { project } = useDirectorStore.getState();
    const currentPanorama = project.panoramaAssetId
      ? project.assets.find((asset) => asset.id === project.panoramaAssetId)
      : null;
    if (currentPanorama?.url === panorama.imageUrl) {
      return;
    }
    importHostPanorama(panorama);
  }, [open, panorama?.edgeId, panorama?.sourceNodeId, panorama?.imageUrl, panorama?.fileName]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isEditableShortcutTarget(event.target)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      const key = event.key.toLowerCase();
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (key === 't') {
          event.preventDefault();
          useDirectorStore.getState().setTransformMode('translate');
          return;
        }
        if (key === 'r') {
          event.preventDefault();
          useDirectorStore.getState().setTransformMode('rotate');
          return;
        }
        if (key === 's') {
          event.preventDefault();
          useDirectorStore.getState().setTransformMode('scale');
          return;
        }
      }

      if (!event.metaKey && !event.ctrlKey) return;

      if (key === 'c') {
        event.preventDefault();
        useDirectorStore.getState().copySelectedObjects();
        return;
      }

      if (key === 'v') {
        event.preventDefault();
        useDirectorStore.getState().pasteClipboardObjects();
        return;
      }

      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        useDirectorStore.getState().undo();
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className="director-desk-modal fixed inset-0 z-[120] bg-[#080809] text-white">
      <div className="director-desk-root app-shell h-full min-h-0">
        <header className="top-bar">
          <div className="top-bar-left">
            <h1 className="top-bar-title">3D导演台</h1>
          </div>
          <div className="top-bar-center">
            <div className="mode-toggle ui-segmented" role="group" aria-label="视角切换">
              <button
                className={`mode-toggle-button ui-segmented-item ${viewMode === 'director' ? 'ui-segmented-item-active' : ''}`}
                aria-pressed={viewMode === 'director'}
                type="button"
                onClick={() => setViewMode('director')}
              >
                导演视角
              </button>
              <button
                className={`mode-toggle-button ui-segmented-item ${viewMode === 'camera' ? 'ui-segmented-item-active' : ''}`}
                aria-pressed={viewMode === 'camera'}
                type="button"
                onClick={() => setViewMode('camera')}
              >
                机位视角
              </button>
            </div>
          </div>
          <div className="top-bar-actions">
            <button
              className="top-bar-action-button"
              type="button"
              aria-label="关闭"
              title="关闭"
              onClick={onClose}
            >
              <X aria-hidden="true" size={16} strokeWidth={1.8} />
            </button>
          </div>
        </header>
        <DirectorDeskShell>
          <DirectorCanvas />
        </DirectorDeskShell>
      </div>
    </div>
  );
}
