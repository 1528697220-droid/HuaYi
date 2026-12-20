import { InMemoryCanvasEventBus } from './eventBus';
import { DefaultGraphImageResolver } from './graphImageResolver';
import { nodeCatalog } from './nodeCatalog';
import { CanvasNodeFactory } from './nodeFactory';
import { CanvasToolProcessor } from './toolProcessor';
import { uuidGenerator } from '../infrastructure/idGenerator';
import { browserAiGateway } from '../infrastructure/browserAiGateway';
import { tauriAiGateway } from '../infrastructure/tauriAiGateway';
import { tauriImageSplitGateway } from '../infrastructure/tauriImageSplitGateway';
import { isTauri } from '@tauri-apps/api/core';
import { prepareGenerationReferences } from './generationReferenceImages';
import type { AiGateway, GenerateImagePayload } from './ports';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { API_BASE_URL } from '@/api/http';
import { HUAYI_PROVIDER_ID } from '@/features/huayi/huayiProvider';
import i18n from '@/i18n';

export const canvasEventBus = new InMemoryCanvasEventBus();
export const canvasNodeFactory = new CanvasNodeFactory(uuidGenerator, nodeCatalog);
export const graphImageResolver = new DefaultGraphImageResolver();
export const canvasToolProcessor = new CanvasToolProcessor(tauriImageSplitGateway, uuidGenerator);
const transport = isTauri() ? tauriAiGateway : browserAiGateway;

async function prepareRequest(payload: GenerateImagePayload) {
  if (!payload.model.startsWith(`${HUAYI_PROVIDER_ID}/`)) return prepareGenerationReferences(payload);
  const token = useAuthStore.getState().token;
  const readKey = () => useSettingsStore.getState().customApiProviders
    .find(item => item.id === HUAYI_PROVIDER_ID)?.apiKey.trim();
  const key = readKey();
  if (!key) throw new Error(i18n.t('settings.huayiKeyRequired'));
  const prepared = await prepareGenerationReferences(payload);
  if (!token || useAuthStore.getState().token !== token) throw new Error(i18n.t('settings.huayiLoginRequired'));
  if (readKey() !== key) throw new Error(i18n.t('settings.huayiKeyChanged'));
  // 旧节点可能残留密钥，提交时只使用设置里手动保存的值。
  const extraParams = {
    ...prepared.extraParams,
    custom_provider_base_url: `${API_BASE_URL}/v1`,
    custom_provider_protocol: 'openai-image',
    custom_provider_endpoint_path: '',
    custom_provider_api_key: key,
  };
  return { ...prepared, extraParams };
}

export const canvasAiGateway: AiGateway = {
  ...transport,
  generateImage: async (payload) => transport.generateImage(await prepareRequest(payload)),
  generateText: async (payload) => transport.generateText(await prepareRequest(payload)),
  submitGenerateImageJob: async (payload) => transport.submitGenerateImageJob(await prepareRequest(payload)),
};
