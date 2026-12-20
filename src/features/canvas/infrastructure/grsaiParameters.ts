import type { GenerateImagePayload } from '../application/ports';

import { grsaiQualityParam, qualityValue } from '../models/imageQuality';

// Documented Flare/Sunburst pixel sizes, ordered 1K / 2K / 4K.
const sizes: Record<string, string[]> = {
  '1:1':['1024x1024','2048x2048','2880x2880'], '16:9':['1280x720','2048x1152','3840x2160'],
  '4:3':['1152x864','2304x1728','3264x2448'], '3:2':['1536x1024','2048x1360','3504x2336'],
  '5:4':['1120x896','2240x1792','3200x2560'], '21:9':['1456x624','2912x1248','3840x1648'],
};
export function grsaiParameters(p: GenerateImagePayload) {
  const model = p.model.replace(/^grsai\//, '');
  const ratio = p.aspectRatio || 'auto';
  // grsai-generate 协议下走这个分支的 Nano Banana：3 与 2.1，都支持 1K/2K/4K 的 imageSize
  if (model === 'nano-banana-3' || model === 'nano-banana-2.1') {
    const imageSize = p.size.toUpperCase();
    if (!['1K', '2K', '4K'].includes(imageSize)) {
      throw new Error(`Grsai ${model}: unsupported imageSize ${imageSize}`);
    }
    return { aspectRatio: ratio, imageSize };
  }
  if (model.startsWith('gpt-image-')) {
    let aspectRatio = ratio;
    if (ratio !== 'auto' && /-(flare|sunburst)$/.test(model)) {
      const swap = ratio.split(':').reverse().join(':');
      const resolution = (sizes[ratio] ?? sizes[swap])?.[({'1K':0,'2K':1,'4K':2} as Record<string,number>)[p.size.toUpperCase()] ?? 0];
      if (!resolution) throw new Error('Grsai: unsupported aspect ratio: ' + ratio);
      aspectRatio = sizes[ratio] ? resolution : resolution.split('x').reverse().join('x');
    }
    return { aspectRatio, quality: qualityValue(grsaiQualityParam(model), p.extraParams?.quality) ?? 'auto' };
  }
  const duration = Number(p.extraParams?.duration_seconds ?? p.extraParams?.duration ?? 5);
  const resolution = p.size.toLowerCase();
  if (model === 'minimax-h3' && resolution === '1080p' && duration > 10) throw new Error('MiniMax-H3: 1080p ≤ 10s');
  if (p.extraParams?.video_generation_mode === 'first_last_frame' && (p.referenceImages?.length !== 2 || p.referenceAudios?.length || p.referenceVideos?.length)) throw new Error('Grsai: first_last_frame requires exactly two images and no other media');
  return { aspectRatio: model === 'minimax-h3' ? (ratio === '9:16' ? 'portrait' : 'landscape') : ratio, resolution, duration };
}
export function grsaiDesktopExtras(p: GenerateImagePayload) {
  return p.extraParams?.custom_provider_protocol === 'grsai-generate'
    ? { ...p.extraParams, grsai_parameters: grsaiParameters(p) } : p.extraParams;
}
