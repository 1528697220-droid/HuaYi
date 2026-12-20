import type { GenerateImagePayload } from '../application/ports';
import { grsaiParameters } from './grsaiParameters';

export async function generateGrsaiMedia(p: GenerateImagePayload, model: string, base: string, key: string, proxy: (url:string)=>string) {
  const fields = grsaiParameters(p);
  const isVideo = p.extraParams?.custom_provider_media_type === 'video';
  const frames = isVideo && p.extraParams?.video_generation_mode === 'first_last_frame';
  const media = !isVideo ? { images: p.referenceImages ?? [] }
    : frames ? { firstFrame:p.referenceImages?.[0], lastFrame:p.referenceImages?.[1] } : {
    images:p.referenceImages, audios:p.referenceAudios?.length ? p.referenceAudios : undefined,
    videos:p.referenceVideos?.length ? p.referenceVideos.map(url=>model === 'agnes-video-2.5' ? {url,requireAudio:false} : {url}) : undefined };
  const body = { model, prompt:p.prompt, ...fields, replyType:'async', ...media };
  const headers = {Authorization:`Bearer ${key}`, 'Content-Type':'application/json'};
  let id = '';
  for (let i=0;i<1441;i++) {
    const response = await fetch(proxy(`${base}/v1/api/${id ? 'result?id='+encodeURIComponent(id) : 'generate'}`), id ? {headers} : {method:'POST', headers, body:JSON.stringify(body)});
    if (!response.ok) throw new Error(`Grsai HTTP ${response.status}: ${(await response.text()).slice(0,500)}`);
    const result = await response.json();
    if (result.error || ['failed','violation','cancelled','canceled','error'].includes(result.status)) throw new Error(`Grsai: ${JSON.stringify(result.error || result.failure_reason || result.status)}`);
    if (model === 'nano-banana-3' && Array.isArray(result.results)) {
      const urls = result.results.map((item: { url?: string } | null) => item?.url)
        .filter((url: unknown) => typeof url === 'string' && url.length > 0);
      if (urls.length > 1) return JSON.stringify(urls);
    }
    const url = result.results?.[0]?.url;
    if (typeof url === 'string' && url) return url;
    id ||= result.id;
    if (!id || result.status === 'succeeded') throw new Error('Grsai: missing task ID or result URL');
    await new Promise(resolve=>setTimeout(resolve,5000));
  }
  throw new Error(`Grsai: task timeout (${id})`);
}
