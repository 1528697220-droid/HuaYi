import type { CanvasNode, CanvasNodeType } from '@/features/canvas/domain/canvasNodes';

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

export interface AgentCanvasContext {
  selectedNodeIds: string[];
  nodes: Array<{
    id: string;
    type: CanvasNodeType;
    position: { x: number; y: number };
    displayName: string;
    prompt?: string;
    content?: string;
    hasImage: boolean;
    hasVideo: boolean;
    hasAudio: boolean;
  }>;
  edges: Array<{
    source: string;
    target: string;
  }>;
  attachments: Array<Pick<AgentAttachment, 'id' | 'name' | 'type' | 'mimeType' | 'size' | 'assetId'>>;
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

export function summarizeCanvasNode(node: CanvasNode): AgentCanvasContext['nodes'][number] {
  const data = node.data as Record<string, unknown>;
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 600) : undefined;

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
  };
}
