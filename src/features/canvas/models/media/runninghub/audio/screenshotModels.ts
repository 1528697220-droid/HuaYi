import type { AudioModelDefinition, ExtraParamDefinition } from '../../../types';

type RunningHubAudioModelType =
  | 'minimax-tts'
  | 'minimax-music'
  | 'minimax-music-instrumental'
  | 'suno-single'
  | 'suno-custom';

interface RunningHubAudioPreset {
  slug: string;
  displayName: string;
  requestModel: string;
  providerModelIds?: string[];
  description: string;
  eta?: string;
  expectedDurationMs?: number;
  modeLabel: string;
  modelType: RunningHubAudioModelType;
  extraParamsSchema?: ExtraParamDefinition[];
  defaultExtraParams?: Record<string, unknown>;
}

const MINIMAX_VOICE_OPTIONS = [
  { value: 'Wise_Woman', label: '智慧女声' },
  { value: 'Friendly_Person', label: '友好青年' },
  { value: 'Deep_Voice_Man', label: '深沉男声' },
  { value: 'Lovely_Girl', label: '可爱少女' },
  { value: 'Calm_Woman', label: '沉稳女声' },
  { value: 'Casual_Guy', label: '随性男声' },
  { value: 'Lively_Girl', label: '活泼少女' },
  { value: 'Patient_Man', label: '耐心男声' },
  { value: 'Young_Knight', label: '年轻骑士' },
  { value: 'Determined_Man', label: '坚定男声' },
  { value: 'Sweet_Girl_2', label: '甜美女声2' },
  { value: 'Decent_Boy', label: '正派少年' },
  { value: 'Imposing_Manner', label: '威严男声' },
  { value: 'Elegant_Man', label: '优雅男声' },
  { value: 'Abbess', label: '沉静女修士' },
  { value: 'Exuberant_Girl', label: '元气少女' },
  { value: 'Inspirational_girl', label: '鼓舞女声' },
];

const MINIMAX_SPEECH_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'voice_id',
    label: '音色',
    type: 'enum',
    defaultValue: 'Wise_Woman',
    options: MINIMAX_VOICE_OPTIONS,
    description: '选择用于文字转语音的声音音色',
  },
  {
    key: 'emotion',
    label: '情绪',
    type: 'enum',
    defaultValue: 'happy',
    options: [
      { value: 'happy', label: '开心' },
      { value: 'neutral', label: '平静' },
      { value: 'sad', label: '悲伤' },
      { value: 'angry', label: '愤怒' },
      { value: 'fearful', label: '害怕' },
      { value: 'disgusted', label: '厌恶' },
      { value: 'surprised', label: '惊讶' },
    ],
  },
  {
    key: 'speed',
    label: '语速',
    type: 'number',
    defaultValue: 1,
    min: 0.5,
    max: 2,
    step: 0.1,
  },
  {
    key: 'volume',
    label: '音量',
    type: 'number',
    defaultValue: 1,
    min: 0.1,
    max: 10,
    step: 0.1,
  },
  {
    key: 'pitch',
    label: '音调',
    type: 'number',
    defaultValue: 0,
    min: -12,
    max: 12,
    step: 1,
  },
];

const MINIMAX_MUSIC_OUTPUT_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'sampleRate',
    label: '采样率',
    type: 'string',
    defaultValue: '44100',
  },
  {
    key: 'bitrate',
    label: '码率',
    type: 'string',
    defaultValue: '256000',
  },
  {
    key: 'format',
    label: '格式',
    type: 'string',
    defaultValue: 'mp3',
  },
];

const MINIMAX_MUSIC_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'prompt',
    label: '歌词/描述',
    type: 'string',
    defaultValue: '-',
    description: '可填歌词，也可填写歌曲风格与主题描述',
  },
  {
    key: 'lyricsOptimizer',
    label: '歌词优化',
    type: 'boolean',
    defaultValue: false,
  },
  ...MINIMAX_MUSIC_OUTPUT_PARAMS,
];

const SUNO_SINGLE_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'make_instrumental',
    label: '纯音乐',
    type: 'boolean',
    defaultValue: false,
    description: '开启后生成不带人声的音乐',
  },
  {
    key: 'title',
    label: '标题',
    type: 'string',
    defaultValue: '-',
    description: '歌曲标题，可留空或使用默认值',
  },
];

const SUNO_CUSTOM_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'title',
    label: '标题',
    type: 'string',
    defaultValue: 'Untitled',
  },
  {
    key: 'tags',
    label: '风格标签',
    type: 'string',
    defaultValue: 'pop',
    description: '填写音乐风格标签，例如 pop、cinematic、female vocal',
  },
];

function defaultsFromSchema(schema: ExtraParamDefinition[] | undefined): Record<string, unknown> {
  return Object.fromEntries(
    (schema ?? [])
      .filter((definition) => definition.defaultValue !== undefined)
      .map((definition) => [definition.key, definition.defaultValue])
  );
}

const PRESETS: RunningHubAudioPreset[] = [
  {
    slug: 'minimax-speech-2-8-turbo',
    displayName: 'MiniMax Speech 2.8 Turbo',
    requestModel: 'rhart-audio/text-to-audio/speech-2.8-turbo',
    providerModelIds: ['minimax/speech-2.8-turbo'],
    modelType: 'minimax-tts',
    description: '快速文字转语音，适合对白、旁白和短音频',
    eta: '30s',
    expectedDurationMs: 30000,
    modeLabel: 'AI 配音',
    extraParamsSchema: MINIMAX_SPEECH_PARAMS,
  },
  {
    slug: 'minimax-speech-2-8-hd',
    displayName: 'MiniMax Speech 2.8 HD',
    requestModel: 'rhart-audio/text-to-audio/speech-2.8-hd',
    providerModelIds: ['minimax/speech-2.8-hd'],
    modelType: 'minimax-tts',
    description: '高清文字转语音，音质更细腻，适合正式配音',
    eta: '45s',
    expectedDurationMs: 45000,
    modeLabel: 'AI 配音',
    extraParamsSchema: MINIMAX_SPEECH_PARAMS,
  },
  {
    slug: 'minimax-music-2-6-instrumental',
    displayName: 'MiniMax Music 2.6 纯音乐',
    requestModel: 'minimax/music-2.6',
    providerModelIds: ['runninghub/minimax/music-2.6-instrumental'],
    modelType: 'minimax-music-instrumental',
    description: '根据提示词生成无歌词 BGM 或背景音乐',
    eta: '90s',
    expectedDurationMs: 90000,
    modeLabel: 'AI 纯音乐',
    extraParamsSchema: MINIMAX_MUSIC_OUTPUT_PARAMS,
  },
  {
    slug: 'minimax-music-2-6',
    displayName: 'MiniMax Music 2.6 歌曲',
    requestModel: 'minimax/music-2.6',
    providerModelIds: ['runninghub/minimax/music-2.6'],
    modelType: 'minimax-music',
    description: '根据歌词或描述生成完整歌曲，支持人声与伴奏',
    eta: '120s',
    expectedDurationMs: 120000,
    modeLabel: 'AI 歌曲',
    extraParamsSchema: MINIMAX_MUSIC_PARAMS,
  },
  {
    slug: 'suno-single-v5-5',
    displayName: 'Suno Single V5.5',
    requestModel: 'rhart-audio/suno-v5.5/single',
    providerModelIds: ['suno-single-v5.5', 'runninghub/suno-single-v5.5'],
    modelType: 'suno-single',
    description: 'Suno 单提示词生成歌曲，适合快速出歌',
    eta: '120s',
    expectedDurationMs: 120000,
    modeLabel: 'AI 歌曲',
    extraParamsSchema: SUNO_SINGLE_PARAMS,
  },
  {
    slug: 'suno-custom-v5-5',
    displayName: 'Suno Custom V5.5',
    requestModel: 'rhart-audio/suno-v5.5/custom',
    providerModelIds: ['suno-custom-v5.5', 'runninghub/suno-custom-v5.5'],
    modelType: 'suno-custom',
    description: 'Suno 自定义歌曲，可填写标题、歌词和风格标签',
    eta: '120s',
    expectedDurationMs: 120000,
    modeLabel: 'AI 歌曲',
    extraParamsSchema: SUNO_CUSTOM_PARAMS,
  },
];

function createAudioModel(preset: RunningHubAudioPreset): AudioModelDefinition {
  return {
    id: `runninghub-model/${preset.slug}`,
    providerModelIds: [preset.requestModel, preset.slug, ...(preset.providerModelIds ?? [])],
    mediaType: 'audio',
    displayName: preset.displayName,
    providerId: 'runninghub',
    description: preset.description,
    eta: preset.eta ?? '约 90s',
    expectedDurationMs: preset.expectedDurationMs ?? 90000,
    defaultExtraParams: {
      ...defaultsFromSchema(preset.extraParamsSchema),
      ...(preset.defaultExtraParams ?? {}),
      runninghub_model_api: true,
      runninghub_media_type: 'audio',
      runninghub_request_model: preset.requestModel,
      runninghub_audio_model_type: preset.modelType,
    },
    extraParamsSchema: preset.extraParamsSchema,
    resolveRequest: () => ({
      requestModel: `runninghub-model/${preset.requestModel}`,
      modeLabel: preset.modeLabel,
    }),
  };
}

export const audioModels: AudioModelDefinition[] = PRESETS.map(createAudioModel);
