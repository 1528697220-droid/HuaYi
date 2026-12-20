import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Braces, Sparkles, X } from 'lucide-react';

import { analyzeScriptApi } from '@/api/scriptAnalysisApi';
import { CANVAS_NODE_TYPES, type ScriptAnalysisNodeData } from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { collectUpstreamPayload } from '@/features/canvas/workflow/workflowData';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import { UiButton } from '@/components/ui';
import { useCanvasStore } from '@/stores/canvasStore';
import { resolveScriptTextFromPayload } from './scriptNodeUtils';
import { NodeTextModelSelect } from '@/features/canvas/ui/NodeTextModelSelect';

type ScriptAnalysisNodeProps = NodeProps & {
  id: string;
  data: ScriptAnalysisNodeData;
  selected?: boolean;
};

const MIN_WIDTH = 380;
const MIN_HEIGHT = 300;
const DEFAULT_WIDTH = 500;
const DEFAULT_HEIGHT = 420;

export const ScriptAnalysisNode = memo(({ id, data, selected, width, height }: ScriptAnalysisNodeProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const title = useMemo(() => resolveNodeDisplayName(CANVAS_NODE_TYPES.scriptAnalysis, data), [data]);
  const upstreamText = useMemo(
    () => resolveScriptTextFromPayload(collectUpstreamPayload(id, nodes, edges).texts),
    [edges, id, nodes]
  );
  const activeScriptText = data.scriptText?.trim() || upstreamText;

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (rootRef.current?.contains(target as globalThis.Node)) {
        return;
      }
      if (target?.closest('[data-canvas-editor-popover="true"]')) {
        return;
      }
      setIsEditorOpen(false);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => document.removeEventListener('mousedown', handleOutside, true);
  }, []);

  const runAnalysis = async () => {
    const scriptText = activeScriptText.trim();
    if (!scriptText) {
      updateNodeData(id, { analysisError: '请先粘贴剧本，或连接上游剧本/分段节点。' });
      return;
    }
    updateNodeData(id, { isAnalyzing: true, analysisError: null, scriptText });
    try {
      const result = await analyzeScriptApi(scriptText);
      updateNodeData(id, {
        isAnalyzing: false,
        analysisResult: result,
        content: JSON.stringify(result, null, 2),
      });
      setIsEditorOpen(false);
    } catch (error) {
      updateNodeData(id, {
        isAnalyzing: false,
        analysisError: error instanceof Error ? error.message : '剧本解析失败',
      });
    }
  };

  return (
    <div
      ref={rootRef}
      className={`group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150 ${
        selected ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]' : 'border-[rgba(255,255,255,0.22)] hover:border-[rgba(255,255,255,0.34)]'
      }`}
      style={{ width: Math.max(MIN_WIDTH, width ?? DEFAULT_WIDTH), height: Math.max(MIN_HEIGHT, height ?? DEFAULT_HEIGHT) }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<Braces className="h-4 w-4" />}
        titleText={title}
        rightSlot={
          <div className="flex items-center gap-1">
            <span className="rounded-full border border-purple-400/30 bg-purple-400/10 px-2 py-0.5 text-[10px] text-purple-200">Skill</span>
            <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="text" />
          </div>
        }
        editable
        onTitleChange={(displayName) => updateNodeData(id, { displayName })}
      />

      <div
        className="relative flex h-full w-full cursor-pointer flex-col gap-2 rounded-xl border border-white/10 bg-[#16161a]/88 p-2.5 transition-colors hover:border-accent/70"
        onClick={(event) => {
          event.stopPropagation();
          setSelectedNode(id);
          setIsEditorOpen((value) => !value);
        }}
      >
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-lg border border-purple-400/25 bg-purple-400/10 px-2 py-1 text-[10px] font-medium text-purple-200">
            结构化分析
          </span>
          <span className="min-w-0 truncate text-[10px] text-white/42">后端内置 Prompt，固定返回标准 JSON。</span>
        </div>

        <div className="ui-scrollbar nowheel min-h-0 flex-1 overflow-y-auto rounded-lg border border-white/10 bg-white/[0.04] p-2">
          {data.analysisError ? (
            <div className="text-xs leading-5 text-red-300">{data.analysisError}</div>
          ) : !data.analysisResult ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-[11px] leading-5 text-white/42">
              点击卡片打开下方编辑区，可粘贴分镜剧本或读取上游分段后生成分析。
            </div>
          ) : (
            <div className="space-y-2 text-xs leading-5">
              <div className="rounded-lg border border-white/8 bg-black/18 p-2">
                <div className="font-semibold text-white/88">{data.analysisResult.scriptTitle}</div>
                <div className="mt-1 text-white/46">{data.analysisResult.overallNarrativeAnalysis}</div>
              </div>
              {data.analysisResult.sceneListAnalysis.map((scene) => (
                <div key={scene.sceneId} className="rounded-lg border border-white/8 bg-black/18 p-2">
                  <div className="font-semibold text-accent">{scene.sceneId}</div>
                  <div className="mt-1 text-white/42">时长：{scene.duration}</div>
                  <div className="mt-1 text-white/82">{scene.sceneCoreFunction}</div>
                  <div className="mt-1 text-white/46">{scene.visualContentAnalysis}</div>
                </div>
              ))}
              <AnalysisLine label="角色形象" value={data.analysisResult.characterImageAnalysis} />
              <AnalysisLine label="节奏设计" value={data.analysisResult.rhythmDesignAnalysis} />
              <AnalysisLine label="伏笔布局" value={data.analysisResult.foreshadowLayout} />
              <AnalysisLine label="声音设计" value={data.analysisResult.audioDesign} />
              <AnalysisLine label="视觉符号" value={data.analysisResult.visualSymbol} />
            </div>
          )}
        </div>
      </div>

      {isEditorOpen ? (
        <div className="nodrag absolute left-1/2 top-full z-40 mt-2 flex min-h-[260px] w-[min(330px,calc(100vw-48px))] -translate-x-1/2 flex-col gap-2 rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#14151a]/95 p-2 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <div className="text-[12px] font-semibold text-white/88">输入分镜剧本</div>
            <button type="button" className="ml-auto rounded-lg p-1 text-white/45 hover:bg-white/10 hover:text-white" onClick={() => setIsEditorOpen(false)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <textarea
            value={data.scriptText || upstreamText}
            onChange={(event) => updateNodeData(id, { scriptText: event.target.value })}
            onMouseDown={(event) => event.stopPropagation()}
            placeholder="粘贴分镜剧本，或留空读取上游剧本分段输出。"
            className="nodrag nowheel min-h-0 flex-1 resize-none rounded-lg border border-[rgba(255,255,255,0.08)] bg-black/10 px-2.5 py-2 text-[12px] leading-5 text-white/88 outline-none placeholder:text-white/30 focus:border-accent/70"
          />
          <div className="flex shrink-0 items-center gap-1">
            <NodeTextModelSelect
              value={data.model}
              label="解析"
              onChange={(model) => updateNodeData(id, { model, analysisError: null })}
            />
            <div className="ml-auto" />
            <UiButton type="button" variant="primary" disabled={data.isAnalyzing} className="!h-6 !rounded-md !px-1.5 !text-[10px] !gap-1" onClick={() => void runAnalysis()}>
              <Sparkles className="h-3 w-3" />
              {data.isAnalyzing ? '解析中...' : '生成结构化分析'}
            </UiButton>
          </div>
        </div>
      ) : null}

      <Handle type="target" id="target" position={Position.Left} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <Handle type="source" id="source" position={Position.Right} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <NodeResizeHandle minWidth={MIN_WIDTH} minHeight={MIN_HEIGHT} maxWidth={1000} maxHeight={1000} />
    </div>
  );
});

function AnalysisLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/8 bg-black/18 p-2">
      <span className="font-semibold text-white/82">{label}：</span>
      <span className="text-white/46">{value}</span>
    </div>
  );
}

ScriptAnalysisNode.displayName = 'ScriptAnalysisNode';
