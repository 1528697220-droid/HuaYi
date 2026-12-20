import type { TextModelDefinition } from '../../../types';

export const ARK_DEEPSEEK_V3_MODEL_ID = 'ark/deepseek-v3-250324';

export const textModel: TextModelDefinition = {
  id: ARK_DEEPSEEK_V3_MODEL_ID,
  providerModelIds: ['deepseek-v3-250324'],
  mediaType: 'text',
  displayName: 'DeepSeek V3',
  providerId: 'ark',
  description: '火山方舟 · DeepSeek V3 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    custom_provider_media_type: 'text',
    custom_provider_interface_template: 'openai-chat',
    custom_provider_request_model: 'deepseek-v3-250324',
  },
  resolveRequest: () => ({
    requestModel: 'ark/deepseek-v3-250324',
    modeLabel: '文本生成',
  }),
};