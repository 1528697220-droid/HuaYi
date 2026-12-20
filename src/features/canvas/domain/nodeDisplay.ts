import {
  CANVAS_NODE_TYPES,
  type CanvasNodeData,
  type CanvasNodeType,
  type ExportImageNodeResultKind,
} from './canvasNodes';

export const DEFAULT_NODE_DISPLAY_NAME: Record<CanvasNodeType, string> = {
  [CANVAS_NODE_TYPES.upload]: '上传素材',
  [CANVAS_NODE_TYPES.imageEdit]: 'AI 图片',
  [CANVAS_NODE_TYPES.exportImage]: '结果素材',
  [CANVAS_NODE_TYPES.textAnnotation]: '文本注释',
  [CANVAS_NODE_TYPES.group]: '分组',
  [CANVAS_NODE_TYPES.storyboardSplit]: '切片结果',
  [CANVAS_NODE_TYPES.storyboardGen]: '分镜生成',
  [CANVAS_NODE_TYPES.textGen]: 'AI 文本',
  [CANVAS_NODE_TYPES.videoGen]: 'AI 视频',
  [CANVAS_NODE_TYPES.audioGen]: 'AI 音频',
  [CANVAS_NODE_TYPES.scriptInput]: '剧本上传',
  [CANVAS_NODE_TYPES.scriptSegment]: '剧本分段',
  [CANVAS_NODE_TYPES.storyboardPrompt]: '分镜脚本',
  [CANVAS_NODE_TYPES.scriptAnalysis]: '剧本解析 Skill',
  [CANVAS_NODE_TYPES.subjectExtract]: '主体提取',
  [CANVAS_NODE_TYPES.directorDesk]: '导演台',
};

export const EXPORT_RESULT_DISPLAY_NAME: Record<ExportImageNodeResultKind, string> = {
  generic: '结果图片',
  video: '视频素材',
  storyboardGenOutput: '分镜输出',
  storyboardSplitExport: '切片导出',
  storyboardFrameEdit: '分镜帧',
};

function resolveExportResultDefault(data: Partial<CanvasNodeData>): string {
  const resultKind = (data as { resultKind?: ExportImageNodeResultKind }).resultKind ?? 'generic';
  return EXPORT_RESULT_DISPLAY_NAME[resultKind];
}

export function getDefaultNodeDisplayName(type: CanvasNodeType, data: Partial<CanvasNodeData>): string {
  if (type === CANVAS_NODE_TYPES.exportImage) {
    return resolveExportResultDefault(data);
  }
  return DEFAULT_NODE_DISPLAY_NAME[type];
}

export function resolveNodeDisplayName(type: CanvasNodeType, data: Partial<CanvasNodeData>): string {
  const customTitle = typeof data.displayName === 'string' ? data.displayName.trim() : '';
  if (customTitle) {
    if (type === CANVAS_NODE_TYPES.imageEdit && (customTitle === '图像卡' || customTitle === '角色图片')) {
      return '图片';
    }
    if (type === CANVAS_NODE_TYPES.storyboardPrompt && customTitle === '分镜提示词') {
      return DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.storyboardPrompt];
    }
    return customTitle;
  }

  if (type === CANVAS_NODE_TYPES.group) {
    const legacyLabel = typeof (data as { label?: string }).label === 'string'
      ? (data as { label?: string }).label?.trim()
      : '';
    if (legacyLabel) {
      return legacyLabel;
    }
  }

  return getDefaultNodeDisplayName(type, data);
}

export function isNodeUsingDefaultDisplayName(type: CanvasNodeType, data: Partial<CanvasNodeData>): boolean {
  const customTitle = typeof data.displayName === 'string' ? data.displayName.trim() : '';
  if (!customTitle) {
    return true;
  }
  return customTitle === getDefaultNodeDisplayName(type, data);
}
