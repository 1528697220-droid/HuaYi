import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UiButton, UiModal, UiSelect } from '@/components/ui';
import { downloadAndRunUpdate } from '@/commands/update';

export type UpdateIgnoreMode = 'today-version' | 'forever-version' | 'forever-all';

interface UpdateAvailableDialogProps {
  isOpen: boolean;
  onClose: () => void;
  latestVersion?: string;
  currentVersion?: string;
  notes?: string;
  updateUrl?: string;
  updateSize?: number;
  onApplyIgnore?: (mode: UpdateIgnoreMode) => void;
}

export function UpdateAvailableDialog({
  isOpen,
  onClose,
  latestVersion,
  currentVersion,
  notes,
  updateUrl,
  updateSize,
  onApplyIgnore,
}: UpdateAvailableDialogProps) {
  const { t } = useTranslation();
  const [ignoreMode, setIgnoreMode] = useState<UpdateIgnoreMode>('today-version');
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateError, setUpdateError] = useState('');

  const ignoreOptions = useMemo(
    () => [
      { value: 'today-version' as const, label: t('update.ignoreTodayVersion') },
      { value: 'forever-version' as const, label: t('update.ignoreThisVersionForever') },
      { value: 'forever-all' as const, label: t('update.ignoreAllForever') },
    ],
    [t]
  );

  const isMacDownload = updateUrl?.endsWith('.dmg') === true;
  const displaySize = typeof updateSize === 'number' && updateSize > 0
    ? ` · ${(updateSize / (1024 * 1024)).toFixed(1)} MB`
    : '';

  const handleUpdateNow = useCallback(async () => {
    if (!updateUrl || !latestVersion || isUpdating) {
      return;
    }

    setIsUpdating(true);
    setUpdateError('');
    try {
      await downloadAndRunUpdate(updateUrl, latestVersion, updateSize);
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : String(error));
      setIsUpdating(false);
    }
  }, [isUpdating, latestVersion, updateSize, updateUrl]);

  const handleApplyIgnore = useCallback(() => {
    onApplyIgnore?.(ignoreMode);
    onClose();
  }, [ignoreMode, onApplyIgnore, onClose]);

  return (
    <UiModal
      isOpen={isOpen}
      onClose={isUpdating ? () => undefined : onClose}
      zIndex={10020}
      title={t('update.dialogTitle')}
      footer={(
        <>
          <UiButton variant="muted" size="sm" onClick={onClose} disabled={isUpdating}>
            稍后
          </UiButton>
          <UiButton
            variant="primary"
            size="sm"
            onClick={handleUpdateNow}
            disabled={!updateUrl || isUpdating}
          >
            {isUpdating
              ? (isMacDownload ? '正在下载并打开磁盘映像…' : '正在下载并启动安装程序…')
              : (isMacDownload ? '下载并打开安装映像' : '立即更新')}
          </UiButton>
          <UiButton variant="ghost" size="sm" onClick={handleApplyIgnore} disabled={isUpdating}>
            忽略
          </UiButton>
        </>
      )}
    >
      <div className="text-xs leading-6 text-white/55">
        <p>{isMacDownload
          ? '检测到新版 macOS 通用安装映像。点击后会先完整下载并校验，再由 Finder 打开。请把华艺画布拖到“应用程序”文件夹；当前画布保持运行，替换完成后手动重新打开新版。'
          : '发现新版本，点击“立即更新”会自动下载安装包并启动安装程序。'}</p>
        {(latestVersion || currentVersion) && (
          <p className="mt-2 text-xs">
            {t('update.versionLine', {
              currentVersion: currentVersion ?? '-',
              latestVersion: latestVersion ?? '-',
            })}
            {displaySize ? <span className="text-text-muted">{displaySize}</span> : null}
          </p>
        )}
        {notes ? (
          <div className="mt-3 max-h-52 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.04] p-3 text-xs leading-6 text-white/68 whitespace-pre-wrap">
            {notes}
          </div>
        ) : null}
        {updateError ? (
          <p className="mt-3 rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs text-red-100">
            {updateError}
          </p>
        ) : null}
        <div className="mt-3">
          <p className="mb-1 text-xs text-white/42">{t('update.ignoreRule')}</p>
          <UiSelect
            value={ignoreMode}
            disabled={isUpdating}
            onChange={(event) => setIgnoreMode(event.target.value as UpdateIgnoreMode)}
            className="h-9 text-sm"
          >
            {ignoreOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </UiSelect>
        </div>
      </div>
    </UiModal>
  );
}
