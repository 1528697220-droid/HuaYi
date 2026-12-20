import { memo, useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Layers3 } from 'lucide-react';

import { CANVAS_NODE_TYPES, type DirectorDeskNodeData } from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { useCanvasStore } from '@/stores/canvasStore';

export const DIRECTOR_DESK_OPEN_EVENT = 'huayi:open-director-desk';

interface DirectorDeskOpenEventDetail {
  instanceId: string;
  nodeId: string;
}

type DirectorDeskNodeProps = NodeProps & {
  id: string;
  data: DirectorDeskNodeData;
  selected?: boolean;
  width?: number;
  height?: number;
};

const DEFAULT_WIDTH = 500;
const DEFAULT_HEIGHT = 500;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 320;
const MAX_WIDTH = 900;
const MAX_HEIGHT = 760;

export const DirectorDeskNode = memo(({ id, data, selected, width, height }: DirectorDeskNodeProps) => {
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const title = resolveNodeDisplayName(CANVAS_NODE_TYPES.directorDesk, data);
  const description = typeof data.description === 'string' && data.description.trim()
    ? data.description.trim()
    : '在3D空间中搭建场景并进行多视角截图';
  const instanceId = useMemo(() => {
    const existing = typeof data.directorDeskInstanceId === 'string' && data.directorDeskInstanceId.trim()
      ? data.directorDeskInstanceId.trim()
      : '';
    return existing || id;
  }, [data.directorDeskInstanceId, id]);
  const resolvedWidth = Math.max(MIN_WIDTH, Math.round(width ?? DEFAULT_WIDTH));
  const resolvedHeight = Math.max(MIN_HEIGHT, Math.round(height ?? DEFAULT_HEIGHT));

  const openDirectorDesk = () => {
    if (!data.directorDeskInstanceId) {
      updateNodeData(id, { directorDeskInstanceId: instanceId });
    }
    window.dispatchEvent(new CustomEvent<DirectorDeskOpenEventDetail>(DIRECTOR_DESK_OPEN_EVENT, {
      detail: { instanceId, nodeId: id },
    }));
  };

  return (
    <div
      className={`
        group relative h-full w-full overflow-visible rounded-xl border bg-[#202020] p-0 transition-colors duration-150
        ${selected
          ? 'border-white/72 shadow-[0_0_0_1px_rgba(255,255,255,0.22)]'
          : 'border-white/45 hover:border-white/64'}
      `}
      style={{ width: resolvedWidth, height: resolvedHeight }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<Layers3 className="h-4 w-4" />}
        titleText={title}
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
      />

      <NodeResizeHandle
        minWidth={MIN_WIDTH}
        minHeight={MIN_HEIGHT}
        maxWidth={MAX_WIDTH}
        maxHeight={MAX_HEIGHT}
      />

      <Handle
        type="target"
        id="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-surface-dark !bg-accent"
      />
      <Handle
        type="source"
        id="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-surface-dark !bg-accent"
      />

      <div className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-[#202020] px-8 text-center">
        <Layers3 className="mb-10 h-14 w-14 text-white/30" strokeWidth={2.2} />
        <div className="mb-6 text-[16px] font-semibold leading-6 text-white/82">
          {description}
        </div>
        <button
          type="button"
          className="nodrag rounded-lg border border-white/10 bg-white/12 px-5 py-2 text-[15px] font-semibold text-white/72 transition-colors hover:bg-white/18 hover:text-white"
          onClick={(event) => {
            event.stopPropagation();
            openDirectorDesk();
          }}
        >
          打开导演台
        </button>
      </div>
    </div>
  );
});

DirectorDeskNode.displayName = 'DirectorDeskNode';
