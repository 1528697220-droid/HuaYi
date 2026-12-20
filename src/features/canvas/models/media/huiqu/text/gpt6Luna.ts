import type { TextModelDefinition } from '../../../types';

export const textModel: TextModelDefinition = {
  id: 'mart/gpt-6-luna',
  providerModelIds: ['gpt-6-luna'],
  mediaType: 'text',
  displayName: 'GPT-6 Luna',
  providerId: 'mart',
  description: 'MART / APIMart · GPT-6 Luna 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'text',
    custom_provider_interface_template: 'openai-responses',
    custom_provider_request_model: 'gpt-6-luna',
  },
  resolveRequest: () => ({ requestModel: 'mart/gpt-6-luna', modeLabel: '文本生成' }),
};
