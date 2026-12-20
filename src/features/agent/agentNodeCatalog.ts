import {
  CANVAS_NODE_TYPES,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';
import {
  getNodeDefinition,
  isAgentCreatableNodeType,
} from '@/features/canvas/domain/nodeRegistry';
import type { AgentToolName } from './types';

export interface AgentNodeCatalogEntry {
  tool: Extract<AgentToolName, `create_${string}_node`>;
  nodeType: CanvasNodeType;
  label: string;
}

const AGENT_NODE_CATALOG: AgentNodeCatalogEntry[] = [
  { tool: 'create_upload_node', nodeType: CANVAS_NODE_TYPES.upload, label: '上传素材' },
  { tool: 'create_text_node', nodeType: CANVAS_NODE_TYPES.textGen, label: '文本生成' },
  { tool: 'create_image_node', nodeType: CANVAS_NODE_TYPES.imageEdit, label: '图片生成' },
  { tool: 'create_video_node', nodeType: CANVAS_NODE_TYPES.videoGen, label: '视频生成' },
  { tool: 'create_audio_node', nodeType: CANVAS_NODE_TYPES.audioGen, label: '音频生成' },
  { tool: 'create_script_input_node', nodeType: CANVAS_NODE_TYPES.scriptInput, label: '剧本上传' },
  { tool: 'create_script_segment_node', nodeType: CANVAS_NODE_TYPES.scriptSegment, label: '剧本分段' },
  { tool: 'create_subject_extract_node', nodeType: CANVAS_NODE_TYPES.subjectExtract, label: '主体提取' },
  { tool: 'create_script_analysis_node', nodeType: CANVAS_NODE_TYPES.scriptAnalysis, label: '剧本分析' },
  { tool: 'create_director_desk_node', nodeType: CANVAS_NODE_TYPES.directorDesk, label: '3D 导演台' },
  { tool: 'create_text_annotation_node', nodeType: CANVAS_NODE_TYPES.textAnnotation, label: '文本标注' },
  { tool: 'create_storyboard_gen_node', nodeType: CANVAS_NODE_TYPES.storyboardGen, label: '故事板生成' },
];

const AGENT_NODE_BY_TOOL = new Map<AgentNodeCatalogEntry['tool'], AgentNodeCatalogEntry>(
  AGENT_NODE_CATALOG.map((entry) => [entry.tool, entry])
);

const LEGACY_TOOL_ALIASES: Partial<Record<AgentToolName, AgentNodeCatalogEntry['tool']>> = {
  create_storyboard_node: 'create_storyboard_gen_node',
};

export function getAgentNodeCatalog(): readonly AgentNodeCatalogEntry[] {
  return AGENT_NODE_CATALOG;
}

export function getAgentNodeToolNames(): AgentNodeCatalogEntry['tool'][] {
  return AGENT_NODE_CATALOG.map((entry) => entry.tool);
}

export function normalizeAgentTool(tool: AgentToolName): AgentToolName {
  return LEGACY_TOOL_ALIASES[tool] ?? tool;
}

export function getAgentNodeDefinition(
  tool: AgentToolName
): AgentNodeCatalogEntry | null {
  const normalizedTool = normalizeAgentTool(tool);
  if (!normalizedTool.startsWith('create_')) return null;
  const entry = AGENT_NODE_BY_TOOL.get(normalizedTool as AgentNodeCatalogEntry['tool']);
  if (!entry) return null;
  const registryDefinition = getNodeDefinition(entry.nodeType);
  if (!registryDefinition || !isAgentCreatableNodeType(entry.nodeType)) {
    return null;
  }
  return entry;
}

export function isAgentNodeTool(tool: AgentToolName): boolean {
  return getAgentNodeDefinition(tool) !== null;
}

