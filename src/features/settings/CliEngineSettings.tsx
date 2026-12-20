import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  LogIn,
  Play,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import type { CustomApiProvider } from '@/stores/settingsStore';
import { ProviderLogo } from '@/features/canvas/models/providerLogos';
import {
  chatWithCli,
  getCliStatus,
  listCliModels,
  loginCli,
  type CliEngine,
  type CliModel,
  type CliStatus,
} from '@/commands/cliAgent';

interface CliEngineSettingsProps {
  onProviderReady: (provider: CustomApiProvider) => void;
  onProviderEnabled: (providerId: string, enabled: boolean) => void;
}

interface AuthPayload {
  engine: string;
  url: string;
}

const ENGINE_META: Record<CliEngine, { title: string; description: string }> = {
  workbuddy: {
    title: 'WorkBuddy CLI',
    description: '复用本机 WorkBuddy 官方账号，支持微信扫码登录；模型来自当前账号套餐。',
  },
  codex: {
    title: 'Codex CLI',
    description: '使用 ChatGPT 账号登录 Codex；模型目录由官方 app-server 返回。',
  },
};

const MODEL_CACHE_PREFIX = 'huayi.cli.models.';

function loadCachedModels(engine: CliEngine): CliModel[] {
  try {
    const raw = localStorage.getItem(`${MODEL_CACHE_PREFIX}${engine}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as CliModel[]) : [];
  } catch {
    return [];
  }
}

function saveCachedModels(engine: CliEngine, models: CliModel[]): void {
  try {
    localStorage.setItem(`${MODEL_CACHE_PREFIX}${engine}`, JSON.stringify(models));
  } catch {
    /* ignore quota errors */
  }
}

function buildProvider(engine: CliEngine, models: CliModel[]): CustomApiProvider {
  const meta = ENGINE_META[engine];
  return {
    id: `custom-cli-${engine}`,
    name: meta.title,
    baseUrl: `cli://${engine}`,
    apiKey: '',
    model: models[0]?.id ?? '',
    enabled: true,
    protocol: 'openai-image',
    models: models.map((model) => ({
      id: model.id,
      displayName: model.label,
      requestModel: model.id,
      mediaType: 'text',
    })),
  };
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? '未知错误');
}

function EngineCard({
  engine,
  onProviderReady,
  onProviderEnabled,
}: CliEngineSettingsProps & { engine: CliEngine }) {
  const meta = ENGINE_META[engine];
  const [status, setStatus] = useState<CliStatus | null>(null);
  const [models, setModels] = useState<CliModel[]>(() => loadCachedModels(engine));
  const [methodId, setMethodId] = useState('internal');
  const [selectedModel, setSelectedModel] = useState(() => loadCachedModels(engine)[0]?.id ?? '');
  const [busy, setBusy] = useState<'' | 'status' | 'login' | 'models' | 'test'>('');
  const [error, setError] = useState('');
  const [authUrl, setAuthUrl] = useState('');
  const [testPrompt, setTestPrompt] = useState('用一句话介绍你自己。');
  const [testResult, setTestResult] = useState('');

  const availableMethods = status?.authMethods ?? [];

  useEffect(() => {
    if (availableMethods.length && !availableMethods.some((item) => item.id === methodId)) {
      setMethodId(availableMethods[0].id);
    }
  }, [availableMethods, methodId]);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let disposed = false;
    void listen<AuthPayload>('cli-agent://auth-url', (event) => {
      if (event.payload.engine !== engine) return;
      setAuthUrl(event.payload.url);
      void openUrl(event.payload.url).catch(() => {});
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [engine]);

  const refreshStatus = useCallback(async () => {
    setBusy('status');
    setError('');
    try {
      const next = await getCliStatus(engine);
      setStatus(next);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy('');
    }
  }, [engine]);

  const refreshModels = useCallback(async () => {
    setBusy('models');
    setError('');
    try {
      const next = await listCliModels(engine);
      setModels(next);
      saveCachedModels(engine, next);
      setSelectedModel((current) => (next.some((item) => item.id === current) ? current : next[0]?.id ?? ''));
      onProviderReady(buildProvider(engine, next));
      onProviderEnabled(`custom-cli-${engine}`, true);
      setAuthUrl('');
      await refreshStatus();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy('');
    }
  }, [engine, onProviderEnabled, onProviderReady, refreshStatus]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleLogin = useCallback(async () => {
    setBusy('login');
    setError('');
    setTestResult('');
    try {
      const result = await loginCli(engine, engine === 'workbuddy' ? methodId : undefined);
      if (result.authUrl) {
        setAuthUrl(result.authUrl);
        void openUrl(result.authUrl).catch(() => {});
      }
      setStatus((current) =>
        current
          ? { ...current, loggedIn: result.loggedIn, accountLabel: result.accountLabel ?? current.accountLabel, message: result.message }
          : current
      );
      const next = await listCliModels(engine);
      setModels(next);
      saveCachedModels(engine, next);
      setSelectedModel((current) => (next.some((item) => item.id === current) ? current : next[0]?.id ?? ''));
      onProviderReady(buildProvider(engine, next));
      onProviderEnabled(`custom-cli-${engine}`, true);
      await refreshStatus();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy('');
    }
  }, [engine, methodId, onProviderEnabled, onProviderReady, refreshStatus]);

  const handleTest = useCallback(async () => {
    const model = selectedModel || models[0]?.id;
    if (!model) {
      setError('请先刷新模型');
      return;
    }
    setBusy('test');
    setError('');
    setTestResult('');
    try {
      const reply = await chatWithCli(engine, model, testPrompt);
      setTestResult(reply);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy('');
    }
  }, [engine, models, selectedModel, testPrompt]);

  const modelSummary = useMemo(() => {
    if (!models.length) return '尚未读取模型';
    const head = models.slice(0, 3).map((item) => item.label).join(' / ');
    return models.length > 3 ? `${head} 等 ${models.length} 个` : head;
  }, [models]);

  const installed = status?.installed === true;
  const loggedIn = status?.loggedIn === true;
  const working = busy !== '';

  return (
    <section className="rounded-xl border border-white/10 bg-[#101116] p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <ProviderLogo providerId={`custom-cli-${engine}`} className="h-8 w-8 !rounded-lg" />
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
              {meta.title}
              {status && (
                <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] ${loggedIn ? 'bg-emerald-400/12 text-emerald-300' : installed ? 'bg-amber-400/12 text-amber-300' : 'bg-white/8 text-white/45'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${loggedIn ? 'bg-emerald-400' : installed ? 'bg-amber-400' : 'bg-white/30'}`} />
                  {loggedIn ? '已登录' : installed ? '未登录' : '未安装'}
                </span>
              )}
            </h3>
            <p className="mt-0.5 text-[11px] leading-4 text-white/45">{meta.description}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refreshStatus()}
          disabled={working}
          className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-white/60 transition hover:bg-white/[0.06] hover:text-white/85 disabled:opacity-40"
        >
          {busy === 'status' ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          检测
        </button>
      </div>

      <div className="mt-2.5 space-y-1 rounded-lg border border-white/[0.06] bg-black/20 px-2.5 py-2 text-[11px] leading-4">
        <div className="flex gap-2">
          <span className="w-10 shrink-0 text-white/35">状态</span>
          <span className="min-w-0 text-white/65">{status?.message ?? '正在检测…'}</span>
        </div>
        {status?.version && (
          <div className="flex gap-2">
            <span className="w-10 shrink-0 text-white/35">版本</span>
            <span className="min-w-0 truncate text-white/65">{status.version}</span>
          </div>
        )}
        {status?.accountLabel && (
          <div className="flex gap-2">
            <span className="w-10 shrink-0 text-white/35">账号</span>
            <span className="min-w-0 truncate text-white/75">{status.accountLabel}</span>
          </div>
        )}
        {status?.cliPath && (
          <div className="flex gap-2">
            <span className="w-10 shrink-0 text-white/35">路径</span>
            <span className="min-w-0 truncate text-white/40" title={status.cliPath}>{status.cliPath}</span>
          </div>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {engine === 'workbuddy' && !loggedIn && availableMethods.length > 1 && (
          <label className="relative flex items-center">
            <select
              value={methodId}
              onChange={(event) => setMethodId(event.target.value)}
              disabled={working}
              className="h-7 appearance-none rounded-lg border border-white/10 bg-[#15161c] pl-2 pr-6 text-[11px] text-white/70 outline-none"
            >
              {availableMethods.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-white/35" />
          </label>
        )}
        <button
          type="button"
          onClick={() => void handleLogin()}
          disabled={!installed || working}
          className="flex h-7 items-center gap-1 rounded-lg border border-accent/35 bg-accent/12 px-2.5 text-[11px] font-medium text-accent transition hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy === 'login' ? <Loader2 className="h-3 w-3 animate-spin" /> : <LogIn className="h-3 w-3" />}
          {loggedIn ? '重新登录' : '登录 / 扫码'}
        </button>
        <button
          type="button"
          onClick={() => void refreshModels()}
          disabled={!loggedIn || working}
          className="flex h-7 items-center gap-1 rounded-lg border border-white/12 px-2.5 text-[11px] text-white/70 transition hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy === 'models' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Terminal className="h-3 w-3" />}
          刷新模型
        </button>
        {loggedIn && (
          <span className="flex items-center gap-1 text-[11px] text-emerald-300/80">
            <Check className="h-3 w-3" />
            已接入文本模型
          </span>
        )}
      </div>

      {(models.length > 0 || authUrl) && (
        <div className="mt-2 space-y-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[11px] text-white/55">
            <span className="text-white/35">模型</span>
            <span className="min-w-0 truncate">{modelSummary}</span>
          </div>
          {authUrl && (
            <button
              type="button"
              onClick={() => void openUrl(authUrl).catch(() => {})}
              className="block w-full truncate text-left text-[11px] text-accent hover:underline"
              title={authUrl}
            >
              登录页未自动打开？点这里在浏览器中继续
            </button>
          )}
        </div>
      )}

      {loggedIn && models.length > 0 && (
        <div className="mt-2 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
          <div className="flex items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <select
                value={selectedModel || models[0]?.id || ''}
                onChange={(event) => setSelectedModel(event.target.value)}
                disabled={working}
                className="h-7 w-full appearance-none rounded-lg border border-white/10 bg-[#15161c] pl-2 pr-6 text-[11px] text-white/70 outline-none"
              >
                {models.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 top-2 h-3 w-3 text-white/35" />
            </label>
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={working || !testPrompt.trim()}
              className="flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/12 px-2.5 text-[11px] text-white/70 transition hover:bg-white/[0.07] disabled:opacity-40"
            >
              {busy === 'test' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
              测试对话
            </button>
          </div>
          <textarea
            value={testPrompt}
            onChange={(event) => setTestPrompt(event.target.value)}
            rows={2}
            disabled={working}
            className="mt-1.5 w-full resize-none rounded-lg border border-white/10 bg-black/25 px-2 py-1.5 text-[11px] leading-4 text-white/75 outline-none placeholder:text-white/25 focus:border-accent/45"
            placeholder="输入一句测试提示词"
          />
          {testResult && (
            <pre className="ui-scrollbar mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-black/25 px-2 py-1.5 text-[11px] leading-4 text-white/70">
              {testResult}
            </pre>
          )}
        </div>
      )}

      {error && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-400/20 bg-red-400/8 px-2.5 py-1.5 text-[11px] leading-4 text-red-300">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}
    </section>
  );
}

export function CliEngineSettings({ onProviderReady, onProviderEnabled, children }: CliEngineSettingsProps & { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="shrink-0 border-b border-white/10 px-4 py-3">
        <h2 className="text-sm font-semibold text-white/90">CLI 引擎</h2>
        <p className="mt-1 text-[11px] leading-4 text-white/45">
          {t('settings.cliEngineIntro')}
        </p>
      </div>
      <div className="ui-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {children}
        <EngineCard
          engine="workbuddy"
          onProviderReady={onProviderReady}
          onProviderEnabled={onProviderEnabled}
        />
        <EngineCard
          engine="codex"
          onProviderReady={onProviderReady}
          onProviderEnabled={onProviderEnabled}
        />
        <p className="px-1 text-[11px] leading-4 text-white/30">
          {t('settings.cliTextEngineNote')}
        </p>
      </div>
    </div>
  );
}
