import type { TextModelDefinition } from '../../../types';

const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

function createTextModel(
  requestModel: string,
  displayName: string,
  description: string,
): TextModelDefinition {
  return {
    id: `ark/${requestModel}`,
    providerModelIds: [requestModel],
    mediaType: 'text',
    displayName,
    providerId: 'ark',
    description,
    eta: '15s',
    expectedDurationMs: 15000,
    defaultExtraParams: {
      custom_provider_base_url: ARK_BASE_URL,
      custom_provider_media_type: 'text',
      custom_provider_interface_template: 'openai-chat',
      custom_provider_request_model: requestModel,
    },
    resolveRequest: () => ({
      requestModel: `ark/${requestModel}`,
      modeLabel: '文本生成',
    }),
  };
}

export const textModels: TextModelDefinition[] = [
  createTextModel(
    'doubao-seed-2-1-pro-260628',
    'Doubao Seed 2.1 Pro',
    '火山方舟 Doubao Seed 2.1 Pro，适合复杂文本生成、深度推理与多模态理解',
  ),
  createTextModel(
    'doubao-seed-2-1-turbo-260628',
    'Doubao Seed 2.1 Turbo',
    '火山方舟 Doubao Seed 2.1 Turbo，平衡效果、成本与响应速度',
  ),
  createTextModel(
    'doubao-seed-evolving',
    'Doubao Seed Evolving',
    '火山方舟 Doubao Seed Evolving，Seed 系列持续进化模型',
  ),
  createTextModel(
    'doubao-seed-2-0-pro-260215',
    'Doubao Seed 2.0 Pro',
    '火山方舟 Doubao Seed 2.0 Pro，适合复杂文本生成与推理',
  ),
  createTextModel(
    'doubao-seed-2-0-mini-260428',
    'Doubao Seed 2.0 Mini',
    '火山方舟 Doubao Seed 2.0 Mini，平衡效果与响应速度',
  ),
  createTextModel(
    'doubao-seed-2-0-lite-260428',
    'Doubao Seed 2.0 Lite',
    '火山方舟 Doubao Seed 2.0 Lite，适合高频文本任务',
  ),
];
