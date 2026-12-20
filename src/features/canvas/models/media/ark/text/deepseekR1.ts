import type { TextModelDefinition } from '../../../types';

export const ARK_DEEPSEEK_R1_MODEL_ID = 'ark/deepseek-r1-250120';

export const textModel: TextModelDefinition = {
  id: ARK_DEEPSEEK_R1_MODEL_ID,
  providerModelIds: ['deepseek-r1-250120'],
  mediaType: 'text',
  displayName: 'DeepSeek R1',
  providerId: 'ark',
  description: '火山方舟 · DeepSeek R1 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    custom_provider_media_type: 'text',
    custom_provider_interface_template: 'openai-chat',
    custom_provider_request_model: 'deepseek-r1-250120',
  },
  resolveRequest: () => ({
    requestModel: 'ark/deepseek-r1-250120',
    modeLabel: '文本生成',
  }),
};