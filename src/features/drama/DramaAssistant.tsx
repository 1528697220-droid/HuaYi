import { episodeMessages } from './dramaEpisodeReport';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Copy, MessageSquareText, Replace, Send } from 'lucide-react';
import { UiButton, UiPanel, UiSelect, UiTextArea } from '@/components/ui';
import type { StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import { ProviderModelSelect, type ProviderModelOption } from '@/features/canvas/ui/ProviderModelSelect';
import { askDramaAssistant, extractDramaSceneVideoPrompt, rewriteSceneFrame } from './dramaAssistantService';
import { cleanAssistantReply } from './dramaAssistantText';
import { patchDramaWorkflow, type DramaWorkflow } from './dramaEditorService';
import { humanizeDramaError } from './dramaErrorMessage';
import { applyDramaScenePrompt, applyDramaSceneVideoPrompt, editableVideoPrompt } from './dramaStoryboardService';

interface Props {
  projectId: string;
  workflow: DramaWorkflow;
  episode: string;
  episodeId?: string;
  scenes: StoryboardPromptSceneItem[];
  models: ProviderModelOption[];
  initialModel: string;
  isActive: () => boolean;
  busy: boolean;
}

export function DramaAssistant({ projectId, workflow, episode, episodeId, scenes, models, initialModel, isActive, busy }: Props) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [applying, setApplying] = useState<{ id: string; mode: 'replace' | 'frame' } | null>(null);
  const sending = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const model = models.find(item => item.id === (workflow.assistantModel || initialModel))?.id || models[0]?.id || '';
  const messages = episodeMessages(workflow, episodeId).map(message => message.role === 'assistant' && !message.report
    ? { ...message, text: cleanAssistantReply(message.text) } : message);
  const lastMessageId = messages[messages.length - 1]?.id;
  const index = Math.max(0, scenes.findIndex(scene => scene.id === targetId));
  const target = scenes[index];
  const title = target ? '#' + (index + 1) + ' ' + target.title : '';

  useEffect(() => {
    if (log.current) {
      const last = log.current.lastElementChild;
      log.current.scrollTop = last && messages[messages.length - 1]?.report
        ? log.current.scrollTop + last.getBoundingClientRect().top - log.current.getBoundingClientRect().top - 8
        : log.current.scrollHeight;
    }
  }, [lastMessageId, expanded]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const send = async () => {
    const question = draft.trim();
    if (!question || sending.current || applying || !model || !isActive()) return;
    const explicit = /^第\s*(\d+)\s*(?:个)?(?:分镜|镜)/u.exec(question);
    const selected = explicit ? scenes[Number(explicit[1]) - 1] : target;
    if (explicit && !selected) { setError(t('dramaStudio.sceneMissing')); return; }
    if (selected) setTargetId(selected.id);
    sending.current = true;
    setWaiting(true);
    setError('');
    setDraft('');
    try {
      await askDramaAssistant({ projectId, model, question, episode, episodeId, sceneId: selected?.id, isActive });
    } catch (cause) {
      if (isActive()) {
        setDraft(question);
        setError(humanizeDramaError(cause instanceof Error ? cause.message : String(cause)));
      }
    } finally {
      sending.current = false;
      if (isActive()) setWaiting(false);
    }
  };
  const applyScenePrompt = async (messageId: string, text: string) => {
    if (!target || !isActive() || applying) return;
    const message = messages.find(item => item.id === messageId);
    if (!message || (message.sceneId && message.sceneId !== target.id)) return;
    setApplying({ id: messageId, mode: 'frame' });
    setError('');
    try {
      if (!model) throw new Error(t('dramaWorkbench.preview.noModel'));
      const prompt = [text, message.videoDraft].filter(Boolean).join('\n').trim();
      if (!prompt) throw new Error(t('dramaStudio.assistantNoPrompt'));
      const currentScene = scenes.find(scene => scene.id === target.id);
      if (!currentScene) throw new Error(t('dramaStudio.sceneMissing'));
      const rewritten = await rewriteSceneFrame(projectId, target.id, model, prompt, isActive);
      if (!rewritten || !isActive()) return;
      applyDramaScenePrompt(projectId, target.id, rewritten, currentScene.prompt);
      setNotice(t('dramaStudio.frameApplied', { title }));
    } catch (cause) {
      if (isActive()) setError(humanizeDramaError(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      if (isActive()) setApplying(null);
    }
  };
  const apply = async (messageId: string, text: string, mode: 'replace') => {
    if (!target || !isActive() || applying) return;
    const message = messages.find(item => item.id === messageId);
    if (!message || (message.sceneId && message.sceneId !== target.id)) return;
    if (!model && !message.videoDraft) { setError(t('dramaWorkbench.preview.noModel')); return; }
    setApplying({ id: messageId, mode });
    setError('');
    try {
      const shotText = message.videoDraft || await extractDramaSceneVideoPrompt({ projectId, model, sceneId: target.id, reply: text, isActive });
      if (!shotText || !isActive()) return;
      applyDramaSceneVideoPrompt(projectId, target.id, shotText, mode, editableVideoPrompt(target));
      setNotice(t('dramaStudio.assistantApplied', { title }));
    } catch (cause) {
      if (isActive()) setError(humanizeDramaError(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      if (isActive()) setApplying(null);
    }
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(t('nodeToolbar.copied'));
    } catch { setError(t('dramaStudio.assistantCopyFailed')); }
  };
  const action = 'flex items-center gap-1 rounded border border-border-dark px-1.5 py-1 text-[11px] text-text-muted hover:text-text-dark disabled:opacity-50';
  const heading = <><MessageSquareText className="h-4 w-4" />{t('dramaStudio.assistantTitle')}</>;
  return <UiPanel className="drama-major-panel flex flex-col rounded-xl p-3 lg:min-h-[390px] lg:flex-1">
    <h3 className="hidden items-center gap-2 text-sm font-semibold lg:flex">{heading}</h3>
    <button type="button" className="flex w-full items-center gap-2 text-sm font-semibold lg:hidden"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{heading}
      <ChevronDown className={expanded ? 'ml-auto h-4 w-4 rotate-180' : 'ml-auto h-4 w-4'} />
    </button>
    <div className={(expanded ? 'flex' : 'hidden') + ' mt-3 min-h-0 flex-1 flex-col gap-2 lg:flex'}>
      {target && <label className="flex items-center gap-2 text-[11px] text-text-muted">
        <span className="shrink-0">{t('dramaStudio.assistantTarget')}</span>
        <UiSelect className="!h-8 min-w-0 flex-1 !text-xs" value={target.id} disabled={waiting || !!applying}
          onChange={event => setTargetId(event.target.value)}>
          {scenes.map((scene, i) => <option key={scene.id} value={scene.id}>#{i + 1} {scene.title}</option>)}
        </UiSelect>
      </label>}
      <div ref={log} role="log" className="h-56 min-h-24 space-y-2 overflow-y-auto rounded-lg bg-bg-dark/55 p-2 lg:h-auto lg:flex-1">
        {!messages.length && <p className="px-1 py-2 text-xs leading-5 text-text-muted">{t('dramaStudio.assistantHint')}</p>}
        {messages.map(message => <div key={message.id} className={'rounded-lg p-2 text-sm leading-5 ' +
          (message.role === 'user' ? 'ml-4 bg-accent/10' : 'bg-surface-dark')}>
          <p className="mb-1 text-[11px] text-text-muted">{t(message.role === 'user' ? 'dramaStudio.you' : 'dramaStudio.assistantTitle')}</p>
          {!message.report && message.role === 'assistant' && message.text.length > 260
            ? <details><summary className="cursor-pointer [overflow-wrap:anywhere]">{message.text.slice(0, 100)}… <span className="text-accent">{t('dramaStudio.expandReply')}</span></summary>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text.slice(100)}</p></details>
            : <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text || t('dramaStudio.emptyAssistantReply')}</p>}
          {message.videoDraft && <details className="mt-2">
            <summary className="cursor-pointer text-accent">{t('dramaStudio.previewDraft')}</summary>
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{message.videoDraft}</p>
          </details>}
          {message.role === 'assistant' && <div className="mt-2 flex flex-wrap gap-1 border-t border-border-dark pt-2">
            {target && !message.report && message.text && (!message.sceneId || message.sceneId === target.id) && <>
              <button type="button" className={action} disabled={busy || waiting || !!applying} onClick={() => void applyScenePrompt(message.id, message.text)}>
                <Replace size={11} />{t(applying?.id === message.id && applying.mode === 'frame' ? 'dramaStudio.rewritingFrame' : 'dramaStudio.assistantRewrite')}</button>
              <button type="button" className={action} disabled={busy || waiting || !!applying} onClick={() => void apply(message.id, message.text, 'replace')}>
                <Replace size={11} />{t(applying?.id === message.id && applying.mode === 'replace' ? 'dramaStudio.assistantExtracting' : 'dramaStudio.assistantApplyReplace')}</button>
            </>}
            <button type="button" className={action} onClick={() => void copy(message.videoDraft || message.text)}><Copy size={11} />{t('nodeToolbar.copy')}</button>
          </div>}
        </div>)}
      </div>
      {notice && <p role="status" className="truncate text-xs text-emerald-400">{notice}</p>}
      <ProviderModelSelect ariaLabel={t('dramaStudio.assistantModel')} models={models} value={model} disabled={waiting || !models.length}
        placeholder={model ? undefined : t('dramaWorkbench.preview.noModel')} onChange={assistantModel => patchDramaWorkflow(projectId, { assistantModel })} />
      <UiTextArea rows={4} className="shrink-0" value={draft} disabled={waiting} aria-label={t('dramaStudio.assistantInput')}
        placeholder={t('dramaStudio.assistantPlaceholder')} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void send();
          }
        }} />
      {error && <p role="alert" className="max-h-20 overflow-auto break-words text-xs text-red-300">{error}</p>}
      <UiButton variant="primary" className="w-full shrink-0 gap-2" disabled={waiting || !!applying || !model || !draft.trim()} onClick={() => void send()}>
        <Send size={14} />{t(waiting ? 'dramaStudio.assistantWaiting' : 'dramaStudio.send')}
      </UiButton>
    </div>
  </UiPanel>;
}
