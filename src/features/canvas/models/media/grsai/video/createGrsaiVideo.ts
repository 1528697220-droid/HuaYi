import type { VideoModelDefinition } from '../../../types';
import { createGrsaiVideoPricing, GRSAI_VIDEO_RATES_CNY_PER_SECOND } from '../grsaiPricing';
export function createGrsaiVideo(model: string, sizes: string[], min: number, max: number, maxImages: number, maxVideos: number, maxAudios: number, pointsPerSecond?: Record<string, number>): VideoModelDefinition {
  const options = (values: string[]) => values.map(value => ({ value, label: value }));
  const rates = GRSAI_VIDEO_RATES_CNY_PER_SECOND[model];
  return {
    id: `grsai/${model}`, providerModelIds: [model], displayName: model, providerId: 'grsai', mediaType: 'video', description: `Grsai · ${model}`, eta: '1–15 min', expectedDurationMs: 300000,
    pricing: rates ? createGrsaiVideoPricing(rates, pointsPerSecond) : undefined,
    defaultResolution: sizes[0], resolutions: options(sizes), defaultAspectRatio: '16:9',
    aspectRatios: options(model === 'minimax-h3' ? ['16:9', '9:16'] : ['16:9','9:16','21:9','4:3','1:1','3:4']),
    generationModes: [{value:'text_to_video',label:'文生视频'},{value:'first_last_frame',label:'首尾帧'},{value:'universal_reference',label:'多模态参考'}], defaultGenerationMode:'text_to_video',
    minDurationSeconds:min, maxDurationSeconds:max, defaultDurationSeconds:5, durationStepSeconds:1, inputLimits:{maxImages,maxVideos,maxAudios},
    defaultExtraParams:{ custom_provider_base_url:'https://grsaiapi.com', custom_provider_protocol:'grsai-generate', custom_provider_media_type:'video', custom_provider_request_model:model },
    resolveRequest:()=>({requestModel:`grsai/${model}`, modeLabel:'视频生成'}),
  };
}
