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
  onApplyIgnore?: (mode: UpdateIgnoreMode) => void;
}

export function UpdateAvailableDialog({
  isOpen,
  onClose,
  latestVersion,
  currentVersion,
  notes,
  updateUrl,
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

  const handleUpdateNow = useCallback(async () => {
    if (!updateUrl || !latestVersion || isUpdating) {
      return;
    }

    setIsUpdating(true);
    setUpdateError('');
    try {
      await downloadAndRunUpdate(updateUrl, latestVersion);
    } catch (error) {
      setUpdateError(error instanceof Error ? error.message : String(error));
      setIsUpdating(false);
    }
  }, [isUpdating, latestVersion, updateUrl]);

  const handleApplyIgnore = useCallback(() => {
    onApplyIgnore?.(ignoreMode);
    onClose();
  }, [ignoreMode, onApplyIgnore, onClose]);

  return (
    <UiModal
      isOpen={isOpen}
      onClose={onClose}
      title={t('update.dialogTitle')}
      footer={(
        <>
          <UiButton variant="muted" size="sm" onClick={onClose}>
            稍后
          </UiButton>
          <UiButton
            variant="primary"
            size="sm"
            onClick={handleUpdateNow}
            disabled={!updateUrl || isUpdating}
          >
            {isUpdating ? '正在下载...' : '立即更新'}
          </UiButton>
          <UiButton variant="ghost" size="sm" onClick={handleApplyIgnore} disabled={isUpdating}>
            忽略
          </UiButton>
        </>
      )}
    >
      <div className="text-xs leading-6 text-white/55">
        <p>发现新版本，点击“立即更新”会自动下载安装包并启动安装程序。</p>
        {(latestVersion || currentVersion) && (
          <p className="mt-2 text-xs">
            {t('update.versionLine', {
              currentVersion: currentVersion ?? '-',
              latestVersion: latestVersion ?? '-',
            })}
          </p>
        )}
        {notes ? (
          <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-xs leading-6 text-white/68 whitespace-pre-wrap">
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
