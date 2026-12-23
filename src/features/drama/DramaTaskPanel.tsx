import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Check, ChevronDown, CircleAlert, Clock3, ListChecks, Loader2, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { UiButton } from '@/components/ui';
import { humanizeDramaError } from './dramaErrorMessage';
import { kickDramaQueue, retryableTaskIds, useDramaTaskQueue, type DramaTask } from './dramaTaskQueue';

function StatusIcon({ task }: { task: DramaTask }) {
  if (task.status === 'running') return <Loader2 className={`h-3.5 w-3.5 shrink-0 animate-spin ${task.canceling ? 'text-amber-300' : 'text-accent'}`} />;
  if (task.status === 'done') return <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />;
  if (task.status === 'failed') return <CircleAlert className="h-3.5 w-3.5 shrink-0 text-red-400" />;
  if (task.status === 'canceled') return <Ban className="h-3.5 w-3.5 shrink-0 text-text-muted" />;
  return <Clock3 className="h-3.5 w-3.5 shrink-0 text-text-muted" />;
}

const STATUS_LABEL_KEY: Record<DramaTask['status'], string> = {
  pending: 'dramaStudio.taskPending',
  submitted: 'dramaStudio.taskSubmitted',
  generating: 'dramaStudio.taskRunning',
  unknown: 'dramaStudio.taskUnknown',
  running: 'dramaStudio.taskRunning',
  done: 'dramaStudio.taskDone',
  failed: 'dramaStudio.taskFailed',
  canceled: 'dramaStudio.taskCanceled',
};

export function DramaTaskPanel({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const items = useDramaTaskQueue((state) => state.items);
  const paused = useDramaTaskQueue((state) => state.pausedProjects[projectId]);
  const cancelProject = useDramaTaskQueue((state) => state.cancelProject);
  const retryFailed = useDramaTaskQueue((state) => state.retryFailed);
  const removeFinished = useDramaTaskQueue((state) => state.removeFinished);
  const setPaused = useDramaTaskQueue((state) => state.setPaused);
  const [open, setOpen] = useState(false);

  const tasks = useMemo(() => items.filter((task) => task.projectId === projectId), [items, projectId]);
  const runningTasks = tasks.filter((task) => ['running', 'submitted', 'generating'].includes(task.status));
  const running = runningTasks[0];
  const counts = useMemo(() => ({
    pending: tasks.filter((task) => task.status === 'pending').length,
    done: tasks.filter((task) => task.status === 'done').length,
    failed: tasks.filter((task) => task.status === 'failed').length,
    unknown: tasks.filter((task) => task.status === 'unknown').length,
    retryable: retryableTaskIds(tasks).size,
    canceled: tasks.filter((task) => task.status === 'canceled').length,
  }), [tasks]);
  const total = tasks.length - counts.canceled;
  const active = Boolean(running) || counts.pending > 0;

  if (!tasks.length) return null;

  const resume = () => {
    setPaused(projectId, false);
  };

  return <div className="shrink-0 border-t border-border-dark bg-surface-dark">
    <button type="button" className="flex w-full items-center gap-2 px-5 py-1.5 text-left" onClick={() => setOpen((value) => !value)}>
      {active ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" /> : <ListChecks className="h-4 w-4 shrink-0 text-text-muted" />}
      <span className="shrink-0 text-xs font-semibold">{t('dramaStudio.taskCenter')}</span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-text-muted">
        {running ? `${t(STATUS_LABEL_KEY[running.status])} · ${running.label}${runningTasks.length > 1 ? ` +${runningTasks.length - 1}` : ''}`
          : paused && counts.pending ? t('dramaStudio.taskPaused')
            : total > 0 ? t('dramaStudio.taskProgress', { done: counts.done, total })
              : t('dramaStudio.taskCanceled')}
      </span>
      {counts.failed > 0 && <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] text-red-300">{counts.failed}</span>}
      <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>

    <div className="h-1 bg-bg-dark">
      <div className="h-full bg-accent transition-all" style={{ width: `${total ? Math.round((counts.done / total) * 100) : 0}%` }} />
    </div>

    {open && <div className="ui-scrollbar max-h-40 space-y-1 overflow-y-auto px-4 py-2">
      {tasks.map((task) => <div key={task.id} className="flex items-start gap-2 rounded-lg px-1.5 py-1 text-[11px] leading-4">
        <StatusIcon task={task} />
        {task.status === 'unknown' && task.imageReceipt && <button type="button" className="text-accent"
          title={t('dramaStudio.imageResult.retrieveHint')} onClick={() => useDramaTaskQueue.getState().retrieveImage(task.id)}>
          {t('dramaStudio.imageResult.retrieve')}
        </button>}
        <span className={`min-w-0 flex-1 break-words ${task.status === 'canceled' ? 'text-text-muted line-through' : ''}`} title={task.error ? humanizeDramaError(task.error) : task.label}>
          {task.label}
          {task.status !== 'pending' && <span className="ml-1 text-[10px] text-text-muted">
            {task.canceling && task.status === 'running' ? t('dramaStudio.taskCanceling') : t(STATUS_LABEL_KEY[task.status])}
          </span>}
          {task.error && <span className="mt-0.5 block text-[10px] leading-3 text-red-300/90 line-clamp-2">{humanizeDramaError(task.error)}</span>}
        </span>
      </div>)}
    </div>}

    <div className="flex flex-wrap items-center gap-1 border-t border-border-dark/60 px-4 py-1.5">
      {active && (paused
        ? <UiButton size="sm" variant="ghost" className="gap-1 !h-7 !px-2 !text-[11px]" onClick={resume}><Play className="h-3 w-3" />{t('dramaStudio.taskResume')}</UiButton>
        : <UiButton size="sm" variant="ghost" className="gap-1 !h-7 !px-2 !text-[11px]" onClick={() => setPaused(projectId, true)}><Pause className="h-3 w-3" />{t('dramaStudio.taskPause')}</UiButton>)}
      {active && <UiButton size="sm" variant="ghost" className="gap-1 !h-7 !px-2 !text-[11px]" onClick={() => cancelProject(projectId)}><X className="h-3 w-3" />{t('dramaStudio.taskCancel')}</UiButton>}
      {counts.retryable > 0 && <UiButton size="sm" variant="ghost" className="gap-1 !h-7 !px-2 !text-[11px] text-amber-200"
        onClick={() => { retryFailed(projectId); void kickDramaQueue(projectId); }}><RotateCcw className="h-3 w-3" />{t('dramaStudio.taskRetryFailed', { count: counts.retryable })}</UiButton>}
      {(counts.done > 0 || counts.canceled > 0 || counts.failed > 0 || counts.unknown > 0) && <UiButton size="sm" variant="ghost" className="ml-auto gap-1 !h-7 !px-2 !text-[11px]" onClick={() => removeFinished(projectId)}><Trash2 className="h-3 w-3" />{t('dramaStudio.taskClear')}</UiButton>}
    </div>
  </div>;
}
