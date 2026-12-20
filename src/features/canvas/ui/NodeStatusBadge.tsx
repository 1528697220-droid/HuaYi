import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  FileText,
  Image,
  Loader2,
  Music,
  Settings2,
  Video,
} from 'lucide-react';

type NodeStatusKind =
  | 'pendingConfig'
  | 'running'
  | 'error'
  | 'workflowPending'
  | 'workflowRunning'
  | 'workflowCompleted'
  | 'workflowFailed'
  | 'workflowSkipped'
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'compose'
  | 'empty';

type NodeStatusBadgeProps = {
  data: Record<string, unknown>;
  preferredKind?: NodeStatusKind;
};

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasObject(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object';
}

function resolveWorkflowStatusKind(data: Record<string, unknown>): NodeStatusKind | null {
  const status = typeof data.workflowRunStatus === 'string' ? data.workflowRunStatus : '';
  switch (status) {
    case 'pending':
      return 'workflowPending';
    case 'running':
      return 'workflowRunning';
    case 'completed':
      return 'workflowCompleted';
    case 'failed':
    case 'timeout':
      return 'workflowFailed';
    case 'skipped':
      return 'workflowSkipped';
    default:
      return null;
  }
}

function resolveStatusKind(data: Record<string, unknown>, preferredKind?: NodeStatusKind): NodeStatusKind {
  const workflowStatus = resolveWorkflowStatusKind(data);
  if (workflowStatus === 'workflowRunning' || workflowStatus === 'workflowFailed') {
    return workflowStatus;
  }

  if (data.isGenerating === true) return 'running';
  if (hasText(data.generationError)) return 'error';

  if (preferredKind === 'image' && (hasText(data.imageUrl) || hasText(data.previewImageUrl))) {
    return 'image';
  }

  if (hasText(data.workflowValidationIssue)) return 'pendingConfig';
  if (workflowStatus) return workflowStatus;
  if (hasObject(data.composeManifest) || hasText(data.exportedVideoUrl)) return 'compose';

  if (preferredKind && !['pendingConfig', 'running', 'error', 'empty'].includes(preferredKind)) {
    if (preferredKind === 'text' && hasText(data.content)) return 'text';
    if (preferredKind === 'audio' && hasText(data.audioUrl)) return 'audio';
    if (preferredKind === 'video' && (hasText(data.videoUrl) || hasText(data.imageUrl))) return 'video';
    if (preferredKind === 'image' && (hasText(data.imageUrl) || hasText(data.previewImageUrl))) return 'image';
  }

  if (data.resultKind === 'video') {
    return hasText(data.videoUrl) || hasText(data.imageUrl) ? 'video' : 'empty';
  }

  if (hasText(data.audioUrl)) return 'audio';
  if (hasText(data.content)) return 'text';
  if (hasText(data.videoUrl)) return 'video';
  if (hasText(data.imageUrl) || hasText(data.previewImageUrl)) return 'image';

  return 'empty';
}

const STATUS_META: Record<NodeStatusKind, { label: string; className: string; icon: typeof Clock3 }> = {
  pendingConfig: {
    label: '待配置',
    className: 'border-yellow-400/35 bg-yellow-400/12 text-yellow-300',
    icon: Settings2,
  },
  running: {
    label: '生成中',
    className: 'border-sky-400/35 bg-sky-400/12 text-sky-300',
    icon: Loader2,
  },
  error: {
    label: '失败',
    className: 'border-red-400/35 bg-red-400/12 text-red-300',
    icon: AlertTriangle,
  },
  workflowPending: {
    label: '等待',
    className: 'border-white/12 bg-white/[0.04] text-text-muted',
    icon: Clock3,
  },
  workflowRunning: {
    label: '运行中',
    className: 'border-sky-400/35 bg-sky-400/12 text-sky-300',
    icon: Loader2,
  },
  workflowCompleted: {
    label: '完成',
    className: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    icon: CheckCircle2,
  },
  workflowFailed: {
    label: '失败',
    className: 'border-red-400/35 bg-red-400/12 text-red-300',
    icon: AlertTriangle,
  },
  workflowSkipped: {
    label: '跳过',
    className: 'border-yellow-400/35 bg-yellow-400/12 text-yellow-300',
    icon: Clock3,
  },
  text: {
    label: '文本',
    className: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    icon: FileText,
  },
  image: {
    label: '图片',
    className: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    icon: Image,
  },
  video: {
    label: '视频',
    className: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
    icon: Video,
  },
  audio: {
    label: '音频',
    className: 'border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-300',
    icon: Music,
  },
  compose: {
    label: '成片',
    className: 'border-lime-400/30 bg-lime-400/10 text-lime-300',
    icon: CheckCircle2,
  },
  empty: {
    label: '空',
    className: 'border-white/12 bg-white/[0.04] text-text-muted',
    icon: Clock3,
  },
};

export function NodeStatusBadge({ data, preferredKind }: NodeStatusBadgeProps) {
  const status = resolveStatusKind(data, preferredKind);
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  const validationMessage = hasText(data.workflowValidationMessage)
    ? String(data.workflowValidationMessage)
    : '';
  const workflowMessage = hasText(data.workflowRunMessage) ? String(data.workflowRunMessage) : '';
  const shouldSpin = status === 'running' || status === 'workflowRunning';

  return (
    <span
      className={`inline-flex h-5 items-center gap-1 rounded-full border px-1.5 text-[10px] font-medium leading-none shadow-sm backdrop-blur ${meta.className}`}
      title={workflowMessage || validationMessage || `节点状态：${meta.label}`}
    >
      <Icon className={`h-3 w-3 ${shouldSpin ? 'animate-spin' : ''}`} />
      {meta.label}
    </span>
  );
}

