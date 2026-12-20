import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useReactFlow } from '@xyflow/react';
import {
  BookOpen,
  Clapperboard,
  ClipboardList,
  FilePenLine,
  ImagePlus,
  ListChecks,
  Loader2,
  MapPinned,
  Mic2,
  Package,
  Music,
  ChevronDown,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  UsersRound,
  Video,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react';

import {
  CANVAS_NODE_TYPES,
  type CanvasNodeData,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';
import { basicNodeMenuItems, dramaNodeMenuItems } from './dramaNodes';
import { useCanvasStore } from '@/stores/canvasStore';
import { appendNodePayload, type UpstreamNodePayload } from './workflow/workflowData';
import {
  formatAssetSize,
  readFileAsPersistentAsset,
  type CanvasAssetType,
  type PersistedCanvasAsset,
} from './assets/persistentAssets';
import {
  deleteAssetApi,
  listAssetsApi,
  renameAssetApi,
  updateAssetCategoryApi,
  uploadAssetApi,
  uploadedAssetToPersistentAsset,
  type AssetItemDto,
} from '@/api/assetApi';
import { useAuthStore } from '@/stores/authStore';
import { openSettingsDialog } from '@/features/settings/settingsEvents';
import { useSettingsStore, type AiWorkflowRuleKey } from '@/stores/settingsStore';
import {
  DEFAULT_PROP_EXTRACT_RULE,
  DEFAULT_ROLE_EXTRACT_RULE,
  DEFAULT_SCENE_EXTRACT_RULE,
  DEFAULT_SCRIPT_SEGMENT_RULE,
} from './nodes/scriptNodeUtils';
import {
  DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE,
  DEFAULT_STORYBOARD_PROMPT_RULE,
  DEFAULT_VIDEO_PROMPT_RULE,
} from './nodes/storyboardPromptUtils';

interface DramaNodeLibraryProps {
  onAddNode: (type: CanvasNodeType, data?: Partial<CanvasNodeData>) => void;
  onAddAsset: (assetUrl: string, assetType: CanvasAssetType, assetMeta?: Partial<PersistedCanvasAsset>) => void;
}

type ImportAssetType = CanvasAssetType;
type AssetFilterType = 'all' | CanvasAssetType;
type AssetCategoryFilter = 'all' | 'role' | 'scene' | 'tool' | 'audio' | 'storyboard' | 'voice' | 'sfx' | 'final' | 'other';
type LibraryTab = 'nodes' | 'assets' | 'taskLog' | 'scriptSegmentRule' | 'storyboardPromptRule' | 'storyboardImagePromptRule' | 'videoPromptRule' | 'roleRule' | 'sceneRule' | 'propRule';
type PromptRuleTab = Extract<LibraryTab, 'scriptSegmentRule' | 'storyboardPromptRule' | 'storyboardImagePromptRule' | 'videoPromptRule' | 'roleRule' | 'sceneRule' | 'propRule'>;
type TaskLogFilter = 'all' | 'text' | 'image' | 'video' | 'audio';
type TaskLogStatus = 'running' | 'error' | 'completed' | 'idle';

interface TaskLogItem {
  nodeId: string;
  title: string;
  taskLabel: string;
  modelType: Exclude<TaskLogFilter, 'all'>;
  modelLabel: string;
  status: TaskLogStatus;
  startedAt: number | null;
  error: string | null;
  promptSummary: string;
}
type VisibleAssetItem = {
  url: string;
  type: CanvasAssetType;
  name: string;
  source: string;
  category: string;
  path?: string;
};

interface QuickStarterItem {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  type: CanvasNodeType;
  data: Partial<CanvasNodeData>;
}

const ASSET_CATEGORY_OPTIONS: Array<{ value: AssetCategoryFilter; label: string }> = [
  { value: 'all', label: '全部分类' },
  { value: 'role', label: '角色' },
  { value: 'scene', label: '场景' },
  { value: 'tool', label: '道具' },
  { value: 'audio', label: '音频' },
  { value: 'storyboard', label: '分镜' },
  { value: 'voice', label: '配音' },
  { value: 'sfx', label: '音效' },
  { value: 'final', label: '成片' },
  { value: 'other', label: '其他' },
];
const ASSET_PAGE_SIZE = 10;
const FORMAL_RELEASE_LOCK_WORKFLOW_PROMPTS = false;

const PROMPT_RULE_TABS: Array<{
  tab: PromptRuleTab;
  key: AiWorkflowRuleKey;
  title: string;
  shortTitle: string;
  description: string;
  icon: LucideIcon;
  defaultRule: string;
}> = [
  {
    tab: 'scriptSegmentRule',
    key: 'scriptSegment',
    title: '分段提示词',
    shortTitle: '分段',
    description: '剧本分段节点生成时会自动调用这里的提示词。',
    icon: ListChecks,
    defaultRule: DEFAULT_SCRIPT_SEGMENT_RULE,
  },
  {
    tab: 'storyboardPromptRule',
    key: 'storyboardPrompt',
    title: '分镜提示词',
    shortTitle: '分镜',
    description: '分镜脚本节点生成 Scene 分镜内容时会使用这里的规则。',
    icon: Clapperboard,
    defaultRule: DEFAULT_STORYBOARD_PROMPT_RULE,
  },
  {
    tab: 'storyboardImagePromptRule',
    key: 'storyboardImagePrompt',
    title: '故事板提示词',
    shortTitle: '故事板',
    description: '分镜脚本节点点击“生成故事板”时会使用这里的排版规则。',
    icon: BookOpen,
    defaultRule: DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE,
  },
  {
    tab: 'videoPromptRule',
    key: 'videoPrompt',
    title: '视频提示词',
    shortTitle: '视频',
    description: '分镜脚本节点生成视频前，会优先按这里的规则改写视频提示词。',
    icon: Video,
    defaultRule: DEFAULT_VIDEO_PROMPT_RULE,
  },
  {
    tab: 'roleRule',
    key: 'roleExtract',
    title: '角色提示词',
    shortTitle: '角色',
    description: '后续主体提取角色时，会优先使用这里的角色整理规则。',
    icon: UsersRound,
    defaultRule: DEFAULT_ROLE_EXTRACT_RULE,
  },
  {
    tab: 'sceneRule',
    key: 'sceneExtract',
    title: '场景提示词',
    shortTitle: '场景',
    description: '后续主体提取场景时，会优先使用这里的场景整理规则。',
    icon: MapPinned,
    defaultRule: DEFAULT_SCENE_EXTRACT_RULE,
  },
  {
    tab: 'propRule',
    key: 'propExtract',
    title: '道具提示词',
    shortTitle: '道具',
    description: '后续主体提取道具时，会优先使用这里的道具整理规则。',
    icon: Package,
    defaultRule: DEFAULT_PROP_EXTRACT_RULE,
  },
];

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  return null;
}

function truncateText(value: string, maxLength = 90): string {
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}...` : compact;
}

function getNodeDisplayTitle(node: { type: CanvasNodeType; data: CanvasNodeData; id: string }): string {
  const data = node.data as Record<string, unknown>;
  return readText(data.displayName) || readText(data.label) || TASK_NODE_LABELS[node.type] || node.id;
}

const TASK_NODE_LABELS: Partial<Record<CanvasNodeType, string>> = {
  [CANVAS_NODE_TYPES.imageEdit]: '生图',
  [CANVAS_NODE_TYPES.exportImage]: '生成结果',
  [CANVAS_NODE_TYPES.storyboardGen]: '分镜图生成',
  [CANVAS_NODE_TYPES.textGen]: '文本生成',
  [CANVAS_NODE_TYPES.videoGen]: '生视频',
  [CANVAS_NODE_TYPES.audioGen]: '音频生成',
  [CANVAS_NODE_TYPES.scriptInput]: '剧本结构化',
  [CANVAS_NODE_TYPES.scriptSegment]: '剧本分段',
  [CANVAS_NODE_TYPES.scriptAnalysis]: '剧本分析',
  [CANVAS_NODE_TYPES.subjectExtract]: '资产提取',
  [CANVAS_NODE_TYPES.storyboardPrompt]: '分镜脚本',
};

function resolveTaskModelType(nodeType: CanvasNodeType, data: Record<string, unknown>): TaskLogItem['modelType'] | null {
  const sourceType = readText(data.generationSourceType);
  if (nodeType === CANVAS_NODE_TYPES.videoGen || sourceType === 'videoGen') return 'video';
  if (nodeType === CANVAS_NODE_TYPES.audioGen || sourceType === 'audioGen') return 'audio';
  if (
    nodeType === CANVAS_NODE_TYPES.imageEdit
    || nodeType === CANVAS_NODE_TYPES.exportImage
    || nodeType === CANVAS_NODE_TYPES.storyboardGen
    || sourceType === 'imageEdit'
    || sourceType === 'storyboardGen'
  ) return 'image';
  if (
    nodeType === CANVAS_NODE_TYPES.textGen
    || nodeType === CANVAS_NODE_TYPES.scriptInput
    || nodeType === CANVAS_NODE_TYPES.scriptSegment
    || nodeType === CANVAS_NODE_TYPES.scriptAnalysis
    || nodeType === CANVAS_NODE_TYPES.subjectExtract
    || nodeType === CANVAS_NODE_TYPES.storyboardPrompt
    || sourceType === 'textGen'
  ) return 'text';
  return null;
}

function resolveTaskStatus(data: Record<string, unknown>): TaskLogStatus {
  const running = data.isGenerating === true
    || data.isExtracting === true
    || data.isSegmenting === true
    || data.isAnalyzing === true
    || data.isExtractingAssets === true
    || data.isCreatingStoryboardPrompts === true;
  if (running) return 'running';
  const error = readText(data.generationError) || readText(data.extractError) || readText(data.analysisError) || readText(data.structuredScriptError);
  if (error) return 'error';
  const hasOutput = Boolean(
    readText(data.imageUrl)
    || readText(data.previewImageUrl)
    || readText(data.videoUrl)
    || readText(data.audioUrl)
    || readText(data.fileUrl)
    || readText(data.content)
    || (Array.isArray(data.images) && data.images.length > 0)
    || (Array.isArray(data.roleImageVariants) && data.roleImageVariants.some((item) => Boolean(
      item
      && typeof item === 'object'
      && (readText((item as Record<string, unknown>).imageUrl) || readText((item as Record<string, unknown>).previewImageUrl))
    )))
    || (Array.isArray(data.segments) && data.segments.length > 0)
    || (Array.isArray(data.assetsList) && data.assetsList.length > 0)
    || (Array.isArray(data.scenes) && data.scenes.length > 0)
    || data.analysisResult
    || data.structuredScript
    || readText(data.generationSourceType)
  );
  return hasOutput ? 'completed' : 'idle';
}

function hasGenerationActivity(data: Record<string, unknown>): boolean {
  return Boolean(
    data.isGenerating === true
    || data.isExtracting === true
    || data.isSegmenting === true
    || data.isAnalyzing === true
    || data.isExtractingAssets === true
    || data.isCreatingStoryboardPrompts === true
    || readNumber(data.generationStartedAt) !== null
    || readText(data.generationJobId)
    || (Array.isArray(data.generationJobIds) && data.generationJobIds.length > 0)
    || readText(data.generationSourceType)
    || data.generationDebugContext
    || readText(data.generationError)
    || readText(data.generationErrorDetails)
    || readText(data.extractError)
    || readText(data.analysisError)
    || readText(data.structuredScriptError)
    || resolveTaskStatus(data) !== 'idle'
  );
}

function resolveTaskStartedAt(data: Record<string, unknown>, debugContext: Record<string, unknown> | null): number | null {
  return readTimestamp(data.generationStartedAt)
    || readTimestamp(data.generationCompletedAt)
    || readTimestamp(data.generationUpdatedAt)
    || readTimestamp(data.structuredScriptUpdatedAt)
    || readTimestamp(debugContext?.createdAt)
    || readTimestamp(debugContext?.timestamp);
}

function createTaskLogItem(node: { id: string; type: CanvasNodeType; data: CanvasNodeData }): TaskLogItem | null {
  const data = node.data as Record<string, unknown>;
  const modelType = resolveTaskModelType(node.type, data);
  if (!modelType) return null;
  if (!hasGenerationActivity(data)) return null;
  const debugContext = data.generationDebugContext && typeof data.generationDebugContext === 'object'
    ? data.generationDebugContext as Record<string, unknown>
    : null;
  const error = readText(data.generationError) || readText(data.extractError) || readText(data.analysisError) || readText(data.generationErrorDetails);
  const prompt = readText(debugContext?.prompt) || readText(data.prompt) || readText(data.content) || readText(data.scriptText);
  return {
    nodeId: node.id,
    title: getNodeDisplayTitle(node),
    taskLabel: readText(data.generationSourceType) || TASK_NODE_LABELS[node.type] || '生成任务',
    modelType,
    modelLabel: readText(debugContext?.requestModel) || readText(data.model) || '未指定模型',
    status: resolveTaskStatus(data),
    startedAt: resolveTaskStartedAt(data, debugContext),
    error: error || null,
    promptSummary: truncateText(prompt || '暂无提示词摘要'),
  };
}

function getTaskLogToken(item: TaskLogItem): string {
  return [
    item.nodeId,
    item.status,
    item.startedAt ?? 'no-time',
    item.taskLabel,
    item.modelLabel,
    item.error ?? '',
    item.promptSummary,
  ].join('|');
}

function isPromptRuleTab(tab: LibraryTab): tab is PromptRuleTab {
  return PROMPT_RULE_TABS.some((item) => item.tab === tab);
}

const QUICK_STARTERS: QuickStarterItem[] = [
  {
    id: 'novel-to-drama',
    title: '小说转短剧',
    description: '粘贴小说，拆成反转强的短剧分镜文案',
    icon: BookOpen,
    type: CANVAS_NODE_TYPES.textGen,
    data: {
      displayName: '小说转短剧',
      prompt: '请把下面小说改写为竖屏短剧：要求开头3秒强冲突，每集30-60秒，输出角色表、剧情摘要、分镜列表、台词和画面提示词。',
    },
  },
  {
    id: 'role-library',
    title: '角色库生成',
    description: '统一主角/反派/配角肖像，后续复用',
    icon: UsersRound,
    type: CANVAS_NODE_TYPES.imageEdit,
    data: {
      displayName: '角色库生成',
      prompt: '根据上游剧本角色表生成统一角色肖像，写实短剧风格，半身像，干净背景，保持人物五官、发型、服装可复用。',
    },
  },
  {
    id: 'scene-template',
    title: '场景模板',
    description: '生成办公室、豪宅、街景等常用短剧场景',
    icon: MapPinned,
    type: CANVAS_NODE_TYPES.imageEdit,
    data: {
      displayName: '场景模板',
      prompt: '生成短剧常用场景模板：现代都市高级办公室，冷色调灯光，真实摄影质感，竖屏构图，人物可后期叠加。',
      requestAspectRatio: '9:16',
    },
  },
  {
    id: 'storyboard-board',
    title: '分镜板',
    description: '把剧情自动变成多格分镜画面',
    icon: Clapperboard,
    type: CANVAS_NODE_TYPES.storyboardGen,
    data: {
      displayName: '分镜板',
      prompt: '根据上游剧本生成连续短剧分镜，保持角色一致，镜头语言清晰，情绪递进强，适合竖屏短视频。',
      requestAspectRatio: '9:16',
    },
  },
  {
    id: 'voice-cast',
    title: '配音人声',
    description: '生成女主、男主、旁白等台词音频',
    icon: Mic2,
    type: CANVAS_NODE_TYPES.audioGen,
    data: {
      displayName: '配音人声',
      prompt: '旁白：命运的齿轮从这一刻开始转动，她再也不是那个任人欺负的女孩。',
    },
  },
  {
    id: 'final-render',
    title: '一键合成',
    description: '汇总视频、音频、图片，生成成片清单',
    icon: WandSparkles,
    type: CANVAS_NODE_TYPES.exportImage,
    data: {
      displayName: '一键合成',
      resultKind: 'generic',
      aspectRatio: '9:16',
    },
  },
];

function createEmptyPayload(): UpstreamNodePayload {
  return {
    texts: [],
    images: [],
    videos: [],
    audios: [],
    projectSettings: [],
    scripts: [],
    shotPrompts: [],
    dialogues: [],
  };
}

export function DramaNodeLibrary({ onAddNode, onAddAsset }: DramaNodeLibraryProps) {
  const { fitView } = useReactFlow();
  const nodes = useCanvasStore((state) => state.nodes);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const token = useAuthStore((state) => state.token);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  const setAiWorkflowRule = useSettingsStore((state) => state.setAiWorkflowRule);
  const [pendingImportType, setPendingImportType] = useState<ImportAssetType>('image');
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isLoadingBackendAssets, setIsLoadingBackendAssets] = useState(false);
  const [backendAssets, setBackendAssets] = useState<AssetItemDto[]>([]);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetFilterType, setAssetFilterType] = useState<AssetFilterType>('all');
  const [assetCategoryFilter, setAssetCategoryFilter] = useState<AssetCategoryFilter>('all');
  const [visibleAssetLimit, setVisibleAssetLimit] = useState(ASSET_PAGE_SIZE);
  const [activeTab, setActiveTab] = useState<LibraryTab>('scriptSegmentRule');
  const [clearedTaskLogTokens, setClearedTaskLogTokens] = useState<Set<string>>(() => new Set());
  const [panelOpen, setPanelOpen] = useState(false);
  const [showWorkflowNodes, setShowWorkflowNodes] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<VisibleAssetItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRuleTabOpen = isPromptRuleTab(activeTab);
  const activePromptRule = PROMPT_RULE_TABS.find((item) => item.tab === activeTab) ?? PROMPT_RULE_TABS[0];
  const activePromptRuleValue = aiWorkflowRules[activePromptRule.key]?.trim()
    ? aiWorkflowRules[activePromptRule.key]
    : activePromptRule.defaultRule;
  const ActivePromptRuleIcon = activePromptRule.icon;
  const activePanelSubtitle = activeTab === 'taskLog' ? '当前画布生成状态' : activePromptRule.title;
  const canUseBackendAssets = Boolean(token && token !== 'dev-local-token');
  const rawTaskLogItems = useMemo(
    () => nodes
      .map((node) => createTaskLogItem({
        id: node.id,
        type: node.type as CanvasNodeType,
        data: node.data as CanvasNodeData,
      }))
      .filter((item): item is TaskLogItem => Boolean(item))
      .sort((left, right) => {
        const statusRank: Record<TaskLogStatus, number> = { running: 0, error: 1, completed: 2, idle: 3 };
        const rankDelta = statusRank[left.status] - statusRank[right.status];
        if (rankDelta !== 0) return rankDelta;
        return (right.startedAt ?? 0) - (left.startedAt ?? 0);
      }),
    [nodes]
  );
  const taskLogItems = useMemo(
    () => rawTaskLogItems.filter((item) => !clearedTaskLogTokens.has(getTaskLogToken(item))),
    [clearedTaskLogTokens, rawTaskLogItems]
  );

  const assets = nodes.reduce((acc, node) => {
    appendNodePayload(node, acc);
    return acc;
  }, createEmptyPayload());

  const allVisibleAssets = useMemo(() => {
    const nodeAssets: VisibleAssetItem[] = [
      ...assets.images.map((url) => ({ url, type: 'image' as const, name: resolveAssetLabel(url), source: '画布', category: 'other' })),
      ...assets.videos.map((url) => ({ url, type: 'video' as const, name: resolveAssetLabel(url), source: '画布', category: 'other' })),
      ...assets.audios.map((url) => ({ url, type: 'audio' as const, name: resolveAssetLabel(url), source: '画布', category: 'other' })),
    ];
    const remoteAssets: VisibleAssetItem[] = backendAssets.map((asset) => ({
      url: asset.url,
      type: asset.type,
      name: asset.name,
      path: asset.path,
      category: normalizeAssetCategory(asset.category),
      source: canUseBackendAssets ? '后端' : '资产库',
    }));
    const seen = new Set<string>();
    return [...remoteAssets, ...nodeAssets].filter((asset) => {
      const key = `${asset.type}:${asset.url}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [assets.audios, assets.images, assets.videos, backendAssets]);

  const visibleAssets = useMemo(() => {
    const keyword = assetSearch.trim().toLowerCase();
    return allVisibleAssets.filter((asset) => {
      if (assetFilterType !== 'all' && asset.type !== assetFilterType) {
        return false;
      }
      if (assetCategoryFilter !== 'all' && normalizeAssetCategory(asset.category) !== assetCategoryFilter) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return `${asset.name} ${asset.url} ${asset.source} ${asset.type} ${asset.category}`.toLowerCase().includes(keyword);
    });
  }, [allVisibleAssets, assetCategoryFilter, assetFilterType, assetSearch]);
  const pagedVisibleAssets = visibleAssets.slice(0, visibleAssetLimit);
  const hasMoreAssets = visibleAssets.length > visibleAssetLimit;

  useEffect(() => {
    setVisibleAssetLimit(ASSET_PAGE_SIZE);
  }, [assetSearch, assetFilterType, assetCategoryFilter]);

  const loadBackendAssets = async () => {
    setIsLoadingBackendAssets(true);
    setImportError(null);
    try {
      const items = await listAssetsApi(token || 'dev-local-token');
      setBackendAssets(items);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoadingBackendAssets(false);
    }
  };

  useEffect(() => {
    void loadBackendAssets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, panelOpen, activeTab]);

  const handlePickAsset = (type: ImportAssetType) => {
    setPendingImportType(type);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.accept = resolveAccept(type);
      fileInputRef.current.click();
    }
  };

  const handleAssetFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    setImportError(null);
    setImportNotice(null);
    try {
      const asset = canUseBackendAssets
        ? uploadedAssetToPersistentAsset(await uploadAssetApi(token as string, file, pendingImportType))
        : await readFileAsPersistentAsset(file, pendingImportType);
      if (canUseBackendAssets) {
        setImportNotice('素材已上传到后端 media 文件夹，可跨项目复用。');
        void loadBackendAssets();
      }
      onAddAsset(asset.url, pendingImportType, asset);
    } catch {
      try {
        const fallbackAsset = await readFileAsPersistentAsset(file, pendingImportType);
        onAddAsset(fallbackAsset.url, pendingImportType, fallbackAsset);
        setImportNotice('后端上传失败，已回退为项目内本地保存。');
      } catch (fallbackError) {
        setImportError(fallbackError instanceof Error ? fallbackError.message : String(fallbackError));
      }
    } finally {
      setIsImporting(false);
    }
  };

  const handleRenameBackendAsset = async (asset: { path?: string; name: string }) => {
    if (!canUseBackendAssets || !asset.path) {
      return;
    }
    const nextName = window.prompt('输入新的素材名称', asset.name);
    if (!nextName || nextName.trim() === asset.name) {
      return;
    }
    setImportError(null);
    try {
      await renameAssetApi(token as string, asset.path, nextName.trim());
      setImportNotice('素材已重命名。');
      await loadBackendAssets();
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleDeleteBackendAsset = async (asset: { path?: string; name: string }) => {
    if (!canUseBackendAssets || !asset.path) {
      return;
    }
    if (!window.confirm(`确定删除素材「${asset.name}」吗？此操作不可恢复。`)) {
      return;
    }
    setImportError(null);
    try {
      await deleteAssetApi(token as string, asset.path);
      setImportNotice('素材已删除。');
      await loadBackendAssets();
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleChangeBackendAssetCategory = async (asset: { path?: string; name: string; category?: string }) => {
    if (!canUseBackendAssets || !asset.path) {
      return;
    }
    const currentCategory = normalizeAssetCategory(asset.category);
    const choices = ASSET_CATEGORY_OPTIONS
      .filter((item) => item.value !== 'all')
      .map((item) => `${item.value}=${item.label}`)
      .join('，');
    const nextCategory = window.prompt(`输入分类：${choices}`, currentCategory);
    if (!nextCategory || nextCategory.trim() === currentCategory) {
      return;
    }
    setImportError(null);
    try {
      await updateAssetCategoryApi(token as string, asset.path, nextCategory.trim());
      setImportNotice('素材分类已更新。');
      await loadBackendAssets();
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
    <aside className="pointer-events-auto absolute bottom-3 left-3 z-40 flex h-10 items-center gap-1 rounded-xl border border-white/10 bg-[#121318]/88 p-1 shadow-[0_16px_42px_rgba(0,0,0,0.5)] backdrop-blur-2xl">
      <button
        type="button"
        disabled={FORMAL_RELEASE_LOCK_WORKFLOW_PROMPTS}
        title={FORMAL_RELEASE_LOCK_WORKFLOW_PROMPTS ? '提示词编辑（正式版不可查看/编辑）' : '提示词编辑'}
        onClick={() => {
          if (FORMAL_RELEASE_LOCK_WORKFLOW_PROMPTS) {
            return;
          }
          if (!isPromptRuleTab(activeTab)) {
            setActiveTab('scriptSegmentRule');
          }
          setPanelOpen(true);
        }}
        className={`relative flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
          FORMAL_RELEASE_LOCK_WORKFLOW_PROMPTS
            ? 'cursor-not-allowed text-white/12 opacity-45'
            : panelOpen && isPromptRuleTab(activeTab)
              ? 'bg-white/15 text-white'
              : 'text-white/55 hover:bg-white/10 hover:text-white'
        }`}
      >
        <FilePenLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => {
          setActiveTab('taskLog');
          setPanelOpen(true);
        }}
        title="任务日志"
        className={`relative flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
          panelOpen && activeTab === 'taskLog' ? 'bg-white/15 text-white' : 'text-white/55 hover:bg-white/10 hover:text-white'
        }`}
      >
        <ClipboardList className="h-3.5 w-3.5" />
      </button>
      <div className="mx-0.5 h-5 w-px bg-white/10" />
      <button
        type="button"
        onClick={() => openSettingsDialog({ category: 'providers' })}
        title="设置"
        className="flex h-7 w-7 items-center justify-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-white"
      >
        <Settings className="h-3.5 w-3.5" />
      </button>
    </aside>

    {panelOpen ? (
    <aside
      className={`pointer-events-auto absolute bottom-16 left-3 z-40 overflow-hidden border border-white/10 bg-[#171a20]/96 shadow-[0_18px_48px_rgba(0,0,0,0.52)] backdrop-blur-2xl ${
            activeTab === 'taskLog' ? 'w-[660px] rounded-xl' : 'w-[330px] rounded-xl'
      }`}
      style={{
        maxHeight: activeTab === 'taskLog' ? 'min(430px, calc(100vh - 96px))' : 'calc(100vh - 96px)',
      }}
    >
      <input ref={fileInputRef} type="file" className="hidden" onChange={handleAssetFileChange} />
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-2 py-1.5">
        <div>
          <div className="text-[11px] font-semibold text-white/88">{activeTab === 'taskLog' ? '任务日志' : '提示词库'}</div>
          <div className="text-[9px] text-white/38">{activePanelSubtitle}</div>
        </div>
        <div className="flex items-center gap-1">
          {activeTab === 'taskLog' ? (
            <button
              type="button"
              onClick={() => setClearedTaskLogTokens(new Set(rawTaskLogItems.map(getTaskLogToken)))}
              disabled={taskLogItems.length === 0}
              className="flex h-6 items-center gap-1 rounded-md px-2 text-[10px] font-medium text-white/50 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-white/50"
              title="清理当前任务日志记录"
            >
              <Trash2 className="h-3 w-3" />
              清理
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setPanelOpen(false)}
            className="flex h-5 w-5 items-center justify-center rounded-md text-white/45 transition-colors hover:bg-white/10 hover:text-white"
            title="关闭"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {activeTab === 'nodes' ? (
      <>
      <div className="border-b border-white/10 p-1.5">
        <div className="mb-1 px-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-white/32">
          基础节点
        </div>
        <div className="space-y-0.5">
          {basicNodeMenuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onAddNode(item.type, item.defaultData)}
                className="group flex h-[34px] w-full items-center gap-1.5 rounded-lg px-1.5 text-left transition-colors hover:bg-white/[0.07]"
                title={item.description}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/8 bg-white/[0.055] text-white/70 transition-colors group-hover:bg-white/10 group-hover:text-white">
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold leading-4 text-white/90">
                    {item.label}
                  </span>
                  <span className="block truncate text-[9px] leading-3 text-white/38">
                    {item.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="hidden border-b border-border-dark p-2">
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-text-dark">
            <Sparkles className="h-3.5 w-3.5 text-accent" />
            短剧快捷入口
          </div>
          <div className="text-[10px] text-text-muted">常用模板</div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {QUICK_STARTERS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onAddNode(item.type, item.data)}
                className="group rounded-xl border border-border-dark bg-bg-dark/70 px-2 py-2 text-left transition-colors hover:border-accent/50 hover:bg-accent/10"
                title={item.description}
              >
                <div className="flex items-center gap-1.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent/12 text-accent group-hover:bg-accent group-hover:text-white">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 truncate text-xs font-medium text-text-dark">{item.title}</span>
                </div>
                <div className="mt-1 line-clamp-2 text-[10px] leading-4 text-text-muted">
                  {item.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-1">
        <button
          type="button"
          onClick={() => setShowWorkflowNodes((value) => !value)}
          className="flex h-7 w-full items-center justify-between rounded-lg px-2 text-[9px] font-semibold text-white/45 transition-colors hover:bg-white/[0.06] hover:text-white/82"
        >
          <span>更多工作流节点</span>
          <ChevronDown className={`h-3 w-3 transition-transform ${showWorkflowNodes ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {showWorkflowNodes ? (
      <div className="ui-scrollbar max-h-[calc(100vh-360px)] space-y-0.5 overflow-y-auto p-1 pt-0">
        {dramaNodeMenuItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onAddNode(item.type, item.defaultData)}
              className="group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-white/[0.06]"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/[0.06] text-white/75 transition-colors group-hover:bg-white/15 group-hover:text-white">
                <Icon className="h-3 w-3" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[10px] font-medium text-white/85">{item.label}</span>
                <span className="block truncate text-[9px] leading-3 text-white/35">{item.description}</span>
              </span>
            </button>
          );
        })}
      </div>
      ) : null}
      </>
      ) : null}

      {activeTab === 'taskLog' ? (
      <div className="p-2">
        <div className="mb-2 grid grid-cols-[92px_92px_92px_minmax(130px,1fr)_118px_64px] gap-2 px-2 text-[10px] text-white/42">
          <span>任务大类</span>
          <span>任务</span>
          <span>模型</span>
          <span>描述</span>
          <span>失败原因</span>
          <span>状态</span>
        </div>
        <div className="ui-scrollbar max-h-[340px] overflow-y-auto pr-1">
          {taskLogItems.map((item) => (
            <button
              key={item.nodeId}
              type="button"
              className="grid min-h-10 w-full grid-cols-[92px_92px_92px_minmax(130px,1fr)_118px_64px] items-center gap-2 rounded-none bg-white/[0.06] px-2 py-2 text-left text-[11px] transition-colors hover:bg-cyan-300/[0.08]"
              onClick={() => {
                setSelectedNode(item.nodeId);
                void fitView({ nodes: [{ id: item.nodeId }], padding: 0.45, duration: 320 });
              }}
            >
              <span className="truncate font-medium text-white/85">{item.taskLabel}</span>
              <span className="truncate text-white/78">{item.title}</span>
              <span className="truncate font-semibold text-white/88">{item.modelLabel}</span>
              <span className="truncate text-white/70">{item.promptSummary}</span>
              <span className="truncate text-red-200/85">{item.error ?? ''}</span>
              <span className={`truncate font-semibold ${resolveTaskStatusTextClass(item.status)}`}>
                {resolveTaskStatusLabel(item.status)}
              </span>
            </button>
          ))}
          {taskLogItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 px-3 py-8 text-center text-xs text-white/42">
              当前画布暂无生成任务。
            </div>
          ) : null}
        </div>
      </div>
      ) : null}

      {promptRuleTabOpen ? (
      <div className="p-2">
        <div className="mb-2 grid grid-cols-4 gap-1">
          {PROMPT_RULE_TABS.map((item) => (
            <button
              key={item.tab}
              type="button"
              onClick={() => setActiveTab(item.tab)}
              className={`rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
                activeTab === item.tab
                  ? 'bg-cyan-300/14 text-cyan-100'
                  : 'bg-white/[0.04] text-white/45 hover:bg-white/[0.08] hover:text-white/80'
              }`}
            >
              {item.shortTitle}
            </button>
          ))}
        </div>
        <div className="rounded-xl border border-cyan-300/14 bg-cyan-300/[0.045] p-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cyan-300/20 bg-cyan-300/8 text-cyan-100">
              <ActivePromptRuleIcon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-white/88">{activePromptRule.title}</div>
              <div className="text-[10px] text-white/42">{activePromptRule.description}</div>
            </div>
          </div>
          <textarea
            value={activePromptRuleValue}
            onChange={(event) => setAiWorkflowRule(activePromptRule.key, event.target.value)}
            className="nodrag nowheel ui-scrollbar mt-2 h-[360px] w-full resize-none rounded-lg border border-white/10 bg-[#0f1115] px-2.5 py-2 text-[11px] leading-5 text-white/78 outline-none placeholder:text-white/30 focus:border-cyan-300/40"
          />
        </div>
      </div>
      ) : null}

      {activeTab === 'assets' ? (
      <div className="p-2">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-[11px] font-semibold text-text-dark">素材库</div>
          <div className="flex gap-1">
            {true ? (
              <ImportButton
                title={canUseBackendAssets ? '刷新后端素材' : '刷新资产库'}
                onClick={() => void loadBackendAssets()}
                icon={isLoadingBackendAssets
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  : <RefreshCw className="h-3.5 w-3.5" />}
              />
            ) : null}
            <ImportButton title="导入图片" onClick={() => handlePickAsset('image')} icon={<ImagePlus className="h-3.5 w-3.5" />} />
            <ImportButton title="导入视频" onClick={() => handlePickAsset('video')} icon={<Video className="h-3.5 w-3.5" />} />
            <ImportButton title="导入音频" onClick={() => handlePickAsset('audio')} icon={<Music className="h-3.5 w-3.5" />} />
          </div>
        </div>
        {isImporting ? (
          <div className="mb-2 rounded-lg border border-accent/30 bg-accent/10 px-2 py-1.5 text-[11px] text-accent">
            {canUseBackendAssets ? '正在上传素材到后端 media 文件夹...' : '正在保存素材到本地项目...'}
          </div>
        ) : null}
        {importNotice ? (
          <div className="mb-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-200">
            {importNotice}
          </div>
        ) : null}
        {importError ? (
          <div className="mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2 py-1.5 text-[11px] text-red-200">
            {importError}
          </div>
        ) : null}
        <div className="grid grid-cols-3 gap-1 text-center">
          <AssetCount label="图片" count={assets.images.length + backendAssets.filter((asset) => asset.type === 'image').length} />
          <AssetCount label="视频" count={assets.videos.length + backendAssets.filter((asset) => asset.type === 'video').length} />
          <AssetCount label="音频" count={assets.audios.length + backendAssets.filter((asset) => asset.type === 'audio').length} />
        </div>
        <div className="mt-2 space-y-2">
          <input
            value={assetSearch}
            onChange={(event) => setAssetSearch(event.target.value)}
            placeholder="搜索素材名称/URL"
            className="nodrag w-full rounded-md border border-border-dark bg-bg-dark px-2 py-1 text-[10px] text-text-dark outline-none placeholder:text-text-muted focus:border-accent/60"
          />
          <div className="grid grid-cols-4 gap-1">
            {[
              ['all', '全部'],
              ['image', '图片'],
              ['video', '视频'],
              ['audio', '音频'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setAssetFilterType(value as AssetFilterType)}
                className={`rounded-md border px-1.5 py-1 text-[10px] transition-colors ${
                  assetFilterType === value
                    ? 'border-accent/60 bg-accent/15 text-accent'
                    : 'border-border-dark bg-bg-dark text-text-muted hover:border-accent/40 hover:text-text-dark'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="hidden grid-cols-3 gap-1">
            {ASSET_CATEGORY_OPTIONS.filter((item) => item.value !== 'all').slice(0, 6).map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setAssetCategoryFilter(item.value)}
                className={`rounded-lg border px-2 py-1 text-[10px] transition-colors ${
                  assetCategoryFilter === item.value
                    ? 'border-accent/60 bg-accent/15 text-accent'
                    : 'border-border-dark bg-bg-dark text-text-muted hover:border-accent/40 hover:text-text-dark'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <select
            value={assetCategoryFilter}
            onChange={(event) => setAssetCategoryFilter(event.target.value as AssetCategoryFilter)}
            className="nodrag w-full rounded-md border border-border-dark bg-bg-dark px-2 py-1 text-[10px] text-text-dark outline-none focus:border-accent/60"
          >
            {ASSET_CATEGORY_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div className="mt-2 max-h-[calc(100vh-310px)] min-h-[360px] space-y-1 overflow-y-auto pr-1">
          {pagedVisibleAssets.map((asset, index) => (
            <div
              key={`${asset.url}-${index}`}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'copy';
                event.dataTransfer.setData('application/x-suifeng-canvas-asset', JSON.stringify({
                  url: asset.url,
                  type: asset.type,
                  name: asset.name,
                }));
                event.dataTransfer.setData('text/plain', asset.url);
              }}
              className="group/asset flex items-center gap-1.5 rounded-md border border-border-dark bg-bg-dark p-1 text-[10px] text-text-muted transition-colors hover:border-accent/50 hover:text-text-dark"
              title={`${asset.url}\n可拖到画布生成素材节点`}
            >
              <button
                type="button"
                className="shrink-0"
                onClick={(event) => {
                  event.stopPropagation();
                  setPreviewAsset(asset);
                }}
                title="预览素材"
              >
                <AssetThumb type={asset.type} url={asset.url} />
              </button>
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => onAddAsset(asset.url, asset.type)}
              >
                <div className="truncate text-xs font-medium text-text-dark">{asset.name}</div>
                <div className="mt-0.5 flex items-center gap-1">
                  <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[9px] uppercase text-text-muted">{asset.type}</span>
                  <span className="rounded bg-accent/10 px-1 py-0.5 text-[9px] text-accent">{resolveAssetCategoryLabel(asset.category)}</span>
                  <span className="truncate text-[9px] text-text-muted">{asset.source}</span>
                </div>
              </button>
              {asset.source === '后端' ? (
                <>
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 text-[9px] hover:bg-white/10 hover:text-text-dark"
                    onClick={() => void handleChangeBackendAssetCategory(asset)}
                  >
                    类
                  </button>
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 text-[9px] hover:bg-white/10 hover:text-text-dark"
                    onClick={() => void handleRenameBackendAsset(asset)}
                  >
                    改
                  </button>
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 text-[9px] hover:bg-red-500/20 hover:text-red-200"
                    onClick={() => void handleDeleteBackendAsset(asset)}
                  >
                    删
                  </button>
                </>
              ) : null}
            </div>
          ))}
          {hasMoreAssets ? (
            <button
              type="button"
              onClick={() => setVisibleAssetLimit((value) => value + ASSET_PAGE_SIZE)}
              className="w-full rounded-md border border-border-dark bg-bg-dark px-2 py-1 text-center text-[10px] text-text-muted transition-colors hover:border-accent/50 hover:text-text-dark"
            >
              显示更多（{visibleAssetLimit}/{visibleAssets.length}）
            </button>
          ) : null}
          {visibleAssets.length === 0 ? (
            <div className="rounded-md border border-dashed border-border-dark px-2 py-2 text-center text-[10px] text-text-muted">
              {allVisibleAssets.length === 0
                ? `可导入本地素材，生成结果也会自动出现在这里${canUseBackendAssets ? '；后端素材可跨项目复用' : ''}`
                : '没有匹配的素材，请调整搜索关键词或类型筛选。'}
            </div>
          ) : null}
        </div>
      </div>
      ) : null}
      {previewAsset ? (
        <AssetPreviewDialog
          asset={previewAsset}
          onClose={() => setPreviewAsset(null)}
          onAdd={() => {
            onAddAsset(previewAsset.url, previewAsset.type);
            setPreviewAsset(null);
          }}
        />
      ) : null}
    </aside>
    ) : null}
    </>
  );
}

function resolveTaskStatusLabel(status: TaskLogStatus): string {
  switch (status) {
    case 'running':
      return '进行中';
    case 'error':
      return '失败';
    case 'completed':
      return '已完成';
    case 'idle':
    default:
      return '未开始';
  }
}

function resolveTaskStatusTextClass(status: TaskLogStatus): string {
  switch (status) {
    case 'running':
      return 'text-cyan-200';
    case 'error':
      return 'text-red-200';
    case 'completed':
      return 'text-green-400';
    case 'idle':
    default:
      return 'text-white/45';
  }
}

function resolveAssetLabel(assetUrl: string): string {
  if (assetUrl.startsWith('data:')) {
    const [header = ''] = assetUrl.split(',', 1);
    const estimatedBytes = Math.round(Math.max(0, assetUrl.length - header.length - 1) * 0.75);
    return `本地保存素材 · ${formatAssetSize(estimatedBytes)}`;
  }
  try {
    const parsed = new URL(assetUrl);
    if (parsed.pathname.includes('/media/')) {
      return decodeURIComponent(parsed.pathname.split('/').pop() || '后端素材');
    }
  } catch {
    // ignore non-URL strings
  }
  return assetUrl;
}

function normalizeAssetCategory(category: unknown): AssetCategoryFilter {
  const value = typeof category === 'string' ? category : 'other';
  return ASSET_CATEGORY_OPTIONS.some((item) => item.value === value && value !== 'all')
    ? value as AssetCategoryFilter
    : 'other';
}

function resolveAssetCategoryLabel(category: unknown): string {
  const normalized = normalizeAssetCategory(category);
  return ASSET_CATEGORY_OPTIONS.find((item) => item.value === normalized)?.label ?? '其他';
}

function resolveAccept(type: ImportAssetType): string {
  if (type === 'image') return 'image/*';
  if (type === 'video') return 'video/*';
  return 'audio/*';
}

function ImportButton({ title, icon, onClick }: { title: string; icon: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-5 w-5 items-center justify-center rounded-md border border-border-dark text-text-muted transition-colors hover:border-accent/50 hover:bg-bg-dark hover:text-accent"
    >
      {icon}
    </button>
  );
}

function AssetThumb({ type, url }: { type: CanvasAssetType; url: string }) {
  if (type === 'image') {
    return (
        <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md border border-white/10 bg-surface-dark">
        <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
      </div>
    );
  }
  const Icon = type === 'video' ? Video : Music;
  return (
    <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 ${
      type === 'video' ? 'bg-amber-500/10 text-amber-300' : 'bg-fuchsia-500/10 text-fuchsia-300'
    }`}>
      <Icon className="h-4 w-4" />
    </div>
  );
}

function AssetPreviewDialog({
  asset,
  onClose,
  onAdd,
}: {
  asset: VisibleAssetItem;
  onClose: () => void;
  onAdd: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div className="w-full max-w-[720px] overflow-hidden rounded-2xl border border-border-dark bg-surface-dark shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-border-dark px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-text-dark">{asset.name}</div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-text-muted">
              <span>{asset.type}</span>
              <span>·</span>
              <span>{resolveAssetCategoryLabel(asset.category)}</span>
              <span>·</span>
              <span>{asset.source}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border-dark px-2 py-1 text-xs text-text-muted transition-colors hover:bg-bg-dark hover:text-text-dark"
          >
            关闭
          </button>
        </div>
        <div className="flex min-h-[280px] items-center justify-center bg-black/30 p-4">
          {asset.type === 'image' ? (
            <img src={asset.url} alt={asset.name} className="max-h-[60vh] max-w-full rounded-xl object-contain" />
          ) : asset.type === 'video' ? (
            <video src={asset.url} controls className="max-h-[60vh] max-w-full rounded-xl bg-black" />          ) : (
            <div className="w-full max-w-[520px] rounded-2xl border border-border-dark bg-bg-dark p-5">
              <div className="mb-3 flex items-center gap-2 text-sm font-medium text-text-dark">
                <Music className="h-4 w-4 text-fuchsia-300" />
                音频预览
              </div>
              <audio src={asset.url} controls className="w-full" />
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-border-dark px-4 py-3">
          <div className="min-w-0 truncate text-[11px] text-text-muted" title={asset.url}>{asset.url}</div>
          <button
            type="button"
            onClick={onAdd}
            className="shrink-0 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
          >
            添加到画布
          </button>
        </div>
      </div>
    </div>
  );
}

function AssetCount({ label, count }: { label: string; count: number }) {
  return (
    <div className="rounded-md bg-bg-dark px-2 py-1">
      <div className="text-xs font-semibold text-text-dark">{count}</div>
      <div className="text-[9px] text-text-muted">{label}</div>
    </div>
  );
}



