// Offline registration, duration and desktop access checks. No calls leave this process.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const memory = new Map();
const storage = {
  getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value),
  removeItem: key => memory.delete(key),
};
Object.defineProperty(globalThis, 'localStorage', { value: storage });
globalThis.isTauri = true;
globalThis.fetch = () => { throw Error('Unexpected network request'); };
const now = Date.parse('2026-01-01T00:00:00Z');
const after = seconds => new Date(now + seconds * 1000).toISOString();
const profile = (id, expires = after(3600)) => ({ user_id: id, username: id, vip_expire_at: expires });
const response = (data, code = 0, message = 'ok') => ({
  status: 200, serverTime: new Date(now).toUTCString(), body: { code, data, message },
});
const calls = [];
let backend;
globalThis.window = {
  localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout,
  __TAURI_INTERNALS__: { async invoke(cmd, args) {
    if (cmd === 'get_machine_code') return 'test-machine';
    assert.equal(cmd, 'xxauth_proxy_request');
    const req = args.request;
    assert.equal(req.appId, 'offline');
    calls.push(req);
    return backend(req);
  } },
};
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  define: {
    'import.meta.env.VITE_AUTH_PROVIDER': '"xxauth"', 'import.meta.env.VITE_XXAUTH_APP_ID': '"offline"',
    'import.meta.env.VITE_DEV_SKIP_LOGIN': '"0"',
  },
  plugins: [{
    name: 'usage-screen-fixtures', enforce: 'pre',
    load(id) {
      // Keep the real App, login form and stores. The editor and unrelated panels are placeholders.
      for (const name of ['ProjectManager','DramaProjectRoute','UpdateAvailableDialog','SettingsDialog','GlobalErrorDialog']) {
        if (id.endsWith('/' + name + '.tsx')) return 'export const ' + name + '=()=>"' + name + '";';
      }
    },
  }],
});
const load = file => server.ssrLoadModule('/src/' + file);
try {
  const i18n = (await load('i18n/index.ts')).default;
  const { useAuthStore: auth } = await load('stores/authStore.ts');
  const { useUsageStore: usage } = await load('stores/usageStore.ts');
  const { redeemForLogin } = await load('features/auth/redeemForLogin.ts');
  const { secondsUntil } = await load('api/authApi.ts');
  const { USAGE_TIME_LIMIT_ENABLED } = await load('features/usage/featureFlags.ts');
  const { heartbeatSeconds, scheduleHeartbeat } = await load('features/usage/heartbeatSchedule.ts');
  assert.equal(heartbeatSeconds(undefined), 30);
  assert.equal(heartbeatSeconds({heartbeat_interval:30, heartbeat_timeout:90}), 60);
  assert.equal(heartbeatSeconds({heartbeat_interval:3600, heartbeat_timeout:90}), 60);
  assert.equal(heartbeatSeconds({heartbeat_interval:'3600', heartbeat_timeout:'10800'}), 3600);
  let scheduled, repeat, beats = 0;
  const flush = () => new Promise(resolve => setImmediate(resolve));
  Object.assign(window, {
    setTimeout(fn, delay) { scheduled = {fn, delay}; return 1; },
    setInterval(fn, delay) { repeat = {fn, delay}; return 2; },
    clearInterval(id) { if (id === 1) scheduled = undefined; if (id === 2) repeat = undefined; },
  });
  backend = () => response({security:{heartbeat_interval:3600, heartbeat_timeout:10800}});
  const stop = scheduleHeartbeat(async () => { beats++; });
  await flush();
  assert.equal(calls.at(-1).path, '/open/v1/init');
  assert.ok(scheduled.delay > 3599000 && scheduled.delay <= 3600000);
  assert.equal(beats, 0);
  scheduled.fn();
  assert.equal(repeat.delay, 3600000);
  assert.equal(beats, 1);
  stop();
  assert.equal(repeat, undefined);
  scheduled = undefined;
  scheduleHeartbeat(async () => { beats++; })();
  await flush();
  assert.equal(scheduled, undefined);
  console.log('PASS server heartbeat timing, timeout margin and cancellation');
  const u = usage.getState, a = auth.getState;
  assert.equal(USAGE_TIME_LIMIT_ENABLED, true);
  a().loginAsDevUser();
  assert.equal(a().token, null);
  const restore = auth.persist.getOptions().merge;
  assert.equal(restore({ token: 'dev-local-token', user: {id:0} }, a()).token, null);
  assert.equal(restore({ token: 'xxauth:Other', user: {id:'TestA'} }, a()).token, null);
  assert.equal(secondsUntil('2026-01-01 09:00:00', now), 3600);
  assert.equal(secondsUntil(after(-1), now), 0);
  assert.equal(secondsUntil(null, now), 0);
  const { default: App } = await load('App.tsx');
  const { useProjectStore: projects } = await load('stores/projectStore.ts');
  function render(editor = false) {
    // React server rendering uses the initial snapshots.
    Object.assign(auth.getInitialState(), a());
    Object.assign(usage.getInitialState(), u());
    Object.assign(projects.getInitialState(), { isHydrated: true, currentProjectId: editor ? 'test' : null });
    const log = console.error;
    try {
      console.error = (...args) => {
        if (!String(args[0]).startsWith('Warning: useLayoutEffect does nothing on the server')) log(...args);
      };
      return renderToStaticMarkup(createElement(App));
    } finally { console.error = log; }
  }
  const form = render();
  const { DurationCodeDialog } = await load('features/usage/DurationCodeDialog.tsx');
  const dialog = renderToStaticMarkup(createElement(DurationCodeDialog, { isOpen: true, onClose() {} }));
  assert.ok(dialog.includes('href="https://ttfaka.com/s/shop-8b41d4981afbd0af"'));
  assert.ok(dialog.includes(i18n.t('usage.buy')));
  console.log('PASS duration card purchase link');
  assert.match(form, />注册</);
  assert.match(form, />兑换</);
  backend = () => response(null, 400, 'Duplicate user');
  await assert.rejects(a().register('TestA', 'Test123', ''), /Duplicate/);
  assert.equal(a().token, null);
  backend = () => response(profile('TestA'));
  await a().register('TestA', 'Test123', '', 'Offline');
  assert.equal(calls.at(-1).path, '/open/v1/user/register');
  assert.deepEqual(calls.at(-1).body, {username: 'TestA', password: 'Test123', nickname: 'Offline'});
  assert.equal(a().user.remaining_seconds, 3600);
  assert.equal(u().hasLoadedUsage, false);
  assert.doesNotMatch(render(true), /DramaProjectRoute/);
  backend = () => { throw Error('offline'); };
  await assert.rejects(u().refreshUsage());
  assert.match(render(), /重新验证/);
  assert.doesNotMatch(render(), /ProjectManager|软件使用时长已用完/);
  backend = () => response(profile('TestA'));
  await u().refreshUsage();
  assert.equal(u().remainingSeconds, 3600);
  assert.match(render(), /ProjectManager/);
  assert.match(render(true), /DramaProjectRoute/);
  console.log('PASS registration, server time, first verification, offline startup and editor gate');
  await u().startSession();
  backend = req => req.path.endsWith('/heartbeat') ? response({ valid:true }) : response(profile('TestA', after(60)));
  const beforePing = calls.length;
  await u().heartbeat();
  assert.equal(calls.length, beforePing + 1);
  assert.equal(calls.at(-1).body.machine_code, 'test-machine');
  assert.equal(u().remainingSeconds, 3600);
  await u().refreshUsage();
  assert.equal(u().remainingSeconds, 60);
  usage.setState({ lastWallTimeMs: Date.now() - 61000 });
  u().tick();
  assert.equal(u().remainingSeconds, 0);
  for (const lang of ['zh','en']) {
    await i18n.changeLanguage(lang);
    const locked = render(true);
    assert.ok(locked.includes(i18n.t('usage.expired')));
    assert.doesNotMatch(locked, /DramaProjectRoute|ProjectManager|usage\.expired/);
  }
  await i18n.changeLanguage('zh');
  await u().endSession();
  backend = () => response(null, 401, '用户授权已过期');
  await u().refreshUsage();
  assert.equal(u().remainingSeconds, 0);
  backend = req => req.path.endsWith('/recharge') ? response(null, 400, 'Invalid card') : response(profile('TestA', null));
  await assert.rejects(u().redeemCode('bad'), /Invalid card/);
  assert.equal(u().remainingSeconds, 0);
  backend = req => req.path.endsWith('/recharge') ? response({ new_vip_expire_at: after(86400) }) : response(profile('TestA', null));
  const first = u().redeemCode(' CODE ');
  await assert.rejects(u().redeemCode('CODE'));
  await first;
  assert.equal(calls.filter(r => r.body?.card_no === 'CODE').length, 1);
  assert.deepEqual(calls.at(-1).body, {user_id:'TestA', card_no:'CODE'});
  assert.equal(u().remainingSeconds, 86400);
  assert.match(render(true), /DramaProjectRoute/);
  console.log('PASS heartbeat, sleep, expiry, rejected card, duplicate clicks and restored access');
  let finish;
  backend = () => new Promise(resolve => { finish = resolve; });
  const old = u().refreshUsage();
  a().logout();
  assert.equal(u().remainingSeconds, null);
  backend = () => response(profile('TestB', null));
  await a().login('TestB','Test123');
  await u().refreshUsage();
  finish(response(profile('TestA',after(86400))));
  await old;
  assert.equal(u().remainingSeconds, 0);
  assert.equal(a().user.id, 'TestB');
  backend = req => req.path.endsWith('/recharge') ? response({vip_expire_at: after(7200)}) : response(profile('TestB', null));
  await u().redeemCode('another');
  assert.equal(u().remainingSeconds, 7200);
  backend = () => { throw Error('offline'); };
  for (let i = 0; i < 3; i++) await assert.rejects(u().refreshUsage());
  assert.equal(u().hasLoadedUsage, true);
  assert.match(render(true), /DramaProjectRoute/);
  const advance = seconds => {
    usage.setState({ lastWallTimeMs: Date.now() - seconds * 1000 });
    u().tick();
  };
  advance(7200);
  await assert.rejects(u().refreshUsage());
  assert.equal(u().remainingSeconds, 0);
  assert.match(render(true), /兑换卡密/);
  backend = () => response(profile('TestB', after(172800)));
  await u().refreshUsage();
  await u().startSession();
  const beforeCheck = calls.length;
  for (let i = 0; i < 20; i++) u().onReconnect();
  advance(23 * 3600 - 1);
  await flush();
  assert.equal(calls.length, beforeCheck);
  backend = () => { throw Error('offline'); };
  advance(1);
  assert.equal(calls.length, beforeCheck + 1);
  assert.ok(calls.at(-1).path.includes('/user/info'));
  await assert.rejects(u().refreshUsage());
  assert.equal(calls.length, beforeCheck + 1);
  for (let i = 0; i < 20; i++) {
    u().onReconnect();
    await flush();
  }
  assert.equal(calls.length, beforeCheck + 2);
  for (let i = 0; i < 5; i++) await assert.rejects(u().heartbeat());
  for (let retry = 0; retry < 11; retry++) {
    const beforeRetry = calls.length;
    advance(299);
    assert.equal(calls.length, beforeRetry);
    advance(1);
    await flush();
    assert.equal(calls.length, beforeRetry + 1);
    assert.ok(calls.at(-1).path.includes('/user/info'));
    assert.equal(u().hasLoadedUsage, true);
  }
  backend = req => req.path.endsWith('/heartbeat') ? response({ valid:true }) : response(profile('TestB', 'invalid'));
  advance(299);
  await assert.rejects(u().refreshUsage());
  await u().heartbeat();
  assert.equal(u().verifiedAgeSeconds, 86399);
  backend = () => ({ status: 502, body: '<html>gateway expired</html>' });
  await assert.rejects(u().heartbeat());
  await assert.rejects(u().refreshUsage());
  backend = () => response(null);
  await assert.rejects(u().heartbeat());
  assert.equal(u().verifiedAgeSeconds, 86399);
  assert.equal(a().user.id, 'TestB');
  assert.equal(u().remainingSeconds, 86401);
  assert.match(render(true), /DramaProjectRoute/);
  advance(1);
  await assert.rejects(u().refreshUsage());
  assert.equal(u().hasLoadedUsage, false);
  assert.match(render(true), /24 小时/);
  assert.doesNotMatch(render(true),/DramaProjectRoute/);
  backend = () => response(profile('TestB', after(480)));
  const beforeRetry = calls.length;
  advance(300);
  assert.equal(calls.length, beforeRetry + 1);
  await u().refreshUsage();
  assert.equal(u().verifiedAgeSeconds, 0);
  assert.equal(u().remainingSeconds, 480);
  assert.match(render(true), /DramaProjectRoute/);
  console.log('PASS 23h checks, VPN reconnects, 24h grace, real expiry first, 5min retries, sleep and automatic recovery');
  await u().startSession();
  backend = req => req.path.endsWith('/heartbeat') ? response({valid:false}) : new Promise(resolve => { finish = resolve; });
  const late = u().refreshUsage();
  await assert.rejects(u().heartbeat());
  finish(response(profile('TestB')));
  await late;
  assert.equal(u().requiresLogin, true);
  await u().refreshUsage();
  assert.doesNotMatch(render(true), /DramaProjectRoute/);
  console.log('PASS account switch, delayed replies, alternate expiry field, offline lock and recovery');
  a().logout();
  const countCards = () => calls.filter(req => req.path.endsWith('/recharge')).length;
  const count = countCards();
  backend = () => response(null, 403, 'wrong password');
  await assert.rejects(redeemForLogin('TestB','badpass','CODE'), /wrong password/);
  assert.equal(countCards(), count);
  backend = req => req.path.endsWith('/recharge') ? response({new_vip_expire_at:after(7200)})
    : response(profile('TestB', null), 401, '用户授权已过期');
  const account = await redeemForLogin('TestB','Test123','NEW');
  assert.equal(account.user.remaining_seconds,7200);
  assert.equal(countCards(), count + 1);
  assert.equal(calls.at(-1).body.user_id, 'TestB');
  let renewed = false;
  backend = req => {
    if (req.path.endsWith('/recharge')) {
      renewed = true;
      assert.equal(req.body.username,'TestC');
      return response({new_vip_expire_at:after(3600)});
    }
    return renewed ? response(profile('TestC')) : response(null,401,'用户授权已过期');
  };
  assert.equal((await redeemForLogin('TestC','Test123','NEW2')).user.id,'TestC');
  assert.equal(countCards(), count + 2);
  console.log('PASS login redemption with and without ID, wrong password, no duplicate submissions');

  backend = () => response({user_id:'NoTrial',username:'NoTrial'});
  await a().register('NoTrial','Test123','');
  await u().refreshUsage();
  assert.equal(u().remainingSeconds, 0);
  assert.doesNotMatch(render(), /ProjectManager/);
  backend = () => response(profile('Other'));
  await assert.rejects(u().refreshUsage());
  assert.equal(u().remainingSeconds, 0);
  backend = () => response(profile('NoTrial', 'invalid'));
  await assert.rejects(u().refreshUsage());
  assert.equal(u().remainingSeconds, 0);
  const before = countCards();
  let activated = false;
  backend = req => {
    if (req.path.endsWith('/recharge')) { activated = true; return response({added_hours: 2}); }
    return response(profile('NoTrial', activated ? after(7200) : null));
  };
  await u().redeemCode('renew');
  assert.equal(countCards(), before + 1);
  assert.equal(u().remainingSeconds, 7200);
  let finishInfo;
  backend = () => new Promise(resolve => { finishInfo = resolve; });
  const stale = u().refreshUsage();
  backend = req => req.path.endsWith('/recharge') ? response({new_vip_expire_at: after(10800)})
    : response(profile('NoTrial', after(7200)));
  await u().redeemCode('extend');
  finishInfo(response(profile('NoTrial', after(7200))));
  await stale;
  assert.equal(u().remainingSeconds, 10800);
  await u().startSession();
  backend = () => response(null, 401, '用户授权已过期');
  await u().heartbeat();
  assert.equal(u().remainingSeconds, 0);
  assert.equal(u().requiresLogin, false);
  assert.match(render(true), /兑换卡密/);
  backend = () => response(profile('NoTrial', after(7200)));
  await u().refreshUsage();
  backend = () => response(null, 403, '账号已被封禁');
  await assert.rejects(u().refreshUsage());
  assert.equal(u().requiresLogin, true);
  assert.doesNotMatch(render(true), /DramaProjectRoute/);
  a().logout();
  console.log('PASS zero free time, account mismatch, invalid date, confirmation after redemption, late balance and remote expiry');
} finally {
  await server.close();
}
