import { CANVAS_NODE_TYPES, type CanvasNode, type CanvasNodeType } from '@/features/canvas/domain/canvasNodes';

export type AgentMessageRole = 'user' | 'assistant' | 'system';
export type AgentStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
export type AgentGenerationMode = 'manual' | 'auto';
export type AgentAttachmentType = 'image' | 'video' | 'audio' | 'file';

export type AgentToolName =
  | 'inspect_canvas'
  | 'create_upload_node'
  | 'create_text_node'
  | 'create_image_node'
  | 'create_video_node'
  | 'create_audio_node'
  | 'create_script_input_node'
  | 'create_script_segment_node'
  | 'create_subject_extract_node'
  | 'create_script_analysis_node'
  | 'create_director_desk_node'
  | 'create_text_annotation_node'
  | 'create_storyboard_gen_node'
  | 'create_storyboard_prompt_node'
  | 'create_storyboard_node'
  | 'connect_nodes'
  | 'run_workflow'
  | 'arrange_nodes';

export interface AgentMessage {
  id: string;
  role: AgentMessageRole;
  content: string;
  createdAt: number;
}

export interface AgentAttachment {
  id: string;
  name: string;
  type: AgentAttachmentType;
  source: string;
  mimeType?: string;
  size?: number;
  assetId?: string;
}

export interface AgentConversationRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: AgentMessage[];
  plan: AgentPlan | null;
  modelId: string;
  imageModelId?: string;
  videoModelId?: string;
  audioModelId?: string;
  generationMode?: AgentGenerationMode;
  attachments?: AgentAttachment[];
  skillId?: string;
}

export interface AgentPlanStep {
  id: string;
  tool: AgentToolName;
  title: string;
  description: string;
  args: Record<string, unknown>;
  status: AgentStepStatus;
  nodeIds: string[];
  error?: string | null;
}

export interface AgentPlan {
  scope?: { projectId: string; canvasId: string };
  id: string;
  task: string;
  createdAt: number;
  steps: AgentPlanStep[];
  createdNodeIds?: string[];
  skillId?: string;
}

export interface AgentProjectState {
  messages: AgentMessage[];
  plan: AgentPlan | null;
  modelId: string;
  conversationHistory: AgentConversationRecord[];
  imageModelId: string;
  videoModelId: string;
  audioModelId: string;
  generationMode: AgentGenerationMode;
  attachments: AgentAttachment[];
  skillId: string;
}

export interface AgentCanvasNodeContext {
  id: string;
  type: CanvasNodeType;
  position: { x: number; y: number };
  displayName: string;
  prompt?: string;
  content?: string;
  hasImage: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
  /** 节点关键参数与状态摘要（模型、比例、时长、分段/素材/分镜数量等）。 */
  summary?: string;
  status?: string;
  upstream?: string[];
  downstream?: string[];
}

export interface AgentCanvasContext {
  projectName?: string;
  canvasName?: string;
  canvasCount?: number;
  selectedNodeIds: string[];
  nodes: AgentCanvasNodeContext[];
  edges: Array<{
    source: string;
    target: string;
  }>;
  attachments: Array<Pick<AgentAttachment, 'id' | 'name' | 'type' | 'mimeType' | 'size' | 'assetId'>>;
}

/** 传给规划器的对话记忆上下文：本轮会话、上一轮计划与项目里的历史会话摘要。 */
export interface AgentConversationContext {
  messages: Array<Pick<AgentMessage, 'role' | 'content'>>;
  plan?: AgentPlan | null;
  previousConversations?: Array<{ title: string; messages: Array<Pick<AgentMessage, 'role' | 'content'>> }>;
}

export interface AgentExecutionResult {
  nodeIds?: string[];
  message?: string;
}

export interface AgentExecutionContext {
  signal?: AbortSignal;
  getCanvasContext: () => AgentCanvasContext;
  addNode: (
    type: CanvasNodeType,
    data: Record<string, unknown>,
    sourceNodeIds?: string[]
  ) => string;
  addEdge: (source: string, target: string) => string | null;
  runWorkflow: (nodeIds?: string[]) => Promise<void>;
  arrangeNodes: (nodeIds: string[]) => void;
}

export function createEmptyAgentProjectState(): AgentProjectState {
  return {
    messages: [],
    plan: null,
    modelId: '',
    conversationHistory: [],
    imageModelId: '',
    videoModelId: '',
    audioModelId: '',
    generationMode: 'manual',
    attachments: [],
    skillId: '',
  };
}

function shortText(value: unknown, max: number): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function countOf(value: unknown): number | undefined {
  return Array.isArray(value) && value.length > 0 ? value.length : undefined;
}

function namesOf(value: unknown, key: string, limit: number): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value
    .map(item => (item && typeof item === 'object' ? shortText((item as Record<string, unknown>)[key], 40) : undefined))
    .filter((name): name is string => Boolean(name));
  if (!names.length) return undefined;
  const shown = names.slice(0, limit).join('、');
  return names.length > limit ? `${shown} 等 ${names.length} 个` : shown;
}

function describeNodeData(type: CanvasNodeType, data: Record<string, unknown>) {
  const parts: string[] = [];
  const add = (label: string, value: unknown, max = 80) => {
    const text = shortText(value, max);
    if (text) parts.push(`${label}:${text}`);
  };
  switch (type) {
    case CANVAS_NODE_TYPES.upload:
      add('媒体类型', data.mediaType);
      add('来源文件', data.sourceFileName);
      add('比例', data.aspectRatio);
      break;
    case CANVAS_NODE_TYPES.imageEdit:
      add('模型', data.model);
      add('比例', data.requestAspectRatio ?? data.aspectRatio);
      add('分辨率', data.size);
      add('参考图数', countOf(data.referenceImages));
      add('音色', data.voiceUrl ? '已配置' : undefined);
      break;
    case CANVAS_NODE_TYPES.textGen:
      add('模型', data.model);
      add('输出字数', typeof data.content === 'string' && data.content.trim() ? data.content.trim().length : undefined);
      add('结构化剧本', data.structuredScript ? '有' : undefined);
      break;
    case CANVAS_NODE_TYPES.videoGen: {
      const extra = data.extraParams && typeof data.extraParams === 'object' ? data.extraParams as Record<string, unknown> : {};
      add('模型', data.model);
      add('生成模式', data.generationMode);
      add('比例', data.requestAspectRatio ?? data.aspectRatio);
      add('分辨率', data.size);
      add('时长(秒)', data.durationSeconds ?? extra.duration ?? extra.duration_seconds);
      add('参考图数', countOf(data.referenceImages));
      add('参考音频数', countOf(data.referenceAudios));
      if (data.frameImages && typeof data.frameImages === 'object') {
        const frames = data.frameImages as Record<string, unknown>;
        add('首尾帧', [frames.first ? '首帧' : '', frames.last ? '尾帧' : ''].filter(Boolean).join('+') || undefined);
      }
      break;
    }
    case CANVAS_NODE_TYPES.audioGen:
      add('模型', data.model);
      add('时长(秒)', data.audioDurationSeconds);
      add('标题', data.audioTitle);
      break;
    case CANVAS_NODE_TYPES.scriptInput:
      add('剧本标题', data.scriptTitle);
      add('剧本字数', typeof data.scriptText === 'string' && data.scriptText.trim() ? data.scriptText.trim().length : undefined);
      add('模型', data.model);
      break;
    case CANVAS_NODE_TYPES.scriptSegment:
      add('分段数', countOf(data.segments));
      add('分段标题', namesOf(data.segments, 'title', 6), 160);
      add('分段方式', data.segmentMode);
      add('时长模式', data.durationMode);
      add('目标时长', data.targetDuration);
      add('固定段数', data.fixedSegmentCount);
      add('模型', data.model);
      break;
    case CANVAS_NODE_TYPES.subjectExtract:
      add('素材数', countOf(data.assetsList));
      add('素材名', namesOf(data.assetsList, 'name', 12), 200);
      add('模型', data.model);
      break;
    case CANVAS_NODE_TYPES.storyboardPrompt:
      add('分镜数', countOf(data.scenes));
      add('分镜标题', namesOf(data.scenes, 'title', 6), 160);
      add('模型', data.model);
      break;
    case CANVAS_NODE_TYPES.storyboardGen:
      add('网格', data.gridRows && data.gridCols ? `${String(data.gridRows)}x${String(data.gridCols)}` : undefined);
      add('分格数', countOf(data.frames));
      add('模型', data.model);
      add('比例', data.requestAspectRatio ?? data.aspectRatio);
      add('分辨率', data.size);
      break;
    case CANVAS_NODE_TYPES.storyboardSplit:
      add('网格', data.gridRows && data.gridCols ? `${String(data.gridRows)}x${String(data.gridCols)}` : undefined);
      add('分格数', countOf(data.frames));
      break;
    case CANVAS_NODE_TYPES.directorDesk:
      add('说明', data.description, 120);
      break;
    case CANVAS_NODE_TYPES.scriptAnalysis: {
      const result = data.analysisResult && typeof data.analysisResult === 'object'
        ? data.analysisResult as Record<string, unknown> : null;
      add('场景分析数', result ? countOf(result.sceneListAnalysis) : undefined);
      add('模型', data.model);
      break;
    }
    case CANVAS_NODE_TYPES.exportImage:
      add('结果类型', data.resultKind);
      add('比例', data.aspectRatio);
      break;
    default:
      break;
  }
  const status = [
    data.isGenerating || data.isSegmenting || data.isExtracting || data.isAnalyzing ? '进行中' : '',
    data.generationError || data.extractError || data.analysisError ? '有错误' : '',
  ].filter(Boolean).join('，');
  return { summary: parts.join(' · ') || undefined, status: status || undefined };
}

export function summarizeCanvasNode(node: CanvasNode): AgentCanvasNodeContext {
  const data = node.data as Record<string, unknown>;
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 600) : undefined;
  const { summary, status } = describeNodeData(node.type as CanvasNodeType, data);

  return {
    id: node.id,
    type: node.type,
    position: {
      x: Math.round(node.position.x),
      y: Math.round(node.position.y),
    },
    displayName: text(data.displayName) ?? node.type,
    prompt: text(data.prompt),
    content: text(data.content),
    hasImage: typeof data.imageUrl === 'string' && data.imageUrl.trim().length > 0,
    hasVideo: typeof data.videoUrl === 'string' && data.videoUrl.trim().length > 0,
    hasAudio: typeof data.audioUrl === 'string' && data.audioUrl.trim().length > 0,
    summary,
    status,
  };
}
