import type { TextModelDefinition } from '../../../types';

export const textModel: TextModelDefinition = {
  id: 'mart/gpt-6-sol',
  providerModelIds: ['gpt-6-sol'],
  mediaType: 'text',
  displayName: 'GPT-6 Sol',
  providerId: 'mart',
  description: 'MART / APIMart · GPT-6 Sol 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'text',
    custom_provider_interface_template: 'openai-responses',
    custom_provider_request_model: 'gpt-6-sol',
  },
  resolveRequest: () => ({ requestModel: 'mart/gpt-6-sol', modeLabel: '文本生成' }),
};
