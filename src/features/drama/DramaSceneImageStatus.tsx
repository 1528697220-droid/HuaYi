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
  const unknown = task.status === 'unknown';
  const warning = unknown && task.imageReceipt ? task.error || t('ai.imageCheckLater')
    : unknown && task.imageIssue
    ? t(`dramaStudio.imageResult.${imageResultAvailable(task) || task.imageIssue === 'invalid' ? task.imageIssue : 'expired'}`)
    : unknown ? t('dramaStudio.imageUnconfirmed')
    : task.status === 'failed' ? t('dramaStudio.taskFailed') : undefined;
  return <DramaSceneTaskStatus task={task} paused={paused} placement={hasImage ? 'overlay' : 'center'} warning={warning}
    runningLabel={task.imageIssue ? t('dramaStudio.imageResult.retrieving') : undefined} />;
}

// 视频在预览框内给原生播放控件留出空间，图片可直接叠在画面上。
export function DramaSceneTaskStatus({ task, paused, placement, warning, runningLabel, idleLabel }: {
  task?: DramaTask; paused: boolean; placement: 'overlay' | 'video-overlay' | 'center'; warning?: string; runningLabel?: string; idleLabel?: string;
}) {
  const { t } = useTranslation();
  const pending = task?.status === 'pending';
  const running = task && ['running', 'submitted', 'generating'].includes(task.status);
  const label = warning || (task?.canceling ? t('dramaStudio.taskCanceling')
    : pending ? t(paused ? 'dramaStudio.taskPaused' : 'dramaStudio.taskPending')
    : runningLabel || (running ? t('dramaStudio.taskRunning') : idleLabel || ''));
  if (!label) return null;
  const Icon = warning ? CircleAlert : pending ? Clock3 : running ? Loader2 : null;
  const position = placement === 'center' ? 'absolute inset-0 text-text-muted'
    : `absolute inset-x-0 ${placement === 'video-overlay' ? 'bottom-8' : 'bottom-0'} bg-black/75 text-white`;
  const elapsedStart = task?.startedAt ?? task?.createdAt;
  return <div role="status" className={`pointer-events-none flex items-center justify-center gap-2 px-3 py-2 text-center text-xs ${position}`}>
    {Icon && <Icon aria-hidden className={`h-4 w-4 shrink-0 ${warning ? 'text-amber-500' : pending ? '' : 'animate-spin'}`} />}
    <span>{label}</span>
    {running && !warning && elapsedStart != null && <Elapsed start={elapsedStart} />}
  </div>;
}

export function DramaSceneImageError({ task }: { task?: DramaTask }) {
  if (task?.status !== 'failed' || !task.error) return null;
  return <p role="alert" className="w-full break-words text-xs text-red-400">{humanizeDramaError(task.error)}</p>;
}
