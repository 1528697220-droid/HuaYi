import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const storage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: storage });
globalThis.window = { localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout };
const vite = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = file => vite.ssrLoadModule('/src/features/canvas/models/' + file);
const context = version => ({ extraParams: { model_version: version } });
const values = options => options.map(option => option.value);
const versions = model => values(model.extraParamsSchema.find(d => d.key === 'model_version').options);
try {
  const { imageModel: image } = await load('media/dreamina/image/seedream5.ts');
  const { videoModel: video } = await load('media/dreamina/video/seedance2.ts');
  const registry = await load('registry.ts');
  assert.equal(image.defaultExtraParams.model_version, '5.0');
  assert.deepEqual(values(image.resolutions), ['2k', '4k']);
  assert.deepEqual(values(video.resolutions), ['720p']);
  assert.ok(versions(image).includes('5.0Pro'));
  assert.ok(versions(video).includes('seedance2.5'));
  for (const version of versions(image)) {
    const expected = version === '5.0Pro' ? ['1.5k', '2k', '4k']
      : ['3.0', '3.1'].includes(version) ? ['1k', '2k'] : ['2k', '4k'];
    assert.deepEqual(values(registry.resolveImageModelResolutions(image, context(version))), expected, version);
    for (const size of ['1k', '1.5k', '2k', '4k', 'unknown']) {
      assert.equal(registry.resolveImageModelResolution(image, size, context(version)).value,
        expected.includes(size) ? size : '2k', version);
    }
  }
  for (const version of versions(video)) {
    const extended = version === 'seedance2.5';
    const expected = extended ? ['480p', '720p', '1080p']
      : version === 'seedance2.0_vip' ? ['720p', '1080p', '4k'] : ['720p'];
    assert.deepEqual(values(registry.resolveVideoModelResolutions(video, context(version))), expected, version);
    assert.deepEqual(registry.resolveVideoModelDurationRange(video, context(version)),
      { minDurationSeconds: 4, maxDurationSeconds: extended ? 30 : 15 }, version);
  }
  for (const [model, legacy] of [[image, 'resolution_type'], [video, 'video_resolution']]) {
    assert.ok(!(legacy in model.defaultExtraParams));
    assert.ok(!model.extraParamsSchema.some(d => d.key === legacy));
  }
  console.log('即梦版本检查通过，图片 %d 个版本，视频 %d 个版本。', versions(image).length, versions(video).length);
} finally {
  await vite.close();
}
