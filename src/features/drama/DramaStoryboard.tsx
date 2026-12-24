import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { DramaSceneVideoPrice } from './DramaSceneVideoPrice';
import { DramaMediaHistory } from './DramaMediaHistory';
import { DramaImageRegenDialog } from './DramaImageRegenDialog';
import { selectedDramaReferenceImages } from './dramaReferenceAssets';
import type { DramaImageOptions } from '@/features/canvas/domain/canvasNodes';
import { Download, Film, ImagePlus, Pause, Play, Plus, RotateCcw, Trash2, Upload, ChevronDown, X, Clock3, ZoomIn } from 'lucide-react';
import { UiButton, UiInput, UiPanel, UiSelect, UiTextArea } from '@/components/ui';
import { isStoryboardPromptNode, type ScriptSegmentItem, type StoryboardPromptNodeData, type StoryboardPromptSceneItem, type SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import { ProviderModelSelect } from '@/features/canvas/ui/ProviderModelSelect';
import { ModelParamsControls } from '@/features/canvas/ui/ModelParamsControls';
import { VideoModeChip } from '@/features/canvas/ui/VideoModeChip';
import { ModelPriceBadge } from '@/features/canvas/ui/ModelPriceBadge';
import { imageQualityVariant } from '@/features/canvas/models/imageQuality';
import { dramaImageParams } from './dramaImageOptions';
import {
  NODE_CONTROL_CHIP_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
  NODE_CONTROL_PARAMS_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import type { ImageModelDefinition, TextModelDefinition, VideoModelDefinition } from '@/features/canvas/models/types';
import { findAvailableMediaModel } from '@/features/canvas/models';
import { addDramaStoryboardScene, restoreDramaAnalysis, restoreDramaSceneImage, restoreDramaSceneVideo, resolveDramaSceneVideoPrompt, stampSceneVideoPromptBaseline } from './dramaStoryboardService';
import { resolveSceneVideo, resolveVideoOptions, sceneModelPatch, sceneVideoRatioPatch, sceneVideoSizePatch, type SceneVideoRequest } from './dramaSceneVideoSettings';
import { getDramaWorkflowNodes, updateDramaNodes } from './dramaEditorService';
import { DRAMA_STORYBOARD_RULE_PRESETS, matchDramaStoryboardRulePreset } from './dramaStoryboardRule';
import { editableVideoPrompt, patchScene as saveScenePatch } from './dramaStoryboardService';
import { editVideoText } from './dramaDialogue';
import { parseDramaDurationSeconds, checkVideoTiming, resolveDurationBounds, videoFrameIssue } from './dramaTimeline';
import { recoverDuplicateTail } from './dramaAssistantText';
import { downloadDramaMedia } from './dramaLibraryService';
import { buildDramaReferenceImages, defaultDramaVideoMode, dramaReferenceMentionLabel, dramaVideoReferences } from './dramaReferenceAssets';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import { createShotSubjects } from './dramaShotSubjects';
import { DramaPromptField } from './DramaPromptField';
import { nudgeAfterNativeDialog, pickDramaImageFile, type DramaPickedImage } from './dramaImagePicker';
import { AudioLines, Save, Unlink } from 'lucide-react';
import { isUnfinished, useDramaTaskQueue } from './dramaTaskQueue';
import { canQueueSceneImage, sceneImageTasks } from './dramaImageTasks';
import { imageResultAvailable } from './dramaImageResult';
import {
  sceneImageModelPatch,
  sceneImageOptionsPatch,
  sceneImageRatio,
  sceneImageRatioPatch,
  sceneImageSizePatch,
} from './dramaSceneImageSettings';
import { DramaSceneImageError, DramaSceneImageStatus, DramaSceneTaskStatus } from './DramaSceneImageStatus';
import { activeSceneVideoTasks } from './dramaVideoTasks';

type ProjectPreset = { name: string; rule: string };

/** 成片的真实像素尺寸：只读 metadata，不下载整片，也不影响播放 */
function SceneVideoPixelSize({ src }: { src: string }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!src) {
      setSize(null);
      return;
    }
    let cancelled = false;
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    const handleLoaded = () => {
      if (cancelled) return;
      setSize(probe.videoWidth > 0 && probe.videoHeight > 0
        ? { width: probe.videoWidth, height: probe.videoHeight }
        : null);
      probe.removeAttribute('src');
      probe.load();
    };
    const handleError = () => {
      if (!cancelled) setSize(null);
    };
    probe.addEventListener('loadedmetadata', handleLoaded);
    probe.addEventListener('error', handleError);
    probe.src = src;
    return () => {
      cancelled = true;
      probe.removeEventListener('loadedmetadata', handleLoaded);
      probe.removeEventListener('error', handleError);
      probe.removeAttribute('src');
      probe.load();
    };
  }, [src]);
  return size ? (
    <span
      className="pointer-events-none rounded bg-black/[0.55] px-1.5 py-0.5 text-[10px] tabular-nums text-white/70"
      title="视频像素尺寸"
    >
      {size.width}×{size.height}
    </span>
  ) : null;
}

type VideoSettingsPatch = Partial<{
  videoModel: string;
  videoMode: string;
  videoSize: string;
  videoAspectRatio: string;
  videoDuration: number;
}>;

/** 本地/相对路径的音色文件需要转成可直接播放的 URL */
function resolvePlayableVoice(source: string): string {
  const playable = resolveImageDisplayUrl(source.trim());
  if (typeof window === 'undefined') return playable;
  try {
    return new URL(playable, window.location.href).href;
  } catch {
    return playable;
  }
}

interface BatchMenuItem { id: string; index: number; title: string; disabled?: boolean }

/** 批量生成下拉：全选 + 按分镜序号逐条打勾，底部执行 */
function BatchMenu({ label, icon, disabled, items, selected, onChange, actionLabel, runDisabled, onRun }: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  items: BatchMenuItem[];
  selected: string[];
  onChange: (ids: string[]) => void;
  actionLabel: string;
  runDisabled?: boolean;
  onRun: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const selectable = items.filter((item) => !item.disabled);
  const picked = selected.filter((id) => selectable.some((item) => item.id === id));
  const allPicked = selectable.length > 0 && selectable.every((item) => picked.includes(item.id));
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((value) => value !== id) : [...picked, id]);
  return <div className="relative">
    <button type="button" disabled={disabled} onClick={() => setOpen((value) => !value)}
      aria-expanded={open} aria-haspopup="menu"
      className="drama-generate-btn inline-flex h-8 items-center justify-center gap-1 rounded-lg px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50">
      {icon}{label}<ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && <>
      <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
      <div className="absolute right-0 z-30 mt-2 w-60 rounded-xl border border-border-dark bg-surface-dark p-2 shadow-[0_18px_40px_rgba(0,0,0,0.45)]">
        <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-white/[0.06]">
          <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]" checked={allPicked} disabled={!selectable.length}
            onChange={() => onChange(allPicked ? [] : selectable.map((item) => item.id))} />
          <span className="flex-1">{t('dramaStudio.batchSelectAll')}</span>
          <span className="tabular-nums text-text-muted">{picked.length}/{selectable.length}</span>
        </label>
        <div className="my-1 h-px bg-white/10" />
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {items.length ? items.map((item) => <label key={item.id} className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-xs ${item.disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer hover:bg-white/[0.06]'}`}>
            <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]" checked={picked.includes(item.id)} disabled={item.disabled} onChange={() => toggle(item.id)} />
            <span className="w-5 shrink-0 tabular-nums text-text-muted">{item.index}</span>
            <span className="min-w-0 flex-1 truncate" title={item.title}>{item.title}</span>
          </label>) : <p className="px-2 py-3 text-xs text-text-muted">{t('dramaStudio.batchNone')}</p>}
        </div>
        <div className="mt-2 border-t border-white/10 pt-2">
          <UiButton size="sm" className="drama-generate-btn w-full gap-1" disabled={runDisabled || !picked.length}
            onClick={() => { setOpen(false); onRun(); }}>{actionLabel}</UiButton>
        </div>
      </div>
    </>}
  </div>;
}

export function DramaStoryboard({ projectId, currentEpisode, scenes, analysisHistory = [], assets, models, videoModels, imageModels, imageOptions, initialModel, videoModelId, videoMode, videoSize, videoAspectRatio, storyboardRule, presetSettings, storyboardImageModel, storyboardImageAspectRatio, storyboardImageSize, defaultImageSize, defaultImageModel, defaultImageAspectRatio, busy, runTask, onAnalyze, onStoryboardRule, onImageSettings, onVideoSettings, onGenerateImage, onUploadImage, onGenerateImages, onGenerateVideos }: {
  projectId: string;
  currentEpisode?: ScriptSegmentItem;
  scenes: StoryboardPromptSceneItem[];
  analysisHistory?: NonNullable<StoryboardPromptNodeData['analysisHistory']>;
  assets: SubjectAssetItem[];
  models: TextModelDefinition[];
  videoModels: VideoModelDefinition[];
  imageModels: ImageModelDefinition[];
  initialModel: string;
  videoModelId?: string;
  videoMode?: string;
  videoSize?: string;
  videoAspectRatio?: string;
  storyboardRule?: string;
  presetSettings: { items: ProjectPreset[]; save: (items: ProjectPreset[]) => void };
  storyboardImageModel?: string;
  storyboardImageSize?: string;
  defaultImageSize?: string;
  imageOptions?: DramaImageOptions;
  storyboardImageAspectRatio?: string;
  defaultImageModel?: string;
  defaultImageAspectRatio?: string;
  busy: boolean;
  runTask: (action: () => Promise<void>) => void;
  onAnalyze: (ids: string[], model: string) => void;
  onStoryboardRule: (value: string) => void;
  onImageSettings: (patch: Partial<{ storyboardImageModel: string; storyboardImageSize: string; storyboardImageAspectRatio: string; storyboardImageOptions: DramaImageOptions }>) => void;
  onVideoSettings: (patch: VideoSettingsPatch) => void;
  onGenerateImage: (sceneId: string) => void;
  onUploadImage: (sceneId: string, file: DramaPickedImage) => void;
  onGenerateImages: (sceneIds: string[]) => void;
  onGenerateVideos: (requests: SceneVideoRequest[]) => void;
}) {
  const { t } = useTranslation();
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const [preferredModel, setPreferredModel] = useState(initialModel);
  const model = models.find((item) => item.id === preferredModel)?.id || models[0]?.id || '';
  const fallbackModes = useMemo(() => [
    { value: 'text_to_video', label: t('dramaStudio.textToVideo') },
    { value: 'image_to_video', label: t('dramaStudio.imageToVideo') },
  ], [t]);
  const defaults = useMemo(() => resolveVideoOptions(findAvailableMediaModel(videoModels, videoModelId) || videoModels[0],
    videoMode, videoSize, videoAspectRatio, fallbackModes), [videoModels, videoModelId, videoMode, videoSize, videoAspectRatio, fallbackModes]);
  const { videoModel, modeOptions, selectedMode, selectedSize, selectedRatio } = defaults;
  const selectVideoModel = (id: string) => {
    const next = videoModels.find(item => item.id === id);
    if (!next) return;
    onVideoSettings({ videoModel: next.id, videoMode: defaultDramaVideoMode(next), videoSize: next.defaultResolution,
      videoAspectRatio: next.defaultAspectRatio, videoDuration: next.defaultDurationSeconds });
    setLastSelectedModelId('video', next.id);
  };
  const videoError = ({ videoModel, selectedMode }: typeof defaults) => !videoModel ? t('dramaStudio.chooseVideoModel')
    : !selectedMode ? t('dramaStudio.noSupportedVideoMode')
      : !getProviderApiKey(apiKeys, customProviders, videoModel.providerId)
        ? t('dramaWorkbench.preview.missingKey', { provider: videoModel.providerId }) : '';
  const videoGenerationError = videoError(defaults);
  const imageModel = findAvailableMediaModel(imageModels, storyboardImageModel || defaultImageModel);
  const selectImageModel = (modelId: string) => {
    const next = imageModels.find(item => item.id === modelId);
    if (!next || next.id === imageModel?.id) return;
    onImageSettings({ storyboardImageModel: next.id, storyboardImageSize: undefined, storyboardImageAspectRatio: next.defaultAspectRatio, storyboardImageOptions: {} });
    setLastSelectedModelId('image', next.id);
  };
  const requestedImageRatio = storyboardImageAspectRatio || defaultImageAspectRatio;
  const selectedImageRatio = sceneImageRatio(imageModel, requestedImageRatio);
  const topImageSize = storyboardImageSize || defaultImageSize;
  const selectedTopImageSizeOption = imageModel?.resolutions.find(item => item.value === topImageSize)
    ?? { value: topImageSize || '1K', label: topImageSize || '1K' };
  const selectedTopImageRatioOption = imageModel?.aspectRatios.find(item => item.value === selectedImageRatio)
    ?? { value: selectedImageRatio || '16:9', label: selectedImageRatio || '16:9' };
  const imageError = (model?: ImageModelDefinition) => !model ? t('dramaStudio.chooseImageModel')
    : !getProviderApiKey(apiKeys, customProviders, model.providerId)
      ? t('dramaWorkbench.preview.missingKey', { provider: model.providerId }) : '';
  const imageGenerationError = imageError(imageModel);
  /** 每条分镜自己带时长，提交视频时按这条算，不再有全局时长开关 */
  const subjects = useMemo(() => createShotSubjects(assets), [assets]);
  const visible = useMemo(() => scenes.map(subjects.resolve), [scenes, subjects]);
  const sceneVideos = useMemo(() => new Map(visible.map(scene => {
    const settings = resolveSceneVideo(scene, videoModels, defaults, fallbackModes);
    const { videoModel, selectedMode } = settings;
    const inputs = dramaVideoReferences(scene, assets, selectedMode, (videoModel?.inputLimits?.maxAudios ?? 0) > 0, videoModel?.providerId);
    const ignoresSelection = videoModel?.providerId === 'jik' && selectedMode === 'text_to_video' && inputs.hasSelection;
    return [scene.id, { ...settings, inputs, ignoresSelection }];
  })), [visible, assets, defaults, videoModels, fallbackModes]);
  const builtin = matchDramaStoryboardRulePreset(storyboardRule);
  const ruleText = builtin === 'custom' ? storyboardRule ?? '' : '';
  const savedIndex = builtin === 'custom' ? presetSettings.items.findIndex(item => item.rule === ruleText.trim()) : -1;
  const rulePresetId = savedIndex < 0 ? builtin : `saved-${savedIndex}`;
  const [presetName, setPresetName] = useState('');
  const [ruleOpen, setRuleOpen] = useState(false);
  /** 选「自定义」后编辑中的规则文本；null 表示未进入自定义 */
  const [customRule, setCustomRule] = useState<string | null>(null);
  const canEditRule = customRule !== null || builtin === 'custom';
  const [imagePicks, setImagePicks] = useState<string[]>([]);
  const [videoPicks, setVideoPicks] = useState<string[]>([]);
  const [pickerFor, setPickerFor] = useState('');
  const [regenSceneId, setRegenSceneId] = useState('');
  /** 哪条分镜的「生成方式」下拉是展开的（同一时间只允许一个） */
  const [videoModeMenuFor, setVideoModeMenuFor] = useState('');
  /** 正在播放中的音色条目 id，用于切换播放/暂停图标 */
  const [playingVoice, setPlayingVoice] = useState('');
  /** 分镜图放大预览：url 用原图 imageUrl，再点遮罩或按 Esc 缩回 */
  const [imagePreview, setImagePreview] = useState<{ url: string; name: string } | null>(null);
  useEffect(() => {
    if (!imagePreview) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setImagePreview(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [imagePreview]);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const playVoice = (id: string, url?: string | null) => {
    const source = (url || '').trim();
    if (!source) return;
    const resolved = resolvePlayableVoice(source);
    let audio = voiceAudioRef.current;
    if (!audio) {
      audio = new Audio();
      audio.preload = 'auto';
      voiceAudioRef.current = audio;
    }
    if (playingVoice === id) {
      audio.pause();
      setPlayingVoice('');
      return;
    }
    if (audio.src !== resolved) audio.src = resolved;
    audio.onended = () => setPlayingVoice('');
    try { audio.currentTime = 0; } catch { /* 元数据未就绪时忽略 */ }
    void audio.play().then(() => setPlayingVoice(id)).catch((error) => {
      console.warn('[DramaStoryboard] voice preview play failed', { id, error });
      setPlayingVoice('');
    });
  };
  useEffect(() => () => {
    voiceAudioRef.current?.pause();
    voiceAudioRef.current = null;
  }, []);
  const referenceOptions = buildDramaReferenceImages(assets);
  // 分镜分析只针对顶栏选中的那一集，不再把其余分集一起跑一遍

  const patchScene = (id: string, value: Partial<StoryboardPromptSceneItem>) => saveScenePatch(projectId, id, value);
  const toggleReference = (scene: StoryboardPromptSceneItem, id: string, checked: boolean) => {
    patchScene(scene.id, subjects.toggle(scene, id, checked));
  };
  const selectedReferences = (scene: StoryboardPromptSceneItem) => {
    const selected = new Set(scene.referenceAssetIds || []);
    return referenceOptions.filter((item) => selected.has(item.id));
  };
  const restoreHistory = (historyId: string) => restoreDramaAnalysis(projectId, historyId);
  const exportMedia = (url: string, name: string, extension: string) => runTask(async () => { await downloadDramaMedia(url, name, extension); });
  const queueItems = useDramaTaskQueue(state => state.items);
  const paused = useDramaTaskQueue(state => Boolean(state.pausedProjects[projectId]));
  const imageTasks = useMemo(() => sceneImageTasks(projectId, queueItems), [projectId, queueItems]);
  const sceneImages = new Map(visible.map(scene => {
    const model = scene.imageModelOverride ? findAvailableMediaModel(imageModels, scene.imageModelOverride) : imageModel;
    const error = scene.imageModelOverride
      ? model ? imageError(model) : t('dramaStudio.sceneImageModelUnavailable')
      : imageGenerationError;
    const ratio = sceneImageRatio(model, scene.imageAspectRatioOverride || requestedImageRatio);
    const requestedSize = scene.imageSizeOverride || storyboardImageSize || defaultImageSize;
    const size = model?.resolutions.find(item => item.value === requestedSize)?.value
      || model?.defaultResolution || requestedSize || '';
    const options: DramaImageOptions = scene.imageOptionsOverride ?? imageOptions ?? {};
    const canSubmit = !error && canQueueSceneImage(scene, imageTasks.get(scene.id));
    return [scene.id, { model, error, ratio, size, options, canSubmit }];
  }));
  const eligibleImagePicks = imagePicks.filter(id => sceneImages.get(id)?.canSubmit);
  const videoTasks = useMemo(() => activeSceneVideoTasks(projectId, queueItems, scenes), [projectId, queueItems, scenes]);
  const videoBlockReason = (scene: StoryboardPromptSceneItem) => {
    if (scene.videoJobId || videoTasks.has(scene.id)) return t('dramaStudio.videoAlreadyRunning');
    const settings = sceneVideos.get(scene.id)!;
    const { videoModel, selectedMode, inputs } = settings;
    if (!videoModel && scene.videoModelOverride) return t('dramaStudio.sceneVideoModelUnavailable');
    const videoGenerationError = videoError(settings);
    if (!videoModel || videoGenerationError) return videoGenerationError;
    if (!resolveDramaSceneVideoPrompt(scene)) return t('dramaStudio.promptRequired');
    const { references, referenceAudios, missingImages } = inputs;
    if (missingImages.length) return t('dramaStudio.missingVideoImages', { names: missingImages.join('、') });
    if (videoModel.inputLimits?.maxImages !== undefined && references.length > videoModel.inputLimits.maxImages) {
      return t('dramaStudio.tooManyReferences', { count: videoModel.inputLimits.maxImages });
    }
    if (['image_to_video', 'image_reference', 'reference'].includes(selectedMode) && !references.length) return t('dramaStudio.videoNeedsImage');
    const frameIssue = videoFrameIssue(videoModel.providerId, selectedMode, references.length);
    if (frameIssue) return t(frameIssue);
    if (videoModel.inputLimits?.maxAudios !== undefined && referenceAudios.length > videoModel.inputLimits.maxAudios) {
      return t('dramaStudio.tooManyAudioReferences', { count: videoModel.inputLimits.maxAudios });
    }
    return '';
  };
  const blockReasons = new Map(visible.map(scene => [scene.id, videoBlockReason(scene)]));
  const eligibleVideoPicks = videoPicks.filter(id => blockReasons.get(id) === '');
  const generateVideos = (ids: string[]) => {
    const requests = ids.flatMap(id => blockReasons.get(id) === '' ? sceneVideos.get(id)?.request ?? [] : []);
    if (!requests.length) return;
    if (requests.some(({ sceneId }) => sceneVideos.get(sceneId)?.ignoresSelection)
      && !window.confirm(t('dramaStudio.jikConfirmTextOnly'))) return;
    onGenerateVideos(requests);
  };
  return <div className="space-y-4">
    {imageGenerationError && <p role="status" className="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-300">{imageGenerationError}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{t('dramaStudio.storyboardTitle', { count: scenes.length })}</h2>
      <div className="flex flex-wrap gap-2"><div className="w-[210px] shrink-0"><ProviderModelSelect disabled={busy || !models.length} ariaLabel={t('dramaStudio.shotModel')} value={model}
        placeholder={model ? undefined : t('dramaWorkbench.preview.noModel')} models={models} onChange={(modelId) => {
          setPreferredModel(modelId);
          setLastSelectedModelId('text', modelId);
        }} /></div>
      <UiButton variant="primary" disabled={busy || !model || !currentEpisode?.text.trim()} onClick={() => currentEpisode && onAnalyze([currentEpisode.id], model)}>
        {t(scenes.length ? 'dramaStudio.replaceShots' : 'dramaStudio.startShots')}
      </UiButton>
      <UiButton disabled={busy || !currentEpisode} onClick={() => currentEpisode && addDramaStoryboardScene(projectId, currentEpisode.id)} className="gap-1"><Plus className="h-3.5 w-3.5" />{t('dramaStudio.addShot')}</UiButton>
    </div></div>

    <div className="rounded-2xl border border-border-dark bg-surface-dark/40 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-text-dark">{t('dramaStudio.storyboardRule')}</span>
        <div className="w-72 max-w-full"><UiSelect className="!h-8" value={customRule !== null ? 'custom' : rulePresetId} disabled={busy}
          aria-label={t('dramaStudio.storyboardRulePreset')}
          onChange={(event) => {
            const preset = DRAMA_STORYBOARD_RULE_PRESETS.find((item) => item.id === event.target.value);
            if (preset) {
              setRuleOpen(false);
              setCustomRule(null);
              onStoryboardRule(preset.id === 'default' ? '' : preset.rule);
            } else if (event.target.value.startsWith('saved-')) {
              setCustomRule(null);
              onStoryboardRule(presetSettings.items[Number(event.target.value.slice(6))].rule);
            } else {
              // 自定义：清空编辑区，等用户自己写
              setCustomRule('');
              setRuleOpen(true);
            }
          }}>
          {DRAMA_STORYBOARD_RULE_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{t(preset.labelKey)}</option>)}
          {presetSettings.items.map((item, index) => <option key={item.name} value={`saved-${index}`}>{item.name}</option>)}
          <option value="custom">{t('dramaStudio.presetCustom')}</option>
        </UiSelect></div>
        {canEditRule && <UiButton size="sm" className="ml-auto gap-1" disabled={busy} onClick={() => setRuleOpen((value) => !value)}>
          {ruleOpen ? t('dramaStudio.collapseRule') : t('dramaStudio.editRule')}
          <ChevronDown className={`h-3 w-3 transition-transform ${ruleOpen ? 'rotate-180' : ''}`} />
        </UiButton>}
      </div>
      {canEditRule && ruleOpen && <>
        <UiTextArea rows={14} className="mt-3 text-[11px] leading-5" value={customRule ?? ruleText} disabled={busy}
          placeholder={t('dramaStudio.storyboardRulePlaceholder')}
          aria-label={t('dramaStudio.storyboardRule')}
          onChange={(event) => {
            if (customRule !== null) setCustomRule(event.target.value);
            else onStoryboardRule(event.target.value);
          }} />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <UiInput className="!w-44" disabled={busy} maxLength={40} placeholder={t('dramaStudio.presetName')} aria-label={t('dramaStudio.presetName')}
            value={presetName} onChange={event => setPresetName(event.target.value)} />
          <UiButton size="sm" className="gap-1" disabled={busy || !presetName.trim()
            || (customRule !== null ? !customRule.trim() : rulePresetId !== 'custom')
            || presetSettings.items.some(item => item.name === presetName.trim())}
            onClick={() => {
              const rule = (customRule ?? ruleText).trim();
              presetSettings.save([...presetSettings.items, { name: presetName.trim(), rule }]);
              setPresetName('');
              if (customRule !== null) {
                // 保存即应用，下拉会切到刚保存的预设
                onStoryboardRule(rule);
                setCustomRule(null);
              }
            }}>
            <Save className="h-3.5 w-3.5" />{t('dramaStudio.savePreset')}
          </UiButton>
          {savedIndex >= 0 && customRule === null && <UiButton size="sm" disabled={busy} onClick={() => { presetSettings.save(presetSettings.items.filter((_, i) => i !== savedIndex)); onStoryboardRule(''); }}>
            <Trash2 className="mr-1 h-3.5 w-3.5" />{t('dramaStudio.removePreset')}
          </UiButton>}
          <UiButton size="sm" disabled={busy} onClick={() => { setCustomRule(null); onStoryboardRule(''); }}>{t('dramaStudio.resetToDefault')}</UiButton>
          <span className="text-[10px] text-text-muted">{t('dramaStudio.storyboardRuleApplied')}</span>
        </div>
      </>}
    </div>

    <UiPanel className="drama-major-panel space-y-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold"><Film className="h-4 w-4" />{t('dramaStudio.videoSettings')}</div>
        <div className="flex items-center gap-2">
          <BatchMenu label={t('dramaStudio.batchShots')} icon={<ImagePlus className="h-3.5 w-3.5" />} disabled={busy || !imageModels.length}
            items={visible.map((scene, index) => ({ id: scene.id, index: index + 1, title: scene.title, disabled: !sceneImages.get(scene.id)?.canSubmit }))}
            selected={imagePicks} onChange={setImagePicks}
            actionLabel={`${t('dramaStudio.generateStoryboardImage')}（${eligibleImagePicks.length}）`} runDisabled={busy || !eligibleImagePicks.length}
            onRun={() => { setImagePicks([]); onGenerateImages(eligibleImagePicks); }} />
          <BatchMenu label={t('dramaStudio.batchVideos')} icon={<Film className="h-3.5 w-3.5" />} disabled={busy || !videoModels.length}
            items={visible.map((scene, index) => ({ id: scene.id, index: index + 1, title: scene.title, disabled: !!blockReasons.get(scene.id) }))}
            selected={videoPicks} onChange={setVideoPicks}
            actionLabel={`${t('dramaStudio.generateVideo')}（${eligibleVideoPicks.length}）`} runDisabled={busy || !eligibleVideoPicks.length}
            onRun={() => generateVideos(eligibleVideoPicks)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {imageModel ? (
          <ModelParamsControls
            imageModels={imageModels}
            selectedModel={imageModel}
            resolutionOptions={imageModel.resolutions}
            selectedResolution={selectedTopImageSizeOption}
            selectedAspectRatio={selectedTopImageRatioOption}
            aspectRatioOptions={imageModel.aspectRatios}
            onModelChange={selectImageModel}
            onResolutionChange={(size) => onImageSettings({ storyboardImageModel: imageModel.id, storyboardImageSize: size })}
            onAspectRatioChange={(ratio) => onImageSettings({ storyboardImageAspectRatio: ratio })}
            extraParams={dramaImageParams(imageModel, imageOptions)}
            onExtraParamChange={(key, value) => {
              const variant = imageQualityVariant(imageModel);
              const current = imageOptions ?? {};
              onImageSettings({
                storyboardImageModel: imageModel.id,
                storyboardImageOptions: key === 'quality'
                  ? { ...current, quality: String(value) }
                  : variant && key === variant.key
                    ? { ...current, variant: String(value) }
                    : current,
              });
            }}
            triggerSize="sm"
            chipClassName={NODE_CONTROL_CHIP_CLASS}
            modelChipClassName={NODE_CONTROL_MODEL_CHIP_CLASS}
            paramsChipClassName={NODE_CONTROL_PARAMS_CHIP_CLASS}
            showProviderName={false}
          />
        ) : (
          <div className="w-[210px] shrink-0">
            <ProviderModelSelect disabled={busy || !imageModels.length} value=""
              placeholder={t('dramaStudio.chooseImageModel')} placeholderDisabled models={imageModels} onChange={selectImageModel} /></div>
        )}
        {imageModel ? <ModelPriceBadge model={imageModel} resolution={selectedTopImageSizeOption.value} unitOnly /> : null}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="space-y-1.5 text-xs text-text-muted">
          <div className="flex items-center justify-between gap-2">
            <span>{t('dramaStudio.videoModel')}</span>
            {videoModel
              ? <ModelPriceBadge model={videoModel} resolution={selectedSize} unitOnly />
              : null}
          </div>
          <ProviderModelSelect disabled={busy || !videoModels.length} value={videoModel?.id || ''}
            placeholder={t('dramaStudio.chooseVideoModel')} placeholderDisabled models={videoModels} onChange={selectVideoModel} />
        </div>
        <label className="space-y-1.5 text-xs text-text-muted">{t('dramaStudio.videoMode')}<UiSelect disabled={busy || !videoModel || !modeOptions.length} value={selectedMode} onChange={(event) => onVideoSettings({ videoMode: event.target.value })}>{modeOptions.length ? modeOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>) : <option value="">{t('dramaStudio.noSupportedVideoMode')}</option>}</UiSelect></label>
        <label className="space-y-1.5 text-xs text-text-muted">{t('dramaStudio.videoResolution')}<UiSelect disabled={busy || !videoModel} value={selectedSize} onChange={(event) => onVideoSettings({ videoSize: event.target.value })}>{videoModel?.resolutions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</UiSelect></label>
          <label className="space-y-1.5 text-xs text-text-muted">{t('dramaStudio.videoAspectRatio')}<UiSelect disabled={busy || !videoModel} value={selectedRatio} onChange={(event) => onVideoSettings({ videoAspectRatio: event.target.value })}>{videoModel?.aspectRatios.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</UiSelect></label>
      </div>
      {videoGenerationError && <p role="status" className="text-xs text-amber-300">{videoGenerationError}</p>}
    </UiPanel>

    {visible.map((scene, index) => {
      const references = selectedReferences(scene);
      const { videoModel, selectedRatio, selectedSize, duration: sceneDurationSeconds, ignoresSelection, selectedMode, modeOptions } = sceneVideos.get(scene.id)!;
      const durationBounds = resolveDurationBounds(videoModel);
      const selectedSizeOption = videoModel?.resolutions.find((item) => item.value === selectedSize)
        ?? { value: selectedSize || '720p', label: selectedSize || '720p' };
      const selectedRatioOption = videoModel?.aspectRatios.find((item) => item.value === selectedRatio)
        ?? { value: selectedRatio || '16:9', label: selectedRatio || '16:9' };
      const videoTask = videoTasks.get(scene.id);
      const imageTask = imageTasks.get(scene.id);
      const sceneImage = sceneImages.get(scene.id)!;
      const selectedImageSizeOption = sceneImage.model?.resolutions.find((item) => item.value === sceneImage.size)
        ?? { value: sceneImage.size || '1K', label: sceneImage.size || '1K' };
      const selectedImageRatioOption = sceneImage.model?.aspectRatios.find((item) => item.value === sceneImage.ratio)
        ?? { value: sceneImage.ratio || '16:9', label: sceneImage.ratio || '16:9' };
      const sceneImageModel = sceneImage.model;
      const imageWorking = !!imageTask && isUnfinished(imageTask) && imageTask.status !== 'unknown';
      const unconfirmed = videoTask?.status === 'unknown' && (!scene.videoJobId || videoTask.receipt?.videoJobId === scene.videoJobId);
      const blocked = blockReasons.get(scene.id);
      const timingIssue = videoModel ? checkVideoTiming(scene, videoModel, sceneDurationSeconds) : undefined;
      const timingWarning = timingIssue ? t(timingIssue.key, timingIssue.values) : '';
      const repaired = (blocked || timingWarning) && recoverDuplicateTail(scene.shots || [], parseDramaDurationSeconds(scene.duration, 0));
      const videoWorking = !unconfirmed && !!(videoTask || scene.videoJobId);
      const videoStatus = unconfirmed ? scene.videoError || t('dramaStudio.videoUnconfirmed')
        : videoTask?.status === 'failed' ? videoTask.error || t('dramaStudio.taskFailed')
        : videoWorking ? undefined : scene.videoError;
      const owners = new Set(references.map(item => item.assetId));
      const voices = referenceOptions.filter(item => !item.variantId && owners.has(item.id) && item.type === 'role' && item.voiceUrl?.trim());
      /** 提示词里 @ 可引用的对象＝这一条分镜「主体参考」栏里的图片与音色 */
      const mentionItems = [
        ...references.map(item => ({ id: item.id, label: dramaReferenceMentionLabel(item), imageUrl: item.fallbackUrl || item.imageUrl })),
        ...voices.map(item => ({ id: `${item.id}::voice`, label: `${item.title.split(' · ')[0]}音色`, voice: true })),
      ].filter((item, position, list) => list.findIndex(other => other.label === item.label) === position);
      const selectedIds = new Set(scene.referenceAssetIds);
      const annotateShot = (text: string) => subjects.sceneText(text, selectedIds, true);
      const shotNames = mentionItems.map(item => item.label);
      /**
       * 「用不了的音色」＝角色有，但这条分镜里拿不到 @X音色：
       * 要么角色压根没绑音色，要么绑了音色但没被选进这条分镜的主体参考。
       * 这类引用仍然在提示词里出现，需要和可用引用做视觉区分，而不是掉成普通文字。
       */
      const availableVoiceNames = new Set(voices.map(item => `${item.title.split(' · ')[0]}音色`));
      const unavailableVoiceNames = Array.from(new Set(referenceOptions
        .filter(item => item.type === 'role' && !item.variantId)
        .map(item => `${item.title.split(' · ')[0]}音色`)
        .filter(name => !availableVoiceNames.has(name))));
      return <div key={scene.id}>
      {index > 0 && currentEpisode && <div className="flex justify-center pb-2 -mt-2">
        <button type="button" disabled={busy} title={t('dramaStudio.addShot')}
          aria-label={`${t('dramaStudio.addShot')} (${index} / ${index + 1})`}
          onClick={() => addDramaStoryboardScene(projectId, currentEpisode.id, scene.id)}
          className="flex h-6 w-6 items-center justify-center rounded-full border border-border-dark bg-surface-dark text-text-muted transition-colors hover:border-accent hover:text-accent focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
          <Plus className="h-4 w-4" />
        </button>
      </div>}
      <UiPanel className="drama-major-panel rounded-2xl p-5">
      <div className="mb-4 flex items-center gap-3"><span className="shrink-0 text-xs text-text-muted">{index + 1}</span>
        <UiInput className="!w-auto min-w-0 flex-1" aria-label={t('dramaStudio.shotTitle')} value={scene.title} disabled={busy} onChange={(event) => patchScene(scene.id, { title: event.target.value })} />
        <UiButton className="shrink-0" aria-label={t('dramaStudio.deleteShot')} disabled={busy || !!scene.videoJobId} onClick={() => updateDramaNodes(projectId, (nodes) => {
          const target = getDramaWorkflowNodes({ nodes }).storyboard;
          return nodes.map((node) => node.id === target?.id && isStoryboardPromptNode(node)
            ? { ...node, data: { ...node.data, scenes: node.data.scenes.filter((item) => item.id !== scene.id) } } : node);
        })}><Trash2 className="h-3.5 w-3.5" /></UiButton>
      </div>
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-[152px_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-2 rounded-xl border border-border-dark p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-dark">{t('dramaStudio.subjectReference')}</span>
            <span className="text-[10px] tabular-nums text-text-muted">{references.length + voices.length}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {references.map((asset) => <div key={asset.id} title={asset.title}
              className="group relative flex min-h-8 w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md border border-border-dark bg-bg-dark px-1 py-1">
              {(asset.fallbackUrl || asset.imageUrl) && <img src={resolveImageDisplayUrl(asset.fallbackUrl || asset.imageUrl!)} alt="" className="h-10 w-[72px] shrink-0 rounded object-contain" />}
              <span className="min-w-0 flex-1 break-words text-[11px] leading-[14px] text-text-dark">
                <span className="line-clamp-2">{asset.type === 'scene' ? dramaReferenceMentionLabel(asset) : asset.title}</span>
                {asset.fallbackUrl && <span className="text-[10px] text-text-muted">{t('dramaStudio.sceneFallback')}</span>}
              </span>
              {!busy && !scene.videoJobId && <button type="button" aria-label={`${t('dramaStudio.removeReference')}：${asset.title}`} onClick={() => toggleReference(scene, asset.id, false)}
                className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded bg-black/70 text-white/80 opacity-0 transition group-hover:opacity-100 hover:bg-black/90"><X className="h-2.5 w-2.5" /></button>}
            </div>)}
            {voices.map(asset => {
              const playing = playingVoice === asset.id;
              const hasVoice = Boolean(asset.voiceUrl?.trim());
              return <div key={asset.id} title={`${asset.title} · ${t('dramaStudio.voiceLabel')}`}
                className={`flex h-8 w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md border bg-bg-dark px-1 text-text-muted ${playing ? 'border-accent/70' : 'border-border-dark'}`}>
                <button type="button" disabled={!hasVoice} onClick={() => playVoice(asset.id, asset.voiceUrl)}
                  aria-label={playing ? t('dramaStudio.voicePause') : t('dramaStudio.voicePlay')}
                  title={playing ? t('dramaStudio.voicePause') : t('dramaStudio.voicePlay')}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.04] transition hover:bg-white/10 hover:text-text-dark disabled:cursor-not-allowed disabled:opacity-40">
                  {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </button>
                <span className="min-w-0 flex-1 truncate text-[10px]">{asset.title}</span>
                <AudioLines aria-hidden className="h-3 w-3 shrink-0 opacity-50" />
              </div>;
            })}
            <button type="button" disabled={busy || !!scene.videoJobId} aria-label={t('dramaStudio.addReference')} title={t('dramaStudio.addReference')}
              onClick={() => setPickerFor(pickerFor === scene.id ? '' : scene.id)}
              className="flex h-8 w-full items-center justify-center rounded-md border border-dashed border-border-dark text-text-muted transition hover:border-accent/60 hover:text-text-dark disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
          </div>
          {!references.length && <p className="text-[10px] leading-4 text-text-muted">{t('dramaStudio.noSubjectReference')}</p>}
          {pickerFor === scene.id && <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-border-dark p-1.5">
            {referenceOptions.length ? referenceOptions.map((asset) => {
              const checked = (scene.referenceAssetIds || []).includes(asset.id);
              const preview = asset.fallbackUrl || asset.imageUrl;
              return <label key={asset.id} title={asset.title} className={`flex items-center gap-2 rounded-md p-1 text-[11px] ${preview || checked ? 'cursor-pointer hover:bg-surface-dark/60' : 'cursor-not-allowed opacity-50'}`}>
                <input type="checkbox" disabled={busy || (!preview && !checked) || !!scene.videoJobId} checked={checked} onChange={(event) => toggleReference(scene, asset.id, event.target.checked)} />
                {preview
                  ? <img src={resolveImageDisplayUrl(preview)} alt="" className="h-6 w-6 shrink-0 rounded object-cover" />
                  : <span className="h-6 w-6 shrink-0 rounded bg-bg-dark" />}
                <span className="min-w-0 flex-1 whitespace-normal break-words leading-4">{asset.type === 'scene' ? dramaReferenceMentionLabel(asset) : asset.title}</span>
              </label>;
            }) : <p className="p-2 text-[10px] text-text-muted">{t('dramaStudio.noReferenceAssets')}</p>}
          </div>}
        </div>
        <div className="flex flex-col space-y-2 rounded-xl border border-border-dark p-3">
          <div className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-bg-dark">
            {scene.imageUrl && <button type="button" aria-label={t('dramaStudio.viewLargeImage')} title={t('dramaStudio.viewLargeImage')}
              onClick={() => setImagePreview({ url: scene.imageUrl!, name: scene.title })}
              className="absolute inset-0 block h-full w-full cursor-zoom-in">
              {/* 缩略图用 previewImage 加载快，放大层里看的是 imageUrl 原图 */}
              <img src={resolveImageDisplayUrl(scene.previewImageUrl || scene.imageUrl)} alt={scene.title} className="h-full w-full object-contain" />
              <span className="pointer-events-none absolute bottom-2 right-2 rounded-lg bg-black/60 p-1 text-white/85 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <ZoomIn className="h-3.5 w-3.5" />
              </span>
            </button>}
            <DramaSceneImageStatus task={imageTask} paused={paused} hasImage={!!scene.imageUrl} />
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/[0.55] px-1.5 py-0.5 text-[10px] text-white/85">{t('dramaStudio.shotImageLabel')}</span>
            <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/[0.55] px-1.5 py-0.5 text-[10px] tabular-nums text-white/70">{sceneImage.model?.aspectRatios.find(item => item.value === sceneImage.ratio)?.label || sceneImage.ratio || "16:9"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <UiButton className="shrink-0 gap-1" disabled={busy || !scene.imageUrl} onClick={() => scene.imageUrl && exportMedia(scene.imageUrl, scene.title, 'png')}><Download className="h-3.5 w-3.5" />{t('dramaStudio.download')}</UiButton>
            {sceneImageModel ? (
              <ModelParamsControls
                imageModels={imageModels}
                selectedModel={sceneImageModel}
                resolutionOptions={sceneImageModel.resolutions}
                selectedResolution={selectedImageSizeOption}
                selectedAspectRatio={selectedImageRatioOption}
                aspectRatioOptions={sceneImageModel.aspectRatios}
                onModelChange={(id) => patchScene(scene.id, sceneImageModelPatch(id))}
                onResolutionChange={(size) => patchScene(scene.id, sceneImageSizePatch(size))}
                onAspectRatioChange={(ratio) => patchScene(scene.id, sceneImageRatioPatch(ratio))}
                extraParams={dramaImageParams(sceneImageModel, sceneImage.options)}
                onExtraParamChange={(key, value) => {
                  const variant = imageQualityVariant(sceneImageModel);
                  const current = sceneImage.options;
                  patchScene(scene.id, sceneImageOptionsPatch(
                    key === 'quality'
                      ? { ...current, quality: String(value) }
                      : variant && key === variant.key
                        ? { ...current, variant: String(value) }
                        : current
                  ));
                }}
                triggerSize="sm"
                chipClassName={NODE_CONTROL_CHIP_CLASS}
                modelChipClassName={NODE_CONTROL_MODEL_CHIP_CLASS}
                paramsChipClassName={NODE_CONTROL_PARAMS_CHIP_CLASS}
                showProviderName={false}
              />
            ) : (
              <div className="min-w-[120px] flex-1"><ProviderModelSelect className="w-full" disabled={busy || !imageModels.length} value={scene.imageModelOverride || ''}
                placeholder={t('dramaStudio.followImageModel')} models={imageModels} onChange={id => patchScene(scene.id, sceneImageModelPatch(id))} /></div>
            )}
            <div className="ml-auto" />
            <UiButton className="shrink-0" title="修改分镜图并重新生成"
              disabled={busy || imageWorking || imageTask?.status === 'unknown' || !imageModels.length}
              onClick={() => setRegenSceneId(scene.id)}>修改重生</UiButton>
            {regenSceneId === scene.id && <DramaImageRegenDialog open projectId={projectId} sceneId={scene.id}
              assetId={scene.id} type="scene" asset={{ name: scene.title, type: 'scene', desc: '', prompt: scene.prompt, promptBaseline: scene.promptBaseline }}
              imageModels={imageModels} defaultModelId={sceneImageModel?.id || imageModel?.id || ''}
              sceneSettings={{ model: sceneImageModel?.id || imageModel?.id || '', size: sceneImage.size, aspectRatio: sceneImage.ratio, options: sceneImage.options }}
              initialPrompt={scene.prompt.trim() ? annotateShot(scene.prompt) : scene.shots.join('\n')}
              sceneReferences={[...new Set([scene.imageUrl, ...selectedDramaReferenceImages(scene, assets).map(item => item.imageUrl)]
                .filter((url): url is string => !!url))]}
              sceneMentions={mentionItems.filter(item => !('voice' in item))}
              onClose={() => setRegenSceneId('')}
              onRegenerateScene={({ prompt, modelId, size, aspectRatio, options, references: urls }) => {
                const model = findAvailableMediaModel(imageModels, modelId);
                const problem = imageError(model);
                if (problem) return problem;
                const limit = model?.inputLimits?.maxImages;
                if (limit !== undefined && urls.length > limit) return t('dramaStudio.tooManyReferences', { count: limit });
                if (busy || imageTask?.status === 'unknown') return t('dramaStudio.taskDuplicated');
                const added = useDramaTaskQueue.getState().enqueue([{
                  projectId, sceneId: scene.id, kind: 'sceneImage', label: `#${index + 1} ${scene.title} · 修改重生`,
                  image: { model: modelId, size, aspectRatio, options, referenceImages: urls, prompt: [scene.title, prompt].filter(Boolean).join('\n') },
                }]);
                if (!added) return t('dramaStudio.taskDuplicated');
                patchScene(scene.id, { prompt, imageModelOverride: modelId, imageSizeOverride: size,
                  imageAspectRatioOverride: aspectRatio, imageOptionsOverride: options,
                  promptBaseline: scene.promptBaseline ?? (scene.prompt.trim() ? { prompt: scene.prompt, createdAt: new Date().toISOString() } : undefined) });
                return undefined;
              }} />}
            <button type="button" disabled={busy || imageWorking} aria-label={t('dramaStudio.uploadStoryboardImage')} title={t('dramaStudio.uploadStoryboardImage')}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border-dark px-2 text-xs transition-colors hover:border-accent/60 hover:text-white disabled:pointer-events-none disabled:opacity-50"
              onClick={async () => {
                try {
                  const file = await pickDramaImageFile();
                  await nudgeAfterNativeDialog();
                  if (file) onUploadImage(scene.id, file);
                } catch (reason) {
                  console.error('[drama] pick storyboard image failed', reason);
                }
              }}><Upload className="h-3.5 w-3.5" /></button>
            {imageTask?.status === 'unknown' ? (
              <>
              {(imageTask.imageReceipt || (imageTask.imageIssue && imageResultAvailable(imageTask))) && (
                <UiButton className="shrink-0 gap-1" disabled={busy}
                  title={t('dramaStudio.imageResult.retrieveHint')}
                  onClick={() => useDramaTaskQueue.getState().retrieveImage(imageTask.id)}>
                  <RotateCcw className="h-3.5 w-3.5" />{t('dramaStudio.imageResult.retrieve')}
                </UiButton>
              )}
              {imageTask.imageReceipt && (
                <div className="inline-flex shrink-0 items-center gap-2">
                  <ModelPriceBadge model={sceneImage.model} resolution={sceneImage.size} />
                  <UiButton className="shrink-0 gap-1" title={t('dramaStudio.newShotImageHint')}
                    disabled={busy || !!sceneImage.error || !canQueueSceneImage(scene)}
                    onClick={() => {
                      const queue = useDramaTaskQueue.getState();
                      if (!queue.items.some(item => item.id === imageTask.id && item.status === 'unknown')) return;
                      queue.acknowledge(imageTask.id);
                      onGenerateImage(scene.id);
                    }}>
                    <ImagePlus className="h-3.5 w-3.5" />{t('dramaStudio.regenerate')}
                  </UiButton>
                </div>
              )}
              <UiButton className="shrink-0 gap-1 border-amber-500/50 text-amber-500" disabled={busy}
                onClick={() => {
                  if (window.confirm(t('dramaStudio.imageUnlockConfirm'))) useDramaTaskQueue.getState().acknowledge(imageTask.id);
                }}>
                <Unlink className="h-3.5 w-3.5" />{t('dramaStudio.videoUnlock')}
              </UiButton>
              </>
            ) : (
              <div className="inline-flex shrink-0 items-center gap-2">
                <ModelPriceBadge model={sceneImage.model} resolution={sceneImage.size} />
                <UiButton className="drama-generate-btn shrink-0 gap-1" disabled={busy || !sceneImage.canSubmit} onClick={() => onGenerateImage(scene.id)}>
                  <ImagePlus className="h-3.5 w-3.5" />{t('dramaStudio.generateStoryboardImage')}
                </UiButton>
              </div>
            )}
            <DramaSceneImageError task={imageTask} />
            {scene.imageModelOverride && sceneImage.error && <p role="status" className="w-full text-xs text-amber-500">{sceneImage.error}</p>}
            {scene.imageUrl?.trim() && (selectedMode === 'text_to_video'
              ? <span className="text-xs text-text-muted">{t('dramaStudio.textVideoIgnoresImages')}</span>
              : <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-text-dark"
                  title={t('dramaStudio.useShotImageHint')}>
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--accent-rgb))]"
                    disabled={busy || !!videoTask || !!scene.videoJobId}
                    checked={scene.useShotImageForVideo !== false}
                    onChange={event => patchScene(scene.id, { useShotImageForVideo: event.target.checked })} />
                  {t('dramaStudio.useShotImageForVideo')}
                </label>)}
            <DramaMediaHistory kind="image" versions={scene.imageHistory} disabled={busy || imageWorking}
              onRestore={(version) => restoreDramaSceneImage(projectId, scene.id, version)} />
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-1.5">
            {scene.promptBaseline && scene.promptBaseline.prompt.trim() && scene.promptBaseline.prompt !== scene.prompt
              && <div className="flex justify-end"><button type="button" className="shrink-0 text-[11px] text-accent/80 transition-colors hover:text-accent"
                onClick={() => patchScene(scene.id, { prompt: scene.promptBaseline!.prompt })}>{t('dramaStudio.restoreAnalysisPrompt')}</button></div>}
            <DramaPromptField fill rows={5} disabled={busy} value={scene.prompt} names={shotNames} annotate={annotateShot}
              mentions={mentionItems} unavailableNames={unavailableVoiceNames} emptyHint={t('dramaStudio.mentionEmpty')} onChange={prompt => patchScene(scene.id, { prompt })} />
          </div>
        </div>
        <div className="flex flex-col space-y-2 rounded-xl border border-border-dark p-3">
          <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-bg-dark">
            {scene.videoUrl && <video src={resolveImageDisplayUrl(scene.videoUrl)} controls className="absolute inset-0 h-full w-full bg-black object-contain" />}
            {(videoTask || scene.videoJobId || !scene.videoUrl || videoStatus) && <DramaSceneTaskStatus task={videoTask}
              paused={paused} placement={scene.videoUrl ? 'video-overlay' : 'center'}
              runningLabel={scene.videoJobId ? t('dramaStudio.videoGenerating') : undefined}
              idleLabel={!videoTask && !scene.videoJobId && !videoStatus ? t('dramaStudio.waitingVideo') : undefined}
              warning={videoStatus ?? undefined} />}
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/[0.55] px-1.5 py-0.5 text-[10px] text-white/85">{t('dramaStudio.shotVideoLabel')}</span>
            <span className="pointer-events-none absolute right-2 top-2 flex items-center gap-1">
              {scene.videoUrl && <SceneVideoPixelSize src={resolveImageDisplayUrl(scene.videoUrl)} />}
              <span className="rounded bg-black/[0.55] px-1.5 py-0.5 text-[10px] tabular-nums text-white/70">{videoModel?.aspectRatios.find((item) => item.value === selectedRatio)?.label || selectedRatio || "16:9"}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <UiButton className="shrink-0 gap-1" disabled={busy || !scene.videoUrl} onClick={() => scene.videoUrl && exportMedia(scene.videoUrl, scene.title, 'mp4')}><Download className="h-3.5 w-3.5" />{t('dramaStudio.download')}</UiButton>
            {videoModel ? (
              <ModelParamsControls
                imageModels={videoModels}
                selectedModel={videoModel}
                resolutionOptions={videoModel.resolutions}
                selectedResolution={selectedSizeOption}
                selectedAspectRatio={selectedRatioOption}
                aspectRatioOptions={videoModel.aspectRatios}
                onModelChange={(id) => patchScene(scene.id, sceneModelPatch(id))}
                onResolutionChange={(size) => patchScene(scene.id, sceneVideoSizePatch(size))}
                onAspectRatioChange={(ratio) => patchScene(scene.id, sceneVideoRatioPatch(ratio))}
                extraParams={undefined}
                triggerSize="sm"
                chipClassName={NODE_CONTROL_CHIP_CLASS}
                modelChipClassName={`${NODE_CONTROL_MODEL_CHIP_CLASS} !h-7 !rounded-lg !px-2`}
                paramsChipClassName={NODE_CONTROL_PARAMS_CHIP_CLASS}
                showProviderName={false}
                showExtraParamsInParamsPanel={false}
              />
            ) : (
              <div className="min-w-[120px] flex-1"><ProviderModelSelect className="w-full" disabled={busy || !videoModels.length} value={scene.videoModelOverride || ''}
                placeholder={t('dramaStudio.followVideoModel')} models={videoModels} onChange={id => patchScene(scene.id, sceneModelPatch(id))} /></div>
            )}
            {videoModel && modeOptions.length > 0 && (
              <VideoModeChip
                options={modeOptions}
                value={selectedMode}
                open={videoModeMenuFor === scene.id}
                onOpenChange={(open) => setVideoModeMenuFor(open ? scene.id : '')}
                onChange={(mode) => patchScene(scene.id, {
                  videoModelOverride: scene.videoModelOverride || videoModel.id,
                  videoModeOverride: mode,
                  videoSizeOverride: scene.videoSizeOverride || selectedSize,
                  videoAspectRatioOverride: scene.videoAspectRatioOverride || selectedRatio,
                })}
              />
            )}
            <div className={`${NODE_CONTROL_CHIP_CLASS} inline-flex h-7 shrink-0 cursor-default select-none items-center gap-1 rounded-lg px-2 text-[10px] font-medium text-white/76`}
              title={`${t('dramaStudio.duration')} ${sceneDurationSeconds}s / ${durationBounds.max}s`}>
              <Clock3 className="h-3 w-3 text-white/62" />
              <input type="range" min={durationBounds.min} max={durationBounds.max} step={durationBounds.step}
                value={Math.min(durationBounds.max, Math.max(durationBounds.min, sceneDurationSeconds))} disabled={busy || !videoModel}
                aria-label={t('dramaStudio.duration')}
                className="ai-video-duration-slider nodrag nowheel h-1 w-16 cursor-pointer accent-[rgb(50,101,188)] disabled:cursor-not-allowed disabled:opacity-50"
                onChange={(event) => patchScene(scene.id, { duration: `${Number(event.target.value)}秒` })} />
              <span className="min-w-[28px] cursor-default select-none text-right tabular-nums">{sceneDurationSeconds}S</span>
            </div>
            <div className="ml-auto" />
            {unconfirmed ? (
              <UiButton className="shrink-0 gap-1 border-amber-500/50 text-amber-500" disabled={busy}
                onClick={() => {
                  if (window.confirm(t('dramaStudio.videoUnlockConfirm'))) {
                    useDramaTaskQueue.getState().acknowledge(videoTask.id);
                  }
                }}>
                <Unlink className="h-3.5 w-3.5" />{t('dramaStudio.videoUnlock')}
              </UiButton>
            ) : (
              <div className="inline-flex shrink-0 items-center gap-2">
                <DramaSceneVideoPrice model={videoModel} size={selectedSize} seconds={sceneDurationSeconds} />
                <UiButton className="drama-generate-btn shrink-0 gap-1" disabled={busy || !!blocked}
                  onClick={() => generateVideos([scene.id])}>
                  <Film className="h-3.5 w-3.5" />{t('dramaStudio.generateVideo')}
                </UiButton>
              </div>
            )}
            {!videoTask && !scene.videoJobId && ignoresSelection && (
              <div className="flex w-full flex-wrap items-center gap-2 text-xs text-amber-500">
                {t('dramaStudio.jikTextOnly')}
                <UiButton size="sm" className="gap-1" disabled={busy} onClick={() => patchScene(scene.id, { videoModelOverride: videoModel?.id, videoModeOverride: 'universal_reference' })}>
                  <ImagePlus className="h-3.5 w-3.5" />{t('dramaStudio.jikUseReferences')}
                </UiButton>
              </div>
            )}
            <DramaMediaHistory kind="video" versions={scene.videoHistory} disabled={busy}
              onRestore={(version) => restoreDramaSceneVideo(projectId, scene.id, version)} />
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            {scene.videoPromptBaseline && scene.videoPromptBaseline.prompt.trim()
              && scene.videoPromptBaseline.prompt.trim() !== editableVideoPrompt(scene).trim()
              && <div className="flex justify-end"><button type="button" className="shrink-0 text-[11px] text-accent/80 transition-colors hover:text-accent"
                onClick={() => patchScene(scene.id, editVideoText(scene.videoPromptBaseline!.prompt))}>{t('dramaStudio.restoreAnalysisPrompt')}</button></div>}
            <DramaPromptField fill rows={6} disabled={busy} value={editableVideoPrompt(scene)} names={shotNames} annotate={annotateShot}
              mentions={mentionItems} unavailableNames={unavailableVoiceNames} emptyHint={t('dramaStudio.mentionEmpty')} onChange={text => patchScene(scene.id, { ...editVideoText(text), videoPromptBaseline: stampSceneVideoPromptBaseline(scene) })} />
          </div>
          {blocked && !videoTask && !scene.videoJobId && <p role="status" className="text-xs text-amber-500">{blocked}</p>}
          {!blocked && timingWarning && !videoTask && !scene.videoJobId && <p role="status" className="text-xs text-amber-500">{timingWarning}</p>}
          {repaired && !videoTask && !scene.videoJobId && <UiButton size="sm" className="self-start" disabled={busy}
            onClick={() => patchScene(scene.id, editVideoText(repaired))}>{t('dramaStudio.removeDuplicateTail')}</UiButton>}
        </div>
      </div>
    </UiPanel></div>})}

    {visible.length === 0 && <p className="py-16 text-center text-text-muted">{t('dramaStudio.emptyShots')}</p>}
    {currentEpisode && <UiPanel className="drama-major-panel rounded-xl p-4"><h3 className="mb-3 text-sm font-semibold">{t('dramaStudio.analysisHistory')}</h3>
      {analysisHistory.length ? <div className="space-y-2">{analysisHistory.map((record) => <div key={record.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-dark p-2 text-xs">
        <span>{currentEpisode.title} · {new Date(record.createdAt).toLocaleString()} · {record.scenes.length}</span>
        <UiButton size="sm" disabled={busy} onClick={() => restoreHistory(record.id)}><RotateCcw className="mr-1 h-3 w-3" />{t('dramaStudio.restoreAnalysis')}</UiButton>
      </div>)}</div> : <p className="text-xs text-text-muted">{t('dramaStudio.noAnalysisHistory')}</p>}
    </UiPanel>}
    {imagePreview && typeof document !== 'undefined' ? createPortal(
      <div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/[0.92] p-3 backdrop-blur-sm" role="dialog" aria-modal="true"
        aria-label={imagePreview.name} onClick={() => setImagePreview(null)}>
        <img src={resolveImageDisplayUrl(imagePreview.url)} alt={imagePreview.name} draggable={false}
          className="h-[92vh] w-[96vw] object-contain drop-shadow-[0_30px_90px_rgba(0,0,0,0.7)]" />
        <button type="button" aria-label={t('common.close')} onClick={() => setImagePreview(null)}
          className="absolute right-4 top-4 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white/80 shadow-lg transition-colors hover:bg-white/[0.16] hover:text-white">
          <X className="h-5 w-5" />
        </button>
      </div>, document.body) : null}
  </div>;
}
