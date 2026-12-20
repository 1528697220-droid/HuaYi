import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, Trash2, X } from 'lucide-react';

import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import {
  deleteLocalProjectSnapshot,
  listLocalProjectSnapshots,
  type LocalProjectSnapshot,
} from './localProjectSnapshots';

interface LocalSnapshotsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onMessage?: (message: string) => void;
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

export function LocalSnapshotsDialog({ isOpen, onClose, onMessage }: LocalSnapshotsDialogProps) {
  const currentProject = useProjectStore((state) => state.currentProject);
  const saveCurrentProject = useProjectStore((state) => state.saveCurrentProject);
  const [snapshots, setSnapshots] = useState<LocalProjectSnapshot[]>([]);

  useEffect(() => {
    if (!isOpen || !currentProject) return;
    setSnapshots(listLocalProjectSnapshots(currentProject.id));
  }, [currentProject, isOpen]);

  if (!isOpen) return null;

  const handleRestore = (snapshot: LocalProjectSnapshot) => {
    if (!currentProject) return;
    if (!window.confirm(`确定恢复到「${snapshot.name}」吗？当前画布会被覆盖。`)) {
      return;
    }

    const canvasStore = useCanvasStore.getState();
    canvasStore.setCanvasData(snapshot.nodes, snapshot.edges, snapshot.history);
    canvasStore.setViewportState(snapshot.viewport);
    saveCurrentProject(snapshot.nodes, snapshot.edges, snapshot.viewport, snapshot.history);
    onMessage?.(`已恢复本地快照：${snapshot.name}`);
    onClose();
  };

  const handleDelete = (snapshot: LocalProjectSnapshot) => {
    if (!currentProject) return;
    if (!window.confirm(`确定删除快照「${snapshot.name}」吗？`)) {
      return;
    }
    deleteLocalProjectSnapshot(currentProject.id, snapshot.id);
    setSnapshots(listLocalProjectSnapshots(currentProject.id));
  };

  const dialog = (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-5 backdrop-blur-sm">
      <div className="flex max-h-[82vh] w-[620px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#14151a]/96 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-white/90">本地版本快照</div>
            <div className="mt-1 text-[11px] text-white/42">可将当前项目恢复到之前保存的画布版本</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white/45 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="ui-scrollbar min-h-0 flex-1 overflow-auto p-4">
          {!currentProject ? (
            <div className="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-xs text-white/42">
              请先打开一个项目。
            </div>
          ) : snapshots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 px-4 py-10 text-center text-xs text-white/42">
              暂无本地快照。点击右上角工作流面板里的“快照”即可创建。
            </div>
          ) : (
            <div className="space-y-3">
              {snapshots.map((snapshot) => (
                <div key={snapshot.id} className="rounded-xl border border-white/10 bg-white/[0.035] p-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white/86">{snapshot.name}</div>
                      <div className="mt-1 text-[11px] text-white/42">{formatDate(snapshot.createdAt)}</div>
                      <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-white/45">
                        <span className="rounded-full bg-black/22 px-2 py-1">节点 {snapshot.nodeCount}</span>
                        <span className="rounded-full bg-black/22 px-2 py-1">连线 {snapshot.edgeCount}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={() => handleRestore(snapshot)}
                        className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-black hover:bg-white/88"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        恢复
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(snapshot)}
                        className="rounded-lg border border-white/10 p-2 text-white/45 hover:bg-red-500/10 hover:text-red-300"
                        title="删除快照"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}

