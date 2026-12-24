import i18n from '@/i18n';
import { currentDramaTemplate } from './dramaPromptPresets';
import { useProjectStore } from '@/stores/projectStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import type { DramaMediaVersion, DramaPromptBaseline, SubjectAssetItem, SubjectAssetType, SubjectExtractNodeData } from '@/features/canvas/domain/canvasNodes';
import { isSubjectExtractNode } from '@/features/canvas/domain/canvasNodes';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import type { GenerateImagePayload } from '@/features/canvas/application/ports';
import { isHuayiImage, waitForImage } from '@/features/canvas/infrastructure/huayiImageJobs';
import { normalizeDramaStylePrompt } from '@/features/canvas/application/workflowStyle';
import { prepareNodeImageFromFile } from '@/features/canvas/application/imageData';
import { prepareAssetResult } from './dramaImageResult';
import { buildProviderRuntimeExtraParams, findAvailableMediaModel, listImageModels, resolveImageModelResolutions } from '@/features/canvas/models';
import type { DramaImageOptions } from '@/features/canvas/domain/canvasNodes';
import { dramaImageParams } from './dramaImageOptions';
import { JIK_IMAGE_TIMEOUT_MS } from '@/features/canvas/models/providers/jik';
import { dramaAssetId, getDramaWorkflowNodes, updateDramaAssets, updateDramaNodes } from './dramaEditorService';
import type { DramaPickedImage } from './dramaImagePicker';

export interface DramaImageTarget { assetId: string; variantId?: string }
export type DramaImageReceipt = { id: string; prompt: string; model: string };
type RememberImage = (receipt: DramaImageReceipt) => void;

async function submitDramaImage(payload: GenerateImagePayload, model: string, isActive?: () => boolean, remember?: RememberImage) {
  if (!isHuayiImage(payload)) return withImageDeadline(canvasAiGateway.generateImage(payload), payload.timeoutMs!);
  const id = await canvasAiGateway.submitGenerateImageJob(payload, id => {
    if (isActive && !isActive()) throw new Error(i18n.t('dramaStudio.taskProjectClosed'));
    remember?.({ id, prompt: payload.prompt, model });
  });
  return waitForImage(id, canvasAiGateway.getGenerateImageJob, isActive);
}
export type DramaGroupSettings = NonNullable<SubjectExtractNodeData['assetGroupSettings']>[SubjectAssetType];

// 普通图片请求按预计耗时估算；JIK 异步任务需覆盖上传、排队和轮询。
const MIN_IMAGE_TIMEOUT_MS = 90_000;
const MAX_IMAGE_TIMEOUT_MS = 240_000;

export function resolveImageTimeoutMs(expectedDurationMs?: number, providerId?: string): number {
  if (providerId === 'jik') return JIK_IMAGE_TIMEOUT_MS;
  const expected = expectedDurationMs && expectedDurationMs > 0 ? expectedDurationMs : 40_000;
  return Math.min(MAX_IMAGE_TIMEOUT_MS, Math.max(MIN_IMAGE_TIMEOUT_MS, Math.round(expected * 3)));
}

/** 兜底保险：即使后端超时没生效（例如旧的桌面端内核），也不会让任务无限转圈。 */
function withImageDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(i18n.t('dramaStudio.imageTimeout', { seconds: Math.round(timeoutMs / 1000) })));
    }, timeoutMs + 20_000);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (reason) => { clearTimeout(timer); reject(reason); },
    );
  });
}

export function currentDrama(projectId: string) {
  const project = useProjectStore.getState().currentProject;
  if (project?.id !== projectId) throw new Error(i18n.t('dramaStudio.projectClosed'));
  const nodes = getDramaWorkflowNodes(project);
  if (!nodes.input?.data.dramaWorkflow) throw new Error(i18n.t('dramaStudio.projectClosed'));
  return { ...nodes, workflow: nodes.input.data.dramaWorkflow };
}

export function getDramaAsset(projectId: string, assetId: string, variantId?: string) {
  const nodes = currentDrama(projectId);
  const asset = nodes.assets?.data.assetsList.find((item, index) => dramaAssetId(item, index) === assetId);
  const variant = asset?.variants?.find((item) => item.id === variantId);
  if (!asset || (variantId && !variant)) throw new Error(i18n.t('dramaStudio.assetMissing'));
  return { ...nodes, asset, variant };
}

export function patchDramaGroup(projectId: string, type: SubjectAssetType, patch: DramaGroupSettings) {
  updateDramaNodes(projectId, (nodes) => {
    const target = getDramaWorkflowNodes({ nodes }).assets;
    return nodes.map((node) => node.id === target?.id && isSubjectExtractNode(node)
      ? { ...node, data: { ...node.data, assetGroupSettings: { ...node.data.assetGroupSettings,
        [type]: { ...node.data.assetGroupSettings?.[type], ...patch } } } } : node);
  });
}

export function mediaHistory(target: { imageUrl?: string | null; previewImageUrl?: string | null; videoUrl?: string | null; imageHistory?: DramaMediaVersion[]; prompt: string }) {
  const history = [...(target.imageHistory || [])];
  if (target.imageUrl && !history.some((item) => item.imageUrl === target.imageUrl)) {
    history.unshift({ id: crypto.randomUUID(), imageUrl: target.imageUrl, previewImageUrl: target.previewImageUrl,
      prompt: target.prompt, createdAt: new Date().toISOString() });
  }
  return history;
}

export function applyDramaAssetImage(projectId: string, assetId: string, variantId: string | undefined,
  image: { imageUrl: string; previewImageUrl?: string | null }, prompt?: string, model?: string) {
  getDramaAsset(projectId, assetId, variantId);
  updateDramaAssets(projectId, (assets) => assets.map((asset, index) => {
    if (dramaAssetId(asset, index) !== assetId) return asset;
    const apply = <T extends { imageUrl?: string | null; previewImageUrl?: string | null; imageHistory?: DramaMediaVersion[]; prompt: string }>(target: T): T => ({
      ...target, ...image, imageHistory: [{ id: crypto.randomUUID(), ...image, prompt: prompt || target.prompt,
        model, createdAt: new Date().toISOString() }, ...mediaHistory(target).filter((item) => item.imageUrl !== image.imageUrl)].slice(0, 30),
    });
    if (!variantId) return apply(asset);
    return { ...asset, variants: asset.variants?.map((variant) => variant.id === variantId ? apply(variant) : variant) };
  }));
}

export function restoreDramaAssetImage(projectId: string, assetId: string, variantId: string | undefined,
  image: { imageUrl: string; previewImageUrl?: string | null }) {
  getDramaAsset(projectId, assetId, variantId);
  updateDramaAssets(projectId, (assets) => assets.map((asset, index) => {
    if (dramaAssetId(asset, index) !== assetId) return asset;
    if (!variantId) return { ...asset, ...image };
    return { ...asset, variants: asset.variants?.map((variant) => variant.id === variantId ? { ...variant, ...image } : variant) };
  }));
}

/**
 * 保存弹窗里改过的提示词：当前 prompt 立刻持久化，下次打开还是改动后的版本。
 * 第一次的提示词（分析产出）只作为底稿记录一次，后续改动不会覆盖它。
 */
export function saveDramaAssetPrompt(projectId: string, assetId: string, variantId: string | undefined, prompt: string) {
  const trimmed = prompt.trim();
  if (!trimmed) return;
  getDramaAsset(projectId, assetId, variantId);
  updateDramaAssets(projectId, (assets) => assets.map((asset, index) => {
    if (dramaAssetId(asset, index) !== assetId) return asset;
    const apply = <T extends { prompt: string; promptBaseline?: DramaPromptBaseline }>(target: T): T => ({
      ...target,
      prompt: trimmed,
      promptBaseline: target.promptBaseline
        ?? (target.prompt.trim() && target.prompt !== trimmed
          ? { prompt: target.prompt, createdAt: new Date().toISOString() }
          : undefined),
    });
    if (!variantId) return apply(asset);
    return { ...asset, variants: asset.variants?.map((variant) => variant.id === variantId ? apply(variant) : variant) };
  }));
}

/** 删除一个图片历史版本；只移除历史记录，当前主图不受影响。 */
export function removeDramaAssetImageVersion(projectId: string, assetId: string, versionId: string, variantId?: string) {
  getDramaAsset(projectId, assetId, variantId);
  updateDramaAssets(projectId, (assets) => assets.map((asset, index) => {
    if (dramaAssetId(asset, index) !== assetId) return asset;
    const strip = <T extends { imageHistory?: DramaMediaVersion[] }>(target: T): T => ({
      ...target, imageHistory: (target.imageHistory || []).filter((item) => item.id !== versionId),
    });
    if (!variantId) return strip(asset);
    return { ...asset, variants: asset.variants?.map((variant) => variant.id === variantId ? strip(variant) : variant) };
  }));
}

export async function uploadDramaAssetImage(projectId: string, assetId: string, file: DramaPickedImage, variantId: string | undefined, isActive: () => boolean) {
  getDramaAsset(projectId, assetId, variantId);
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/i.test(file.type) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) throw new Error(i18n.t('dramaStudio.invalidImage'));
  const image = await prepareNodeImageFromFile(file);
  if (isActive()) applyDramaAssetImage(projectId, assetId, variantId, image);
}

export async function requestDramaImageSource(projectId: string, prompt: string, referenceImages: string[], type?: SubjectAssetType,
  templateValues: Record<string, string> = {}, overrides: { model?: string; aspectRatio?: string; size?: string; options?: DramaImageOptions } = {},
  isActive?: () => boolean, remember?: RememberImage) {
  const { workflow, assets } = currentDrama(projectId);
  const group = type ? assets?.data.assetGroupSettings?.[type] : undefined;
  const settings = useSettingsStore.getState();
  const model = findAvailableMediaModel(listImageModels(settings.customApiProviders, settings.providerEnabled), overrides.model || group?.model || workflow.imageModel);
  if (!model) throw new Error(i18n.t('dramaStudio.chooseImageModel'));
  if (!prompt.trim()) throw new Error(i18n.t('dramaStudio.promptRequired'));
  if (model.inputLimits?.maxImages !== undefined && referenceImages.length > model.inputLimits.maxImages) {
    throw new Error(i18n.t('dramaStudio.tooManyReferences', { count: model.inputLimits.maxImages }));
  }
  const key = getProviderApiKey(settings.apiKeys, settings.customApiProviders, model.providerId);
  if (!key) throw new Error(i18n.t('dramaWorkbench.preview.missingKey', { provider: model.providerId }));
  const options = overrides.options ?? (model.id === workflow.imageModel ? workflow.imageOptions : undefined);
  const params = dramaImageParams(model, options);
  const resolutions = resolveImageModelResolutions(model, { extraParams: params });
  const size = resolutions.find((option) => option.value === (overrides.size || group?.size || workflow.size))?.value || model.defaultResolution;
  const aspectRatio = model.aspectRatios.find((option) => option.value === (overrides.aspectRatio || group?.requestAspectRatio || workflow.aspectRatio))?.value || model.defaultAspectRatio;
  const request = model.resolveRequest({ referenceImageCount: referenceImages.length, resolution: size });
  const extraParams = buildProviderRuntimeExtraParams({ providerId: model.providerId, providerApiKey: key,
    requestModel: request.requestModel, mediaType: 'image', extraParams: params });
  const template = type ? currentDramaTemplate(type, group?.promptTemplate?.trim() || '', settings.imagePromptPresetOverrides) : '';
  const renderedTemplate = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => templateValues[key] ?? '');
  const promptWithTemplate = template
    ? (/\{\{\s*prompt\s*\}\}/i.test(template) ? renderedTemplate : [renderedTemplate, prompt].filter(Boolean).join('\n'))
    : prompt;
  const fullPrompt = [group?.stylePrompt || normalizeDramaStylePrompt(workflow.stylePrompt), promptWithTemplate].filter(Boolean).join('\n');
  await canvasAiGateway.setApiKey(model.providerId, key);
  if (isActive && !isActive()) throw new Error(i18n.t('dramaStudio.taskProjectClosed'));
  const timeoutMs = resolveImageTimeoutMs(model.expectedDurationMs, model.providerId);
  const result = await submitDramaImage({
    prompt: fullPrompt, model: request.requestModel, size, aspectRatio, referenceImages, extraParams, timeoutMs,
  }, model.id, isActive, remember);
  return { source: result, prompt: fullPrompt, model: model.id };
}

export async function generateDramaAssetImage(projectId: string, assetId: string, variantId: string | undefined, isActive: () => boolean, remember?: RememberImage) {
  const { asset, variant } = getDramaAsset(projectId, assetId, variantId);
  if (variant && !asset.imageUrl) throw new Error(i18n.t('dramaStudio.baseRequired'));
  const visual = variant?.prompt?.trim() || asset.prompt?.trim();
  const prompt = asset.type === 'tool' || asset.type === 'creature'
    ? visual || asset.name
    : [asset.name, asset.gender, asset.age, asset.desc, visual].filter(Boolean).join('\n');
  const result = await requestDramaImageSource(projectId, prompt, variant && asset.imageUrl ? [asset.imageUrl] : [], asset.type, {
    name: asset.name, description: asset.desc, prompt, gender: asset.gender || '', age: asset.age || '',
    variant: variant?.title || '', variantDescription: variant?.description || '', type: asset.type,
  }, {}, isActive, remember);
  if (!isActive()) return;
  const image = await prepareAssetResult(result.source, result.model);
  if (isActive()) applyDramaAssetImage(projectId, assetId, variantId, image, result.prompt, result.model);
}

export interface DramaRegenRequest {
  prompt: string;
  negativePrompt?: string;
  /** 图片模型，来自画布里配置好的模型列表 */
  modelId?: string;
  options?: DramaImageOptions;
  size?: string;
  aspectRatio?: string;
  /** 参考生图 / 文生图 */
  useReference: boolean;
  referenceImages: string[];
  /** 生成数量 1-4，多余结果会写进图片历史 */
  count?: number;
}

/** 「修改重生」弹窗用：完全按弹窗里的提示词与参数生成，成功后写回素材（或造型）。 */
export async function regenerateDramaAssetImage(
  projectId: string,
  assetId: string,
  variantId: string | undefined,
  request: DramaRegenRequest,
  onProgress?: (done: number, total: number) => void,
  isActive?: () => boolean,
  remember?: RememberImage
) {
  // getDramaAsset 同时校验造型是否存在，不存在会直接抛错
  const { asset } = getDramaAsset(projectId, assetId, variantId);
  const prompt = request.prompt.trim();
  if (!prompt) throw new Error(i18n.t('dramaStudio.regenNeedPrompt'));
  const { workflow } = currentDrama(projectId);
  const settings = useSettingsStore.getState();
  const model = findAvailableMediaModel(listImageModels(settings.customApiProviders, settings.providerEnabled), request.modelId || workflow.imageModel);
  if (!model) throw new Error(i18n.t('dramaStudio.regenNeedModel'));
  const key = getProviderApiKey(settings.apiKeys, settings.customApiProviders, model.providerId);
  if (!key) throw new Error(i18n.t('dramaStudio.regenNeedKey', { provider: model.providerId }));

  const params = dramaImageParams(model, request.options);
  const resolutions = resolveImageModelResolutions(model, { extraParams: params });
  const size = resolutions.find((item) => item.value === (request.size || model.defaultResolution))?.value || model.defaultResolution;
  const aspectRatio = model.aspectRatios.find((item) => item.value === (request.aspectRatio || model.defaultAspectRatio))?.value || model.defaultAspectRatio;

  const references: string[] = [];
  if (request.useReference) {
    // 改造型/视角图时强制带上主体参考图，保证五官面貌和主图一致
    if (variantId && asset.imageUrl) references.push(asset.imageUrl);
    request.referenceImages.forEach((url) => {
      if (url && !references.includes(url)) references.push(url);
    });
  }
  // 只有模型明确声明了上限才做数量校验；不声明支持参考图的模型直接把请求发给供应商，
  // 由供应商报错（提示里带原始错误信息），不再在前端提前拦截。
  const referenceLimit = model.inputLimits?.maxImages;
  if (referenceLimit !== undefined && references.length > referenceLimit) {
    throw new Error(i18n.t('dramaStudio.tooManyReferences', { count: referenceLimit }));
  }

  const requestModel = model.resolveRequest({ referenceImageCount: references.length, resolution: size });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId, providerApiKey: key,
    requestModel: requestModel.requestModel, mediaType: 'image', extraParams: params,
  });
  const fullPrompt = [
    normalizeDramaStylePrompt(workflow.stylePrompt),
    prompt,
    request.negativePrompt?.trim() ? `Negative Prompt: ${request.negativePrompt.trim()}` : '',
  ].filter(Boolean).join('\n');

  await canvasAiGateway.setApiKey(model.providerId, key);
  const total = Math.min(4, Math.max(1, Math.round(request.count || 1)));
  const timeoutMs = resolveImageTimeoutMs(model.expectedDurationMs, model.providerId);
  for (let index = 0; index < total; index += 1) {
    onProgress?.(index + 1, total);
    if (isActive && !isActive()) break;
    getDramaAsset(projectId, assetId, variantId);
    const result = await submitDramaImage({
      prompt: fullPrompt, model: requestModel.requestModel, size, aspectRatio,
      referenceImages: references, extraParams, timeoutMs,
    }, model.id, isActive, remember);
    if (isActive && !isActive()) return { total, model: model.id, prompt: fullPrompt };
    const image = await prepareAssetResult(result, model.id);
    if (isActive && !isActive()) break;
    applyDramaAssetImage(projectId, assetId, variantId, image, fullPrompt, model.id);
  }
  return { total, model: model.id, prompt: fullPrompt };
}

export function dramaImageTargets(assets: SubjectAssetItem[], missingOnly = true): DramaImageTarget[] {
  const targets: DramaImageTarget[] = [];
  assets.forEach((asset, index) => {
    const assetId = dramaAssetId(asset, index);
    if ((!missingOnly || !asset.imageUrl) && asset.prompt.trim()) targets.push({ assetId });
    (asset.variants || []).forEach((variant) => {
      if ((!missingOnly || !variant.imageUrl) && variant.prompt.trim()) targets.push({ assetId, variantId: variant.id });
    });
  });
  return targets;
}
