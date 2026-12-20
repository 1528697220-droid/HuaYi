import { useState } from 'react';
import { ChevronDown, Shirt } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isExportImageNode, isImageEditNode, isUploadNode, type ImageEditNodeData, type RoleImageVariant } from '../../domain/canvasNodes';
import { useCanvasStore } from '@/stores/canvasStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { CanvasNodeImage } from '../CanvasNodeImage';
import { resolveImageDisplayUrl } from '../../application/imageData';
import { ensureRoleThreeViewTag, makeRoleVariantId, normalizeRoleVariants } from '../../application/imageRoleVariants';
import { isDramaWorkflowStyleEnabled, prependDramaWorkflowStyle } from '../../application/workflowStyle';
import { generateVariant, polishVariant } from '../../application/imageVariantGeneration';
import { resolveErrorContent, showErrorDialog } from '../../application/errorDialog';
import { useImagePresetOverrides } from '../useImagePresetOverrides';

function resolveRoleVariantSourceLabel(variant: RoleImageVariant): string {
  if (variant.source === 'assetExtract' || (variant.imageUrl && variant.source !== 'generated')) {
    return '资产';
  }
  if (variant.source === 'generated') {
    return 'AI生成';
  }
  if (!variant.imageUrl) {
    return '草稿';
  }
  return variant.source === 'original' ? '造型' : 'AI生成';
}

interface Props {
  id: string;
  data: Partial<ImageEditNodeData>;
  title: string;
  showVariantMenu: boolean;
  onToggle: () => void;
}

export function ImageVariantMenu({id, data, title, showVariantMenu, onToggle}: Props) {
  const { t } = useTranslation();
  const [variantTitleDraft, setVariantTitleDraft] = useState('');
  const [variantPromptDraft, setVariantPromptDraft] = useState('');
  const [polishingVariantId, setPolishingVariantId] = useState<string | null>(null);
  const update = useCanvasStore(s => s.updateNodeData);
  const overrides = useImagePresetOverrides();
  const roleVariants = normalizeRoleVariants(data);
  const activeRoleVariantId = data.activeRoleImageVariantId;
  const updateRoleVariantText = (variantId: string, patch: Partial<RoleImageVariant>) => {
    const current = useCanvasStore.getState().nodes.find(node => node.id === id);
    if (!isImageEditNode(current) && !isUploadNode(current) && !isExportImageNode(current)) return;
    update(id, { roleImageVariants: normalizeRoleVariants(current.data).map(variant => variant.id === variantId
      ? { ...variant, ...patch, ...(patch.prompt && { prompt: ensureRoleThreeViewTag(patch.prompt) }) }
      : variant) });
  };
  const setRoleVariantMain = (variant: RoleImageVariant) => {
    if (!variant.imageUrl) return;
    const prompt = ensureRoleThreeViewTag(variant.prompt || variant.description || data.prompt || variant.title);
    update(id, {
      activeRoleImageVariantId: variant.id, imageUrl: variant.imageUrl,
      previewImageUrl: variant.previewImageUrl ?? variant.imageUrl,
      prompt: isDramaWorkflowStyleEnabled(data) ? prependDramaWorkflowStyle(prompt, useSettingsStore.getState().globalImageStyle) : prompt,
      generationError: null,
    });
  };
  const addManualRoleVariant = () => {
    if (!variantPromptDraft.trim()) return;
    const name = variantTitleDraft.trim() || '造型';
    const prompt = ensureRoleThreeViewTag(variantPromptDraft);
    update(id, { roleImageVariants: [...roleVariants, {
      id: makeRoleVariantId(name), title: name, description: prompt, prompt, source: 'manual',
      createdAt: new Date().toISOString(), sourceImageUrl: data.imageUrl || null, imageUrl: null, previewImageUrl: null,
    }] });
    setVariantTitleDraft('');
    setVariantPromptDraft('');
  };
  const generateRoleVariantImage = async (variant: RoleImageVariant) => {
    const baseImage = data.imageUrl || data.previewImageUrl;
    if (!baseImage || variant.isGenerating) return;
    updateRoleVariantText(variant.id, { isGenerating: true, generationError: null, sourceImageUrl: baseImage });
    try {
      const result = await generateVariant(data, baseImage, variant, overrides);
      updateRoleVariantText(variant.id, { imageUrl: result.imageUrl, previewImageUrl: result.previewImageUrl,
        source: variant.source === 'manual' ? 'generated' : variant.source, isGenerating: false });
    } catch (error) {
      const failure = resolveErrorContent(error, t('ai.error'));
      updateRoleVariantText(variant.id, { isGenerating: false, generationError: failure.message });
      void showErrorDialog(failure.message, t('common.error'), failure.details);
    }
  };
  const polish = async (description: string, name: string, variantId?: string) => {
    if (!description.trim() || polishingVariantId) return;
    setPolishingVariantId(variantId ?? '__new_variant_draft__');
    try {
      const prompt = ensureRoleThreeViewTag(await polishVariant(description, name, title, data.prompt));
      if (variantId) updateRoleVariantText(variantId, {prompt, description: prompt});
      else setVariantPromptDraft(prompt);
    } catch (error) {
      void showErrorDialog(resolveErrorContent(error, t('ai.error')).message, t('common.error'));
    } finally {
      setPolishingVariantId(null);
    }
  };
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium transition-colors ${
          showVariantMenu ? 'bg-[rgba(50,101,188,0.18)] text-white' : 'text-white/58 hover:bg-white/[0.07] hover:text-white'
        }`}
        title="角色造型管理"
        onClick={onToggle}
      >
        <Shirt className="h-4 w-4" color="#3265bc" />
        造型
        <ChevronDown className={`h-2.5 w-2.5 transition-transform ${showVariantMenu ? 'rotate-180' : ''}`} />
      </button>
      {showVariantMenu ? (
        <div className="absolute left-0 top-full z-[120] mt-1.5 w-[380px] rounded-xl border border-[rgba(50,101,188,0.36)] bg-[#0b0d12] p-2 shadow-[0_18px_54px_rgba(0,0,0,0.72)]">
          <div className="mb-1.5 flex items-center justify-between border-b border-white/10 pb-1.5 text-[10px] font-semibold text-white/78">
            <span>角色造型</span>
            <span className="text-blue-200">{roleVariants.length}</span>
          </div>
          <div className="ui-scrollbar max-h-[260px] space-y-1.5 overflow-y-auto pr-1">
            {roleVariants.length === 0 ? (
              <div className="rounded-lg border border-white/8 bg-white/[0.04] p-2 text-[10px] leading-4 text-white/50">
                请先生成角色主图，或在下面添加造型描述。
              </div>
            ) : roleVariants.map((variant) => {
              const variantImage = variant.previewImageUrl || variant.imageUrl;
              const isMain = activeRoleVariantId === variant.id || (!!variant.imageUrl && variant.imageUrl === data.imageUrl);
              const sourceLabel = resolveRoleVariantSourceLabel(variant);
              return (
                <div key={variant.id} className="rounded-lg border border-white/10 bg-white/[0.045] p-1.5">
                  <div className="flex gap-2">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black/30">
                      {variantImage ? (
                        <CanvasNodeImage
                          src={resolveImageDisplayUrl(variantImage)}
                          viewerSourceUrl={resolveImageDisplayUrl(variant.imageUrl || variantImage)}
                          alt={variant.title}
                          className="h-full w-full object-cover"
                          draggable={false}
                        />
                      ) : (
                        <Shirt className="h-5 w-5 text-blue-200/80" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <input
                        className="nodrag h-5 w-full rounded border border-transparent bg-transparent px-1 text-[9px] font-semibold leading-5 text-white outline-none hover:border-white/10 focus:border-blue-300/35"
                        value={variant.title}
                        onChange={(event) => updateRoleVariantText(variant.id, { title: event.target.value })}
                      />
                      <span className={`mt-0.5 inline-flex rounded-full border px-1.5 py-0.5 text-[8px] leading-none ${
                        sourceLabel === '资产'
                          ? 'border-cyan-300/20 bg-cyan-300/10 text-cyan-100'
                          : sourceLabel === '草稿'
                            ? 'border-amber-300/20 bg-amber-300/10 text-amber-100'
                            : 'border-emerald-300/18 bg-emerald-300/10 text-emerald-100'
                      }`}>
                        {sourceLabel}
                      </span>
                      <textarea
                        className="nodrag mt-1 h-20 w-full resize-none rounded border border-white/8 bg-black/20 px-1.5 py-1 text-[10px] leading-5 text-white/70 outline-none focus:border-blue-300/35"
                        value={variant.prompt || variant.description}
                        onChange={(event) => updateRoleVariantText(variant.id, { prompt: event.target.value, description: event.target.value })}
                      />
                    </div>
                  </div>
                  {variant.generationError ? (
                    <div className="mt-1 text-[9px] leading-4 text-red-300">{variant.generationError}</div>
                  ) : null}
                  <div className="mt-1.5 flex items-center gap-1">
                    <button
                      type="button"
                      className="nodrag h-5 rounded-md border border-blue-300/20 bg-blue-400/10 px-1.5 text-[8px] font-semibold text-blue-100 hover:bg-blue-400/18 disabled:cursor-wait disabled:text-blue-100/45"
                      disabled={variant.isGenerating}
                      onClick={() => void generateRoleVariantImage(variant)}
                    >
                      {variant.isGenerating ? '生成中...' : variant.imageUrl ? '重生' : '生成'}
                    </button>
                    <button
                      type="button"
                      className={`nodrag h-5 rounded-md border px-1.5 text-[8px] font-semibold ${
                        isMain
                          ? 'border-emerald-300/25 bg-emerald-400/12 text-emerald-200'
                          : 'border-white/10 bg-white/[0.05] text-white/65 hover:bg-white/[0.1] hover:text-white'
                      } disabled:cursor-not-allowed disabled:text-white/30`}
                      disabled={!variant.imageUrl}
                      onClick={() => setRoleVariantMain(variant)}
                    >
                      {isMain ? '主图' : '设为主图'}
                    </button>
                    <button
                      type="button"
                      className="nodrag h-5 rounded-md border border-violet-300/20 bg-violet-400/10 px-1.5 text-[8px] font-semibold text-violet-100 hover:bg-violet-400/18 disabled:cursor-wait disabled:text-violet-100/45"
                      disabled={polishingVariantId === variant.id}
                      onClick={() => void polish(variant.prompt || variant.description, variant.title, variant.id)}
                      title="AI 润色造型描述"
                    >
                      {polishingVariantId === variant.id ? '润色中...' : 'AI润色'}
                    </button>
                    {!variant.imageUrl ? <span className="ml-auto text-[9px] text-white/38">未生成</span> : null}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.035] p-1.5">
            <input
              className="nodrag mb-1 h-6 w-full rounded-md border border-white/8 bg-black/20 px-2 text-[10px] text-white outline-none placeholder:text-white/30"
              value={variantTitleDraft}
              onChange={(event) => setVariantTitleDraft(event.target.value)}
              placeholder="新造型名称"
            />
            <textarea
              className="nodrag h-12 w-full resize-none rounded-md border border-white/8 bg-black/20 px-2 py-1 text-[10px] leading-4 text-white outline-none placeholder:text-white/30"
              value={variantPromptDraft}
              onChange={(event) => setVariantPromptDraft(event.target.value)}
              placeholder="输入造型描述，例如服装、状态、发型或道具变化"
            />
            <div className="mt-1 flex gap-1">
              <button
                type="button"
                className="nodrag h-6 flex-1 rounded-md border border-violet-300/20 bg-violet-400/10 text-[10px] font-semibold text-violet-100 hover:bg-violet-400/18 disabled:cursor-wait disabled:text-violet-100/45"
                disabled={polishingVariantId === '__new_variant_draft__'}
                onClick={() => void polish(variantPromptDraft, variantTitleDraft.trim() || '新造型')}
              >
                {polishingVariantId === '__new_variant_draft__' ? '润色中...' : 'AI润色'}
              </button>
              <button
                type="button"
                className="nodrag h-6 flex-1 rounded-md border border-blue-300/20 bg-blue-400/10 text-[10px] font-semibold text-blue-100 hover:bg-blue-400/18"
                onClick={addManualRoleVariant}
              >
                添加造型
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
