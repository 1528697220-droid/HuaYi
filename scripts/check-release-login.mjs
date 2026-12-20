import assert from 'node:assert/strict';
import { build, loadEnv } from 'vite';

const origin = 'https://huayi-canvas.top';
const configuredBase = loadEnv('production', process.cwd()).VITE_API_BASE_URL;
if (configuredBase?.trim()) {
  assert.equal(configuredBase.trim().replace(/\/+$/u, ''), origin, 'Unexpected production API origin');
}

// Reproduce a clean checkout without a developer's .env.production file.
delete process.env.VITE_API_BASE_URL;
const result = await build({
  configFile: false,
  envDir: false,
  mode: 'production',
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: 'src/api/authApi.ts', formats: ['es'] },
  },
});
const { code } = [result].flat()[0].output.find(chunk => chunk.isEntry);
const api = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const urls = [];
globalThis.fetch = async url => {
  urls.push(String(url));
  return Response.json({});
};
await api.loginApi({ username: '', password: '' });
await api.registerApi({ username: '', password: '', email: '', code: '' });
await api.getMeApi('test-session');
assert.deepEqual(urls, [
  origin + '/api/auth/login',
  origin + '/api/auth/register',
  origin + '/api/auth/me',
]);
console.log('Production API configuration and fallback login, registration and session URLs verified.');
