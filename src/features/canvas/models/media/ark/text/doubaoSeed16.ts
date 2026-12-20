import type { TextModelDefinition } from '../../../types';

export const ARK_DOUBAO_SEED_16_MODEL_ID = 'ark/doubao-seed-1-6-251015';

export const textModel: TextModelDefinition = {
  id: ARK_DOUBAO_SEED_16_MODEL_ID,
  providerModelIds: ['doubao-seed-1-6-251015'],
  mediaType: 'text',
  displayName: 'Doubao Seed 1.6',
  providerId: 'ark',
  description: '火山方舟 · Doubao Seed 1.6 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    custom_provider_media_type: 'text',
    custom_provider_interface_template: 'openai-chat',
    custom_provider_request_model: 'doubao-seed-1-6-251015',
  },
  resolveRequest: () => ({
    requestModel: 'ark/doubao-seed-1-6-251015',
    modeLabel: '文本生成',
  }),
};