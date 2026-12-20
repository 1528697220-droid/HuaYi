import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  Download,
  Film,
  FileDown,
  FileUp,
  History,
  Image,
  Layers3,
  Save,
  Server,
  Settings2,
  Sparkles,
} from 'lucide-react';

import { UiButton } from '@/components/ui';
import {
  CANVAS_NODE_TYPES,
  type CanvasNode,
  type CanvasNodeData,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';
import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import { createLocalProjectSnapshot } from '@/features/project/localProjectSnapshots';
import { LocalSnapshotsDialog } from '@/features/project/LocalSnapshotsDialog';
import {
  createLocalProjectFilePayload,
  downloadLocalProjectJson,
  parseLocalProjectJsonFile,
} from '@/features/project/localProjectFiles';
import { SystemStatusDialog } from '@/features/system/SystemStatusDialog';
import { ComposeExportHistoryDialog } from './workflow/ComposeExportHistoryDialog';
import { DramaProjectSettingsDialog } from './DramaProjectSettingsDialog';

export function DramaTopBar() {
  const [message, setMessage] = useState<string | null>(null);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [showSystemStatus, setShowSystemStatus] = useState(false);
  const [showExportHistory, setShowExportHistory] = useState(false);
  const [showProjectSettings, setShowProjectSettings] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const setCanvasData = useCanvasStore((state) => state.setCanvasData);
  const setViewportState = useCanvasStore((state) => state.setViewportState);
  const addNode = useCanvasStore((state) => state.addNode);
  const getCurrentProject = useProjectStore((state) => state.getCurrentProject);
  const saveCurrentProject = useProjectStore((state) => state.saveCurrentProject);
  const importLocalProject = useProjectStore((state) => state.importLocalProject);
  const project = getCurrentProject();
  const stats = summarizeDramaProject(nodes);
  const updatedAtLabel = project?.updatedAt ? formatRelativeTime(project.updatedAt) : '未保存';

  const handleSave = () => {
    if (!project) {
      setMessage('请先打开一个项目。');
      return;
    }
    saveCurrentProject(
      useCanvasStore.getState().nodes,
      useCanvasStore.getState().edges,
      useCanvasStore.getState().currentViewport,
      useCanvasStore.getState().history
    );
    setMessage('已保存项目。');
  };

  const handleSnapshot = () => {
    if (!project) {
      setMessage('请先打开一个项目。');
      return;
    }
    const state = useCanvasStore.getState();
    saveCurrentProject(state.nodes, state.edges, state.currentViewport, state.history);
    const snapshot = createLocalProjectSnapshot({
      projectId: project.id,
      nodes: state.nodes,
      edges: state.edges,
      viewport: state.currentViewport,
      history: state.history,
    });
    setMessage(`已创建快照：${snapshot.name}`);
  };

  const handleExportProjectJson = () => {
    if (!project) {
      setMessage('请先打开一个项目。');
      return;
    }
    const state = useCanvasStore.getState();
    saveCurrentProject(state.nodes, state.edges, state.currentViewport, state.history);
    const payload = createLocalProjectFilePayload({
      name: project.name,
      nodes: state.nodes,
      edges: state.edges,
      viewport: state.currentViewport,
      history: state.history,
    });
    downloadLocalProjectJson(payload);
    setMessage('已导出本地项目 JSON。');
  };

  const handleImportProjectJson = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    try {
      const parsed = await parseLocalProjectJsonFile(file);
      const importedName = `${parsed.name}（导入）`;
      importLocalProject({
        ...parsed,
        name: importedName,
      });
      setCanvasData(parsed.nodes, parsed.edges, parsed.history);
      setViewportState(parsed.viewport);
      setMessage(`已导入本地项目：${importedName}`);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      setMessage(`导入失败：${errorMessage}`);
    }
  };

  const handleAddProjectSettingsNode = (
    type: CanvasNodeType,
    data?: Partial<CanvasNodeData>
  ) => {
    const position = {
      x: 80 + nodes.length * 24,
      y: 120 + nodes.length * 16,
    };
    addNode(type, position, data);
  };

  return (
    <div className="pointer-events-auto absolute left-[280px] right-[360px] top-4 z-30 flex min-w-[560px] items-center justify-between gap-3 rounded-2xl border border-border-dark bg-surface-dark/95 px-4 py-2.5 shadow-2xl backdrop-blur">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <Sparkles className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <div className="truncate text-sm font-semibold text-text-dark">{project?.name ?? '短剧 AI 画布'}</div>
            <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-text-muted">
              {updatedAtLabel}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
            <ProjectStatChip icon={<Layers3 className="h-3 w-3" />} label={`${nodes.length} 节点`} />
            <ProjectStatChip icon={<Film className="h-3 w-3" />} label={`${stats.shotCount} 镜头`} />
            <ProjectStatChip icon={<Image className="h-3 w-3" />} label={`${stats.assetCount} 素材`} />
            <span>{edges.length} 条连线</span>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {message ? <div className="max-w-[180px] truncate text-xs text-accent" title={message}>{message}</div> : null}
        <UiButton type="button" size="sm" onClick={handleSave} className="gap-1">
          <Save className="h-3.5 w-3.5" /> 保存
        </UiButton>
        <UiButton type="button" size="sm" onClick={handleSnapshot} className="gap-1">
          <History className="h-3.5 w-3.5" /> 快照
        </UiButton>
        <UiButton type="button" size="sm" onClick={handleExportProjectJson} className="gap-1">
          <FileDown className="h-3.5 w-3.5" /> 备份
        </UiButton>
        <UiButton type="button" size="sm" onClick={() => importInputRef.current?.click()} className="gap-1">
          <FileUp className="h-3.5 w-3.5" /> 导入
        </UiButton>
        <UiButton type="button" size="sm" onClick={() => setShowSnapshots(true)} className="gap-1">
          <History className="h-3.5 w-3.5" /> 版本
        </UiButton>
        <UiButton type="button" size="sm" onClick={() => setShowProjectSettings(true)} className="gap-1">
          <Settings2 className="h-3.5 w-3.5" /> 设置
        </UiButton>
        <UiButton type="button" size="sm" onClick={() => setShowExportHistory(true)} className="gap-1">
          <Download className="h-3.5 w-3.5" /> 导出
        </UiButton>
        <UiButton type="button" size="sm" onClick={() => setShowSystemStatus(true)} className="gap-1">
          <Server className="h-3.5 w-3.5" /> 状态
        </UiButton>
      </div>

      <LocalSnapshotsDialog
        isOpen={showSnapshots}
        onClose={() => setShowSnapshots(false)}
        onMessage={setMessage}
      />
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => void handleImportProjectJson(event)}
      />
      <SystemStatusDialog isOpen={showSystemStatus} onClose={() => setShowSystemStatus(false)} />
      <ComposeExportHistoryDialog isOpen={showExportHistory} onClose={() => setShowExportHistory(false)} />
      <DramaProjectSettingsDialog
        isOpen={showProjectSettings}
        defaultTitle={project?.name ?? '短剧 AI 画布'}
        onClose={() => setShowProjectSettings(false)}
        onAddNode={handleAddProjectSettingsNode}
        onMessage={setMessage}
      />
    </div>
  );
}

function ProjectStatChip({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-bg-dark px-1.5 py-0.5 text-[11px] text-text-muted">
      {icon}
      {label}
    </span>
  );
}

function summarizeDramaProject(nodes: CanvasNode[]): {
  shotCount: number;
  assetCount: number;
} {
  let shotCount = 0;
  const seenAssets = new Set<string>();

  for (const node of nodes) {
    const data = node.data as Record<string, unknown>;
    if (node.type === CANVAS_NODE_TYPES.storyboardGen) {
      const rows = typeof data.gridRows === 'number' ? data.gridRows : 0;
      const cols = typeof data.gridCols === 'number' ? data.gridCols : 0;
      const frames = Array.isArray(data.frames) ? data.frames.length : 0;
      shotCount += Math.max(frames, rows * cols);
    } else if (node.type === CANVAS_NODE_TYPES.storyboardSplit && Array.isArray(data.frames)) {
      shotCount += data.frames.length;
    } else if (node.type === CANVAS_NODE_TYPES.videoGen || node.type === CANVAS_NODE_TYPES.exportImage) {
      if (
        (typeof data.videoUrl === 'string' && data.videoUrl.trim()) ||
        (typeof data.imageUrl === 'string' && data.imageUrl.trim())
      ) {
        shotCount += 1;
      }
    }

    collectAssetUrl(data.imageUrl, seenAssets);
    collectAssetUrl(data.videoUrl, seenAssets);
    collectAssetUrl(data.previewImageUrl, seenAssets);
    collectAssetUrl(data.audioUrl, seenAssets);
    collectAssetUrl(data.exportedVideoUrl, seenAssets);
    if (Array.isArray(data.referenceImages)) {
      data.referenceImages.forEach((item) => collectAssetUrl(item, seenAssets));
    }
    if (Array.isArray(data.frames)) {
      data.frames.forEach((frame) => {
        if (frame && typeof frame === 'object') {
          const record = frame as Record<string, unknown>;
          collectAssetUrl(record.imageUrl, seenAssets);
          collectAssetUrl(record.previewImageUrl, seenAssets);
        }
      });
    }
  }

  return {
    shotCount,
    assetCount: seenAssets.size,
  };
}

function collectAssetUrl(value: unknown, target: Set<string>): void {
  if (typeof value === 'string' && value.trim()) {
    target.add(value.trim());
  }
}

function formatRelativeTime(timestamp: number): string {
  const deltaSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (deltaSeconds < 60) {
    return '刚刚保存';
  }
  const deltaMinutes = Math.floor(deltaSeconds / 60);
  if (deltaMinutes < 60) {
    return `${deltaMinutes} 分钟前`;
  }
  const deltaHours = Math.floor(deltaMinutes / 60);
  if (deltaHours < 24) {
    return `${deltaHours} 小时前`;
  }
  return new Date(timestamp).toLocaleDateString();
}

