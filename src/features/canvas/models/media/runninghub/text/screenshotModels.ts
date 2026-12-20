import type { TextModelDefinition } from '../../../types';

interface RunningHubTextPreset {
  slug: string;
  displayName: string;
  requestModel: string;
  description: string;
}

const PRESETS: RunningHubTextPreset[] = [
  {
    slug: 'qwen3-6-plus',
    displayName: 'qwen3.6-plus',
    requestModel: 'qwen/qwen3.6-plus',
    description: 'RunningHub · Qwen3.6 Plus 文本模型',
  },
  {
    slug: 'deepseek-v4-flash',
    displayName: 'deepseek-v4-flash',
    requestModel: 'deepseek/deepseek-v4-flash',
    description: 'RunningHub · DeepSeek V4 Flash 文本模型',
  },
  {
    slug: 'deepseek-v4-pro',
    displayName: 'deepseek-v4-pro',
    requestModel: 'deepseek/deepseek-v4-pro',
    description: 'RunningHub · DeepSeek V4 Pro 文本模型',
  },
  {
    slug: 'doubao-seed-2-0-pro',
    displayName: 'doubao-seed-2.0-pro',
    requestModel: 'bytedance/doubao-seed-2.0-pro',
    description: 'RunningHub · Doubao Seed 2.0 Pro 文本模型',
  },
  {
    slug: 'doubao-seed-2-0-lite',
    displayName: 'doubao-seed-2.0-lite',
    requestModel: 'bytedance/doubao-seed-2.0-lite',
    description: 'RunningHub · Doubao Seed 2.0 Lite 文本模型',
  },
];

function createTextModel(preset: RunningHubTextPreset): TextModelDefinition {
  return {
    id: `runninghub-model/${preset.slug}`,
    providerModelIds: [preset.requestModel, preset.slug],
    mediaType: 'text',
    displayName: preset.displayName,
    providerId: 'runninghub',
    description: preset.description,
    eta: '15s',
    expectedDurationMs: 15000,
    defaultExtraParams: {
      runninghub_model_api: true,
      runninghub_media_type: 'text',
      runninghub_request_model: preset.requestModel,
    },
    resolveRequest: () => ({
      requestModel: `runninghub-model/${preset.requestModel}`,
      modeLabel: 'RunningHub 文本生成',
    }),
  };
}

export const textModels: TextModelDefinition[] = PRESETS.map(createTextModel);
