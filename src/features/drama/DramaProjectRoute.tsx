import { startTransition, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactFlowProvider } from '@xyflow/react';
import { Loader2 } from 'lucide-react';
import { UiButton } from '@/components/ui';
import { useProjectStore } from '@/stores/projectStore';
import { Canvas } from '@/features/canvas/Canvas';
import { DramaProjectEditor } from './DramaProjectEditor';

/**
 * 让浏览器先画出一帧（打开中的提示），下一帧再挂载重组件。
 * 画布首屏要初始化 ReactFlow 和所有节点，直接同步挂载会把点击后的
 * 第一帧堵死，看起来像「点了没反应」。延后两帧可让加载态先出现。
 */
function usePaintedOnce(key: string) {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    setPainted(false);
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        // Canvas 首帧渲染较大，放进 transition 里可中断，不阻塞输入
        startTransition(() => setPainted(true));
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [key]);
  return painted;
}

function OpeningCanvas() {
  const { t } = useTranslation();
  return (
    <div className="absolute inset-0 flex items-center justify-center gap-2 bg-bg-dark text-sm text-text-muted">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      <span>{t('project.openingCanvas')}</span>
    </div>
  );
}

export function DramaProjectRoute({ workbenchOpen, hasDramaWorkflow, onOpenCanvas, onOpenWorkbench, onCloseProject }: {
  workbenchOpen: boolean; hasDramaWorkflow: boolean; onOpenCanvas: () => void;
  onOpenWorkbench: () => void; onCloseProject: () => void;
}) {
  return (
    <ReactFlowProvider>
      <DramaProjectRouteContent
        workbenchOpen={workbenchOpen}
        hasDramaWorkflow={hasDramaWorkflow}
        onOpenCanvas={onOpenCanvas}
        onOpenWorkbench={onOpenWorkbench}
        onCloseProject={onCloseProject}
      />
    </ReactFlowProvider>
  );
}

function DramaProjectRouteContent({ workbenchOpen, hasDramaWorkflow, onOpenCanvas, onOpenWorkbench, onCloseProject }: {
  workbenchOpen: boolean; hasDramaWorkflow: boolean; onOpenCanvas: () => void;
  onOpenWorkbench: () => void; onCloseProject: () => void;
}) {
  const { t } = useTranslation();
  const project = useProjectStore((state) => state.currentProject);
  // 工作台与画布互切时同样重置，切回画布也能先出提示再挂载
  const canvasPainted = usePaintedOnce(`${project?.id ?? ''}:${workbenchOpen ? 'editor' : 'canvas'}`);

  if (project && workbenchOpen) return <DramaProjectEditor key={project.id} project={project} onOpenCanvas={onOpenCanvas} onCloseProject={onCloseProject} />;
  if (!canvasPainted) return <OpeningCanvas />;
  return <><Canvas />{hasDramaWorkflow && <div className="absolute left-1/2 top-3 z-50 -translate-x-1/2"><UiButton onClick={onOpenWorkbench}>{t('dramaStudio.backWorkbench')}</UiButton></div>}</>;
}
