import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { DramaImageQuality } from './DramaImageQuality';
import { DramaJikImagePrice } from './DramaJikImagePrice';
import type { SceneImageSettings } from './dramaSceneImageSettings';
import type { DramaImageOptions } from '@/features/canvas/domain/canvasNodes';
import { currentDrama } from './dramaAssetService';
import { Link2, Loader2, Sparkles, Upload, X } from 'lucide-react';
import { UiButton, UiSelect } from '@/components/ui';
import type { CanvasAssetCategory } from '@/commands/assetLibrary';
import { AssetLibraryPicker } from '@/features/canvas/AssetLibraryPicker';
import { resolveImageDisplayUrl, prepareNodeImageFromFile } from '@/features/canvas/application/imageData';
import type { ImageModelDefinition } from '@/features/canvas/models/types';
import { findAvailableMediaModel, resolveImageModelResolutions } from '@/features/canvas/models';
import { ProviderModelSelect } from '@/features/canvas/ui/ProviderModelSelect';
import type { RoleImageVariant, SubjectAssetItem, SubjectAssetType } from '@/features/canvas/domain/canvasNodes';
import { resolveActiveImagePromptPresetOverrides, useSettingsStore } from '@/stores/settingsStore';
import { dramaPresetOptions } from './dramaPromptPresets';
import { DramaPromptField, type DramaPromptMention } from './DramaPromptField';
import { enqueueDramaTasks } from './dramaTaskQueue';
import { saveDramaAssetPrompt } from './dramaAssetService';
import { nudgeAfterNativeDialog, pickDramaImageFile, type DramaPickedImage } from './dramaImagePicker';

interface Props {
  open: boolean;
  projectId: string;
  assetId: string;
  type: SubjectAssetType;
  asset: SubjectAssetItem;
  variant?: RoleImageVariant;
  imageModels: ImageModelDefinition[];
  defaultModelId: string;
  sceneId?: string;
  sceneSettings?: SceneImageSettings;
  sceneReferences?: string[];
  sceneMentions?: DramaPromptMention[];
  initialPrompt?: string;
  onRegenerateScene?: (request: { prompt: string; modelId: string; options: DramaImageOptions; size: string; aspectRatio: string; references: string[] }) => string | undefined;
  onClose: () => void;
}

export function DramaImageRegenDialog({ open, projectId, assetId, type, asset, variant, imageModels, defaultModelId,
  sceneId, sceneSettings, sceneReferences, sceneMentions, initialPrompt, onRegenerateScene, onClose }: Props) {
  const { t } = useTranslation();
  const rawPresetOverrides = useSettingsStore((state) => state.imagePromptPresetOverrides);
  // 和画布一致：记住上一次选的图片模型，下次打开（包括换素材）默认还是它
  const lastImageModelId = useSettingsStore((state) => state.lastSelectedModelIds?.image);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const presetOverrides = useMemo(() => resolveActiveImagePromptPresetOverrides(rawPresetOverrides), [rawPresetOverrides]);
  const presets = useMemo(() => dramaPresetOptions(type, presetOverrides), [type, presetOverrides]);
  const [modelId, setModelId] = useState('');
  const [options, setOptions] = useState<DramaImageOptions>({});
  const [size, setSize] = useState('');
  const [ratio, setRatio] = useState('');
  const [prompt, setPrompt] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [references, setReferences] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const referenceMentions = useMemo<DramaPromptMention[]>(() => references.map((imageUrl, index) => {
    const named = sceneMentions?.find(item => item.imageUrl === imageUrl);
    return named ?? { id: imageUrl, label: `参考图${index + 1}`, imageUrl };
  }), [references, sceneMentions]);
  const removeReference = (index?: number) => {
    const next = references.filter((_, i) => index !== undefined && i !== index);
    // 一次替换，避免把刚从参考图2改成参考图1的标记再次删除。移除角色图时保留正文中的名字。
    const labels = referenceMentions.map(item => item.label).filter(Boolean)
      .sort((a, b) => b.length - a.length).map(label => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (labels.length) {
      const pattern = new RegExp(`@(${labels.join('|')})(?![0-9])`, 'gu');
      setPrompt(text => text.replace(pattern, (token, label: string) => {
        const previous = referenceMentions.findIndex(item => item.label === label);
        const position = next.indexOf(references[previous]);
        if (label !== `参考图${previous + 1}`) return position < 0 ? label : token;
        return position < 0 ? '' : `@参考图${position + 1}`;
      }));
    }
    setReferences(next);
  };

  const model = findAvailableMediaModel(imageModels, modelId || defaultModelId)
    || findAvailableMediaModel(imageModels, defaultModelId)
    || imageModels[0];
  const resolutions = model ? resolveImageModelResolutions(model, model.defaultExtraParams) : [];

  // 每次打开（或切换素材/造型）重置表单，预填当前提示词与主体参考图
  useEffect(() => {
    if (!open) return;
    const requestedModelId = sceneSettings?.model || lastImageModelId || defaultModelId;
    const initialModel = findAvailableMediaModel(imageModels, requestedModelId)
      || findAvailableMediaModel(imageModels, defaultModelId)
      || imageModels[0];
    setModelId(initialModel?.id || '');
    const { workflow } = currentDrama(projectId);
    setOptions(sceneSettings?.options ?? (initialModel?.id === workflow.imageModel ? workflow.imageOptions ?? {} : {}));
    setSize(sceneSettings?.size || initialModel?.defaultResolution || '');
    // 素材图默认按 16:9 出图；模型不支持时退回它的默认比例
    setRatio(sceneSettings?.aspectRatio || (initialModel?.aspectRatios.some((item) => item.value === '16:9')
      ? '16:9'
      : initialModel?.defaultAspectRatio || ''));
    setPrompt(initialPrompt ?? (variant?.prompt || asset.prompt || ''));
    setTemplateId('');
    const base = sceneReferences ?? (asset.imageUrl ? [asset.imageUrl] : []);
    setReferences(base);
    setError('');
    // lastImageModelId 故意不进依赖：切换模型时写入它会触发重置，把正在编辑的提示词冲掉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, assetId, variant?.id, defaultModelId]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  // 换模型后把分辨率和宽高比对齐到该模型支持的档位
  useEffect(() => {
    if (!model || !modelId) return;
    if (size && resolutions.some((item) => item.value === size)) return;
    setSize(model.defaultResolution);
  }, [model, resolutions, size]);
  useEffect(() => {
    if (!model || !modelId) return;
    if (ratio && model.aspectRatios.some((item) => item.value === ratio)) return;
    // 没有可用比例时优先补 16:9（素材图的默认出图比例），不支持再退回模型默认
    setRatio(model.aspectRatios.some((item) => item.value === '16:9') ? '16:9' : model.defaultAspectRatio);
  }, [model, ratio]);

  if (!open) return null;

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const preset = presets.find((item) => item.id === id);
    if (!preset) return;
    setPrompt((current) => {
      const text = current.trim();
      if (text.includes(preset.prompt.trim())) return current;
      return [text, preset.prompt].filter(Boolean).join('\n');
    });
  };

  const addReference = (url: string) => {
    if (!url) return;
    setReferences((current) => (current.includes(url) ? current : [...current, url]));
  };

  const pickFile = async (file?: DramaPickedImage) => {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const prepared = await prepareNodeImageFromFile(file);
      addReference(prepared.imageUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setUploading(false);
    }
  };

  const chooseFile = async () => {
    try {
      const file = await pickDramaImageFile();
      await nudgeAfterNativeDialog();
      if (file) await pickFile(file);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  // 点「保存并重新生成」后立刻关窗，任务交给后台队列，日志里继续看进度
  const submit = () => {
    if (!prompt.trim()) {
      setError(t('dramaStudio.regenNeedPrompt'));
      return;
    }
    if (!model) {
      setError(t('dramaStudio.regenNeedModel'));
      return;
    }
    if (sceneId && onRegenerateScene) {
      const problem = onRegenerateScene({ prompt: prompt.trim(), modelId: model.id, options, size, aspectRatio: ratio, references });
      if (problem) { setError(problem); return; }
      onClose();
      return;
    }
    // 点生成就把改过的提示词落盘：下次打开弹窗/素材详情看到的都是改后的版本
    saveDramaAssetPrompt(projectId, assetId, variant?.id, prompt);
    const added = enqueueDramaTasks([{
      projectId,
      kind: 'assetImage',
      assetId,
      variantId: variant?.id,
      label: [asset.name, variant?.title || t('dramaStudio.taskAssetImage')].filter(Boolean).join(' · '),
      asset: {
        prompt: prompt.trim(),
        modelId: model.id,
        options,
        size,
        aspectRatio: ratio,
        // 不再单独选「参考生图 / 文生图」：带参考图就是参考生图，清空参考图就是文生图
        useReference: references.length > 0,
        referenceImages: references,
        count: 1,
      },
    }]);
    if (!added) {
      setError(t('dramaStudio.taskDuplicated'));
      return;
    }
    onClose();
  };

  const libraryCategory: CanvasAssetCategory = type === 'role' || type === 'scene' || type === 'tool' ? type : 'other';
  // 分析产出的第一版提示词：只保留这一份，改乱了可以一键恢复
  const baseline = (variant?.promptBaseline ?? asset.promptBaseline)?.prompt?.trim() || '';

  return createPortal(
    <div className="fixed inset-0 z-[170] flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:p-6"
      role="presentation" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={sceneId ? '修改分镜图并重新生成' : t('dramaStudio.regenTitle')}
        onClick={(event) => event.stopPropagation()}
        className="my-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-border-dark bg-[#141019] text-text-dark shadow-[0_30px_90px_rgba(0,0,0,0.6)]">
        <header className="flex items-start gap-3 border-b border-border-dark px-5 py-4">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-semibold">
              {sceneId ? '修改分镜图并重新生成' : t('dramaStudio.regenTitle')}
              <span className="ml-2 text-xs font-normal text-text-muted">{variant ? `${asset.name} · ${variant.title}` : asset.name}</span>
            </h3>
          </div>
          <button type="button" aria-label={t('common.close')} onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-40">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="ui-scrollbar max-h-[calc(100vh-230px)] space-y-5 overflow-y-auto px-5 py-4">
          {/* 模型、分辨率、宽高比并排一行：模型列表与画布图片模型选择栏一致，默认沿用画布设置 */}
          <section className="grid gap-3 sm:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <label className="space-y-1.5 text-xs text-text-muted">
              <span>{t('dramaStudio.regenModel')}</span>
              <ProviderModelSelect className="w-full" models={imageModels} panelZIndex={190}
                value={model?.id || ''} placeholder={t('dramaStudio.chooseImageModel')} placeholderDisabled
                onChange={(value) => {
                  if (value === model?.id) return;
                  setOptions({});
                  setModelId(value);
                  setLastSelectedModelId('image', value);
                }} />
            </label>
            <label className="space-y-1.5 text-xs text-text-muted">
              <span>{t('dramaStudio.regenResolution')}</span>
              <UiSelect className="h-9 w-full" disabled={!model} value={size} menuZIndex={190}
                onChange={(event) => setSize(event.target.value)}>
                {resolutions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </UiSelect>
            </label>
            <label className="space-y-1.5 text-xs text-text-muted">
              <span>{t('dramaStudio.regenAspectRatio')}</span>
              <UiSelect className="h-9 w-full" disabled={!model} value={ratio} menuZIndex={190}
                onChange={(event) => setRatio(event.target.value)}>
                {model?.aspectRatios.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </UiSelect>
            </label>
            <DramaImageQuality model={model} options={options} onChange={setOptions} />
            {model && <DramaJikImagePrice model={model} size={size} />}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-text-muted">{t('dramaStudio.regenReferences')}</p>
              {!!references.length && <button type="button" onClick={() => removeReference()}
                className="text-[11px] text-text-muted transition-colors hover:text-red-300 disabled:opacity-40">{t('dramaStudio.regenReferencesClear')}</button>}
            </div>
            <div className="rounded-xl border border-border-dark p-3">
              <div className="flex flex-wrap gap-2">
                {references.map((url) => <div key={url} className="group relative h-16 w-24 overflow-hidden rounded-lg border border-border-dark">
                  <img src={resolveImageDisplayUrl(url)} alt="" className="h-full w-full object-cover" />
                  <button type="button" aria-label={t('dramaStudio.regenReferencesClear')}
                    onClick={() => removeReference(references.indexOf(url))}
                    className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white/80 opacity-0 transition-opacity hover:text-white group-hover:opacity-100">
                    <X className="h-3 w-3" />
                  </button>
                </div>)}
                <button type="button" disabled={uploading} onClick={() => setPickerOpen(true)}
                  className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-dark text-[11px] text-text-muted transition-colors hover:border-accent/60 hover:text-white disabled:opacity-40">
                  <Link2 className="h-3.5 w-3.5" />{t('dramaStudio.regenLinkAsset')}
                </button>
                <button type="button" disabled={uploading} onClick={() => { void chooseFile(); }}
                  className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-dark text-[11px] text-text-muted transition-colors hover:border-accent/60 hover:text-white disabled:opacity-40">
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  {t('dramaStudio.regenUploadImage')}
                </button>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-text-muted">{t('dramaStudio.regenPrompt')}</p>
              {baseline && baseline !== prompt.trim() && <button type="button"
                className="shrink-0 text-[11px] text-accent/80 transition-colors hover:text-accent"
                onClick={() => setPrompt(baseline)}>{t('dramaStudio.restoreAnalysisPrompt')}</button>}
            </div>
            <DramaPromptField rows={6} disabled={uploading} value={prompt} names={referenceMentions.map((item) => item.label)}
              annotate={(text) => text} onChange={setPrompt} mentions={referenceMentions}
              emptyHint="请先在上方添加参考图片" />
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs text-text-muted">
              <span>{t('dramaStudio.regenTemplate')}</span>
              <UiSelect className="h-9 w-full" disabled={!presets.length} value={templateId} menuZIndex={190}
                onChange={(event) => applyTemplate(event.target.value)}>
                <option value="">{t('dramaStudio.presetNone')}</option>
                {presets.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </UiSelect>
            </label>
          </section>

          {error && <p role="alert" className="rounded-lg border border-red-400/25 bg-red-400/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        </div>

        <footer className="flex items-center justify-end gap-3 border-t border-border-dark px-5 py-3">
          <div className="flex items-center gap-2">
            <UiButton onClick={onClose}>{t('dramaStudio.regenCancel')}</UiButton>
            <UiButton variant="primary" className="gap-1" disabled={!model || uploading} onClick={submit}>
              <Sparkles className="h-3.5 w-3.5" />
              {t('dramaStudio.regenSubmit')}
            </UiButton>
          </div>
        </footer>
      </div>

      <AssetLibraryPicker open={pickerOpen} mediaType="image" initialCategory={libraryCategory}
        actionLabel={t('dramaStudio.useLibraryImage')}
        onClose={() => setPickerOpen(false)}
        onPick={(item) => { addReference(item.url); setPickerOpen(false); }} />
    </div>, document.body);
}
