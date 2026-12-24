import type { Edge, Node, XYPosition } from '@xyflow/react';
import type { StructuredScriptPayload } from '@/features/canvas/workflow/structuredScript';

export const CANVAS_NODE_TYPES = {
  upload: 'uploadNode',
  imageEdit: 'imageNode',
  exportImage: 'exportImageNode',
  textAnnotation: 'textAnnotationNode',
  group: 'groupNode',
  storyboardSplit: 'storyboardNode',
  storyboardGen: 'storyboardGenNode',
  textGen: 'textGenNode',
  videoGen: 'videoGenNode',
  audioGen: 'audioGenNode',
  scriptInput: 'scriptInputNode',
  scriptSegment: 'scriptSegmentNode',
  storyboardPrompt: 'storyboardPromptNode',
  scriptAnalysis: 'scriptAnalysisNode',
  subjectExtract: 'subjectExtractNode',
  directorDesk: 'directorDeskNode',
} as const;

export type CanvasNodeType = (typeof CANVAS_NODE_TYPES)[keyof typeof CANVAS_NODE_TYPES];
export type AssetGroupKind = 'role' | 'scene' | 'tool' | 'creature' | 'normal';
export type ImageCardType = 'image' | 'roleImage';

export const DEFAULT_ASPECT_RATIO = '1:1';
export const AUTO_REQUEST_ASPECT_RATIO = 'auto';
export const DEFAULT_NODE_WIDTH = 220;
export const EXPORT_RESULT_NODE_DEFAULT_WIDTH = 288;
export const EXPORT_RESULT_NODE_LAYOUT_HEIGHT = 288;
export const EXPORT_RESULT_NODE_MIN_WIDTH = 96;
export const EXPORT_RESULT_NODE_MIN_HEIGHT = 96;

export const IMAGE_SIZES = ['0.5K', '1K', '2K', '4K'] as const;
export const IMAGE_ASPECT_RATIOS = [
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '21:9',
] as const;

export type ImageSize = (typeof IMAGE_SIZES)[number];

export interface NodeDisplayData {
  displayName?: string;
  [key: string]: unknown;
}

export interface NodeImageData extends NodeDisplayData {
  imageUrl: string | null;
  previewImageUrl?: string | null;
  images?: CanvasImageResultItem[];
  mainImageIndex?: number;
  isImagesExpanded?: boolean;
  disablePreviewImage?: boolean;
  imageViewMode?: 'normal' | 'panorama';
  panoramaPostProcess?: boolean;
  panoramaPostProcessError?: string | null;
  aspectRatio: string;
  isSizeManuallyAdjusted?: boolean;
  [key: string]: unknown;
}

export interface CanvasImageResultItem {
  imageUrl: string;
  previewImageUrl?: string | null;
  sourceUrl?: string | null;
  thumbUrl?: string | null;
  localPath?: string | null;
}

export interface UploadImageNodeData extends NodeImageData {
  sourceFileName?: string | null;
  mediaType?: 'image' | 'video' | 'audio' | 'file';
  videoUrl?: string | null;
  audioUrl?: string | null;
  fileUrl?: string | null;
  sourceMimeType?: string | null;
  sourceFileSize?: number | null;
}

export type ExportImageNodeResultKind =
  | 'generic'
  | 'video'
  | 'storyboardGenOutput'
  | 'storyboardSplitExport'
  | 'storyboardFrameEdit';

export interface ExportImageNodeData extends NodeImageData {
  resultKind?: ExportImageNodeResultKind;
  importedFromAssetLibrary?: boolean;
}

export interface GroupNodeData extends NodeDisplayData {
  label: string;
  assetGroupType?: AssetGroupKind;
  imageGroupSettings?: {
    model?: string;
    requestAspectRatio?: string;
    size?: ImageSize;
    extraParams?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface TextAnnotationNodeData extends NodeDisplayData {
  content: string;
  [key: string]: unknown;
}

export interface DirectorDeskNodeData extends NodeDisplayData {
  directorDeskInstanceId?: string | null;
  description?: string;
  [key: string]: unknown;
}

export interface ImageEditNodeData extends NodeImageData {
  imageCardType?: ImageCardType;
  prompt: string;
  internalGenerationPrompt?: string;
  model: string;
  size: ImageSize;
  requestAspectRatio?: string;
  referenceImages?: string[];
  roleImageVariants?: RoleImageVariant[];
  activeRoleImageVariantId?: string | null;
  voiceUrl?: string | null;
  voiceFileName?: string | null;
  voiceMimeType?: string | null;
  voiceFileSize?: number | null;
  voicePresetProvider?: string | null;
  voicePresetId?: string | null;
  voicePresetName?: string | null;
  extraParams?: Record<string, unknown>;
  isGenerating?: boolean;
  generationStartedAt?: number | null;
  generationDurationMs?: number;
  generationJobId?: string | null;
  generationJobIds?: string[];
  generationExpectedResultCount?: number;
  generationError?: string | null;
}

export interface TextGenNodeData extends NodeDisplayData {
  prompt: string;
  model: string;
  content: string;
  structuredScript?: StructuredScriptPayload | null;
  structuredScriptError?: string | null;
  structuredScriptUpdatedAt?: string | null;
  referenceImages?: string[];
  extraParams?: Record<string, unknown>;
  isGenerating?: boolean;
  generationStartedAt?: number | null;
  generationDurationMs?: number;
  generationJobId?: string | null;
  generationError?: string | null;
}

export interface VideoGenNodeData extends NodeImageData {
  prompt: string;
  model: string;
  size: string;
  videoUrl?: string | null;
  requestAspectRatio?: string;
  referenceImages?: string[];
  referenceAudios?: string[];
  /** 首尾帧模式下显式指定的首帧 / 尾帧图片，其余参考图按普通参考处理 */
  frameImages?: { first?: string; last?: string };
  excludedRoleVoiceNodeIds?: string[];
  generationMode?: string;
  durationSeconds?: number;
  extraParams?: Record<string, unknown>;
  isGenerating?: boolean;
  generationStartedAt?: number | null;
  generationDurationMs?: number;
  generationError?: string | null;
}

export interface AudioGenNodeData extends NodeDisplayData {
  prompt: string;
  model: string;
  audioUrl: string | null;
  generatedLyrics?: string | null;
  audioCoverUrl?: string | null;
  audioTitle?: string | null;
  audioDurationSeconds?: number | null;
  extraParams?: Record<string, unknown>;
  isGenerating?: boolean;
  generationStartedAt?: number | null;
  generationDurationMs?: number;
  generationJobId?: string | null;
  generationError?: string | null;
}

export interface ScriptSegmentItem {
  id: string;
  title: string;
  text: string;
  duration?: string;
  characters?: string[];
  endingBeat?: string;
  transitionLogic?: string;
  shortReason?: string;
}

export interface ScriptSegmentHistoryItem {
  id: string;
  createdAt: string;
  model?: string;
  segmentCount: number;
  content: string;
  segments: ScriptSegmentItem[];
  rule?: string;
  durationMode?: 'smart' | 'target';
  targetDuration?: string;
  segmentMode?: 'smart' | 'fixed';
  fixedSegmentCount?: number;
}

export interface ScriptAnalysisSceneItem {
  sceneId: string;
  duration: string;
  sceneCoreFunction: string;
  sceneSetting: string;
  characterInScene: string;
  shotInherit: string;
  visualContentAnalysis: string;
  dialogueAnalysis: string;
  endingBeatAnalysis: string;
}

export interface ScriptAnalysisResultData {
  scriptTitle: string;
  overallNarrativeAnalysis: string;
  sceneListAnalysis: ScriptAnalysisSceneItem[];
  characterImageAnalysis: string;
  rhythmDesignAnalysis: string;
  foreshadowLayout: string;
  audioDesign: string;
  visualSymbol: string;
  extensibilitySuggestion: string;
}

export type SubjectAssetType = 'role' | 'scene' | 'tool' | 'creature';

export interface DramaComposeJobRecord {
  id: string;
  episodeId: string;
  jobId?: string;
  status: 'running' | 'succeeded' | 'failed';
  createdAt: string;
  resultUrl?: string;
  filename?: string;
  error?: string;
  warnings?: string[];
}

export type RoleImageVariantSource = 'assetExtract' | 'manual' | 'generated' | 'original';

export interface DramaMediaVersion {
  id: string;
  imageUrl?: string | null;
  previewImageUrl?: string | null;
  videoUrl?: string | null;
  remoteVideoUrl?: string | null;
  prompt: string;
  model?: string;
  createdAt: string;
}

/**
 * 分析产出的第一版提示词，只记录一次。
 * 用户后续改动只更新当前 prompt，不会覆盖这份底稿，需要时可以恢复。
 */
export interface DramaPromptBaseline {
  prompt: string;
  createdAt: string;
}

export interface RoleImageVariant {
  id: string;
  title: string;
  description: string;
  prompt: string;
  /** 创建/分析时的第一版提示词，用于「恢复分析提示词」 */
  promptBaseline?: DramaPromptBaseline;
  imageUrl?: string | null;
  previewImageUrl?: string | null;
  source: RoleImageVariantSource;
  createdAt: string;
  sourceImageUrl?: string | null;
  isGenerating?: boolean;
  generationError?: string | null;
  imageHistory?: DramaMediaVersion[];
}

export interface SubjectAssetItem {
  id?: string;
  name: string;
  desc: string;
  prompt: string;
  /** 分析产出的第一版提示词，用于「恢复分析提示词」 */
  promptBaseline?: DramaPromptBaseline;
  type: SubjectAssetType;
  variants?: RoleImageVariant[];
  previewImageUrl?: string | null;
  imageUrl?: string | null;
  imageHistory?: DramaMediaVersion[];
  gender?: string;
  age?: string;
  voiceUrl?: string | null;
  voiceFileName?: string;
}

export interface DramaScriptEpisode {
  id: string;
  title: string;
  text: string;
}

export interface DramaImageOptions {
  variant?: string;
  quality?: string;
}

export interface ScriptInputNodeData extends NodeDisplayData {
  dramaWorkflow?: {
    version: 1;
    step: 'style' | 'script' | 'assets' | 'storyboard' | 'compose';
    stylePrompt: string;
    imageModel: string;
    imageOptions?: DramaImageOptions;
    size: string;
    aspectRatio: string;
    analyzedAt: string;
    instructions?: string;
    /** 项目保存的自定义规则；旧项目也可能存有内置模板。 */
    analysisTemplate?: string;
    analysisTemplateMode?: 'shared' | 'custom' | 'saved';
    analysisTemplateDraft?: string;
    /** 剧本步骤里按集维护的文本（默认一集装满整个剧本） */
    scriptEpisodes?: DramaScriptEpisode[];
    /** 正片之前的设定段落（角色/场景/道具特征提示词），只用于素材提取，不算剧情 */
    setupScript?: string;
    /** 自动拆分旧版单集前的原始剧本，保留用于恢复。 */
    legacyScriptBackup?: { scriptText: string; segment: ScriptSegmentItem };
    /** 剧本步骤当前选中的集 */
    activeScriptEpisodeId?: string;
    /** 分镜分析规则；为空时用内置默认规则 */
    storyboardRule?: string;
    storyboardPresets?: { name: string; rule: string }[];
    videoModel?: string;
    videoSize?: string;
    videoAspectRatio?: string;
    videoMode?: string;
    videoDuration?: number;
    /** 分镜首帧图专用模型；为空时跟随画布全局图片模型 */
    storyboardImageModel?: string;
    storyboardImageSize?: string;
    storyboardImageOptions?: DramaImageOptions;
    /** 分镜首帧图专用比例；为空时跟随画布全局比例 */
    storyboardImageAspectRatio?: string;
    episodeAnalysis?: Array<{ episodeId: string; added: number; skipped: number; role: number; scene: number; tool: number; wholeScript?: boolean }>;
    /** 已取消的本集角色核对提示，按提示内容签名记录，内容变化后可重新显示。 */
    roleReviewDismissals?: Array<{ episodeId: string; signature: string }>;
    assistantMessages?: Array<{ id: string; episodeId?: string; sceneId?: string; videoDraft?: string; report?: boolean; role: 'user' | 'assistant'; text: string; createdAt: string }>;
    /** 漫剧 AI 助手按集保存的长期记忆（用户偏好、画风/时长约定、已确认设定）。 */
    assistantMemories?: Array<{ episodeId?: string; summary: string; updatedAt: string }>;
    assistantModel?: string;
    composeJobs?: DramaComposeJobRecord[];
    nodeIds?: { episodes: string; assets: string; storyboard: string };
  };
  scriptTitle?: string;
  scriptText: string;
  model: string;
  wordCount?: number;
  sourceFileName?: string | null;
  content?: string;
  structuredScript?: StructuredScriptPayload | null;
  structuredScriptError?: string | null;
  structuredScriptUpdatedAt?: string | null;
}

export interface ScriptSegmentNodeData extends NodeDisplayData {
  scriptText: string;
  model: string;
  segments: ScriptSegmentItem[];
  history?: ScriptSegmentHistoryItem[];
  content?: string;
  isSegmenting?: boolean;
  isExtractingAssets?: boolean;
  isCreatingStoryboardPrompts?: boolean;
  segmentRule?: string;
  segmentMode?: 'smart' | 'fixed';
  durationMode?: 'smart' | 'target';
  targetDuration?: string;
  fixedSegmentCount?: number;
}

export interface StoryboardPromptAssetSelection {
  roleNodeIds: string[];
  roleAssetKeys?: string[];
  sceneNodeIds: string[];
  propNodeIds: string[];
  voiceNodeIds: string[];
}

export type StoryboardPromptImageGridCount = '' | 'ai' | 4 | 6 | 9 | 12;

export interface StoryboardPromptSceneItem {
  id: string;
  segmentId?: string;
  title: string;
  duration?: string;
  prompt: string;
  /** 分析产出的第一版提示词，用于「恢复分析提示词」 */
  promptBaseline?: DramaPromptBaseline;
  videoPrompt?: string;
  /** 分析产出的第一版视频提示词，用于视频区「恢复分析提示词」 */
  videoPromptBaseline?: DramaPromptBaseline;
  /** 该镜头台词原文；与画面描述分开，避免台词被画进首帧图 */
  dialogue?: string;
  shots: string[];
  gridRows: number;
  gridCols: number;
  storyboardImageGridCount?: StoryboardPromptImageGridCount;
  assetSelection: StoryboardPromptAssetSelection;
  assetSelectionManual?: boolean;
  referenceAssetIds?: string[];
  /** 选过具体视角后，用户又明确勾选、要求一并提交的主场景。 */
  keepSceneBaseIds?: string[];
  /** 仅用于本条分镜图；为空时使用工作台顶部的图片模型。 */
  imageModelOverride?: string;
  /** 单镜图片的分辨率 / 比例 / 质量覆盖；为空时沿用水台顶部设置 */
  imageSizeOverride?: string;
  imageAspectRatioOverride?: string;
  imageOptionsOverride?: DramaImageOptions;
  imageUrl?: string | null;
  previewImageUrl?: string | null;
  imageHistory?: DramaMediaVersion[];
  videoUrl?: string | null;
  remoteVideoUrl?: string | null;
  videoHistory?: DramaMediaVersion[];
  /** 下一次生成的单镜选择；不改动已提交任务的 videoModel 和 videoProviderId。 */
  useShotImageForVideo?: boolean;
  videoModelOverride?: string;
  videoModeOverride?: string;
  /** 单镜分辨率 / 比例覆盖；为空时沿用工作台顶部设置 */
  videoSizeOverride?: string;
  videoAspectRatioOverride?: string;
  videoJobId?: string;
  videoProviderId?: string;
  videoModel?: string;
  videoError?: string | null;
}

export interface StoryboardPromptNodeData extends NodeDisplayData {
  sourceSegmentNodeId?: string;
  model: string;
  scenes: StoryboardPromptSceneItem[];
  storyboardPromptScrollTop?: number;
  hasManualScene?: boolean;
  autoOpenAssetDialog?: boolean;
  isGenerating?: boolean;
  generationError?: string | null;
  analysisHistory?: Array<{ id: string; episodeId: string; createdAt: string; scenes: StoryboardPromptSceneItem[] }>;
}

export interface ScriptAnalysisNodeData extends NodeDisplayData {
  scriptText: string;
  model: string;
  analysisResult?: ScriptAnalysisResultData | null;
  isAnalyzing?: boolean;
  analysisError?: string | null;
  content?: string;
}

export interface SubjectExtractNodeData extends NodeDisplayData {
  scriptText: string;
  model: string;
  assetsList: SubjectAssetItem[];
  assetGroupSettings?: Partial<Record<SubjectAssetType, {
    model?: string;
    extraParams?: Record<string, unknown>;
    requestAspectRatio?: string;
    size?: ImageSize;
    stylePrompt?: string;
    promptTemplate?: string;
    instructions?: string;
  }>>;
  isExtracting?: boolean;
  extractError?: string | null;
  content?: string;
}

export interface StoryboardFrameItem {
  id: string;
  imageUrl: string | null;
  previewImageUrl?: string | null;
  aspectRatio?: string;
  note: string;
  order: number;
}

export interface StoryboardExportOptions {
  showFrameIndex: boolean;
  showFrameNote: boolean;
  notePlacement: 'overlay' | 'bottom';
  imageFit: 'cover' | 'contain';
  frameIndexPrefix: string;
  cellGap: number;
  outerPadding: number;
  fontSize: number;
  backgroundColor: string;
  textColor: string;
}

export interface StoryboardSplitNodeData {
  displayName?: string;
  aspectRatio: string;
  frameAspectRatio?: string;
  gridRows: number;
  gridCols: number;
  frames: StoryboardFrameItem[];
  exportOptions?: StoryboardExportOptions;
  [key: string]: unknown;
}

export interface StoryboardGenFrameItem {
  id: string;
  description: string;
  referenceIndex: number | null;
}

export type StoryboardRatioControlMode = 'overall' | 'cell';

export interface StoryboardGenNodeData {
  displayName?: string;
  gridRows: number;
  gridCols: number;
  frames: StoryboardGenFrameItem[];
  ratioControlMode?: StoryboardRatioControlMode;
  model: string;
  size: ImageSize;
  requestAspectRatio: string;
  extraParams?: Record<string, unknown>;
  imageUrl: string | null;
  previewImageUrl?: string | null;
  aspectRatio: string;
  isGenerating?: boolean;
  generationStartedAt?: number | null;
  generationDurationMs?: number;
  [key: string]: unknown;
}

export type CanvasNodeData =
  | UploadImageNodeData
  | ExportImageNodeData
  | TextAnnotationNodeData
  | DirectorDeskNodeData
  | GroupNodeData
  | ImageEditNodeData
  | TextGenNodeData
  | VideoGenNodeData
  | AudioGenNodeData
  | ScriptInputNodeData
  | ScriptSegmentNodeData
  | StoryboardPromptNodeData
  | ScriptAnalysisNodeData
  | SubjectExtractNodeData
  | StoryboardSplitNodeData
  | StoryboardGenNodeData;

export type CanvasNode = Node<CanvasNodeData, CanvasNodeType>;
export type CanvasEdge = Edge;

export interface NodeCreationDto {
  type: CanvasNodeType;
  position: XYPosition;
  data?: Partial<CanvasNodeData>;
}

export interface StoryboardNodeCreationDto {
  position: XYPosition;
  rows: number;
  cols: number;
  frames: StoryboardFrameItem[];
}

export const NODE_TOOL_TYPES = {
  crop: 'crop',
  annotate: 'annotate',
  splitStoryboard: 'split-storyboard',
} as const;

export type NodeToolType = (typeof NODE_TOOL_TYPES)[keyof typeof NODE_TOOL_TYPES];

export interface ActiveToolDialog {
  nodeId: string;
  toolType: NodeToolType;
}

export function isUploadNode(
  node: CanvasNode | null | undefined
): node is Node<UploadImageNodeData, typeof CANVAS_NODE_TYPES.upload> {
  return node?.type === CANVAS_NODE_TYPES.upload;
}

export function isImageEditNode(
  node: CanvasNode | null | undefined
): node is Node<ImageEditNodeData, typeof CANVAS_NODE_TYPES.imageEdit> {
  return node?.type === CANVAS_NODE_TYPES.imageEdit;
}

export function isImportedImageNode(node: CanvasNode | undefined): boolean {
  if (isExportImageNode(node)) return isImportedAssetImage(node.data);
  if (!isUploadNode(node)) return false;
  const { mediaType, imageUrl, videoUrl, audioUrl, fileUrl } = node.data;
  return Boolean(imageUrl) && (mediaType ? mediaType === 'image' : !videoUrl && !audioUrl && !fileUrl);
}

export function isImportedAssetImage(data: ExportImageNodeData): boolean {
  if (!data.imageUrl || (data.resultKind && data.resultKind !== 'generic')) return false;
  // Older canvases stored file metadata and an import title instead of an origin flag.
  return Boolean(data.importedFromAssetLibrary || data.sourceFileName
    || (typeof data.sourceMimeType === 'string' && data.sourceMimeType.startsWith('image/'))
    || /^导入图片(?:素材|：)/u.test(data.displayName ?? ''));
}

export function isExportImageNode(
  node: CanvasNode | null | undefined
): node is Node<ExportImageNodeData, typeof CANVAS_NODE_TYPES.exportImage> {
  return node?.type === CANVAS_NODE_TYPES.exportImage;
}

export function isGroupNode(
  node: CanvasNode | null | undefined
): node is Node<GroupNodeData, typeof CANVAS_NODE_TYPES.group> {
  return node?.type === CANVAS_NODE_TYPES.group;
}

export function isTextAnnotationNode(
  node: CanvasNode | null | undefined
): node is Node<TextAnnotationNodeData, typeof CANVAS_NODE_TYPES.textAnnotation> {
  return node?.type === CANVAS_NODE_TYPES.textAnnotation;
}

export function isDirectorDeskNode(
  node: CanvasNode | null | undefined
): node is Node<DirectorDeskNodeData, typeof CANVAS_NODE_TYPES.directorDesk> {
  return node?.type === CANVAS_NODE_TYPES.directorDesk;
}

export function isStoryboardSplitNode(
  node: CanvasNode | null | undefined
): node is Node<StoryboardSplitNodeData, typeof CANVAS_NODE_TYPES.storyboardSplit> {
  return node?.type === CANVAS_NODE_TYPES.storyboardSplit;
}

export function isStoryboardGenNode(
  node: CanvasNode | null | undefined
): node is Node<StoryboardGenNodeData, typeof CANVAS_NODE_TYPES.storyboardGen> {
  return node?.type === CANVAS_NODE_TYPES.storyboardGen;
}

export function isTextGenNode(
  node: CanvasNode | null | undefined
): node is Node<TextGenNodeData, typeof CANVAS_NODE_TYPES.textGen> {
  return node?.type === CANVAS_NODE_TYPES.textGen;
}

export function isVideoGenNode(
  node: CanvasNode | null | undefined
): node is Node<VideoGenNodeData, typeof CANVAS_NODE_TYPES.videoGen> {
  return node?.type === CANVAS_NODE_TYPES.videoGen;
}

export function isAudioGenNode(
  node: CanvasNode | null | undefined
): node is Node<AudioGenNodeData, typeof CANVAS_NODE_TYPES.audioGen> {
  return node?.type === CANVAS_NODE_TYPES.audioGen;
}

export function isScriptInputNode(
  node: CanvasNode | null | undefined
): node is Node<ScriptInputNodeData, typeof CANVAS_NODE_TYPES.scriptInput> {
  return node?.type === CANVAS_NODE_TYPES.scriptInput;
}

export function isScriptSegmentNode(
  node: CanvasNode | null | undefined
): node is Node<ScriptSegmentNodeData, typeof CANVAS_NODE_TYPES.scriptSegment> {
  return node?.type === CANVAS_NODE_TYPES.scriptSegment;
}

export function isStoryboardPromptNode(
  node: CanvasNode | null | undefined
): node is Node<StoryboardPromptNodeData, typeof CANVAS_NODE_TYPES.storyboardPrompt> {
  return node?.type === CANVAS_NODE_TYPES.storyboardPrompt;
}

export function isScriptAnalysisNode(
  node: CanvasNode | null | undefined
): node is Node<ScriptAnalysisNodeData, typeof CANVAS_NODE_TYPES.scriptAnalysis> {
  return node?.type === CANVAS_NODE_TYPES.scriptAnalysis;
}

export function isSubjectExtractNode(
  node: CanvasNode | null | undefined
): node is Node<SubjectExtractNodeData, typeof CANVAS_NODE_TYPES.subjectExtract> {
  return node?.type === CANVAS_NODE_TYPES.subjectExtract;
}

export function nodeHasImage(node: CanvasNode | null | undefined): boolean {
  if (!node) {
    return false;
  }

  if (isUploadNode(node)) {
    return Boolean(
      node.data.imageUrl ||
      node.data.previewImageUrl ||
      node.data.videoUrl ||
      node.data.audioUrl ||
      node.data.fileUrl
    );
  }

  if (isImageEditNode(node) || isExportImageNode(node)) {
    return Boolean(node.data.imageUrl);
  }

  if (isVideoGenNode(node)) {
    return Boolean(node.data.videoUrl || node.data.imageUrl);
  }

  if (isStoryboardSplitNode(node)) {
    return node.data.frames.some((frame) => Boolean(frame.imageUrl));
  }

  if (isStoryboardGenNode(node)) {
    return Boolean(node.data.imageUrl);
  }

  return false;
}
