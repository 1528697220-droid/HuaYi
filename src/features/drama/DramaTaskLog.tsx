import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { Ban, Check, CircleAlert, Clock3, Loader2, Pause, Play, RotateCcw, ScrollText, Trash2 } from 'lucide-react';
import { kickDramaQueue, retryableTaskIds, useDramaTaskQueue, type DramaTask } from './dramaTaskQueue';
import { humanizeDramaError } from './dramaErrorMessage';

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

const LINE_CLAMP_2 = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical' as const,
  overflow: 'hidden',
};

function StatusIcon({ task, className = 'h-3 w-3' }: { task: DramaTask; className?: string }) {
  if (task.status === 'running') return <Loader2 className={`${className} shrink-0 animate-spin ${task.canceling ? 'text-amber-300' : 'text-accent'}`} />;
  if (task.status === 'done') return <Check className={`${className} shrink-0 text-emerald-400`} />;
  if (task.status === 'failed') return <CircleAlert className={`${className} shrink-0 text-red-400`} />;
  if (task.status === 'canceled') return <Ban className={`${className} shrink-0 text-text-muted`} />;
  return <Clock3 className={`${className} shrink-0 text-text-muted`} />;
}

function formatClock(timestamp?: number): string {
  if (!timestamp) return '';
  const locale = String(i18n.language || 'zh').startsWith('zh') ? 'zh-CN' : 'en-US';
  return new Date(timestamp).toLocaleTimeString(locale, { hour12: false, hour: '2-digit', minute: '2-digit' });
}

/** 左栏任务日志：只记录每条素材的生成状态与错误，不展示提示词等内容。 */
export function DramaTaskLog({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const items = useDramaTaskQueue((state) => state.items);
  const paused = useDramaTaskQueue((state) => state.pausedProjects[projectId]);
  const setPaused = useDramaTaskQueue((state) => state.setPaused);
  const removeFinished = useDramaTaskQueue((state) => state.removeFinished);
  const retryFailed = useDramaTaskQueue((state) => state.retryFailed);

  const tasks = useMemo(
    () => items.filter((task) => task.projectId === projectId).slice().reverse(),
    [items, projectId],
  );
  const counts = useMemo(() => ({
    running: tasks.filter((task) => ['running', 'submitted', 'generating'].includes(task.status)).length,
    pending: tasks.filter((task) => task.status === 'pending').length,
    done: tasks.filter((task) => task.status === 'done').length,
    failed: tasks.filter((task) => task.status === 'failed').length,
    unknown: tasks.filter((task) => task.status === 'unknown').length,
    retryable: retryableTaskIds([...tasks].reverse()).size,
    canceled: tasks.filter((task) => task.status === 'canceled').length,
  }), [tasks]);
  const total = tasks.length - counts.canceled;
  const activeCount = counts.running + counts.pending;

  // 运行中的任务每秒刷新一次已用时间：一直转圈时至少能看出等了多久，
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (counts.running === 0) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [counts.running]);

  return <section className="mt-2 flex min-h-0 flex-1 flex-col border-t border-border-dark pt-2">
    <div className="flex shrink-0 items-center gap-1 px-1">
      <ScrollText className="h-3.5 w-3.5 shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1 truncate text-[10px] font-semibold" title={t('dramaStudio.taskTimeoutHint')}>{t('dramaStudio.taskLogTitle')}</span>
      {activeCount > 0 && <span className="shrink-0 rounded bg-accent/20 px-1 text-[9px] leading-4 text-[#e5deff]">{activeCount}</span>}
      {counts.failed > 0 && <span className="shrink-0 rounded bg-red-500/15 px-1 text-[9px] leading-4 text-red-300">{counts.failed}</span>}
    </div>

    {total > 0 && <div className="mt-1 h-0.5 shrink-0 overflow-hidden rounded bg-white/[0.06]">
      <div className="h-full bg-accent transition-all" style={{ width: `${Math.round((counts.done / Math.max(1, total)) * 100)}%` }} />
    </div>}

    {tasks.length === 0
      ? <p className="px-1 pt-3 text-[9px] leading-4 text-text-muted">{t('dramaStudio.taskLogEmpty')}</p>
      : <div className="ui-scrollbar mt-1 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {tasks.map((task) => <div key={task.id}
          className={`rounded-md border px-1.5 py-1 ${
            task.status === 'failed'
              ? 'border-red-400/20 bg-red-500/[0.06]'
              : task.status === 'running'
                ? 'border-accent/25 bg-accent/[0.07]'
                : 'border-transparent bg-white/[0.025]'
          }`}>
          <div className="flex items-start gap-1">
            <StatusIcon task={task} className="mt-[2px] h-3 w-3" />
            <span className="min-w-0 flex-1">
              <span className={`block break-words text-[10px] font-medium leading-[1.3] ${
                task.status === 'canceled' ? 'text-text-muted line-through' : 'text-text-dark'
              }`} style={LINE_CLAMP_2}>{task.label}</span>
              <span className="mt-0.5 flex items-center gap-1 text-[9px] leading-3">
                <span className={task.status === 'failed' ? 'text-red-300' : 'text-text-muted'}>
                  {task.canceling && task.status === 'running' ? t('dramaStudio.taskCanceling') : t(STATUS_LABEL_KEY[task.status])}
                </span>
                {task.status === 'unknown' && task.imageReceipt && <button type="button" className="text-accent"
                  title={t('dramaStudio.imageResult.retrieveHint')} onClick={() => useDramaTaskQueue.getState().retrieveImage(task.id)}>
                  {t('dramaStudio.imageResult.retrieve')}
                </button>}
                {task.status === 'unknown' && <button type="button" className="text-amber-300"
                  title={t('dramaStudio.taskVerified')} aria-label={t('dramaStudio.taskVerified')}
                  onClick={() => {
                    if (window.confirm(t('dramaStudio.taskVerifyPrompt'))) useDramaTaskQueue.getState().acknowledge(task.id);
                  }}><Check className="h-3 w-3" /></button>}
                {['running', 'submitted', 'generating'].includes(task.status) && task.startedAt && (() => {
                  const elapsed = Math.max(0, Math.round((now - task.startedAt) / 1000));
                  return <span className={`shrink-0 tabular-nums ${elapsed >= 60 ? 'text-amber-300/80' : 'text-text-muted/80'}`}>· {elapsed}s</span>;
                })()}
                <span className="ml-auto shrink-0 tabular-nums text-text-muted">{formatClock(task.createdAt)}</span>
              </span>
              {(task.status === 'failed' || task.status === 'unknown') && task.error && (
                <span className="mt-0.5 block break-words text-[9px] leading-[1.3] text-red-300/90" style={LINE_CLAMP_2} title={humanizeDramaError(task.error)}>
                  {humanizeDramaError(task.error)}
                </span>
              )}
            </span>
          </div>
        </div>)}
      </div>}

    <div className="mt-1 flex shrink-0 items-center gap-0.5 border-t border-border-dark/60 pt-1">
      {activeCount > 0 && (paused
        ? <button type="button" title={t('dramaStudio.taskResume')} className="flex h-5 w-5 items-center justify-center rounded text-text-muted transition-colors hover:bg-white/[0.08] hover:text-white"
          onClick={() => setPaused(projectId, false)}><Play className="h-3 w-3" /></button>
        : <button type="button" title={t('dramaStudio.taskPause')} className="flex h-5 w-5 items-center justify-center rounded text-text-muted transition-colors hover:bg-white/[0.08] hover:text-white"
          onClick={() => setPaused(projectId, true)}><Pause className="h-3 w-3" /></button>)}
      {counts.retryable > 0 && <button type="button" title={t('dramaStudio.taskRetryFailed', { count: counts.retryable })}
        className="flex h-5 w-5 items-center justify-center rounded text-amber-200/80 transition-colors hover:bg-white/[0.08] hover:text-amber-200"
        onClick={() => { retryFailed(projectId); void kickDramaQueue(projectId); }}><RotateCcw className="h-3 w-3" /></button>}
      {(counts.done > 0 || counts.canceled > 0 || counts.failed > 0 || counts.unknown > 0) && <button type="button" title={t('dramaStudio.taskClear')}
        className="ml-auto flex h-5 w-5 items-center justify-center rounded text-text-muted transition-colors hover:bg-white/[0.08] hover:text-white"
        onClick={() => removeFinished(projectId)}><Trash2 className="h-3 w-3" /></button>}
    </div>
  </section>;
}
