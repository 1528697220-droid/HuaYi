import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isActiveAgentScope, watchAgentScope } from './agentScope';
import {
  AudioLines,
  BookOpen,
  Bot,
  Check,
  ChevronRight,
  CircleAlert,
  FileUp,
  FolderOpen,
  Hand,
  History,
  Image,
  Library,
  Loader2,
  Pause,
  Plus,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  Sparkles,
  Video,
  X,
} from 'lucide-react';

import { readFileAsDataUrl } from '@/features/canvas/application/imageData';
import {
  DEFAULT_AUDIO_MODEL_ID,
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
  getAudioModel,
  getImageModel,
  getTextModel,
  getVideoModel,
  listAudioModels,
  listImageModels,
  listTextModels,
  listVideoModels,
} from '@/features/canvas/models';
import {
  NODE_CONTROL_CHIP_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import { NodeSimpleModelSelect } from '@/features/canvas/ui/NodeSimpleModelSelect';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { executeAgentStep, type AgentMediaModelSelections } from './executor';
import { planAgentTask } from './planner';
import { buildCanvasContext } from './agentContext';
import { getAgentSkills } from './skills/manjuWorkflow';
import {
  createEmptyAgentProjectState,
  type AgentAttachment,
  type AgentAttachmentType,
  type AgentConversationContext,
  type AgentGenerationMode,
  type AgentMessage,
  type AgentPlan,
  type AgentPlanStep,
  type AgentProjectState,
} from './types';

type AgentMediaTab = 'image' | 'video' | 'audio';

interface AgentPanelProps {
  open: boolean;
  onClose: () => void;
  onOpenFileManager: (onSelect: (attachment: AgentAttachment) => void) => void;
}

function createMessage(role: AgentMessage['role'], content: string): AgentMessage {
  return {
    id: `agent-message-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    content,
    createdAt: Date.now(),
  };
}

function resolveStepStatusLabel(status: AgentPlanStep['status']): string {
  switch (status) {
    case 'running':
      return '执行中';
    case 'completed':
      return '已完成';
    case 'failed':
      return '失败';
    case 'skipped':
      return '已跳过';
    default:
      return '待确认';
  }
}

function resolveAttachmentType(mimeType: string, fallback: AgentAttachmentType = 'file'): AgentAttachmentType {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return fallback;
}

function attachmentTypeLabel(type: AgentAttachmentType): string {
  switch (type) {
    case 'image':
      return '图片';
    case 'video':
      return '视频';
    case 'audio':
      return '音频';
    default:
      return '文件';
  }
}

function conversationTitle(session: AgentProjectState): string {
  const firstUserMessage = session.messages.find((message) => message.role === 'user');
  const title = firstUserMessage?.content.trim() || '未命名对话';
  return title.length > 28 ? `${title.slice(0, 28)}…` : title;
}

export function AgentPanel({ open, onClose, onOpenFileManager }: AgentPanelProps) {
  const { t } = useTranslation();
  const currentProject = useProjectStore((state) => state.currentProject);
  const saveCurrentProjectAgentState = useProjectStore((state) => state.saveCurrentProjectAgentState);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const lastSelectedModelIds = useSettingsStore((state) => state.lastSelectedModelIds);
  const lastSelectedTextModelId = useSettingsStore((state) => state.lastSelectedModelIds.text);
  const [session, setSession] = useState<AgentProjectState>(createEmptyAgentProjectState);
  const [task, setTask] = useState('');
  const [isPlanning, setIsPlanning] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showConversationHistory, setShowConversationHistory] = useState(false);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [showGenerationModePicker, setShowGenerationModePicker] = useState(false);
  const [showSkillPicker, setShowSkillPicker] = useState(false);
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);
  const [mediaTab, setMediaTab] = useState<AgentMediaTab>('image');
  const abortControllerRef = useRef<AbortController | null>(null);
  const planningWatch = useRef<(() => void) | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const localAttachmentInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setSession(currentProject?.agentState ?? createEmptyAgentProjectState());
    setError(null);
    setTask('');
    setShowConversationHistory(false);
    setShowModelPicker(false);
    setShowGenerationModePicker(false);
    setShowSkillPicker(false);
    setShowAttachmentMenu(false);
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsPlanning(false);
    setIsExecuting(false);
    setInterrupted(false);
    return () => {
      planningWatch.current?.();
      planningWatch.current = null;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [currentProject?.id]);

  useEffect(() => {
    if (!open) return;
    const handleOutsidePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (panelRef.current?.contains(target)) {
        if (!target?.closest('[data-agent-menu="true"]')) {
          setShowConversationHistory(false);
          setShowModelPicker(false);
          setShowGenerationModePicker(false);
          setShowSkillPicker(false);
          setShowAttachmentMenu(false);
        }
        return;
      }
    };
    document.addEventListener('mousedown', handleOutsidePointerDown, true);
    return () => document.removeEventListener('mousedown', handleOutsidePointerDown, true);
  }, [open]);

  const updateSession = (updater: (current: AgentProjectState) => AgentProjectState) => {
    setSession((current) => {
      if (!currentProject || useProjectStore.getState().currentProjectId !== currentProject.id) return current;
      const next = updater(current);
      saveCurrentProjectAgentState(next);
      return next;
    });
  };

  const agentSkills = useMemo(() => getAgentSkills(), []);
  const selectedSkill = useMemo(
    () => agentSkills.find((skill) => skill.id === session.skillId) ?? null,
    [agentSkills, session.skillId]
  );

  const addAttachment = (attachment: AgentAttachment) => {
    updateSession((current) => {
      if (current.attachments.some((item) => item.source === attachment.source || (
        attachment.assetId && item.assetId === attachment.assetId
      ))) {
        return current;
      }
      return {
        ...current,
        attachments: [...current.attachments, attachment].slice(-8),
      };
    });
    setShowAttachmentMenu(false);
  };

  const handleLocalAttachmentChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    setShowAttachmentMenu(false);
    if (!file) return;
    if (file.size > 80 * 1024 * 1024) {
      setError('素材文件过大，请选择 80 MB 以内的文件。');
      return;
    }

    try {
      const filePath = (file as File & { path?: string }).path?.trim() || '';
      const source = filePath || await readFileAsDataUrl(file);
      addAttachment({
        id: `agent-attachment-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || '本地素材',
        type: resolveAttachmentType(file.type),
        source,
        mimeType: file.type || undefined,
        size: file.size,
      });
    } catch (attachmentError) {
      setError(attachmentError instanceof Error ? attachmentError.message : String(attachmentError));
    }
  };

  const removeAttachment = (attachmentId: string) => {
    updateSession((current) => ({
      ...current,
      attachments: current.attachments.filter((attachment) => attachment.id !== attachmentId),
    }));
  };

  const pendingStepIndex = useMemo(
    () => session.plan?.steps.findIndex((step) => step.status === 'pending' || step.status === 'failed') ?? -1,
    [session.plan]
  );
  const textModels = useMemo(
    () => listTextModels(customApiProviders, providerEnabled),
    [customApiProviders, providerEnabled]
  );
  const imageModels = useMemo(
    () => listImageModels(customApiProviders, providerEnabled),
    [customApiProviders, providerEnabled]
  );
  const videoModels = useMemo(
    () => listVideoModels(customApiProviders, providerEnabled),
    [customApiProviders, providerEnabled]
  );
  const audioModels = useMemo(
    () => listAudioModels(customApiProviders, providerEnabled),
    [customApiProviders, providerEnabled]
  );
  const selectedModel = useMemo(
    () => getTextModel(
      session.modelId || lastSelectedTextModelId || DEFAULT_TEXT_MODEL_ID,
      customApiProviders,
      providerEnabled
    ),
    [
      customApiProviders,
      lastSelectedTextModelId,
      providerEnabled,
      session.modelId,
    ]
  );
  const selectedImageModel = useMemo(
    () => getImageModel(
      session.imageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
      customApiProviders,
      providerEnabled
    ),
    [
      customApiProviders,
      lastSelectedModelIds.image,
      providerEnabled,
      session.imageModelId,
    ]
  );
  const selectedVideoModel = useMemo(
    () => getVideoModel(
      session.videoModelId || lastSelectedModelIds.video || DEFAULT_VIDEO_MODEL_ID,
      customApiProviders,
      providerEnabled
    ),
    [
      customApiProviders,
      lastSelectedModelIds.video,
      providerEnabled,
      session.videoModelId,
    ]
  );
  const selectedAudioModel = useMemo(
    () => getAudioModel(
      session.audioModelId || lastSelectedModelIds.audio || DEFAULT_AUDIO_MODEL_ID,
      customApiProviders,
      providerEnabled
    ),
    [
      customApiProviders,
      lastSelectedModelIds.audio,
      providerEnabled,
      session.audioModelId,
    ]
  );

  const activeMediaModels = mediaTab === 'image'
    ? imageModels
    : mediaTab === 'video'
      ? videoModels
      : audioModels;
  const activeMediaModel = mediaTab === 'image'
    ? selectedImageModel
    : mediaTab === 'video'
      ? selectedVideoModel
      : selectedAudioModel;

  const mediaModelSelections: AgentMediaModelSelections = {
    image: session.imageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
    video: session.videoModelId || lastSelectedModelIds.video || DEFAULT_VIDEO_MODEL_ID,
    audio: session.audioModelId || lastSelectedModelIds.audio || DEFAULT_AUDIO_MODEL_ID,
  };

  const executePlanAutomatically = async (plan: AgentPlan) => {
    if (isExecuting || !plan.scope || !isActiveAgentScope(plan.scope)) return;
    const controller = new AbortController();
    const unwatch = watchAgentScope(plan.scope, () => {
      setInterrupted(true);
      controller.abort();
    });
    abortControllerRef.current = controller;
    setIsExecuting(true);
    setError(null);

    let workingPlan = plan;
    try {
      for (let stepIndex = 0; stepIndex < workingPlan.steps.length; stepIndex += 1) {
        if (controller.signal.aborted) {
          throw new Error('已停止当前 Agent 步骤。');
        }

        const step = workingPlan.steps[stepIndex];
        updateSession((current) => ({
          ...current,
          plan: current.plan?.id === workingPlan.id
            ? {
              ...workingPlan,
              steps: workingPlan.steps.map((item, index) => (
                index === stepIndex
                  ? { ...item, status: 'running', error: null }
                  : item
              )),
            }
            : current.plan,
        }));
        workingPlan = {
          ...workingPlan,
          steps: workingPlan.steps.map((item, index) => (
            index === stepIndex
              ? { ...item, status: 'running', error: null }
              : item
          )),
        };

        const createdNodeIds = workingPlan.createdNodeIds ?? [];
        const result = await executeAgentStep(
          step,
          plan.scope,
          controller.signal,
          mediaModelSelections,
          session.attachments,
          createdNodeIds
        );
        if (abortControllerRef.current !== controller) return;
        workingPlan = {
          ...workingPlan,
          createdNodeIds: Array.from(new Set([
            ...(workingPlan.createdNodeIds ?? []),
            ...(result.nodeIds ?? []),
          ])),
          steps: workingPlan.steps.map((item, index) => index === stepIndex
            ? {
              ...item,
              status: 'completed',
              nodeIds: Array.from(new Set([...item.nodeIds, ...(result.nodeIds ?? [])])),
              error: null,
            }
            : item),
        };
        updateSession((current) => ({
          ...current,
          plan: current.plan?.id === workingPlan.id ? workingPlan : current.plan,
          messages: result.message
            ? [...current.messages, createMessage('assistant', result.message)].slice(-80)
            : current.messages,
        }));
      }
    } catch (executionError) {
      if (abortControllerRef.current !== controller) return;
      const message = controller.signal.aborted
        ? '已停止当前 Agent 步骤。'
        : executionError instanceof Error
          ? executionError.message
          : String(executionError);
      setError(message);
      workingPlan = {
        ...workingPlan,
        steps: workingPlan.steps.map((item, index) => (
          index === workingPlan.steps.findIndex((candidate) => candidate.status === 'running')
            ? {
              ...item,
              status: controller.signal.aborted ? 'pending' : 'failed',
              error: controller.signal.aborted ? null : message,
            }
            : item
        )),
      };
      updateSession((current) => ({
        ...current,
        plan: current.plan?.id === workingPlan.id ? workingPlan : current.plan,
      }));
    } finally {
      unwatch();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsExecuting(false);
      }
    }
  };

  const handlePlan = async () => {
    const trimmedTask = task.trim();
    if (!trimmedTask || isPlanning || isExecuting || !currentProject) return;
    const scope = { projectId: currentProject.id, canvasId: currentProject.activeCanvasId };
    if (!isActiveAgentScope(scope)) return;
    let changed = false;
    const unwatch = watchAgentScope(scope, () => { changed = true; });
    planningWatch.current = unwatch;
    setInterrupted(false);
    setIsPlanning(true);
    setError(null);
    const userMessage = createMessage('user', trimmedTask);
    const conversation: AgentConversationContext = {
      messages: session.messages
        .filter(message => message.content.trim())
        .map(message => ({ role: message.role, content: message.content })),
      plan: session.plan?.scope?.projectId === scope.projectId && session.plan?.scope?.canvasId === scope.canvasId
        ? session.plan
        : null,
      previousConversations: session.conversationHistory.slice(0, 3).map(item => ({
        title: item.title,
        messages: item.messages.map(message => ({ role: message.role, content: message.content })),
      })),
    };
    updateSession((current) => ({
      ...current,
      messages: [...current.messages, userMessage].slice(-80),
    }));
    try {
      const { plan: generated, reply } = await planAgentTask(
        trimmedTask,
        buildCanvasContext(session.attachments),
        selectedModel.id,
        session.skillId,
        conversation
      );
      if (planningWatch.current !== unwatch || useProjectStore.getState().currentProjectId !== scope.projectId) return;
      setInterrupted(changed);
      if (!generated) {
        const answer = createMessage('assistant', reply || '本次不需要新增画布节点；如需我直接规划生成步骤，请说明要创建或生成的内容。');
        updateSession((current) => ({
          ...current,
          messages: [...current.messages, answer].slice(-80),
        }));
        setTask('');
        return;
      }
      const plan = { ...generated, scope };
      const assistantMessage = createMessage(
        'assistant',
        reply ? `${reply}\n已生成 ${plan.steps.length} 步计划，请逐步确认执行。` : `已生成 ${plan.steps.length} 步计划，请逐步确认执行。`
      );
      updateSession((current) => ({
        ...current,
        messages: [...current.messages, assistantMessage].slice(-80),
        plan,
      }));
      setTask('');
      if (session.generationMode === 'auto' && !changed && isActiveAgentScope(scope)) {
        void executePlanAutomatically(plan);
      }
    } catch (planError) {
      if (planningWatch.current !== unwatch || useProjectStore.getState().currentProjectId !== scope.projectId) return;
      const message = planError instanceof Error ? planError.message : String(planError);
      setError(message);
      updateSession((current) => ({
        ...current,
        messages: [...current.messages, createMessage('system', message)].slice(-80),
      }));
    } finally {
      unwatch();
      if (planningWatch.current === unwatch) {
        planningWatch.current = null;
        setIsPlanning(false);
      }
    }
  };

  const updatePlan = (updater: (plan: AgentPlan) => AgentPlan) => {
    updateSession((current) => ({
      ...current,
      plan: current.plan ? updater(current.plan) : null,
    }));
  };

  const handleExecuteStep = async (stepIndex: number) => {
    const plan = session.plan;
    const step = plan?.steps[stepIndex];
    if (!plan?.scope || !isActiveAgentScope(plan.scope) || !step || isExecuting || (step.status !== 'pending' && step.status !== 'failed')) {
      return;
    }

    const controller = new AbortController();
    setInterrupted(false);
    const unwatch = watchAgentScope(plan.scope, () => {
      setInterrupted(true);
      controller.abort();
    });
    abortControllerRef.current = controller;
    setIsExecuting(true);
    setError(null);
    updatePlan((currentPlan) => ({
      ...currentPlan,
      steps: currentPlan.steps.map((item, index) => index === stepIndex
        ? { ...item, status: 'running', error: null }
        : item),
    }));

    try {
      const createdNodeIds = plan.createdNodeIds ?? [];
      const result = await executeAgentStep(
        step,
        plan.scope,
        controller.signal,
        mediaModelSelections,
        session.attachments,
        createdNodeIds
      );
      if (abortControllerRef.current !== controller) return;
      updatePlan((currentPlan) => ({
        ...currentPlan,
        createdNodeIds: Array.from(new Set([
          ...(currentPlan.createdNodeIds ?? []),
          ...(result.nodeIds ?? []),
        ])),
        steps: currentPlan.steps.map((item, index) => index === stepIndex
          ? {
            ...item,
            status: 'completed',
            nodeIds: Array.from(new Set([...item.nodeIds, ...(result.nodeIds ?? [])])),
            error: null,
          }
          : item),
      }));
      if (result.message) {
        const resultMessage = result.message;
        updateSession((current) => ({
          ...current,
          messages: [...current.messages, createMessage('assistant', resultMessage)].slice(-80),
        }));
      }
    } catch (stepError) {
      if (abortControllerRef.current !== controller) return;
      const message = stepError instanceof Error ? stepError.message : String(stepError);
      const wasAborted = controller.signal.aborted;
      setError(wasAborted ? '已停止当前 Agent 步骤。' : message);
      updatePlan((currentPlan) => ({
        ...currentPlan,
        steps: currentPlan.steps.map((item, index) => index === stepIndex
          ? {
            ...item,
            status: wasAborted ? 'pending' : 'failed',
            error: wasAborted ? null : message,
          }
          : item),
      }));
    } finally {
      unwatch();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsExecuting(false);
      }
    }
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleResetPlan = () => {
    if (isExecuting || isPlanning) return;
    updateSession((current) => ({
      ...current,
      plan: null,
    }));
    setError(null);
  };

  const handleNewConversation = () => {
    if (isPlanning || isExecuting) return;
    updateSession((current) => {
      const hasContent = current.messages.length > 0 || Boolean(current.plan);
      const historyRecord = hasContent
        ? {
          id: `agent-conversation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: conversationTitle(current),
          createdAt: current.messages[0]?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
          messages: current.messages,
          plan: current.plan,
          modelId: current.modelId,
          imageModelId: current.imageModelId,
          videoModelId: current.videoModelId,
          audioModelId: current.audioModelId,
          generationMode: current.generationMode,
          attachments: current.attachments,
          skillId: current.skillId,
        }
        : null;
      return {
        ...current,
        messages: [],
        plan: null,
        conversationHistory: historyRecord
          ? [historyRecord, ...current.conversationHistory].slice(0, 30)
          : current.conversationHistory,
      };
    });
    setTask('');
    setError(null);
    setShowConversationHistory(false);
  };

  const handleRestoreConversation = (conversationId: string) => {
    if (isPlanning || isExecuting) return;
    const conversation = session.conversationHistory.find((item) => item.id === conversationId);
    if (!conversation) return;
    updateSession((current) => ({
      ...current,
      messages: conversation.messages,
      plan: conversation.plan,
      modelId: conversation.modelId,
      imageModelId: conversation.imageModelId ?? current.imageModelId,
      videoModelId: conversation.videoModelId ?? current.videoModelId,
      audioModelId: conversation.audioModelId ?? current.audioModelId,
      generationMode: conversation.generationMode ?? current.generationMode,
      attachments: conversation.attachments ?? current.attachments,
      skillId: conversation.skillId ?? current.skillId,
    }));
    setTask('');
    setError(null);
    setShowConversationHistory(false);
  };

  const handleMediaModelChange = (modelId: string) => {
    updateSession((current) => ({
      ...current,
      ...(mediaTab === 'image'
        ? { imageModelId: modelId }
        : mediaTab === 'video'
          ? { videoModelId: modelId }
          : { audioModelId: modelId }),
    }));
  };

  const handleGenerationModeChange = (generationMode: AgentGenerationMode) => {
    updateSession((current) => ({
      ...current,
      generationMode,
    }));
    setShowGenerationModePicker(false);
  };

  const handleSkillChange = (skillId: string) => {
    updateSession((current) => ({
      ...current,
      skillId,
    }));
    setShowSkillPicker(false);
  };

  const completedCount = session.plan?.steps.filter((step) => step.status === 'completed').length ?? 0;
  const scope = session.plan?.scope;
  const originAvailable = scope && currentProject?.id === scope.projectId && currentProject.canvases.some(canvas => canvas.id === scope.canvasId);
  const onOrigin = originAvailable && currentProject?.activeCanvasId === scope?.canvasId;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => undefined}
        className="pointer-events-auto absolute right-3 top-24 z-40 hidden"
        aria-hidden
      />
    );
  }

  return (
    <aside
      ref={panelRef}
      className="pointer-events-auto absolute right-3 top-3 z-[75] flex h-[calc(100%-24px)] w-[520px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101219]/94 text-white/85 shadow-[0_22px_70px_rgba(0,0,0,0.56)] backdrop-blur-2xl"
      data-canvas-editor-popover="true"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <input
        ref={localAttachmentInputRef}
        type="file"
        accept="image/*,video/*,audio/*,.txt,.md,.json,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.zip"
        className="hidden"
        onChange={(event) => void handleLocalAttachmentChange(event)}
      />
      <div className="relative flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent/15 text-accent">
            <Bot className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white/90">画布 Agent</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleNewConversation}
            disabled={isPlanning || isExecuting}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-white/62 transition-colors hover:bg-white/8 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            title="新建对话"
          >
            <Plus className="h-3.5 w-3.5" />
            新建对话
          </button>
          <button
            type="button"
            onClick={() => setShowConversationHistory((current) => !current)}
            disabled={isPlanning || isExecuting}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-white/62 transition-colors hover:bg-white/8 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
            title="历史对话"
          >
            <History className="h-3.5 w-3.5" />
            历史对话
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-white/45 hover:bg-white/10 hover:text-white"
            title="关闭 Agent"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {showConversationHistory ? (
          <div data-agent-menu="true" className="absolute right-12 top-12 z-30 w-64 overflow-hidden rounded-xl bg-[#171a22] shadow-[0_18px_40px_rgba(0,0,0,0.45)]">
            <div className="bg-white/[0.025] px-3 py-2 text-[11px] font-medium text-white/70">
              历史对话
            </div>
            {session.conversationHistory.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-white/35">暂无历史对话</div>
            ) : (
              <div className="ui-scrollbar max-h-64 overflow-y-auto p-1">
                {session.conversationHistory.map((conversation) => (
                  <button
                    type="button"
                    key={conversation.id}
                    onClick={() => handleRestoreConversation(conversation.id)}
                    className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/8"
                  >
                    <span className="w-full truncate text-[11px] text-white/75">{conversation.title}</span>
                    <span className="text-[10px] text-white/35">
                      {new Date(conversation.updatedAt).toLocaleString()}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>

      <div className="ui-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {session.messages.length === 0 ? (
          <div className="rounded-xl border border-accent/20 bg-accent/8 p-3 text-xs leading-5 text-white/62">
            <div className="mb-1 flex items-center gap-1.5 font-medium text-accent">
              <Sparkles className="h-3.5 w-3.5" />
              试试这样说
            </div>
            <div>“生成一段商品宣传文案，再生成一张商品主图和一个短视频。”</div>
          </div>
        ) : (
          session.messages.slice(-12).map((message) => (
            <div
              key={message.id}
              className={`rounded-xl px-3 py-2 text-xs leading-5 ${
                message.role === 'user'
                  ? 'ml-6 bg-accent/15 text-white/82'
                  : message.role === 'system'
                    ? 'border border-red-400/20 bg-red-400/8 text-red-100/80'
                    : 'mr-4 border border-white/8 bg-white/[0.045] text-white/65'
              }`}
            >
              {message.content}
            </div>
          ))
        )}

        {session.plan ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.035] p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white/82">执行计划</div>
              <div className="text-[10px] text-white/42">
                {completedCount}/{session.plan.steps.length} 完成
              </div>
            </div>
            {pendingStepIndex >= 0 && (!onOrigin || interrupted) && (
              <div role="status" className="mb-2 text-xs text-amber-300">
                {t(!originAvailable ? 'canvas.planExpired' : onOrigin ? 'canvas.planConfirm' : 'canvas.planPaused')}
              </div>
            )}
            <div className="space-y-1.5">
              {session.plan.steps.map((step, index) => {
                const isCurrent = index === pendingStepIndex;
                return (
                  <div
                    key={step.id}
                    className={`rounded-lg px-2.5 py-2 ${
                      step.status === 'failed'
                        ? 'bg-red-400/8'
                        : isCurrent
                          ? 'bg-accent/8'
                          : 'bg-black/10'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[9px] text-white/48">
                        {step.status === 'running' ? (
                          <Loader2 className="h-3 w-3 animate-spin text-accent" />
                        ) : step.status === 'completed' ? (
                          <Check className="h-3 w-3 text-emerald-300" />
                        ) : step.status === 'failed' ? (
                          <CircleAlert className="h-3 w-3 text-red-300" />
                        ) : (
                          index + 1
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="truncate text-[11px] font-medium text-white/80">{step.title}</div>
                          <span className="shrink-0 text-[9px] text-white/38">{resolveStepStatusLabel(step.status)}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] leading-4 text-white/42">{step.description}</div>
                        {step.error ? (
                          <div className="mt-1 text-[10px] leading-4 text-red-200/80">{step.error}</div>
                        ) : null}
                        {isCurrent && !isExecuting && onOrigin ? (
                          <button
                            type="button"
                            onClick={() => void handleExecuteStep(index)}
                            className="mt-2 inline-flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[10px] font-medium text-white hover:bg-accent/85"
                          >
                            <Play className="h-3 w-3" />
                            执行此步骤
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResetPlan}
                disabled={isExecuting || isPlanning}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] text-white/42 hover:bg-white/8 hover:text-white disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
                清除计划
              </button>
              {isExecuting ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1 rounded-md bg-red-400/15 px-2 py-1 text-[10px] text-red-100 hover:bg-red-400/25"
                >
                  <Square className="h-3 w-3" />
                  停止当前步骤
                </button>
              ) : pendingStepIndex < 0 ? (
                <div className="inline-flex items-center gap-1 text-[10px] text-emerald-200/75">
                  <Check className="h-3 w-3" />
                  计划已完成
                </div>
              ) : (
                <div className="inline-flex items-center gap-1 text-[10px] text-white/35">
                  <Pause className="h-3 w-3" />
                  每一步需确认
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="mx-3 mb-2 rounded-lg border border-red-400/20 bg-red-400/8 px-2.5 py-2 text-[10px] leading-4 text-red-100/80">
          {error}
        </div>
      ) : null}

      <div className="border-t border-white/10 p-3">
        <div className="relative mb-2 flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setShowModelPicker((current) => !current);
              setShowGenerationModePicker(false);
            }}
            disabled={isPlanning || isExecuting}
            className={`flex h-7 w-7 items-center justify-center rounded-md border text-white/62 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-35 ${
              showModelPicker
                ? 'border-accent/50 bg-accent/15 text-accent'
                : 'border-white/10 bg-white/[0.045] hover:bg-white/[0.08]'
            }`}
            title="Agent 模型选择"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setShowGenerationModePicker((current) => !current);
              setShowModelPicker(false);
              setShowSkillPicker(false);
            }}
            disabled={isPlanning || isExecuting}
            className={`flex h-7 w-7 items-center justify-center rounded-md border text-white/62 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-35 ${
              showGenerationModePicker
                ? 'border-accent/50 bg-accent/15 text-accent'
                : 'border-white/10 bg-white/[0.045] hover:bg-white/[0.08]'
            }`}
            title={session.generationMode === 'auto' ? '自动模式' : '手动模式'}
          >
            {session.generationMode === 'auto' ? (
              <Sparkles className="h-3.5 w-3.5" />
            ) : (
              <Hand className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowSkillPicker((current) => !current);
              setShowModelPicker(false);
              setShowGenerationModePicker(false);
            }}
            disabled={isPlanning || isExecuting}
            className={`flex h-7 w-7 items-center justify-center rounded-md border text-white/62 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-35 ${
              showSkillPicker || selectedSkill
                ? 'border-accent/50 bg-accent/15 text-accent'
                : 'border-white/10 bg-white/[0.045] hover:bg-white/[0.08]'
            }`}
            title={selectedSkill ? `当前 Skill：${selectedSkill.title}` : 'Skill 技能库'}
          >
            <BookOpen className="h-3.5 w-3.5" />
          </button>

          {showModelPicker ? (
            <div data-agent-menu="true" className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-[360px] rounded-xl bg-[#171a22] p-2 shadow-[0_18px_44px_rgba(0,0,0,0.52)]">
              <div className="mb-2 flex items-center gap-1 rounded-lg bg-black/15 p-1">
                {([
                  { id: 'image' as const, label: '图片', icon: Image },
                  { id: 'video' as const, label: '视频', icon: Video },
                  { id: 'audio' as const, label: '音频', icon: AudioLines },
                ]).map(({ id, label, icon: Icon }) => (
                  <button
                    type="button"
                    key={id}
                    onClick={() => setMediaTab(id)}
                    className={`flex h-7 flex-1 items-center justify-center gap-1 rounded-md text-[10px] transition-colors ${
                      mediaTab === id
                        ? 'bg-white/10 text-white/85'
                        : 'text-white/42 hover:bg-white/[0.06] hover:text-white/75'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
              <NodeSimpleModelSelect
                models={activeMediaModels}
                selectedModel={activeMediaModel}
                onModelChange={handleMediaModelChange}
                chipClassName="w-full"
                modelChipClassName="w-full justify-start"
                modelPanelClassName="p-0"
                showProviderName
              />
            </div>
          ) : null}

          {showGenerationModePicker ? (
            <div data-agent-menu="true" className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-[250px] overflow-hidden rounded-xl bg-[#171a22] p-1 shadow-[0_18px_44px_rgba(0,0,0,0.52)]">
              <button
                type="button"
                onClick={() => handleGenerationModeChange('manual')}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                  session.generationMode === 'manual' ? 'bg-white/10' : 'hover:bg-white/[0.06]'
                }`}
              >
                <Hand className="h-4 w-4 shrink-0 text-white/80" />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium text-white/85">手动模式</span>
                  <span className="mt-0.5 block text-[10px] text-white/42">Agent 在每次生成前询问</span>
                </span>
                {session.generationMode === 'manual' ? <Check className="h-4 w-4 text-white/85" /> : null}
              </button>
              <button
                type="button"
                onClick={() => handleGenerationModeChange('auto')}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                  session.generationMode === 'auto' ? 'bg-white/10' : 'hover:bg-white/[0.06]'
                }`}
              >
                <Sparkles className="h-4 w-4 shrink-0 text-white/80" />
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium text-white/85">自动模式</span>
                  <span className="mt-0.5 block text-[10px] text-white/42">Agent 完全自动生成</span>
                </span>
                {session.generationMode === 'auto' ? <Check className="h-4 w-4 text-white/85" /> : null}
              </button>
            </div>
          ) : null}
          {showSkillPicker ? (
            <div data-agent-menu="true" className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-[300px] overflow-hidden rounded-xl bg-[#171a22] p-1 shadow-[0_18px_44px_rgba(0,0,0,0.52)]">
              <div className="bg-white/[0.025] px-3 py-2 text-[11px] font-medium text-white/70">
                Skill 技能库
              </div>
              <button
                type="button"
                onClick={() => handleSkillChange('')}
                className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  !selectedSkill ? 'bg-white/10' : 'hover:bg-white/8'
                }`}
              >
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/65" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] text-white/80">自动匹配</span>
                </span>
                {!selectedSkill ? <Check className="mt-0.5 h-3.5 w-3.5 text-accent" /> : null}
              </button>
              {agentSkills.map((skill) => (
                <button
                  type="button"
                  key={skill.id}
                  onClick={() => handleSkillChange(skill.id)}
                  className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    selectedSkill?.id === skill.id ? 'bg-accent/12' : 'hover:bg-white/8'
                  }`}
                >
                  <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent/80" />
                  <span
                    className="min-w-0 flex-1 truncate text-[11px] text-white/80"
                    title={skill.description || '画布专用工作流 Skill'}
                  >
                    {skill.title}
                  </span>
                  {selectedSkill?.id === skill.id ? <Check className="mt-0.5 h-3.5 w-3.5 text-accent" /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="rounded-xl border border-white/10 bg-black/15 p-2 focus-within:border-accent/45">
          {selectedSkill || session.attachments.length > 0 ? (
            <div className="mb-2 flex max-h-16 flex-wrap gap-1 overflow-y-auto">
              {selectedSkill ? (
                <div
                  className="flex max-w-[220px] items-center gap-1 rounded-md bg-accent/12 px-1.5 py-1 text-[10px] text-accent"
                  title={selectedSkill.description}
                >
                  <BookOpen className="h-3 w-3 shrink-0" />
                  <span className="truncate">{selectedSkill.title}</span>
                  <button
                    type="button"
                    onClick={() => handleSkillChange('')}
                    className="ml-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded text-accent/60 hover:bg-accent/15 hover:text-accent"
                    title="移除 Skill"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ) : null}
              {session.attachments.map((attachment) => {
                const AttachmentIcon = attachment.type === 'image'
                  ? Image
                  : attachment.type === 'video'
                    ? Video
                    : attachment.type === 'audio'
                      ? AudioLines
                      : FileUp;
                return (
                  <div
                    key={attachment.id}
                    className="flex max-w-[190px] items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-1 text-[10px] text-white/62"
                    title={`${attachmentTypeLabel(attachment.type)}：${attachment.name}`}
                  >
                    <AttachmentIcon className="h-3 w-3 shrink-0 text-accent/80" />
                    <span className="truncate">{attachment.name}</span>
                    <button
                      type="button"
                      onClick={() => removeAttachment(attachment.id)}
                      className="ml-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded text-white/35 hover:bg-white/10 hover:text-white"
                      title="移除素材"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          <textarea
            value={task}
            onChange={(event) => setTask(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void handlePlan();
              }
            }}
            disabled={isPlanning || isExecuting}
            rows={3}
            placeholder="告诉 Agent 你想完成什么…"
            className="ui-scrollbar min-h-[66px] w-full resize-none bg-transparent px-1 py-1 text-xs leading-5 text-white/85 outline-none placeholder:text-white/28 disabled:opacity-50"
          />
          <div className={`mt-2 flex shrink-0 items-center gap-1 ${isPlanning || isExecuting ? 'pointer-events-none opacity-45' : ''}`}>
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowAttachmentMenu((current) => !current);
                }}
                disabled={isPlanning || isExecuting}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
                  showAttachmentMenu
                    ? 'border-accent/50 bg-accent/15 text-accent'
                    : 'border-white/10 bg-white/[0.055] text-white/62 hover:bg-white/[0.08] hover:text-white'
                }`}
                title="添加素材"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              {showAttachmentMenu ? (
                <div data-agent-menu="true" className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-52 overflow-hidden rounded-xl bg-[#171a22] p-1 shadow-[0_18px_44px_rgba(0,0,0,0.52)]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAttachmentMenu(false);
                      onOpenFileManager(addAttachment);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] text-white/72 transition-colors hover:bg-white/8 hover:text-white"
                  >
                    <Library className="h-3.5 w-3.5 text-accent/80" />
                    从画布素材库添加
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAttachmentMenu(false);
                      localAttachmentInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] text-white/72 transition-colors hover:bg-white/8 hover:text-white"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-accent/80" />
                    从本地添加
                  </button>
                </div>
              ) : null}
            </div>
            <NodeSimpleModelSelect
              models={textModels}
              selectedModel={selectedModel}
              onModelChange={(modelId) => {
                updateSession((current) => ({
                  ...current,
                  modelId,
                }));
              }}
              chipClassName={NODE_CONTROL_CHIP_CLASS}
              modelChipClassName={NODE_CONTROL_MODEL_CHIP_CLASS}
            />
            <button
              type="button"
              onClick={() => void handlePlan()}
              disabled={!task.trim() || isPlanning || isExecuting}
              className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/[0.055] text-white/72 transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/25"
              title="生成 Agent 计划"
            >
              {isPlanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
