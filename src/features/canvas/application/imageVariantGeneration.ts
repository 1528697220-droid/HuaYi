import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import { AUTO_REQUEST_ASPECT_RATIO, type ImageEditNodeData, type RoleImageVariant } from '../domain/canvasNodes';
import { expandImagePromptPresetTags, type ImagePromptPresetOverrides } from '../imagePromptPresets';
import {
  buildProviderRuntimeExtraParams, DEFAULT_IMAGE_MODEL_ID, DEFAULT_TEXT_MODEL_ID,
  getImageModel, getModelProvider, getTextModel, resolveImageModelResolution,
} from '../models';
import { canvasAiGateway } from './canvasServices';
import { prepareNodeImage } from './imageData';
import { ensureRoleThreeViewTag } from './imageRoleVariants';
import { appendDramaWorkflowStyle, expandDramaWorkflowStyleTags, shouldAppendDramaWorkflowStyle } from './workflowStyle';

export async function generateVariant(
  data: Partial<ImageEditNodeData>, original: string, variant: RoleImageVariant, overrides: ImagePromptPresetOverrides
) {
  const { apiKeys, customApiProviders, providerEnabled, lastSelectedModelIds, globalImageStyle } = useSettingsStore.getState();
  const model = getImageModel(data.model || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID, customApiProviders, providerEnabled);
  const key = getProviderApiKey(apiKeys, customApiProviders, model.providerId);
  if (!key && model.providerId !== 'dreamina') {
    throw new Error(`请先配置 ${getModelProvider(model.providerId, customApiProviders).name} 的 API Key`);
  }
  const params = model.providerId.startsWith('custom-')
    ? { ...data.extraParams, ...model.defaultExtraParams }
    : { ...model.defaultExtraParams, ...data.extraParams };
  const size = resolveImageModelResolution(model, data.size, { extraParams: params }).value;
  const { requestModel } = model.resolveRequest({ referenceImageCount: 1, resolution: size });
  const rawPrompt = [
    data.prompt, `造型名称：${variant.title}`, variant.description,
    ensureRoleThreeViewTag(variant.prompt || variant.description || variant.title),
    '保持角色身份一致，只改变服装、发型、道具、姿态等造型细节。',
  ].filter(Boolean).join('\n');
  const expanded = expandDramaWorkflowStyleTags(expandImagePromptPresetTags(rawPrompt, overrides), globalImageStyle);
  const requestedRatio = data.requestAspectRatio === AUTO_REQUEST_ASPECT_RATIO
    ? model.defaultAspectRatio : data.requestAspectRatio ?? data.aspectRatio;
  const aspectRatio = model.aspectRatios.find(option => option.value === requestedRatio)?.value ?? model.defaultAspectRatio;
  if (key) await canvasAiGateway.setApiKey(model.providerId, key);
  const result = await canvasAiGateway.generateImage({
    model: requestModel, size, aspectRatio, referenceImages: [original],
    prompt: shouldAppendDramaWorkflowStyle(data) ? appendDramaWorkflowStyle(expanded, globalImageStyle?.prompt) : expanded,
    extraParams: buildProviderRuntimeExtraParams({
      providerId: model.providerId, providerApiKey: key, requestModel, mediaType: 'image', extraParams: params,
    }),
  });
  return prepareNodeImage(result);
}

export async function polishVariant(description: string, name: string, title: string, basePrompt?: string) {
  const { apiKeys, customApiProviders, providerEnabled, lastSelectedModelIds } = useSettingsStore.getState();
  const model = getTextModel(lastSelectedModelIds.text || DEFAULT_TEXT_MODEL_ID, customApiProviders, providerEnabled);
  const key = getProviderApiKey(apiKeys, customApiProviders, model.providerId);
  if (!key) throw new Error('请先配置文本模型 API Key 后再润色');
  const { requestModel } = model.resolveRequest({ referenceImageCount: 0 });
  await canvasAiGateway.setApiKey(model.providerId, key);
  const result = await canvasAiGateway.generateImage({
    model: requestModel, size: '1K', aspectRatio: '1:1',
    prompt: [
      '你是专业角色造型提示词润色助手。',
      '请基于角色设定和造型描述，输出一段更清晰、可直接用于图像生成的中文提示词。',
      '只输出润色后的提示词，不要解释，不要 Markdown。',
      '', `角色：${title}`, `基础角色提示词：${basePrompt || ''}`, `造型名称：${name}`, `造型描述：${description}`,
    ].join('\n'),
    extraParams: buildProviderRuntimeExtraParams({
      providerId: model.providerId, providerApiKey: key, requestModel, mediaType: 'text', extraParams: model.defaultExtraParams,
    }),
  });
  const prompt = result.trim().replace(/^```(?:\w+)?|```$/g, '').trim();
  if (!prompt) throw new Error('AI 未返回有效润色结果');
  return prompt;
}
