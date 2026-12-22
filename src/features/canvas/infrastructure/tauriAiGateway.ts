import {
  generateImage,
  generateText,
  getGenerateImageJob,
  setApiKey,
  submitGenerateImageJob,
} from '@/commands/ai';
import { persistImageLocally } from '@/features/canvas/application/imageData';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';

import type { AiGateway, GenerateImagePayload } from '../application/ports';
import { grsaiDesktopExtras } from './grsaiParameters';
import { prepareJikParameters } from './jikRequest';
import { JIK_IMAGE_TIMEOUT_MS } from '../models/providers/jik';

async function desktopExtras(payload: GenerateImagePayload) {
  return payload.model.startsWith('jik/')
    ? { ...payload.extraParams, jik_parameters: await prepareJikParameters(payload) }
    : grsaiDesktopExtras(payload);
}

function imageTimeout(payload: GenerateImagePayload) {
  const baseUrl = String(payload.extraParams?.custom_provider_base_url ?? '');
  // 即客网关无论内置还是配成自定义供应商，出图都可能要几分钟
  const isJik = payload.extraParams?.custom_provider_protocol === 'jik-image' || baseUrl.includes('gzydjh.top');
  return payload.timeoutMs ?? (isJik ? JIK_IMAGE_TIMEOUT_MS : undefined);
}

// File-based desktop adapters need a path. Remote URLs and provider asset IDs
// must reach their adapter intact.
async function desktopImageReferences(images?: string[]): Promise<string[] | undefined> {
  return images && Promise.all(images.map((image) => image.startsWith('data:') ? persistImageLocally(image) : image));
}

async function normalizeReferenceMedia(items: string[] | undefined): Promise<string[] | undefined> {
  return items
    ? await Promise.all(items.map(async (source) => await persistImageLocally(source)))
    : undefined;
}

async function normalizeReferenceAudios(items: string[] | undefined): Promise<string[] | undefined> {
  return items
    ? items.map((source) => source.trim()).filter(Boolean)
    : undefined;
}

function isRunningHubPayload(payload: GenerateImagePayload): boolean {
  return payload.model.startsWith('runninghub/')
    || payload.model.startsWith('runninghub-model/')
    || Object.keys(payload.extraParams ?? {}).some((key) => key.startsWith('runninghub_'));
}

function usesRunningHubModelApi(payload: GenerateImagePayload): boolean {
  const explicitFlag = payload.extraParams?.runninghub_model_api;
  if (typeof explicitFlag === 'boolean') {
    return explicitFlag;
  }
  return payload.model.startsWith('runninghub-model/');
}

async function syncRunningHubApiKeyForPayload(payload: GenerateImagePayload): Promise<void> {
  if (!isRunningHubPayload(payload)) {
    return;
  }

  const apiKeys = useSettingsStore.getState().apiKeys;
  if (usesRunningHubModelApi(payload)) {
    const modelApiKey = (apiKeys['runninghub-model'] ?? '').trim();
    if (!modelApiKey) {
      throw new Error('RunningHub 模型 API 需要填写“模型 API 密钥（企业级-共享）”，普通工作流 KEY 不能调用模型 API。');
    }
    await setApiKey('runninghub-model', modelApiKey);
    return;
  }

  const workflowApiKey = (apiKeys.runninghub ?? '').trim();
  if (!workflowApiKey) {
    throw new Error('RunningHub 工作流 API 需要填写普通 RunningHub API Key。');
  }
  await setApiKey('runninghub', workflowApiKey);
}

async function syncStoredRunningHubApiKeysForPolling(): Promise<void> {
  const apiKeys = useSettingsStore.getState().apiKeys;
  const workflowApiKey = (apiKeys.runninghub ?? '').trim();
  const modelApiKey = (apiKeys['runninghub-model'] ?? '').trim();
  if (workflowApiKey) {
    await setApiKey('runninghub', workflowApiKey);
  }
  if (modelApiKey) {
    await setApiKey('runninghub-model', modelApiKey);
  }
}

export const tauriAiGateway: AiGateway = {
  setApiKey,
  generateImage: async (payload: GenerateImagePayload) => {
    const referenceImages = await desktopImageReferences(payload.referenceImages);
    const normalizedReferenceVideos = await normalizeReferenceMedia(payload.referenceVideos);
    const normalizedReferenceAudios = await normalizeReferenceAudios(payload.referenceAudios);

    await syncRunningHubApiKeyForPayload(payload);

    return await generateImage({
      prompt: payload.prompt,
      model: payload.model,
      size: payload.size,
      aspect_ratio: payload.aspectRatio,
      reference_images: referenceImages,
      reference_videos: normalizedReferenceVideos,
      reference_audios: normalizedReferenceAudios,
      extra_params: await desktopExtras(payload),
      timeout_ms: imageTimeout(payload),
    });
  },
  generateText: async (payload: GenerateImagePayload) => {
    // 文本模型同样走 RunningHub 模型 API 时，必须先把「企业级-共享」密钥推进 Rust，
    // 否则重启后 Rust 里的 model key 为空，会报“需要填写模型 API 密钥（企业级-共享）”。
    await syncRunningHubApiKeyForPayload(payload);
    return await generateText({
      prompt: payload.prompt,
      model: payload.model,
      size: payload.size,
      aspect_ratio: payload.aspectRatio,
      reference_images: payload.referenceImages,
      reference_videos: payload.referenceVideos,
      reference_audios: payload.referenceAudios,
      extra_params: payload.extraParams,
    });
  },
  submitGenerateImageJob: async (payload: GenerateImagePayload) => {
    const referenceImages = await desktopImageReferences(payload.referenceImages);
    const normalizedReferenceVideos = await normalizeReferenceMedia(payload.referenceVideos);
    const normalizedReferenceAudios = await normalizeReferenceAudios(payload.referenceAudios);
    await syncRunningHubApiKeyForPayload(payload);
    return await submitGenerateImageJob({
      prompt: payload.prompt,
      model: payload.model,
      size: payload.size,
      aspect_ratio: payload.aspectRatio,
      reference_images: referenceImages,
      reference_videos: normalizedReferenceVideos,
      reference_audios: normalizedReferenceAudios,
      extra_params: await desktopExtras(payload),
      timeout_ms: imageTimeout(payload),
    });
  },
  getGenerateImageJob: async (jobId, resumeVideo) => {
    await syncStoredRunningHubApiKeysForPolling();
    const { apiKeys, customApiProviders } = useSettingsStore.getState();
    return await getGenerateImageJob(jobId, getProviderApiKey(apiKeys, customApiProviders, 'custom-huayi'), resumeVideo);
  },
};
