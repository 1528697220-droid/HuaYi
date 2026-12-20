import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Download, ImagePlus, Library, Loader2, Mic, Pause, Play, Plus, RotateCcw, Sparkles, Trash2, Upload, Wand2, X, ZoomIn } from 'lucide-react';
import { UiButton, UiInput, UiPanel, UiTextArea } from '@/components/ui';
import type { CanvasAssetCategory, CanvasAssetRecord } from '@/commands/assetLibrary';
import { AssetLibraryPicker } from '@/features/canvas/AssetLibraryPicker';
import type { RoleImageVariant, SubjectAssetItem, SubjectAssetType } from '@/features/canvas/domain/canvasNodes';
import type { ImageModelDefinition } from '@/features/canvas/models/types';
import { findAvailableMediaModel } from '@/features/canvas/models';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import { getProviderApiKey, resolveActiveImagePromptPresetOverrides, useSettingsStore } from '@/stores/settingsStore';
import { deleteDramaAsset, dramaAssetId, patchDramaAsset, updateDramaAssets } from './dramaEditorService';
import { applyDramaAssetImage, patchDramaGroup, removeDramaAssetImageVersion, type DramaGroupSettings, type DramaImageTarget } from './dramaAssetService';
import { currentDramaTemplate, dramaPresetOptions, isLegacyDramaExtractTemplate, matchDramaPresetId, resolveDramaPresetPrompt } from './dramaPromptPresets';
import { bindDramaVoice, downloadDramaMedia, importDramaLibraryImage, pushDramaAssetToLibrary, uploadDramaVoice } from './dramaLibraryService';
import { useDramaTaskQueue } from './dramaTaskQueue';
import { DramaImageRegenDialog } from './DramaImageRegenDialog';
import { nudgeAfterNativeDialog, pickDramaImageFile, type DramaPickedImage } from './dramaImagePicker';

interface Props {
  projectId: string;
  type: SubjectAssetType;
  assets: SubjectAssetItem[];
  busy: boolean;
  groupSettings?: DramaGroupSettings;
  globalModelId: string;
  imageModels: ImageModelDefinition[];
  runImage: (assetId: string, variantId?: string, file?: DramaPickedImage) => void;
  generateGroup: (targets: DramaImageTarget[]) => void;
  runTask: (action: () => Promise<void>) => void;
  isActive: () => boolean;
}

export const DRAMA_ASSET_TYPES: SubjectAssetType[] = ['role', 'scene', 'tool'];

const CUSTOM_TEMPLATE_VALUE = '__custom__';

function voiceDisplayName(fileName?: string | null, url?: string | null): string {
  const name = (fileName || '').trim();
  if (name) {
    return name;
  }
  const raw = (url || '').split(/[\\/]/).pop() || '';
  return raw ? decodeURIComponent(raw.split('?')[0]) : '';
}

function AssetPreview({ image, name, className = '', iconOnly = false, radius = 'rounded-xl' }: { image?: string | null; name: string; className?: string; iconOnly?: boolean; radius?: string }) {
  const { t } = useTranslation();
  return <div className={`flex aspect-video items-center justify-center overflow-hidden border border-border-dark bg-bg-dark ${radius} ${className}`}>
    {image ? <img src={resolveImageDisplayUrl(image)} alt={name} className="h-full w-full object-contain" loading="lazy" />
      : iconOnly ? <ImagePlus className="h-6 w-6 text-text-muted opacity-40" aria-label={t('dramaStudio.waitingImage')} />
        : <div className="flex flex-col items-center gap-1.5 text-[11px] text-text-muted"><ImagePlus className="h-6 w-6 opacity-40" />{t('dramaStudio.waitingImage')}</div>}
  </div>;
}

// 缩略图用 previewImage（512 左右、加载快），点开放大时用 imageUrl 原图（2K 也清晰）
function ZoomablePreview({ image, name, fullImage, className = '', onZoom }: { image?: string | null; name: string; fullImage?: string | null; className?: string; onZoom: (image: string, name: string) => void }) {
  const { t } = useTranslation();
  const viewable = fullImage || image;
  return <button type="button" disabled={!viewable} aria-label={viewable ? t('dramaStudio.viewLargeImage') : undefined}
    onClick={() => { if (viewable) onZoom(viewable, name); }}
    className={`group relative block w-full cursor-zoom-in text-left disabled:cursor-default ${className}`}>
    <AssetPreview image={image} name={name} />
    {image && <span className="pointer-events-none absolute right-2 top-2 rounded-lg bg-black/60 p-1 text-white/85 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
      <ZoomIn className="h-3.5 w-3.5" />
    </span>}
  </button>;
}

export function DramaAssetSection({ projectId, type, assets, busy, groupSettings = {}, globalModelId, imageModels, runImage, generateGroup, runTask, isActive }: Props) {
  const { t } = useTranslation();
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  const rawPresetOverrides = useSettingsStore((state) => state.imagePromptPresetOverrides);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [libraryTarget, setLibraryTarget] = useState<{ assetId: string; variantId?: string; mediaType: 'image' | 'audio' } | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);
  const [regenTarget, setRegenTarget] = useState<{ variant?: RoleImageVariant } | null>(null);
  const [voicePlaying, setVoicePlaying] = useState(false);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  // 单条生成走队列后不再占用全局 busy，这里按素材显示自己的排队/生成状态
  const queueItems = useDramaTaskQueue((state) => state.items);
  const activeTargets = useMemo(() => new Set(queueItems
    .filter((task) => task.projectId === projectId && task.kind === 'assetImage'
      && (task.status === 'pending' || task.status === 'running'))
    .map((task) => `${task.assetId || ''}|${task.variantId || ''}`)), [queueItems, projectId]);
  const isTargetRunning = (assetId: string, variantId?: string) => activeTargets.has(`${assetId}|${variantId || ''}`);
  const category = assets.map((asset, index) => ({ asset, id: dramaAssetId(asset, index) })).filter(({ asset }) => asset.type === type);
  const visible = category.filter(({ asset }) => `${asset.name} ${asset.desc}`.toLowerCase().includes(search.toLowerCase()));
  const selected = visible.find(({ id }) => id === selectedId) || visible[0];
  const completed = category.reduce((count, { asset }) => count + Number(Boolean(asset.imageUrl)) + (asset.variants || []).filter((variant) => Boolean(variant.imageUrl)).length, 0);
  const totalTargets = category.reduce((count, { asset }) => count + 1 + (asset.variants || []).length, 0);
  const allTargets: DramaImageTarget[] = category.flatMap(({ asset, id }) => [
    ...(asset.prompt.trim() ? [{ assetId: id }] : []),
    // 变体是「在主图基础上换形态」，没有主图时生成会直接报错，批量里就别排进队列
    ...(asset.variants || []).filter((variant) => variant.prompt.trim() && Boolean(asset.imageUrl))
      .map((variant) => ({ assetId: id, variantId: variant.id })),
  ]);
  const groupModel = findAvailableMediaModel(imageModels, groupSettings.model || globalModelId);
  const groupApiKey = groupModel ? getProviderApiKey(apiKeys, customProviders, groupModel.providerId) : '';
  const generationModelAvailable = Boolean(groupModel && groupApiKey);
  const patch = (value: Partial<SubjectAssetItem>) => selected && patchDramaAsset(projectId, selected.id, value);
  const patchGroup = (value: Partial<DramaGroupSettings>) => patchDramaGroup(projectId, type, value);
  const toggleVoice = () => {
    const audio = voiceAudioRef.current;
    if (!audio) {
      return;
    }
    if (audio.paused) {
      // 播完再点一次要从头播，ended 状态下直接 play() 有些内核不会重头开始
      if (audio.ended || (Number.isFinite(audio.duration) && audio.duration > 0 && audio.currentTime >= audio.duration - 0.05)) {
        try { audio.currentTime = 0; } catch { /* 元数据未就绪时忽略 */ }
      }
      void audio.play().then(() => setVoicePlaying(true)).catch(() => setVoicePlaying(false));
    } else {
      audio.pause();
    }
  };
  const presetOverrides = useMemo(() => resolveActiveImagePromptPresetOverrides(rawPresetOverrides), [rawPresetOverrides]);
  const presetOptions = useMemo(() => dramaPresetOptions(type, presetOverrides), [type, presetOverrides]);
  const defaultPromptTemplate = useMemo(() => resolveDramaPresetPrompt(type, presetOverrides), [type, presetOverrides]);
  const activeTemplate = currentDramaTemplate(type, groupSettings.promptTemplate ?? defaultPromptTemplate, presetOverrides);
  const activePresetId = matchDramaPresetId(type, activeTemplate, presetOverrides);
  const templateEmpty = !activeTemplate.trim();
  const presetSelectValue = templateEmpty ? '' : activePresetId || CUSTOM_TEMPLATE_VALUE;
  const presetLabel = templateEmpty
    ? t('dramaStudio.presetNone')
    : presetOptions.find((item) => item.id === activePresetId)?.title || t('dramaStudio.presetCustom');
  // 提示词模板默认放入画布「提示词库」里对应类型的预设；老项目（存的是剧本提取规则）自动升级。
  useEffect(() => {
    if (busy) {
      return;
    }
    const current = groupSettings.promptTemplate;
    if (current === undefined || isLegacyDramaExtractTemplate(current, aiWorkflowRules)) {
      if (current?.trim() !== defaultPromptTemplate.trim()) {
        patchGroup({ promptTemplate: defaultPromptTemplate });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, defaultPromptTemplate, groupSettings.promptTemplate, type, aiWorkflowRules]);
  useEffect(() => {
    setVoicePlaying(false);
    voiceAudioRef.current?.pause();
  }, [selected?.id, selected?.asset.voiceUrl]);
  useEffect(() => {
    if (!previewImage) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPreviewImage(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewImage]);
  const label = t(`dramaStudio.types.${type}`);
  const libraryCategory: CanvasAssetCategory = type === 'role' || type === 'scene' || type === 'tool' ? type : 'other';
  const openLibrary = (target: { assetId: string; variantId?: string; mediaType: 'image' | 'audio' }) => setLibraryTarget(target);
  const pickLibraryItem = (item: CanvasAssetRecord) => {
    if (!libraryTarget) {
      return;
    }
    runTask(() => (libraryTarget.mediaType === 'audio'
      ? bindDramaVoice(projectId, libraryTarget.assetId, item.url, item.name, isActive)
      : importDramaLibraryImage(projectId, libraryTarget.assetId, libraryTarget.variantId, item.url, isActive)));
    setLibraryTarget(null);
  };
  const add = () => {
    const id = crypto.randomUUID();
    updateDramaAssets(projectId, (items) => [...items, { id, type, name: t('dramaStudio.newAsset', { type: label }), desc: '', prompt: '' }]);
    setSearch('');
    setSelectedId(id);
  };
  const pickAndUpload = async (assetId: string, variantId?: string) => {
    if (busy) {
      return;
    }
    try {
      const file = await pickDramaImageFile();
      await nudgeAfterNativeDialog();
      if (file) {
        runImage(assetId, variantId, file);
      }
    } catch (reason) {
      console.error('[drama] pick image failed', reason);
    }
  };
  const upload = (assetId: string, variantId?: string) => <button type="button" disabled={busy}
    aria-label={t('dramaStudio.uploadFor', { name: selected?.asset.name })}
    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-dark px-3 text-xs transition-colors hover:border-accent/60 hover:text-white disabled:pointer-events-none disabled:opacity-50"
    onClick={() => { void pickAndUpload(assetId, variantId); }}>
    <Upload className="h-3.5 w-3.5" />{t('dramaStudio.upload')}
  </button>;
  return <UiPanel id={`drama-${type}`} className="drama-major-panel scroll-mt-5 rounded-2xl p-4 md:p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-baseline gap-3"><h3 className="font-semibold">{t('dramaStudio.references', { type: label })}</h3>
        <span className="text-xs text-text-muted">{t('dramaStudio.completed', { count: completed, total: totalTargets })}</span></div>
      <div className="flex flex-wrap gap-2"><UiButton onClick={add} disabled={busy} className="gap-1"><Plus className="h-3.5 w-3.5" />{t('dramaStudio.add', { type: label })}</UiButton>
        <UiButton className="drama-generate-btn gap-1" disabled={busy || !generationModelAvailable || !allTargets.length} onClick={() => generateGroup(allTargets)}><Sparkles className="h-3.5 w-3.5" />{t('dramaStudio.regenerateAll', { count: allTargets.length })}</UiButton></div>
    </div>
    {!groupModel ? <p role="status" className="mb-3 text-xs text-amber-300">{t('dramaStudio.chooseImageModel')}</p>
      : !groupApiKey ? <p role="status" className="mb-3 text-xs text-amber-300">{t('dramaWorkbench.preview.missingKey', { provider: groupModel.providerId })}</p> : null}
    {/* 图片模型 / 分辨率 / 宽高比统一在页面顶部「全局生成设置」里调。
        提示词模板：三类素材都能选预设（场景四视图 / 道具宫格…）；
        只有角色保留可编辑的文本框，场景和道具只选预设、不改文本 */}
    <details className="mb-4 rounded-xl border border-border-dark bg-bg-dark/30 p-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
        <ChevronDown className="h-4 w-4" />{t('dramaStudio.promptTemplate')}
        <span className="ml-auto truncate text-xs font-normal text-text-muted">{presetLabel}</span>
      </summary>
      <div className="mt-3 space-y-2">
        <select className="ui-field h-8 w-full px-2 text-xs text-text-dark" disabled={busy || !presetOptions.length}
          aria-label={t('dramaStudio.presetPick')} value={presetSelectValue}
          onChange={(event) => {
            const value = event.target.value;
            if (value === CUSTOM_TEMPLATE_VALUE) {
              return;
            }
            if (!value) {
              patchGroup({ promptTemplate: '' });
              return;
            }
            const preset = presetOptions.find((item) => item.id === value);
            if (preset) patchGroup({ promptTemplate: preset.prompt });
          }}>
          <option value="">{t('dramaStudio.presetNone')}</option>
          {presetOptions.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          {presetSelectValue === CUSTOM_TEMPLATE_VALUE && <option value={CUSTOM_TEMPLATE_VALUE}>{t('dramaStudio.presetCustom')}</option>}
        </select>
        {type === 'role' && <UiTextArea rows={2} disabled={busy} value={activeTemplate} placeholder={t('dramaStudio.promptTemplatePlaceholder')} onChange={(event) => patchGroup({ promptTemplate: event.target.value })} />}
      </div>
    </details>
    {category.length === 0 ? <p className="py-10 text-center text-sm text-text-muted">{t('dramaStudio.emptyCategory', { type: label })}</p>
      : <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <div className="rounded-xl border border-border-dark bg-bg-dark/50 p-3">
          <UiInput value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('dramaStudio.search', { type: label })} aria-label={t('dramaStudio.search', { type: label })} />
          <div className="mt-3 max-h-[440px] space-y-2 overflow-y-auto">
            {visible.map(({ asset, id }) => <button key={id} onClick={() => setSelectedId(id)}
              className={`flex w-full items-center gap-3 rounded-xl border p-2 text-left transition-colors ${selected?.id === id ? 'border-accent bg-accent/30 ring-1 ring-inset ring-accent/45 shadow-[0_0_18px_-6px_rgb(var(--accent-rgb)/0.55)]' : 'border-border-dark hover:bg-surface-dark'}`}>
              {/* 列表缩略图只有 80px 宽，圆角按大图比例缩到 4px，视觉弧度才和大图一致 */}
              <div className="w-20 shrink-0"><AssetPreview image={asset.previewImageUrl || asset.imageUrl} name={asset.name} iconOnly radius="rounded-[4px]" /></div>
              <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5">
                <div className={`min-w-0 truncate text-sm ${selected?.id === id ? 'font-semibold text-white' : 'font-medium'}`}>{asset.name}</div>
                {isTargetRunning(id) && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" aria-label={t('dramaStudio.taskRunning')} />}
              </div></div>
            </button>)}
            {!visible.length && <p className="p-3 text-xs text-text-muted">{t('dramaStudio.noResults')}</p>}
          </div>
        </div>
        {selected && <div className="min-w-0 rounded-xl border border-border-dark p-4">
          <div className="drama-asset-row">
            <div className="drama-asset-media w-full">
              <ZoomablePreview image={selected.asset.previewImageUrl || selected.asset.imageUrl} fullImage={selected.asset.imageUrl} name={selected.asset.name} onZoom={(url, name) => setPreviewImage({ url, name })} />
              {type === 'role' && (selected.asset.voiceUrl
                ? <div className="mt-2 flex items-center gap-2 rounded-lg border border-border-dark bg-white/[0.06] px-2 py-1">
                  <button type="button" disabled={busy} onClick={toggleVoice}
                    aria-label={t(voicePlaying ? 'dramaStudio.voicePause' : 'dramaStudio.voicePlay')}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-white transition-opacity hover:opacity-90 disabled:opacity-50">
                    {voicePlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[1px]" />}
                  </button>
                  <div className="min-w-0 flex-1 truncate text-xs">{voiceDisplayName(selected.asset.voiceFileName, selected.asset.voiceUrl)}</div>
                  <button type="button" disabled={busy} onClick={() => void openLibrary({ assetId: selected.id, mediaType: 'audio' })}
                    className="shrink-0 text-xs text-accent transition-opacity hover:opacity-80 disabled:opacity-50">{t('dramaStudio.changeVoice')}</button>
                  <button type="button" disabled={busy} onClick={() => { voiceAudioRef.current?.pause(); runTask(async () => patchDramaAsset(projectId, selected.id, { voiceUrl: null, voiceFileName: '' })); }}
                    className="shrink-0 text-xs text-text-muted transition-colors hover:text-red-400 disabled:opacity-50">{t('dramaStudio.clearVoice')}</button>
                  <audio ref={voiceAudioRef} src={resolveImageDisplayUrl(selected.asset.voiceUrl)} preload="none" className="hidden"
                    onEnded={() => setVoicePlaying(false)} onPause={() => setVoicePlaying(false)}
                    aria-label={t('dramaStudio.voicePreview')} />
                </div>
                : <UiButton disabled={busy} className="mt-2 w-full gap-1" onClick={() => void openLibrary({ assetId: selected.id, mediaType: 'audio' })}><Mic className="h-3.5 w-3.5" />{t('dramaStudio.bindVoice')}</UiButton>)}
            </div>
            <div className="drama-asset-body flex min-w-0 flex-col gap-2">
              <UiInput className="min-w-0" aria-label={t('dramaStudio.assetName')} value={selected.asset.name} disabled={busy} onChange={(event) => patch({ name: event.target.value })} />
              <div className="flex flex-wrap gap-2">
                <UiButton className="drama-generate-btn gap-1" disabled={busy || !generationModelAvailable || !selected.asset.prompt.trim() || isTargetRunning(selected.id)} onClick={() => runImage(selected.id)}>
                  {isTargetRunning(selected.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {t(isTargetRunning(selected.id) ? 'dramaStudio.taskRunning' : 'dramaStudio.generate')}
                </UiButton>
                {upload(selected.id)}
                <UiButton disabled={busy} className="gap-1" onClick={() => void openLibrary({ assetId: selected.id, mediaType: 'image' })}><Library className="h-3.5 w-3.5" />{t('dramaStudio.importFromLibrary')}</UiButton>
                <UiButton disabled={busy || !selected.asset.imageUrl} className="gap-1" onClick={() => runTask(() => pushDramaAssetToLibrary(projectId, selected.id))}><Upload className="h-3.5 w-3.5" />{t('dramaStudio.pushToLibrary')}</UiButton>
                <UiButton disabled={busy || !selected.asset.imageUrl} className="gap-1" onClick={() => runTask(async () => { await downloadDramaMedia(selected.asset.imageUrl!, selected.asset.name); })}><Download className="h-3.5 w-3.5" />{t('dramaStudio.download')}</UiButton>
                <UiButton disabled={busy} aria-label={t('dramaStudio.deleteAsset')} onClick={() => deleteDramaAsset(projectId, selected.id)}><Trash2 className="h-3.5 w-3.5" /></UiButton>
                <UiButton disabled={busy || !selected.asset.imageUrl} className="gap-1" onClick={() => setRegenTarget({})}><Wand2 className="h-3.5 w-3.5" />{t('dramaStudio.editRegenerate')}</UiButton>
              </div>
              <label className="mt-1 block min-w-0 text-xs text-text-muted">
                <span className="flex items-center justify-between gap-2">
                  <span>{t('dramaStudio.imagePrompt')}</span>
                  {selected.asset.promptBaseline?.prompt.trim() && selected.asset.promptBaseline.prompt !== selected.asset.prompt
                    && <button type="button" className="shrink-0 text-[11px] text-accent/80 transition-colors hover:text-accent"
                      onClick={(event) => { event.preventDefault(); patch({ prompt: selected.asset.promptBaseline!.prompt }); }}>{t('dramaStudio.restoreAnalysisPrompt')}</button>}
                </span>
                <UiTextArea className="mt-2 min-h-[140px]" rows={6} value={selected.asset.prompt} disabled={busy} onChange={(event) => patch({ prompt: event.target.value })} /></label>
            </div>
          </div>
          {!!selected.asset.imageHistory?.length && <details className="mt-4 rounded-xl border border-border-dark p-3">
            <summary className="cursor-pointer text-xs text-text-muted">{t('dramaStudio.imageHistory', { count: selected.asset.imageHistory.length })}</summary>
            <div className="mt-3 grid gap-2 grid-cols-2 sm:grid-cols-3">{selected.asset.imageHistory.map((version) => <div key={version.id} className="space-y-2 rounded-lg border border-border-dark p-2">
              <AssetPreview image={version.previewImageUrl || version.imageUrl} name={selected.asset.name} />
              <p className="truncate text-[11px] text-text-muted">{new Date(version.createdAt).toLocaleString()}</p>
              <div className="flex items-center gap-1"><UiButton size="sm" disabled={busy || !version.imageUrl} className="min-w-0 flex-1 gap-1 whitespace-nowrap !px-1.5" onClick={() => applyDramaAssetImage(projectId, selected.id, undefined, { imageUrl: version.imageUrl!, previewImageUrl: version.previewImageUrl }, version.prompt, version.model)}><RotateCcw className="h-3 w-3" />{t('dramaStudio.restore')}</UiButton><UiButton size="sm" className="shrink-0" aria-label={t('dramaStudio.deleteVersion')} title={t('dramaStudio.deleteVersion')} disabled={busy} onClick={() => removeDramaAssetImageVersion(projectId, selected.id, version.id)}><Trash2 className="h-3 w-3" /></UiButton></div>
            </div>)}</div>
          </details>}
          {(type === 'role' || type === 'scene') && <div className="mt-4 border-t border-border-dark pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm">{t(type === 'role' ? 'dramaStudio.variants' : 'dramaStudio.views')}</h4>
              <div className="flex flex-wrap gap-2"><UiButton size="sm" disabled={busy} onClick={() => patch({ variants: [...(selected.asset.variants || []), {
                id: crypto.randomUUID(), title: t('dramaStudio.newVariant'), description: '', prompt: selected.asset.prompt,
                promptBaseline: selected.asset.prompt.trim() ? { prompt: selected.asset.prompt, createdAt: new Date().toISOString() } : undefined,
                source: 'manual', createdAt: new Date().toISOString(),
              }] })}><Plus className="mr-1 h-3 w-3" />{t('dramaStudio.addVariant')}</UiButton></div></div>
            <div className="drama-variant-wrap mt-3"><div className="drama-variant-grid">
              {selected.asset.variants?.map((variant) => <div key={variant.id} className="flex min-w-0 flex-col rounded-xl border border-border-dark p-2.5">
                <ZoomablePreview image={variant.previewImageUrl || variant.imageUrl} fullImage={variant.imageUrl} name={variant.title} className="rounded-lg" onZoom={(url, name) => setPreviewImage({ url, name })} />
                <div className="mt-2 min-w-0 space-y-2">
                  <UiInput className="min-w-0" aria-label={t('dramaStudio.variantName')} value={variant.title} disabled={busy} onChange={(event) => patch({ variants: selected.asset.variants?.map((item) => item.id === variant.id ? { ...item, title: event.target.value } : item) })} />
                  <UiTextArea className="min-w-0" aria-label={t('dramaStudio.imagePrompt')} value={variant.prompt} disabled={busy} rows={2} onChange={(event) => patch({ variants: selected.asset.variants?.map((item) => item.id === variant.id ? { ...item, prompt: event.target.value } : item) })} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1"><UiButton size="sm" className="drama-generate-btn gap-1" disabled={busy || !generationModelAvailable || !variant.prompt.trim() || !selected.asset.imageUrl || isTargetRunning(selected.id, variant.id)} onClick={() => runImage(selected.id, variant.id)}>
                  {isTargetRunning(selected.id, variant.id) ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  {t(isTargetRunning(selected.id, variant.id) ? 'dramaStudio.taskRunning' : 'dramaStudio.generate')}
                </UiButton>{upload(selected.id, variant.id)}
                  <UiButton size="sm" disabled={busy} aria-label={t('dramaStudio.importFromLibrary')} onClick={() => void openLibrary({ assetId: selected.id, variantId: variant.id, mediaType: 'image' })}><Library className="h-3 w-3" /></UiButton>
                  <UiButton size="sm" className="gap-1" disabled={busy || !variant.imageUrl} onClick={() => setRegenTarget({ variant })}><Wand2 className="h-3 w-3" />{t('dramaStudio.editRegenerate')}</UiButton>
                  <UiButton size="sm" disabled={busy || !variant.imageUrl} aria-label={t('dramaStudio.download')} onClick={() => runTask(async () => { await downloadDramaMedia(variant.imageUrl!, `${selected.asset.name}-${variant.title}`); })}><Download className="h-3 w-3" /></UiButton>
                  <UiButton size="sm" aria-label={t('dramaStudio.deleteAsset')} disabled={busy} onClick={() => patch({ variants: selected.asset.variants?.filter((item) => item.id !== variant.id) })}><Trash2 className="h-3 w-3" /></UiButton></div>
                {variant.imageHistory?.length ? <details className="mt-2"><summary className="cursor-pointer text-[11px] text-text-muted">{t('dramaStudio.imageHistory', { count: variant.imageHistory.length })}</summary><div className="mt-2 grid grid-cols-2 gap-2">{variant.imageHistory.map((version) => <div key={version.id} className="space-y-1"><AssetPreview image={version.previewImageUrl || version.imageUrl} name={variant.title} className="rounded-lg" /><div className="flex items-center gap-1"><UiButton size="sm" disabled={busy || !version.imageUrl} className="min-w-0 flex-1 gap-1 whitespace-nowrap !px-1.5" onClick={() => applyDramaAssetImage(projectId, selected.id, variant.id, { imageUrl: version.imageUrl!, previewImageUrl: version.previewImageUrl }, version.prompt, version.model)}><RotateCcw className="h-3 w-3" />{t('dramaStudio.restore')}</UiButton><UiButton size="sm" className="shrink-0" aria-label={t('dramaStudio.deleteVersion')} title={t('dramaStudio.deleteVersion')} disabled={busy} onClick={() => removeDramaAssetImageVersion(projectId, selected.id, version.id, variant.id)}><Trash2 className="h-3 w-3" /></UiButton></div></div>)}</div></details> : null}
              </div>)}
            </div></div>
          </div>}
        </div>}
      </div>}
    {previewImage && typeof document !== 'undefined' ? createPortal(
      <div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/[0.92] p-3 backdrop-blur-sm" role="dialog" aria-modal="true"
        aria-label={previewImage.name} onClick={() => setPreviewImage(null)}>
        {/* 参考图原图只有 512px 左右，max-* 只能缩小不能放大；这里按视口宽度/高度铺满，实际约放大 3~4 倍 */}
        <img src={resolveImageDisplayUrl(previewImage.url)} alt={previewImage.name} draggable={false}
          className="h-[92vh] w-[96vw] object-contain drop-shadow-[0_30px_90px_rgba(0,0,0,0.7)]" />
        <button type="button" aria-label={t('common.close')} onClick={() => setPreviewImage(null)}
          className="absolute right-4 top-4 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white/80 shadow-lg transition-colors hover:bg-white/[0.16] hover:text-white">
          <X className="h-5 w-5" />
        </button>
      </div>, document.body) : null}
    <AssetLibraryPicker open={!!libraryTarget} busy={busy}
      onClose={() => setLibraryTarget(null)}
      mediaType={libraryTarget?.mediaType}
      initialCategory={libraryTarget?.mediaType === 'audio' ? 'audio' : libraryCategory}
      actionLabel={t(libraryTarget?.mediaType === 'audio' ? 'dramaStudio.bindVoice' : 'dramaStudio.useLibraryImage')}
      headerExtra={libraryTarget?.mediaType === 'audio' ? <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-[12px] text-white/72 transition-colors hover:bg-white/[0.12] hover:text-white">
        <Upload className="h-4 w-4" />{t('dramaStudio.uploadVoice')}
        <input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" className="sr-only" disabled={busy}
          onChange={(event) => {
            void nudgeAfterNativeDialog();
            const file = event.target.files?.[0];
            if (file && libraryTarget) { runTask(() => uploadDramaVoice(projectId, libraryTarget.assetId, file, isActive)); setLibraryTarget(null); }
            event.target.value = '';
          }} />
      </label> : null}
      onPick={pickLibraryItem} />
    {regenTarget && selected && <DramaImageRegenDialog open projectId={projectId} assetId={selected.id} type={type} asset={selected.asset}
      variant={regenTarget.variant} imageModels={imageModels}
      defaultModelId={groupSettings.model || globalModelId}
      onClose={() => setRegenTarget(null)} />}
  </UiPanel>;
}
