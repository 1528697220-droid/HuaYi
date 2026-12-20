import type { GenerateImagePayload } from '../application/ports';
import i18n from '@/i18n';
import { resolveImageDisplayUrl } from '../application/imageData';
import { jikCatalog, jikImageRatios, jikSupportsGenerateAudio, jikVideoRatios, type JikModelId } from '../models/media/jik/spec';

export function jikRequestParameters(p: GenerateImagePayload) {
  const id = p.model.slice('jik/'.length);
  const spec = jikCatalog[id as JikModelId];
  if (!spec) throw new Error(`JIK: unknown model ${id}`);
  const images = p.referenceImages?.length ?? 0;
  const videos = p.referenceVideos?.length ?? 0;
  const audios = p.referenceAudios?.length ?? 0;
  if (spec.maxImages != null && images > spec.maxImages) throw new Error(`JIK ${id}: 参考图最多 ${spec.maxImages} 张`);
  if (!('minSeconds' in spec)) {
    if (!p.prompt?.trim()) throw new Error(i18n.t('node.imageEdit.promptRequired'));
    if (videos || audios) throw new Error(`JIK ${id}: 图片模型仅接受参考图`);
    const ratio = p.aspectRatio === 'auto' ? '1:1' : p.aspectRatio;
    if (!jikImageRatios(id).includes(ratio)) throw new Error(`JIK ${id}: unsupported aspect_ratio ${ratio}`);
    return { aspect_ratio: ratio, async: true };
  }
  const duration = Number(p.extraParams?.duration_seconds ?? p.extraParams?.duration ?? 5);
  if (id === 'magi-2-1080p') {
    if (!p.prompt?.trim()) throw new Error(i18n.t('node.imageEdit.promptRequired'));
    const mode = p.extraParams?.video_generation_mode;
    if (mode && mode !== 'text_to_video' && mode !== 'universal_reference') {
      throw new Error(i18n.t('ai.magiUnsupportedMode'));
    }
  }
  if (!Number.isInteger(duration) || duration < spec.minSeconds || duration > spec.maxSeconds) {
    throw new Error(`JIK ${id}: 时长须为 ${spec.minSeconds}–${spec.maxSeconds} 秒的整数`);
  }
  if (videos > spec.maxVideos || audios > spec.maxAudios || images + videos + audios > spec.maxTotal) {
    throw new Error(`JIK ${id}: 最多 ${spec.maxImages} 张图、${spec.maxVideos} 段视频、${spec.maxAudios} 段音频，合计最多 ${spec.maxTotal} 个素材`);
  }
  const audio = p.extraParams?.generate_audio;
  const audioOption = jikSupportsGenerateAudio(spec) && typeof audio === 'boolean' ? { generate_audio: audio } : {};
  if (p.extraParams?.video_generation_mode === 'first_last_frame') {
    if (!spec.firstLast || images < 1 || images > 2 || videos || audios) {
      throw new Error(`JIK ${id}: 首尾帧模式需要 1–2 张图片`);
    }
    return { duration, ...audioOption };
  }
  if (!jikVideoRatios.includes(p.aspectRatio)) throw new Error(`JIK ${id}: unsupported aspect_ratio ${p.aspectRatio}`);
  return { duration, aspect_ratio: p.aspectRatio, ...audioOption };
}

// A URL may be playable by JIK but inaccessible in the webview. Only reject known violations.
function mediaSeconds(source: string, type: 'video' | 'audio'): Promise<number | undefined> {
  if (typeof document === 'undefined') return Promise.resolve(undefined);
  return new Promise(resolve => {
    const media = document.createElement(type);
    const finish = () => {
      clearTimeout(timer);
      media.onloadedmetadata = media.onerror = null;
      resolve(Number.isFinite(media.duration) ? media.duration : undefined);
      media.removeAttribute('src');
      media.load();
    };
    const timer = setTimeout(finish, 3000);
    media.onloadedmetadata = media.onerror = finish;
    media.preload = 'metadata';
    media.src = resolveImageDisplayUrl(source);
  });
}

export async function prepareJikParameters(p: GenerateImagePayload, probe = mediaSeconds) {
  const params = jikRequestParameters(p);
  if (p.model !== 'jik/magi-2-1080p') return params;
  const [videos, audios] = await Promise.all([
    Promise.all((p.referenceVideos ?? []).map(url => probe(url, 'video'))),
    Promise.all((p.referenceAudios ?? []).map(url => probe(url, 'audio'))),
  ]);
  for (const [list, key] of [[videos, 'ai.magiShortVideo'], [audios, 'ai.magiShortAudio']] as const) {
    const index = list.findIndex(seconds => seconds != null && seconds < 2);
    if (index >= 0) throw new Error(i18n.t(key, { index: index + 1 }));
  }
  const limit = jikCatalog['magi-2-1080p'].maxSeconds;
  if (videos.reduce<number>((sum, seconds) => sum + (seconds ?? 0), 0) > limit + 1e-9) {
    throw new Error(i18n.t('ai.magiVideoTotal', { seconds: limit }));
  }
  return params;
}
