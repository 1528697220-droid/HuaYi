import { useCallback } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { Minus, X, Square, Settings, ArrowLeft, LogOut, Download, RefreshCw } from 'lucide-react';
import { useProjectSaveStatus } from '@/stores/projectSaveQueue';
import { downloadProjectBackup, saveBeforeExit } from '@/features/project/projectSaveGuard';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '@/stores/projectStore';
import type { UserDto } from '@/api/authApi';
import closeNormalIcon from '@/assets/macos-traffic-lights/1-close-1-normal.svg';
import closeHoverIcon from '@/assets/macos-traffic-lights/2-close-2-hover.svg';
import minimizeNormalIcon from '@/assets/macos-traffic-lights/2-minimize-1-normal.svg';
import minimizeHoverIcon from '@/assets/macos-traffic-lights/2-minimize-2-hover.svg';
import maximizeNormalIcon from '@/assets/macos-traffic-lights/3-maximize-1-normal.svg';
import maximizeHoverIcon from '@/assets/macos-traffic-lights/3-maximize-2-hover.svg';

interface TitleBarProps {
  onSettingsClick: () => void;
  showBackButton?: boolean;
  onBackClick?: () => void;
  user?: UserDto | null;
  onLogoutClick?: () => void;
}

export function TitleBar({
  onSettingsClick,
  showBackButton,
  onBackClick,
  user,
  onLogoutClick,
}: TitleBarProps) {
  const { t } = useTranslation();
  const currentProjectName = useProjectStore((state) => state.currentProject?.name);
  const currentProjectId = useProjectStore((state) => state.currentProjectId);
  const saveStatus = useProjectSaveStatus((state) => currentProjectId ? state[currentProjectId] : undefined);

  const isDesktop = isTauri();
  const isMac =
    typeof navigator !== 'undefined'
    && /(Mac|iPhone|iPad|iPod)/i.test(`${navigator.platform} ${navigator.userAgent}`);
  const showMacWindowControls = isDesktop && isMac;
  const showWindowsWindowControls = isDesktop && !isMac;
  const appTitle = t('app.title');
  const titleText = currentProjectName || appTitle;

  const handleMinimize = useCallback(async () => {
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().minimize();
  }, [isDesktop]);

  const handleMaximize = useCallback(async () => {
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const appWindow = getCurrentWindow();
    const isMaximized = await appWindow.isMaximized();
    if (isMaximized) {
      await appWindow.unmaximize();
    } else {
      await appWindow.maximize();
    }
  }, [isDesktop]);

  const handleClose = useCallback(async () => {
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().close();
  }, [isDesktop]);

  const handleDragStart = useCallback(async (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button') || target?.closest('[data-no-drag="true"]')) {
      return;
    }
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().startDragging();
  }, [isDesktop]);

  return (
    <div className="relative z-50 flex h-10 select-none items-center justify-between border-b border-white/10 bg-[#101116]/95 shadow-[0_1px_0_rgba(255,255,255,0.03)] backdrop-blur-xl">
      {showMacWindowControls ? (
        <div className="group flex items-center h-full pl-3 pr-2 gap-2" data-no-drag="true">
          <button
            type="button"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={handleClose}
            className="relative flex h-3 w-3 items-center justify-center"
            title={t('titleBar.close')}
            aria-label={t('titleBar.close')}
          >
            <img src={closeNormalIcon} alt="" className="h-3 w-3 pointer-events-none opacity-100 transition-opacity group-hover:opacity-0" />
            <img src={closeHoverIcon} alt="" className="absolute h-3 w-3 pointer-events-none opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
          <button
            type="button"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={handleMinimize}
            className="relative flex h-3 w-3 items-center justify-center"
            title={t('titleBar.minimize')}
            aria-label={t('titleBar.minimize')}
          >
            <img src={minimizeNormalIcon} alt="" className="h-3 w-3 pointer-events-none opacity-100 transition-opacity group-hover:opacity-0" />
            <img src={minimizeHoverIcon} alt="" className="absolute h-3 w-3 pointer-events-none opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
          <button
            type="button"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={handleMaximize}
            className="relative flex h-3 w-3 items-center justify-center"
            title={t('titleBar.maximize')}
            aria-label={t('titleBar.maximize')}
          >
            <img src={maximizeNormalIcon} alt="" className="h-3 w-3 pointer-events-none opacity-100 transition-opacity group-hover:opacity-0" />
            <img src={maximizeHoverIcon} alt="" className="absolute h-3 w-3 pointer-events-none opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        </div>
      ) : null}

      <div className="flex h-full min-w-0 flex-1 items-center px-3" onMouseDown={handleDragStart}>
        {showBackButton && onBackClick && (
          <button
            type="button"
            data-no-drag="true"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onBackClick();
            }}
            className="mr-2 flex h-7 w-7 items-center justify-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-white"
            title={t('titleBar.back')}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <img
          src="/app-icon.png"
          alt=""
          aria-hidden="true"
          className="mr-2 h-7 w-7 shrink-0 rounded-lg object-cover"
          draggable={false}
        />
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-semibold text-white/90">{appTitle}</span>
          {currentProjectName ? (
            <>
              <span className="text-white/25">/</span>
              <span className="truncate text-xs text-white/50">{titleText}</span>
              {saveStatus === 'failed' ? (
                <div className="flex shrink-0 items-center gap-2 text-xs text-amber-300" role="alert" data-no-drag="true">
                  <button type="button" className="flex items-center gap-1" onClick={() => void saveBeforeExit()}>
                    <RefreshCw size={12} />{t('titleBar.saveFailed')}
                  </button>
                  <button type="button" title={t('titleBar.backup')} aria-label={t('titleBar.backup')}
                    onClick={() => { try { downloadProjectBackup(); } catch { window.alert(t('titleBar.backupFailed')); } }}>
                    <Download size={14} />
                  </button>
                </div>
              ) : saveStatus ? (
                <span className="shrink-0 text-[11px] text-white/55">{t(`titleBar.${saveStatus}`)}</span>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <div className="flex h-full items-center gap-1 pr-1">
        {user ? (
          <div className="mr-1 flex h-7 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.045] px-2 text-xs text-white/55" data-no-drag="true">
            <span className="hidden max-w-[140px] truncate md:inline">{user.nickname || user.username}</span>
            <button
              type="button"
              onClick={onLogoutClick}
              className="rounded-lg p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
              title={t('usage.logout')}
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <button
          type="button"
          onClick={onSettingsClick}
          className="flex h-8 w-8 items-center justify-center rounded-xl text-white/50 transition-colors hover:bg-white/10 hover:text-white"
          title={t('settings.title')}
        >
          <Settings className="h-4 w-4" />
        </button>

        {showWindowsWindowControls ? (
          <>
            <div className="mx-1 h-4 w-px bg-white/10" />

            <button
              type="button"
              onClick={handleMinimize}
              className="flex h-8 w-8 items-center justify-center rounded-xl text-white/45 transition-colors hover:bg-white/10 hover:text-white"
              title={t('titleBar.minimize')}
            >
              <Minus className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleMaximize}
              className="flex h-8 w-8 items-center justify-center rounded-xl text-white/45 transition-colors hover:bg-white/10 hover:text-white"
              title={t('titleBar.maximize')}
            >
              <Square className="h-3.5 w-3.5" strokeWidth={1.9} />
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="group flex h-8 w-8 items-center justify-center rounded-xl text-white/45 transition-colors hover:bg-red-500 hover:text-white"
              title={t('titleBar.close')}
            >
              <X className="h-4 w-4" />
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

