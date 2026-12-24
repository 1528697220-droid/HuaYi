import i18n from '@/i18n';
import { API_BASE_URL } from '@/api/http';
import type { GenerationJobStatus } from '@/commands/ai';
import { blobToDataUrl, persistImageLocally } from '../application/imageData';
import type { GenerateImagePayload } from '../application/ports';

const endpoint = API_BASE_URL + '/v1/images/generations';
export const isHuayiImageJob = (id: unknown): id is string =>
  typeof id === 'string' && /^hyimg_[a-f0-9-]{36}$/.test(id);
export const isHuayiImage = (p: GenerateImagePayload) =>
  p.model.startsWith('custom-huayi/') && (p.extraParams?.custom_provider_media_type ?? 'image') === 'image';

type Entry = {
  started: number;
  next: number;
  failures: number;
  pending?: Promise<void>;
  result?: GenerationJobStatus;
  retryCache?: boolean;
};
const jobs = new Map<string, Entry>();
let supportedUntil = 0;
// Do not reuse a previous user's cached result after logout or a change of API key.
export function clearImageSession() {
  jobs.clear();
  supportedUntil = 0;
}
const createEntry = (): Entry => ({ started: Date.now(), next: Date.now(), failures: 0 });
function remember(id: string, entry: Entry) {
  jobs.set(id, entry);
  // Receipts belong to the project. Only keep short-lived polling state here.
  for (const [key, value] of jobs) {
    if (!value.pending && value.next < Date.now() - 180_000) jobs.delete(key);
  }
}
function finish(entry: Entry, result: GenerationJobStatus) {
  entry.result = result;
  entry.next = Date.now();
  setTimeout(() => {
    if (jobs.get(result.job_id) === entry) jobs.delete(result.job_id);
  }, 180_000);
}
function stop(entry: Entry, id: string, error: string, uncertain = true) {
  finish(entry, { job_id: id, status: 'failed', error, uncertain });
}
function retry(entry: Entry, id: string) {
  entry.failures++;
  if (entry.failures >= 10) return stop(entry, id, i18n.t('ai.imageCheckLater'));
  entry.next = Date.now() + Math.min(30000, 2000 * 2 ** (entry.failures - 1));
}
function request(key: string, query: string, timeout: number, submission?: { id: string; body: string }) {
  return fetch(endpoint + '?' + query, {
    method: submission ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
    credentials: 'omit', signal: AbortSignal.timeout(timeout),
    headers: {
      Authorization: 'Bearer ' + key,
      ...(submission ? { 'Content-Type': 'application/json', 'Idempotency-Key': submission.id } : {}),
    },
    body: submission?.body,
  });
}

async function send(entry: Entry, id: string, key: string, body: string) {
  try {
    const response = await request(key, 'async=1', 180000, { id, body });
    const data = await response.json().catch(() => null);
    if ([400, 401, 402, 403, 413, 415, 422, 429].includes(response.status) && data?.message) {
      return stop(entry, id, String(data.message), false);
    }
    if (response.ok && data?.request_id === id) {
      entry.next = Date.now() + 2500;
      return;
    }
  } catch { /* Lost acknowledgement: query the preallocated request id, never replay POST. */ }
  retry(entry, id);
}

export async function submitHuayiImage(payload: GenerateImagePayload, onReceipt?: (id: string) => void) {
  const extra = payload.extraParams;
  const key = String(extra?.custom_provider_api_key || '').trim();
  if (!key) throw new Error(i18n.t('settings.huayiKeyRequired'));
  // Old gateways would silently accept a synchronous billable POST. Check before sending.
  if (supportedUntil < Date.now()) {
    const response = await request(key, 'capabilities=1', 15000).catch(() => null);
    if (response?.status === 401) throw new Error(i18n.t('settings.huayiKeyRequired'));
    if (!response?.ok || (await response.json().catch(() => null))?.async_images !== 1) {
      throw new Error(i18n.t('ai.imageServiceUnavailable'));
    }
    supportedUntil = Date.now() + 300000;
  }
  const body = JSON.stringify({
    model: extra?.custom_provider_request_model || payload.model.slice('custom-huayi/'.length),
    prompt: payload.prompt, size: payload.aspectRatio, images: payload.referenceImages ?? [], n: 1,
    quality: extra?.quality || undefined, output_format: extra?.output_format || undefined,
  });
  const id = 'hyimg_' + crypto.randomUUID();
  onReceipt?.(id);
  const entry = createEntry();
  remember(id, entry);
  // Allow the node submission queue to persist its receipt before uploading the references.
  entry.pending = new Promise<void>(resolve => setTimeout(resolve, 0))
    .then(() => jobs.get(id) === entry ? send(entry, id, key, body) : undefined)
    .finally(() => { entry.pending = undefined; });
  return id;
}

async function query(entry: Entry, id: string, key: string) {
  const queryString = 'request_id=' + id;
  const response = await request(key, queryString + (entry.retryCache ? '&retry=1' : ''), 20000);
  entry.retryCache = false;
  if (response.status === 410) return stop(entry, id, i18n.t('ai.imageExpired'));
  if (response.status === 401 || response.status === 403) return stop(entry, id, i18n.t('ai.imageOriginalKey'));
  if (response.status === 404 && entry.failures >= 3) return stop(entry, id, i18n.t('ai.imageCheckLater'));
  if (!response.ok) return retry(entry, id);
  const data = await response.json();
  if (data?.request_id !== id) return retry(entry, id);
  if (data.status === 'failed') {
    const reason = typeof data.message === 'string' ? data.message.trim().slice(0, 120) : '';
    return stop(entry, id, [reason, i18n.t('ai.imageRejected')].filter(Boolean).join('。'), false);
  }
  if (['unknown', 'unavailable'].includes(data.status)) return stop(entry, id, i18n.t('ai.imageCheckLater'));
  if (['submitting', 'saving'].includes(data.status)) {
    entry.failures = 0;
    entry.next = Date.now() + (Date.now() - entry.started < 120000 ? 3500 : 10000);
    return;
  }
  if (data.status !== 'completed') return retry(entry, id);
  if (jobs.get(id) !== entry) return;
  const content = await request(key, queryString + '&content=1', 180000);
  if (content.status === 410) return stop(entry, id, i18n.t('ai.imageExpired'));
  if (!content.ok || !/^image\/(png|jpeg|gif|webp)\b/i.test(content.headers.get('content-type') ?? '')) {
    return retry(entry, id);
  }
  const blob = await content.blob();
  if (jobs.get(id) !== entry) return;
  if (!blob.size || blob.size > 64 * 1024 ** 2) return retry(entry, id);
  try {
    const result = await persistImageLocally(await blobToDataUrl(blob));
    finish(entry, { job_id: id, status: 'succeeded', result });
  } catch {
    stop(entry, id, i18n.t('dramaStudio.imageResult.save'));
  }
}

// All recovery paths, including manual retrieval, use authenticated GETs only.
export async function pollHuayiImage(id: string, key: string, resume = false): Promise<GenerationJobStatus> {
  if (!isHuayiImageJob(id)) throw new Error('Invalid image receipt');
  let entry = jobs.get(id);
  if (!entry || (resume && !entry.pending && entry.result?.uncertain)) {
    entry = { ...createEntry(), retryCache: resume };
    remember(id, entry);
  }
  if (!entry.pending && !entry.result) {
    if (!key && Date.now() - entry.started < 30000) return { job_id: id, status: 'running' };
    if (!key) stop(entry, id, i18n.t('ai.imageOriginalKey'));
    else if (Date.now() - entry.started > 50 * 60000) stop(entry, id, i18n.t('ai.imageCheckLater'));
    else if (Date.now() >= entry.next) {
      const current = entry;
      current.pending = query(current, id, key).catch(() => retry(current, id))
        .finally(() => { current.pending = undefined; });
    }
  }
  return entry.result ?? { job_id: id, status: 'running' };
}

export class ImageRejected extends Error {}
export async function waitForImage(id: string, poll: (id: string, resume: boolean) => Promise<GenerationJobStatus>,
  active: () => boolean = () => true, resume = false) {
  while (active()) {
    const status = await poll(id, resume);
    resume = false;
    if (status.status === 'succeeded' && status.result) return status.result;
    if (status.status === 'failed' && status.uncertain === false) throw new ImageRejected(status.error || i18n.t('ai.imageRejected'));
    if (status.status !== 'running' && status.status !== 'queued') throw new Error(status.error || i18n.t('ai.imageCheckLater'));
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
  throw new Error(i18n.t('dramaStudio.taskProjectClosed'));
}
