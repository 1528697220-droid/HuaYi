import type { GenerateImagePayload } from '../application/ports';
import { JIK_BASE_URL } from '../models/providers/jik';
import { prepareJikParameters } from './jikRequest';

function failureDetail(value: { error?: unknown; do_not_retry?: boolean }) {
  return `${value.do_not_retry ? '"do_not_retry":true ' : ''}${JSON.stringify(value.error ?? value)}`;
}

export async function generateJikMedia(
  payload: GenerateImagePayload,
  model: string,
  key: string,
  proxy: (endpoint: string) => string
): Promise<string> {
  const authorization = `Bearer ${key}`;
  const image = payload.extraParams?.custom_provider_media_type === 'image';
  const frameMode = !image && payload.extraParams?.video_generation_mode === 'first_last_frame';
  const body: Record<string, unknown> = { model, prompt: payload.prompt, ...await prepareJikParameters(payload) };
  for (const [field, sources] of [
    ['extra_images', payload.referenceImages],
    ['extra_videos', payload.referenceVideos],
    ['extra_audios', payload.referenceAudios],
  ] as const) {
    if (!sources?.length) continue;
    const urls: string[] = [];
    for (const source of sources) {
      if (source.startsWith('https://')) {
        urls.push(source);
        continue;
      }
      const media = await fetch(source);
      if (!media.ok) throw new Error(`JIK reference HTTP ${media.status}`);
      const blob = await media.blob();
      const uploaded = await fetch(proxy(`${JIK_BASE_URL}/upload`), {
        method: 'POST', headers: { Authorization: authorization, 'Content-Type': blob.type || 'application/octet-stream' },
        body: blob, signal: AbortSignal.timeout(120000),
      });
      if (!uploaded.ok) throw new Error(`JIK upload HTTP ${uploaded.status}: ${(await uploaded.text()).slice(0, 500)}`);
      const { url } = await uploaded.json();
      if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('JIK upload returned no HTTPS URL');
      urls.push(url);
    }
    if (image) body.image_url = urls;
    else if (frameMode) {
      body.first_frame_url = urls[0];
      if (urls[1]) body.last_frame_url = urls[1];
    } else body[field] = urls;
  }
  const base = `${JIK_BASE_URL}/${image ? 'images/generations' : 'videos'}`;
  const created = await fetch(proxy(base), {
    method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
  });
  if (!created.ok) {
    const detail = await created.text();
    const prefix = created.status >= 500 ? 'JIK submission unconfirmed:' : 'JIK';
    const blocked = /"do_not_retry"\s*:\s*true\b/.test(detail) ? '"do_not_retry":true ' : '';
    throw new Error(`${prefix} HTTP ${created.status}: ${blocked}${detail.slice(0, 500)}`);
  }
  const task = await created.json().catch(() => null);
  if (!task) throw new Error('JIK submission unconfirmed');
  if (task.status === 'failed' || task.error || task.do_not_retry) throw new Error(`JIK: ${failureDetail(task)}`);
  if (image && typeof task.data?.[0]?.url === 'string' && task.data[0].url.trim()) return task.data[0].url;
  const id = task.task_id || task.id;
  if (typeof id !== 'string' || !id) throw new Error('JIK returned no task ID');
  const endpoint = proxy(`${base}/${encodeURIComponent(id)}`);
  const deadline = Date.now() + 3600000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, image ? 5000 : 8000));
    const response = await fetch(endpoint, {
      headers: { Authorization: authorization }, signal: AbortSignal.timeout(30000),
    }).catch(() => null);
    if (!response) continue;
    const result = await response.json().catch(() => null);
    if (result?.do_not_retry === true || result?.error?.do_not_retry === true) throw new Error(`JIK ${id}: ${failureDetail(result)}`);
    if (response.status === 429 || response.status >= 500) continue;
    if (result?.status === 'failed') throw new Error(`JIK ${id}: ${failureDetail(result)}`);
    if (!response.ok || !result) throw new Error(`JIK ${id}: query unconfirmed (HTTP ${response.status})`);
    if (result.status === 'completed') {
      const url = image ? result.data?.[0]?.url : result.video_url;
      if (typeof url === 'string' && url) return url;
      throw new Error(`JIK ${id}: completed without result URL`);
    }
  }
  throw new Error(`JIK: task timeout (${id})`);
}
