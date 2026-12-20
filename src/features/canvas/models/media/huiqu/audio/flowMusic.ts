import type { AudioModelDefinition, ExtraParamDefinition } from '../../../types';

export const MART_FLOW_MUSIC_MODEL_ID = 'mart/flowmusic';

const FLOW_MUSIC_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'lyrics',
    label: '歌词',
    type: 'string',
    multiline: true,
    defaultValue: '',
    description: '可只填写歌词；也可与音乐描述一起使用',
  },
  {
    key: 'title',
    label: '歌曲标题',
    type: 'string',
    defaultValue: '',
  },
  {
    key: 'bpm',
    label: 'BPM',
    type: 'string',
    defaultValue: '',
    description: '节拍速度，例如 120',
  },
  {
    key: 'length',
    label: '时长',
    type: 'number',
    defaultValue: 60,
    min: 1,
    max: 240,
    step: 1,
    description: '单位：秒（1–240）',
  },
  {
    key: 'seed',
    label: '随机种子',
    type: 'string',
    defaultValue: '',
  },
];

export const audioModel: AudioModelDefinition = {
  id: MART_FLOW_MUSIC_MODEL_ID,
  providerModelIds: ['flowmusic'],
  mediaType: 'audio',
  displayName: 'Flow Music',
  providerId: 'mart',
  description: 'APIMart · Flow Music 音乐生成',
  eta: '90s',
  expectedDurationMs: 90000,
  defaultExtraParams: {
    lyrics: '',
    title: '',
    bpm: '',
    length: 60,
    seed: '',
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'audio',
    custom_provider_request_model: 'flowmusic',
  },
  extraParamsSchema: FLOW_MUSIC_PARAMS,
  resolveRequest: () => ({
    requestModel: MART_FLOW_MUSIC_MODEL_ID,
    modeLabel: 'Flow Music',
  }),
};
