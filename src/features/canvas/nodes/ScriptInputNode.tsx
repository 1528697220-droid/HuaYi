import { memo, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Expand, FileText, Minimize2, Upload } from 'lucide-react';

import {
  CANVAS_NODE_TYPES,
  type ScriptInputNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import { useCanvasStore } from '@/stores/canvasStore';
import {
  buildScriptInputOutput,
  countScriptCharacters,
  resolveScriptTextFromPayload,
} from './scriptNodeUtils';
import { collectUpstreamPayload } from '@/features/canvas/workflow/workflowData';

type ScriptInputNodeProps = NodeProps & {
  id: string;
  data: ScriptInputNodeData;
  selected?: boolean;
};

const MIN_WIDTH = 360;
const MIN_HEIGHT = 300;
const DEFAULT_WIDTH = 460;
const DEFAULT_HEIGHT = 380;

export const ScriptInputNode = memo(({ id, data, selected, width, height }: ScriptInputNodeProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isEditorExpanded, setIsEditorExpanded] = useState(false);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const upstreamText = useMemo(
    () => resolveScriptTextFromPayload(collectUpstreamPayload(id, nodes, edges).texts),
    [edges, id, nodes]
  );
  const scriptTitle = data.scriptTitle ?? '';
  const scriptText = data.scriptText || upstreamText || '';
  const wordCount = useMemo(() => countScriptCharacters(scriptText), [scriptText]);
  const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(CANVAS_NODE_TYPES.scriptInput, data),
    [data]
  );

  const commitOutput = (nextTitle: string, nextText: string) => {
    const output = buildScriptInputOutput(nextTitle, nextText);
    updateNodeData(id, {
      scriptTitle: nextTitle,
      scriptText: nextText,
      wordCount: output.wordCount,
      content: JSON.stringify(output, null, 2),
      structuredScript: null,
      structuredScriptError: null,
      structuredScriptUpdatedAt: null,
    });
  };

  const handleScriptFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const fallbackTitle = scriptTitle.trim() || file.name.replace(/\.[^.]+$/u, '');
      const parsed = parseUploadedScriptText(text);
      commitOutput(parsed.title || fallbackTitle, parsed.scriptText || text);
    } finally {
      event.target.value = '';
    }
  };

  return (
    <div
      className={`group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150 ${
        selected ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]' : 'border-white/20 hover:border-white/35'
      }`}
      style={{
        width: Math.max(MIN_WIDTH, width ?? DEFAULT_WIDTH),
        height: Math.max(MIN_HEIGHT, height ?? DEFAULT_HEIGHT),
      }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<FileText className="h-4 w-4" />}
        titleText={resolvedTitle}
        rightSlot={
          <div className="flex items-center gap-1">
            <span className="rounded-full border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-white/50">{wordCount} 字</span>
            <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="text" />
          </div>
        }
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
      />

      <div className="relative flex h-full w-full flex-col rounded-xl border border-white/10 bg-[#16161a]/88 transition-colors hover:border-accent/70">
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-2.5">
          {!isEditorExpanded ? (
          <label className="space-y-1">
            <span className="text-[10px] font-medium text-white/42">剧本标题</span>
            <input
              value={scriptTitle}
              onChange={(event) => commitOutput(event.target.value, scriptText)}
              onMouseDown={(event) => event.stopPropagation()}
              placeholder="请输入剧本标题"
              className="nodrag nowheel h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 text-[12px] text-white/90 outline-none placeholder:text-white/28 focus:border-accent/70"
            />
          </label>
          ) : null}


          <label className="flex min-h-0 flex-1 flex-col space-y-1">
            {!isEditorExpanded ? (
            <span className="flex items-center justify-between gap-2 text-[10px] font-medium text-white/42">
              <span>剧本原文</span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  className="nodrag inline-flex h-6 w-6 items-center justify-center rounded-md text-white/42 transition-colors hover:bg-white/[0.08] hover:text-white"
                  title="放大原文"
                  aria-label="放大原文"
                  onClick={(event) => {
                    event.stopPropagation();
                    setIsEditorExpanded(true);
                  }}
                >
                  <Expand className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="nodrag inline-flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.055] px-1.5 text-[10px] text-white/56 transition-colors hover:border-accent/50 hover:bg-white/[0.08] hover:text-white"
                  title="上传 txt/md/json 剧本文件"
                  onClick={(event) => {
                    event.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                >
                  <Upload className="h-3 w-3" />
                  上传剧本
                </button>
              </span>
            </span>
            ) : (
            <span className="flex items-center justify-between gap-2 text-[10px] font-medium text-white/42">
              <span>剧本原文</span>
              <button
                type="button"
                className="nodrag inline-flex h-6 w-6 items-center justify-center rounded-md text-white/42 transition-colors hover:bg-white/[0.08] hover:text-white"
                title="收起原文"
                aria-label="收起原文"
                onClick={(event) => {
                  event.stopPropagation();
                  setIsEditorExpanded(false);
                }}
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
            </span>
            )}
            <textarea
              value={scriptText}
              onChange={(event) => commitOutput(scriptTitle, event.target.value)}
              onMouseDown={(event) => event.stopPropagation()}
              placeholder="在这里粘贴或手动输入剧本原文，也可以连接左侧文本节点自动读取上游内容。"
              className={`prompt-editor-scrollbar nodrag nowheel min-h-0 flex-1 resize-none text-white/90 outline-none placeholder:text-white/28 ${
                isEditorExpanded
                  ? 'border-none bg-transparent px-3 py-2 text-[13px] leading-6'
                  : 'rounded-lg border border-white/10 bg-white/[0.055] px-2.5 py-2 text-[12px] leading-5 focus:border-accent/70'
              }`}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json"
              className="hidden"
              onChange={(event) => {
                void handleScriptFileChange(event);
              }}
            />
          </label>
        </div>
      </div>

      <Handle type="target" id="target" position={Position.Left} className="!h-2.5 !w-2.5 !border-surface-dark !bg-accent" />
      <Handle type="source" id="source" position={Position.Right} className="!h-2.5 !w-2.5 !border-surface-dark !bg-accent" />
      <NodeResizeHandle minWidth={MIN_WIDTH} minHeight={MIN_HEIGHT} maxWidth={900} maxHeight={900} />
    </div>
  );
});

function parseUploadedScriptText(text: string): { title: string; scriptText: string } {
  try {
    const value = JSON.parse(text) as Record<string, unknown> | null;
    if (!value || typeof value !== 'object') {
      return { title: '', scriptText: text };
    }
    const title = [value.title, value.scriptTitle, value.name]
      .find((item): item is string => typeof item === 'string' && item.trim().length > 0)
      ?.trim() ?? '';
    const scriptText = [value.scriptText, value.text, value.content, value.rawText]
      .find((item): item is string => typeof item === 'string' && item.trim().length > 0)
      ?? text;
    return { title, scriptText };
  } catch {
    return { title: '', scriptText: text };
  }
}

ScriptInputNode.displayName = 'ScriptInputNode';


