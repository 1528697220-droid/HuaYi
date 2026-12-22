import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const data = new Map();
const storage = { getItem: key => data.get(key) ?? null, setItem: (key, val) => data.set(key, val), removeItem: key => data.delete(key) };
Object.defineProperty(globalThis, 'localStorage', { value: storage });
globalThis.window = { localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout };
globalThis.FileReader = class {
  async readAsDataURL(blob) {
    this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
    this.onload();
  }
};
const vite = await createServer({ configFile: false, envFile: false,
  resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
  esbuild: { jsx: 'automatic' }, define: { 'import.meta.env.VITE_API_BASE_URL': '"https://example.test"' } });
const load = file => vite.ssrLoadModule('/src/' + file);
const gateway = 'features/canvas/infrastructure/browserAiGateway.ts';
const base = 'https://example.test/v1';
const payload = { model: 'custom-huayi/seedance-2.5-720p', prompt: 'mock', size: '720p', aspectRatio: '16:9',
  extraParams: { custom_provider_base_url: base, custom_provider_api_key: 'fake', custom_provider_media_type: 'video',
    custom_provider_interface_template: 'openai-video-videos', duration_seconds: 5 } };
const id = 'vid_test';
const status = state => Response.json({id, status: state});
const completed = () => Response.json({id, status: 'completed', url: '/v1/videos/vid_test/content'});
const media = () => new Response('video', {headers: {'Content-Type':'video/mp4'}});
const failure = code => new Response('', {status: code});
const calls = [];
const delays = [];
async function waitFor(read) {
  for (let i = 0; i < 100; i++) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw Error('Timed out. Calls: ' + calls.map(item => item.method + ' ' + item.url).slice(0, 12).join(', '));
}
const finished = (api, local) => waitFor(async () => {
  const value = await api.getGenerateImageJob(local);
  return value.status !== 'running' ? value : null;
});
let replies = [];
globalThis.fetch = async (target, init) => {
  const url = new URL(target, base).searchParams.get('url');
  calls.push({method: init.method, url, headers: init.headers});
  const next = replies.shift();
  return next ? next() : failure(400);
};
try {
  const {useSettingsStore: store} = await load('stores/settingsStore.ts');
  const {isUncertainJob} = await load('features/canvas/application/generationOutcome.ts');
  const {browserAiGateway: api} = await load(gateway);
  const storeKey = key => store.setState({customApiProviders: [{ id:'custom-huayi', apiKey:key, baseUrl:base }]});
  storeKey('');
  window.setTimeout = (callback, ms) => { delays.push(ms); return setTimeout(callback, 0); };
  replies = [() => status('queued'), () => failure(502), () => failure(503), () => failure(504),
    () => { throw new Error('offline'); }, () => new Response('{'), () => status('in_progress'),
    () => failure(429), completed, () => failure(502), completed, media];
  const local = await api.submitGenerateImageJob(payload);
  const result = await finished(api, local);
  assert.equal(result.result, 'data:video/mp4;base64,dmlkZW8=');
  assert.equal(calls[0].headers['Idempotency-Key'], local);
  assert.equal(calls[0].url, base + '/videos');
  assert.equal(calls[0].method, 'POST');
  assert.equal(replies.length, 0);
  assert.deepEqual(delays, [3000,6000,12000,24000,30000,3000,3000,6000]);
  assert.ok(calls.slice(1).every(call => call.method === 'GET' &&
    [base+'/videos/'+id, base+'/videos/'+id+'/content'].includes(call.url)));
  console.log('PASS one submit, transient errors, backoff reset and authenticated download recovery');

  calls.length = 0;
  replies = [() => status('queued'), () => new Promise(() => {})];
  const pending = await api.submitGenerateImageJob(payload);
  await waitFor(() => calls.length === 2);
  assert.equal(data.get('huayi:video:' + pending), id);
  const {browserAiGateway: reopened} = await load(gateway + '?reopened');
  assert.equal((await reopened.getGenerateImageJob(pending)).status,'running');
  assert.equal(calls.length, 2);
  storeKey('restored');
  replies = [() => failure(502), completed, media];
  await Promise.all(Array.from({length: 8}, () => reopened.getGenerateImageJob(pending)));
  assert.equal((await finished(reopened, pending)).status, 'succeeded');
  assert.deepEqual(calls.map(c => c.method), ['POST','GET','GET','GET','GET']);
  assert.ok(calls.slice(2).every(c => c.headers.Authorization === 'Bearer restored'));
  assert.deepEqual(calls.slice(2).map(c => c.url), [base+'/videos/'+id,base+'/videos/'+id,base+'/videos/'+id+'/content']);
  console.log('PASS persisted receipt, restart, delayed login and concurrent watchers');

  calls.length = 0;
  replies = [() => status('queued'), () => failure(401), completed, media];
  const paused = await api.submitGenerateImageJob(payload);
  assert.ok(isUncertainJob(await finished(api, paused)));
  await api.getGenerateImageJob(paused, true);
  assert.equal((await finished(api, paused)).status, 'succeeded');
  assert.deepEqual(calls.map(c => c.method), ['POST','GET','GET','GET']);
  calls.length = 0;
  replies = [() => status('queued'), () => status('failed')];
  const failed = await api.submitGenerateImageJob(payload);
  assert.equal((await finished(api, failed)).status, 'failed');
  assert.equal((await api.getGenerateImageJob(failed, true)).status, 'failed');
  assert.equal(calls.length, 2);
  calls.length = 0;
  replies = [() => failure(502)];
  const unknown = await api.submitGenerateImageJob(payload);
  assert.ok(isUncertainJob(await finished(api, unknown)));
  assert.equal(calls.length, 1);
  data.set('huayi:video:invalid', 'vid_../other');
  assert.equal((await reopened.getGenerateImageJob('invalid')).status,'not_found');
  assert.equal(calls.length, 1);
  console.log('PASS manual resume, terminal failure, no receipt and invalid task id');
} finally { await vite.close(); }
