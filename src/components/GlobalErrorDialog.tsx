import { UiButton, UiModal } from '@/components/ui';
import { useTranslation } from 'react-i18next';
import { useCallback, useState } from 'react';

interface GlobalErrorDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  details?: string;
  copyText?: string;
  onClose: () => void;
}

export function GlobalErrorDialog({
  isOpen,
  title,
  message,
  details,
  copyText,
  onClose,
}: GlobalErrorDialogProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  // details 常常就是 message 本身（上层把同一句话同时塞进两个字段），
  // 这时不再重复渲染「错误详情」块，只保留中间那一份。
  const normalizedMessage = message.trim();
  const normalizedDetails = (details ?? '').trim();
  const hasDistinctDetails = normalizedDetails.length > 0 && normalizedDetails !== normalizedMessage;
  const handleCopy = useCallback(async () => {
    const payload = copyText || [message, hasDistinctDetails ? details : ''].filter(Boolean).join('\n\n');
    if (!payload) {
      return;
    }
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch (error) {
      console.error('Failed to copy global error text', error);
    }
  }, [copyText, details, hasDistinctDetails, message]);

  return (
    <UiModal
      isOpen={isOpen}
      title={title}
      onClose={onClose}
      widthClassName="w-[500px]"
      footer={(
        <>
          <UiButton
            variant="muted"
            size="sm"
            onClick={() => {
              void handleCopy();
            }}
          >
            {copied ? t('nodeToolbar.copied') : t('errorDialog.copyReport')}
          </UiButton>
          <UiButton variant="primary" size="sm" onClick={onClose}>
            {t('common.close')}
          </UiButton>
        </>
      )}
    >
      <div className="space-y-3">
        <p className="text-xs leading-5 text-white/72">{message}</p>
        {hasDistinctDetails && (
          <div className="rounded-lg border border-white/10 bg-black/22 p-3">
            <div className="mb-2 text-xs font-medium text-white/45">{t('errorDialog.detailsTitle')}</div>
            <pre className="ui-scrollbar max-h-[240px] overflow-auto whitespace-pre-wrap break-words text-xs text-white/65">
              {details}
            </pre>
          </div>
        )}
      </div>
    </UiModal>
  );
}
