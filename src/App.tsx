import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { Loader2 } from 'lucide-react';
import { isScriptInputNode } from './features/canvas/domain/canvasNodes';
import { TitleBar } from './components/TitleBar';
import type { UpdateIgnoreMode } from './components/UpdateAvailableDialog';
import { installProjectSaveGuard, saveBeforeExit } from './features/project/projectSaveGuard';
import { AuthPage } from './features/auth/AuthPage';
import { useThemeStore } from './stores/themeStore';
import { useProjectStore } from './stores/projectStore';
import { useSettingsStore } from './stores/settingsStore';
import { useSyncJikAccountPrices } from './features/canvas/pricing/jikAccountPrices';
import { useAuthStore } from './stores/authStore';
import { syncHuayiProvider } from './features/huayi/huayiProvider';
import {
  checkForUpdate,
  isUpdateVersionSuppressed,
  suppressUpdateVersion,
} from './features/update/application/checkForUpdate';
import {
  subscribeOpenGlobalErrorDialog,
  type GlobalErrorDialogDetail,
} from './features/app/errorDialogEvents';
import {
  subscribeOpenSettingsDialog,
  type SettingsCategory,
} from './features/settings/settingsEvents';

const DramaProjectRoute = lazy(() => import('./features/drama/DramaProjectRoute').then((module) => ({
  default: module.DramaProjectRoute,
})));
const ProjectManager = lazy(() => import('./features/project/ProjectManager').then((module) => ({
  default: module.ProjectManager,
})));
const SettingsDialog = lazy(() => import('./components/SettingsDialog').then((module) => ({
  default: module.SettingsDialog,
})));
const UpdateAvailableDialog = lazy(() => import('./components/UpdateAvailableDialog').then((module) => ({
  default: module.UpdateAvailableDialog,
})));
const GlobalErrorDialog = lazy(() => import('./components/GlobalErrorDialog').then((module) => ({
  default: module.GlobalErrorDialog,
})));

function toRgbCssValue(hexColor: string): string {
  const hex = hexColor.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    return '59 130 246';
  }
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

function normalizeCssHexColor(hexColor: string): string {
  const normalized = hexColor.trim().startsWith('#') ? hexColor.trim() : `#${hexColor.trim()}`;
  return /^#[0-9a-fA-F]{6}$/.test(normalized) ? normalized : '#3B82F6';
}

function App() {
  useSyncJikAccountPrices();
  const { t } = useTranslation();
  useEffect(() => {
    document.documentElement.dataset.appReady = 'true';
    document.getElementById('app-boot-screen')?.remove();
  }, []);
  const { theme } = useThemeStore();
  const uiRadiusPreset = useSettingsStore((state) => state.uiRadiusPreset);
  const themeTonePreset = useSettingsStore((state) => state.themeTonePreset);
  const accentColor = useSettingsStore((state) => state.accentColor);
  const autoCheckAppUpdateOnLaunch = useSettingsStore((state) => state.autoCheckAppUpdateOnLaunch);
  const enableUpdateDialog = useSettingsStore((state) => state.enableUpdateDialog);
  const setEnableUpdateDialog = useSettingsStore((state) => state.setEnableUpdateDialog);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialCategory, setSettingsInitialCategory] = useState<SettingsCategory>('providers');
  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [latestVersion, setLatestVersion] = useState<string>('');
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [updateNotes, setUpdateNotes] = useState<string>('');
  const [updateUrl, setUpdateUrl] = useState<string>('');
  const [globalError, setGlobalError] = useState<GlobalErrorDialogDetail | null>(null);
  const token = useAuthStore((state) => state.token);
  const settingsReady = useSettingsStore((state) => state.isHydrated);
  const user = useAuthStore((state) => state.user);
  const canSyncModels = settingsReady && !!user;
  const logout = useAuthStore((state) => state.logout);
  const refreshMe = useAuthStore((state) => state.refreshMe);

  const isHydrated = useProjectStore((state) => state.isHydrated);
  const hydrate = useProjectStore((state) => state.hydrate);
  const currentProjectId = useProjectStore((state) => state.currentProjectId);
  const closeProject = useProjectStore((state) => state.closeProject);
  const hasDramaWorkflow = useProjectStore((state) => state.currentProject?.nodes.some((node) => isScriptInputNode(node) && node.data.dramaWorkflow) ?? false);
  const [nodeCanvasProjectId, setNodeCanvasProjectId] = useState<string | null>(null);
  const showDramaWorkbench = hasDramaWorkflow && nodeCanvasProjectId !== currentProjectId;
  useEffect(installProjectSaveGuard, []);
  const closeEditor = async () => {
    if (!await saveBeforeExit() || !await closeProject({ useStoredSnapshot: true })) return false;
    setNodeCanvasProjectId(null);
    return true;
  };

  useEffect(() => {
    // CanvasPro 椋庢牸鍥哄畾涓烘殫鑹茬敾甯冿紝閬垮厤鏃х殑鏈湴涓婚缂撳瓨鎶婄晫闈㈠垏鍥炴祬鑹层€?    document.documentElement.classList.add('dark');
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.uiRadius = uiRadiusPreset;
  }, [uiRadiusPreset]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.themeTone = themeTonePreset;
  }, [themeTonePreset]);

  useEffect(() => {
    const root = document.documentElement;
    const isMac =
      typeof navigator !== 'undefined'
      && /(Mac|iPhone|iPad|iPod)/i.test(`${navigator.platform} ${navigator.userAgent}`);
    root.dataset.platform = isMac ? 'macos' : 'default';
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const normalized = normalizeCssHexColor(accentColor);
    root.style.setProperty('--accent', normalized);
    root.style.setProperty('--accent-rgb', toRgbCssValue(normalized));
  }, [accentColor]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const refresh = () => {
      void refreshMe().catch(() => undefined);
      // 复用账号定时器，模型目录独立判断是否已到刷新时间。
      if (canSyncModels) void syncHuayiProvider().catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshMe, token, canSyncModels]);

  useEffect(() => {
    const unsubscribe = subscribeOpenGlobalErrorDialog((detail) => {
      setGlobalError(detail);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeOpenSettingsDialog(({ category }) => {
      setSettingsInitialCategory(category ?? 'providers');
      setShowSettings(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let cancelled = false;

    const notifyFrontendReady = async () => {
      if (cancelled) {
        return;
      }

      // Skip in browser mode (no Tauri API)
      try {
        await invoke('frontend_ready');
      } catch {
        // Silently ignore in browser mode
      }
    };

    // Only run in Tauri context
    requestAnimationFrame(() => {
      void notifyFrontendReady();
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    let cancelled = false;
    const runUpdateCheck = async () => {
      if (!autoCheckAppUpdateOnLaunch) {
        return;
      }
      const result = await checkForUpdate();
      if (
        !cancelled
        && result.hasUpdate
        && result.latestVersion
        && enableUpdateDialog
      ) {
        if (isUpdateVersionSuppressed(result.latestVersion)) {
          return;
        }
        setLatestVersion(result.latestVersion ?? '');
        setCurrentVersion(result.currentVersion ?? '');
        setUpdateNotes(result.notes ?? '');
        setUpdateUrl(result.url ?? '');
        setShowUpdateDialog(true);
      }
    };

    void runUpdateCheck();
    return () => {
      cancelled = true;
    };
  }, [
    isHydrated,
    autoCheckAppUpdateOnLaunch,
    enableUpdateDialog,
  ]);

  const handleManualCheckUpdate = async (): Promise<'has-update' | 'up-to-date' | 'failed'> => {
    const result = await checkForUpdate();
    if (!result.hasUpdate) {
      return result.error ? 'failed' : 'up-to-date';
    }

    setLatestVersion(result.latestVersion ?? '');
    setCurrentVersion(result.currentVersion ?? '');
    setUpdateNotes(result.notes ?? '');
    setUpdateUrl(result.url ?? '');

    if (enableUpdateDialog) {
      setShowUpdateDialog(true);
    }

    return 'has-update';
  };

  const handleApplyIgnore = (mode: UpdateIgnoreMode) => {
    if (mode === 'forever-all') {
      setEnableUpdateDialog(false);
      return;
    }

    if (!latestVersion) {
      return;
    }

    suppressUpdateVersion(latestVersion, mode === 'today-version' ? 'today' : 'forever');
  };

  if (!isHydrated) {
    return (
      <div role="status" className="flex h-full w-full items-center justify-center bg-bg-dark text-text-dark">
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border-dark bg-surface-dark/70 px-8 py-7 text-center shadow-xl">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
          <p className="text-sm font-medium">{t('app.loadingLocalProjects')}</p>
          <p className="text-xs text-text-muted">{t('app.loadingLocalProjectsHint')}</p>
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return <AuthPage />;
  }

  return (
    <div className="w-full h-full flex flex-col bg-bg-dark">
      <TitleBar
        onSettingsClick={() => {
          setSettingsInitialCategory('providers');
          setShowSettings(true);
        }}
        showBackButton={!!currentProjectId}
        onBackClick={closeEditor}
        user={user}
        onLogoutClick={async () => {
          if (await closeEditor()) logout();
        }}
      />

      <main className="flex-1 relative">
        <Suspense fallback={(
          <div role="status" className="absolute inset-0 flex items-center justify-center bg-bg-dark text-text-muted">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
          </div>
        )}>
          {currentProjectId ? (
            <div className="absolute inset-0">
              <DramaProjectRoute key={currentProjectId} workbenchOpen={showDramaWorkbench} hasDramaWorkflow={hasDramaWorkflow}
                onOpenCanvas={() => setNodeCanvasProjectId(currentProjectId)} onOpenWorkbench={() => setNodeCanvasProjectId(null)}
                onCloseProject={closeEditor} />
            </div>
          ) : (
            <ProjectManager />
          )}
        </Suspense>
      </main>

      <Suspense fallback={null}>
        {showSettings && <SettingsDialog
          isOpen={showSettings}
          onClose={() => setShowSettings(false)}
          initialCategory={settingsInitialCategory}
          onCheckUpdate={handleManualCheckUpdate}
        />}
        {showUpdateDialog && <UpdateAvailableDialog
          isOpen={showUpdateDialog}
          onClose={() => setShowUpdateDialog(false)}
          latestVersion={latestVersion}
          currentVersion={currentVersion}
          notes={updateNotes}
          updateUrl={updateUrl}
          onApplyIgnore={handleApplyIgnore}
        />}
        {globalError && <GlobalErrorDialog
          isOpen={Boolean(globalError)}
          title={globalError?.title ?? ''}
          message={globalError?.message ?? ''}
          details={globalError?.details}
          copyText={globalError?.copyText}
          onClose={() => setGlobalError(null)}
        />}
      </Suspense>
    </div>
  );
}

export default App;






