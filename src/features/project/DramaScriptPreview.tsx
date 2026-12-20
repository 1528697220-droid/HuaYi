import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Loader2, RefreshCw, X } from 'lucide-react';
import { UiButton, UiInput, UiPanel, UiSelect, UiTextArea } from '@/components/ui';
import { UI_CONTENT_OVERLAY_INSET_CLASS, UI_DIALOG_TRANSITION_MS } from '@/components/ui/motion';
import { useDialogTransition } from '@/components/ui/useDialogTransition';
import { DEFAULT_TEXT_MODEL_ID, listTextModels } from '@/features/canvas/models';
import { useSettingsStore } from '@/stores/settingsStore';
import { createDramaProject, getDramaAssetTemplate } from './dramaProjectService';
import { saveDramaScriptDraft, type DramaScriptDraft } from './dramaScriptDraft';
import { addDramaTemplate, exportDramaTemplate, importDramaTemplate, readDramaTemplates, type DramaTemplate } from './dramaTemplates';

interface DramaScriptPreviewProps {
  isOpen: boolean;
  draft: DramaScriptDraft;
  onClose: () => void;
  onSave: (draft: DramaScriptDraft) => void;
}

export function DramaScriptPreview({ isOpen, draft, onClose, onSave }: DramaScriptPreviewProps) {
  const { t } = useTranslation();
  const { shouldRender, isVisible } = useDialogTransition(isOpen, UI_DIALOG_TRANSITION_MS);
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const models = useMemo(() => listTextModels(customProviders, providerEnabled), [customProviders, providerEnabled]);
  const [title, setTitle] = useState(draft.title);
  const [text, setText] = useState(draft.text);
  const [modelId, setModelId] = useState(draft.model || useSettingsStore.getState().lastSelectedModelIds.text || DEFAULT_TEXT_MODEL_ID);
  const [template, setTemplate] = useState(draft.template || 'default');
  const [instructions, setInstructions] = useState(draft.instructions ?? getDramaAssetTemplate(false));
  const [showTemplate, setShowTemplate] = useState(false);
  const [favorites, setFavorites] = useState<DramaTemplate[]>([]);
  const [templateName, setTemplateName] = useState('');
  const templateFile = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const selectedModelId = models.find((model) => model.id === modelId)?.id || models[0]?.id || '';
  const close = useCallback(() => {
    abortControllerRef.current?.abort();
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(draft.title);
    setText(draft.text);
    setModelId(draft.model || useSettingsStore.getState().lastSelectedModelIds.text || DEFAULT_TEXT_MODEL_ID);
    setTemplate(draft.template || 'default');
    setInstructions(draft.instructions ?? getDramaAssetTemplate(false));
    setSaved(false);
    setError('');
    setShowTemplate(false);
    setTemplateName('');
    try { setFavorites(readDramaTemplates()); } catch { setError(t('dramaWorkbench.preview.templateError')); }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement;
    const frame = requestAnimationFrame(() => dialogRef.current?.focus());
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
      if (event.key === 'Tab') {
        const elements = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
        if (!elements?.length) return;
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKey);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [isOpen, close]);

  useEffect(() => {
    if (!isOpen) return;
    return () => abortControllerRef.current?.abort();
  }, [isOpen]);

  const currentDraft = (): DramaScriptDraft => ({ title, text, model: selectedModelId, template, instructions });
  const save = () => {
    try {
      const value = currentDraft();
      saveDramaScriptDraft(value);
      onSave(value);
      setSaved(true);
      setError('');
      return value;
    } catch {
      setError(t('dramaWorkbench.saveError'));
      return null;
    }
  };
  const confirm = async () => {
    if (busyRef.current || !text.trim()) return;
    const value = save();
    if (!value) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    busyRef.current = true;
    setBusy(true);
    setProgress('');
    const timeoutId = window.setTimeout(() => controller.abort('timeout'), 175_000);
    try {
      await createDramaProject(value, setProgress, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(t('dramaWorkbench.preview.analysisError', {
          message: reason instanceof Error ? reason.message : String(reason),
        }));
      } else if (controller.signal.reason === 'timeout') {
        setError(t('dramaWorkbench.preview.analysisTimeout'));
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      busyRef.current = false;
      setBusy(false);
    }
  };
  const changeTemplate = (value: string) => {
    setTemplate(value);
    const favorite = favorites.find((item) => item.id === value);
    setInstructions(favorite?.instructions ?? getDramaAssetTemplate(value === 'configured'));
    setTemplateName(favorite?.name ?? '');
    setSaved(false);
  };
  const selectNewFavorite = (items: DramaTemplate[]) => {
    const item = items[items.length - 1];
    setFavorites(items);
    setTemplate(item.id);
    setTemplateName(item.name);
    setInstructions(item.instructions);
    setSaved(false);
    setError('');
  };
  const importTemplate = async (file?: File) => {
    if (!file) return;
    try { selectNewFavorite(await importDramaTemplate(file)); } catch { setError(t('dramaWorkbench.preview.templateError')); }
    if (templateFile.current) templateFile.current.value = '';
  };

  if (!shouldRender) return null;
  return createPortal(
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="drama-preview-title" aria-busy={busy} tabIndex={-1}
      className={`fixed ${UI_CONTENT_OVERLAY_INSET_CLASS} z-[80] flex flex-col bg-bg-dark text-text-dark outline-none transition-opacity duration-200 ${isVisible ? 'opacity-100' : 'opacity-0'}`}>
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border-dark bg-surface-dark px-6 py-4">
        <div className="flex items-center gap-3">
          <h2 id="drama-preview-title" className="text-lg font-semibold">{t('dramaWorkbench.preview.title')}</h2>
          <span className="rounded-lg bg-accent/15 px-3 py-1 text-xs text-accent">{t(busy ? 'dramaWorkbench.preview.analyzing' : 'dramaWorkbench.preview.pending')}</span>
        </div>
        <UiButton onClick={close} aria-label={t('common.close')} className="h-8 w-8 px-0"><X className="h-5 w-5" /></UiButton>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto px-5 pt-6 lg:overflow-hidden lg:px-10">
        <div className="mx-auto grid max-w-[1500px] gap-6 pb-6 lg:h-full lg:grid-cols-[minmax(0,1fr)_340px]">
          <UiPanel className="flex min-h-[400px] flex-col overflow-hidden rounded-2xl lg:min-h-0">
            <div className="shrink-0 border-b border-border-dark p-4">
              <UiInput value={title} onChange={(event) => { setTitle(event.target.value); setSaved(false); }} disabled={busy}
                aria-label={t('dramaWorkbench.name')} placeholder={t('dramaWorkbench.namePlaceholder')}
                className="!border-transparent !bg-transparent !px-1 text-lg font-semibold" />
            </div>
            <UiTextArea value={text} onChange={(event) => { setText(event.target.value); setSaved(false); }} disabled={busy}
              aria-label={t('dramaWorkbench.preview.scriptText')}
              className="min-h-[320px] flex-1 !rounded-none !border-0 !bg-transparent p-5 text-base leading-8 focus:ring-0 lg:min-h-0" />
            <div className="shrink-0 border-t border-border-dark px-5 py-2 text-right text-xs text-text-muted">{t('dramaWorkbench.characterCount', { count: text.length })}</div>
          </UiPanel>
          <UiPanel className="h-fit rounded-2xl p-5 lg:max-h-full lg:overflow-y-auto">
            <h3 className="text-base font-semibold">{t('dramaWorkbench.preview.settings')}</h3>
            <p className="mt-2 text-sm leading-6 text-text-muted">{t('dramaWorkbench.preview.description')}</p>
            <label htmlFor="drama-analysis-model" className="mb-2 mt-6 block text-sm">{t('dramaWorkbench.preview.model')}</label>
            <UiSelect id="drama-analysis-model" value={selectedModelId} disabled={busy || models.length === 0} aria-label={t('dramaWorkbench.preview.model')}
              onChange={(event) => { setModelId(event.target.value); setSaved(false); }} className="h-11 w-full rounded-lg">
              {models.length === 0 && <option value="">{t('dramaWorkbench.preview.noModel')}</option>}
              {models.map((model) => <option key={model.id} value={model.id}>{model.displayName} · {model.providerId}</option>)}
            </UiSelect>
            <div className="mt-6 border-t border-border-dark pt-5">
              <label htmlFor="drama-asset-template" className="mb-2 block text-sm font-medium">{t('dramaWorkbench.preview.template')}</label>
              <div className="flex items-center gap-2">
                <UiSelect id="drama-asset-template" value={template} disabled={busy} aria-label={t('dramaWorkbench.preview.template')}
                  onChange={(event) => changeTemplate(event.target.value)} className="h-10 min-w-0 flex-1 rounded-lg">
                  <option value="default">{t('dramaWorkbench.preview.defaultTemplate')}</option>
                  <option value="configured">{t('dramaWorkbench.preview.configuredTemplate')}</option>
                  {favorites.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </UiSelect>
                <UiButton disabled={busy} onClick={() => setShowTemplate(!showTemplate)} aria-expanded={showTemplate} className="shrink-0 gap-1">
                  {t('dramaWorkbench.preview.more')}<ChevronDown className={`h-3 w-3 ${showTemplate ? 'rotate-180' : ''}`} />
                </UiButton>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-text-muted">
                <span>{t('dramaWorkbench.preview.templateHint')}</span>
                <UiButton disabled={busy} onClick={() => changeTemplate(template)} size="sm" variant="ghost" className="shrink-0 gap-1"><RefreshCw className="h-3 w-3" />{t('dramaWorkbench.preview.refresh')}</UiButton>
              </div>
              {showTemplate && <div className="mt-3 space-y-2">
                <UiTextArea value={instructions} disabled={busy} onChange={(event) => { setInstructions(event.target.value); setSaved(false); }}
                  aria-label={t('dramaWorkbench.preview.templateText')} className="h-44 overflow-y-auto rounded-lg text-xs leading-5" />
                <UiInput value={templateName} disabled={busy} onChange={(event) => setTemplateName(event.target.value)}
                  aria-label={t('dramaWorkbench.preview.templateName')} placeholder={t('dramaWorkbench.preview.templateName')} />
                <div className="flex flex-wrap gap-1.5">
                  <UiButton disabled={busy || !templateName.trim() || !instructions.trim()} onClick={() => {
                    try { selectNewFavorite(addDramaTemplate(templateName, instructions)); } catch { setError(t('dramaWorkbench.preview.templateError')); }
                  }}>{t('dramaWorkbench.preview.favorite')}</UiButton>
                  <UiButton disabled={busy} onClick={() => templateFile.current?.click()}>{t('dramaWorkbench.preview.importTemplate')}</UiButton>
                  <input ref={templateFile} type="file" accept=".json,application/json" className="hidden" onChange={(event) => void importTemplate(event.target.files?.[0])} />
                  <UiButton disabled={busy || !instructions.trim()} onClick={() => exportDramaTemplate(
                    templateName.trim() || t('dramaWorkbench.preview.defaultTemplate'), instructions,
                  )}>{t('dramaWorkbench.preview.exportTemplate')}</UiButton>
                </div>
              </div>}
              <p className="mt-4 rounded-xl border border-border-dark p-3 text-xs leading-5 text-text-muted">{t('dramaWorkbench.preview.templateDescription')}</p>
            </div>
          </UiPanel>
        </div>
      </main>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-border-dark bg-surface-dark px-6 py-4">
        <div className="min-w-0 flex-1 text-sm" role={error ? 'alert' : 'status'}>
          {error ? <p className="max-h-24 overflow-auto whitespace-pre-wrap text-red-400">{error}</p> :
            <span className="text-text-muted" role="status">{busy ? progress || t('dramaWorkbench.preview.progress') : saved ? t('dramaWorkbench.preview.saved') : ''}</span>}
        </div>
        <UiButton onClick={close} className="h-10 px-5 text-sm">{t('common.cancel')}</UiButton>
        <UiButton onClick={save} disabled={busy} className="h-10 px-5 text-sm">{t('common.save')}</UiButton>
        <UiButton onClick={() => void confirm()} disabled={busy || !text.trim() || !selectedModelId}
          className="h-10 gap-2 !bg-accent px-5 text-sm !text-white hover:opacity-90">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('dramaWorkbench.preview.confirm')}
        </UiButton>
      </footer>
    </div>, document.body,
  );
}
