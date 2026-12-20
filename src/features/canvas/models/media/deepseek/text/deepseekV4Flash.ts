import type { TextModelDefinition } from '../../../types';

function createDeepSeekTextModel(model: string, displayName: string, description: string): TextModelDefinition {
  return {
    id: `deepseek/${model}`,
    mediaType: 'text',
    displayName,
    providerId: 'deepseek',
    description,
    eta: '15s',
    expectedDurationMs: 15000,
    defaultExtraParams: {
      custom_provider_base_url: 'https://api.deepseek.com',
      custom_provider_media_type: 'text',
      custom_provider_interface_template: 'openai-chat',
      custom_provider_request_model: model,
    },
    resolveRequest: () => ({
      requestModel: `deepseek/${model}`,
      modeLabel: '文本生成',
    }),
  };
}

export const textModel = createDeepSeekTextModel(
  'deepseek-v4-flash',
  'deepseek-v4-flash',
  'DeepSeek 官方 API · deepseek-v4-flash 文本生成'
);
