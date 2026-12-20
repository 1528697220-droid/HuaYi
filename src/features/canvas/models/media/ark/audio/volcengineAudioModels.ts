import type { AudioModelDefinition, ExtraParamDefinition } from '../../../types';

const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

const DOUBAO_AUDIO_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'format',
    label: '格式',
    type: 'enum',
    defaultValue: 'wav',
    options: [
      { value: 'wav', label: 'WAV' },
      { value: 'mp3', label: 'MP3' },
      { value: 'm4a', label: 'M4A' },
    ],
  },
  { key: 'pitch', label: '语调', type: 'number', defaultValue: 0, min: -12, max: 12, step: 1 },
  { key: 'speech_rate', label: '语速', type: 'number', defaultValue: 0, min: -50, max: 100, step: 10 },
  { key: 'loudness_rate', label: '音量', type: 'number', defaultValue: 0, min: -50, max: 100, step: 10 },
];

const TTS_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'speaker_id',
    label: '音色 ID',
    type: 'string',
    defaultValue: 'zh_female_vv_uranus_bigtts',
  },
  {
    key: 'format',
    label: '格式',
    type: 'enum',
    defaultValue: 'wav',
    options: [
      { value: 'wav', label: 'WAV' },
      { value: 'mp3', label: 'MP3' },
      { value: 'ogg_opus', label: 'OGG Opus' },
    ],
  },
  { key: 'sample_rate', label: '采样率', type: 'number', defaultValue: 24000, min: 8000, max: 48000, step: 1000 },
  { key: 'speech_rate', label: '语速', type: 'number', defaultValue: 0, min: -50, max: 100, step: 10 },
  { key: 'loudness_rate', label: '音量', type: 'number', defaultValue: 0, min: -50, max: 100, step: 10 },
  { key: 'pitch', label: '语调', type: 'number', defaultValue: 0, min: -12, max: 12, step: 1 },
];

function createAudioModel(input: {
  requestModel: string;
  displayName: string;
  description: string;
  interfaceTemplate: string;
  extraParamsSchema?: ExtraParamDefinition[];
}): AudioModelDefinition {
  return {
    id: `ark/${input.requestModel}`,
    providerModelIds: [input.requestModel],
    mediaType: 'audio',
    displayName: input.displayName,
    providerId: 'ark',
    description: input.description,
    eta: '30s',
    expectedDurationMs: 30000,
    defaultExtraParams: {
      custom_provider_base_url: ARK_BASE_URL,
      custom_provider_media_type: 'audio',
      custom_provider_interface_template: input.interfaceTemplate,
      custom_provider_request_model: input.requestModel,
      ...(input.extraParamsSchema ?? []).reduce<Record<string, unknown>>((result, item) => {
        if (item.defaultValue !== undefined) {
          result[item.key] = item.defaultValue;
        }
        return result;
      }, {}),
    },
    extraParamsSchema: input.extraParamsSchema,
    resolveRequest: () => ({
      requestModel: `ark/${input.requestModel}`,
      modeLabel: '音频生成',
    }),
  };
}

export const audioModels: AudioModelDefinition[] = [
  createAudioModel({
    requestModel: 'seed-tts-2.0',
    displayName: '语音 TTS 2',
    description: '火山方舟语音合成，支持预设音色与高级语音参数',
    interfaceTemplate: 'ark-tts',
    extraParamsSchema: TTS_PARAMS,
  }),
  createAudioModel({
    requestModel: 'doubao-seed-audio-1-0',
    displayName: 'Doubao Audio Generation 1.0',
    description: '火山方舟 Doubao 音频生成，支持文本和参考音频',
    interfaceTemplate: 'ark-audio-generation',
    extraParamsSchema: DOUBAO_AUDIO_PARAMS,
  }),
];
