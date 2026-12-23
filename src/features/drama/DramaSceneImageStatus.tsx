import { useEffect, useState } from 'react';
import { CircleAlert, Clock3, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { humanizeDramaError } from './dramaErrorMessage';
import type { DramaTask } from './dramaTaskQueue';
import { imageResultAvailable } from './dramaImageResult';

function Elapsed({ start }: { start: number }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{t('dramaStudio.taskElapsed', {
    seconds: Math.max(0, Math.floor((now - start) / 1000)),
  })}</span>;
}

export function DramaSceneImageStatus({ task, paused, hasImage }: {
  task?: DramaTask; paused: boolean; hasImage: boolean;
}) {
  const { t } = useTranslation();
  if (!task || task.status === 'done' || task.status === 'canceled') {
    return hasImage ? null : <div className="absolute inset-0 flex items-center justify-center text-xs text-text-muted">
      {t('dramaStudio.waitingImage')}
    </div>;
  }
  const pending = task.status === 'pending';
  const unknown = task.status === 'unknown';
  const failed = task.status === 'failed';
  const label = unknown && task.imageReceipt ? task.error || t('ai.imageCheckLater')
    : unknown && task.imageIssue
    ? t(`dramaStudio.imageResult.${imageResultAvailable(task) || task.imageIssue === 'invalid' ? task.imageIssue : 'expired'}`)
    : unknown ? t('dramaStudio.imageUnconfirmed')
    : failed ? t('dramaStudio.taskFailed')
    : task.canceling ? t('dramaStudio.taskCanceling')
    : pending ? t(paused ? 'dramaStudio.taskPaused' : 'dramaStudio.taskPending')
    : t(task.imageIssue ? 'dramaStudio.imageResult.retrieving' : 'dramaStudio.taskRunning');
  const Icon = unknown || failed ? CircleAlert : pending ? Clock3 : Loader2;
  return <div role="status" className={`absolute inset-x-0 flex items-center justify-center gap-2 px-3 py-2 text-center text-xs ${
    hasImage ? 'bottom-0 bg-black/75 text-white' : 'inset-y-0 text-text-muted'
  }`}>
    <Icon aria-hidden className={`h-4 w-4 shrink-0 ${unknown || failed ? 'text-amber-500' : pending ? '' : 'animate-spin'}`} />
    <span>{label}</span>
    {!pending && !unknown && !failed && task.startedAt && <Elapsed start={task.startedAt} />}
  </div>;
}

export function DramaSceneImageError({ task }: { task?: DramaTask }) {
  if (task?.status !== 'failed' || !task.error) return null;
  return <p role="alert" className="w-full break-words text-xs text-red-400">{humanizeDramaError(task.error)}</p>;
}
