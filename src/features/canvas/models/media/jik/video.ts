import type { VideoModelDefinition } from '../../types';
import { jikCatalog, jikFamilies, jikFamilyOptions, jikSupportsGenerateAudio, jikVideoRatios } from './spec';

const videoNames: Record<string, string> = {
  'magi-2': 'MAGI-2',
  'video-mini': 'Seedance 2.0 Mini',
  'video-fast': 'Seedance 2.0 Fast',
  'video-pro': 'Seedance 2.0 Pro',
  'video-flash-2.5': 'Seedance 2.5 Flash',
  'video-pro-2.5': 'Seedance 2.5 Pro',
};

export const videoModels: VideoModelDefinition[] = jikFamilies('video').flatMap(family => {
  const model = jikFamilyOptions(family);
  const spec = jikCatalog[model.providerModelIds[0]];
  if (!('minSeconds' in spec)) return [];
  const generationModes = [
    { value: 'text_to_video', label: '文生视频' },
    { value: 'universal_reference', label: '多模态参考' },
  ];
  if (spec.firstLast) generationModes.push({ value: 'first_last_frame', label: '首尾帧' });
  return [{
    ...model, displayName: videoNames[family] ?? model.displayName,
    mediaType: 'video', defaultAspectRatio: '16:9',
    aspectRatios: jikVideoRatios.map(value => ({ value, label: value })),
    generationModes, defaultGenerationMode: 'text_to_video',
    extraParamsSchema: jikSupportsGenerateAudio(spec) ? [
      { key: 'generate_audio', label: 'Audio', labelKey: 'ai.jikGenerateAudio', type: 'boolean', defaultValue: true },
    ] : [],
    minDurationSeconds: spec.minSeconds, maxDurationSeconds: spec.maxSeconds, defaultDurationSeconds: 5,
    durationStepSeconds: 1, inputLimits: { maxImages: spec.maxImages, maxVideos: spec.maxVideos, maxAudios: spec.maxAudios },
  }];
});
