import type { AudioModelDefinition, ExtraParamDefinition } from '../../../types';

export const MART_TTS_1_MODEL_ID = 'mart/tts-1';

const TTS_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'voice',
    label: '音色',
    type: 'enum',
    defaultValue: 'alloy',
    options: [
      { value: 'alloy', label: 'Alloy' },
      { value: 'ash', label: 'Ash' },
      { value: 'ballad', label: 'Ballad' },
      { value: 'coral', label: 'Coral' },
      { value: 'echo', label: 'Echo' },
      { value: 'fable', label: 'Fable' },
      { value: 'nova', label: 'Nova' },
      { value: 'onyx', label: 'Onyx' },
      { value: 'sage', label: 'Sage' },
      { value: 'shimmer', label: 'Shimmer' },
    ],
  },
  {
    key: 'response_format',
    label: '格式',
    type: 'enum',
    defaultValue: 'mp3',
    options: [
      { value: 'mp3', label: 'MP3' },
      { value: 'wav', label: 'WAV' },
      { value: 'opus', label: 'Opus' },
      { value: 'flac', label: 'FLAC' },
    ],
  },
  {
    key: 'speed',
    label: '语速',
    type: 'number',
    defaultValue: 1,
    min: 0.25,
    max: 4,
    step: 0.05,
  },
];

export const audioModel: AudioModelDefinition = {
  id: MART_TTS_1_MODEL_ID,
  providerModelIds: ['tts-1'],
  mediaType: 'audio',
  displayName: 'TTS 1',
  providerId: 'mart',
  description: 'MART / APIMart · 文字转语音',
  eta: '30s',
  expectedDurationMs: 30000,
  defaultExtraParams: {
    voice: 'alloy',
    response_format: 'mp3',
    speed: 1,
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'audio',
    custom_provider_request_model: 'tts-1',
  },
  extraParamsSchema: TTS_EXTRA_PARAMS,
  resolveRequest: () => ({
    requestModel: 'mart/tts-1',
    modeLabel: 'AI 配音',
  }),
};
