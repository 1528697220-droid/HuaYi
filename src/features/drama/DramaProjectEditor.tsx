import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DramaImageQuality } from './DramaImageQuality';
import { DramaAssistant } from './DramaAssistant';
import { DramaJikImagePrice } from './DramaJikImagePrice';
import { ArrowLeft, Check, ChevronDown, FileUp, FolderOpen, Layers, Loader2, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { UiButton, UiInput, UiModal, UiPanel, UiSelect, UiTextArea } from '@/components/ui';
import { useProjectStore, type Project } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { findAvailableMediaModel, getTextModel, listImageModels, listTextModels, listVideoModels, resolveImageModelResolutions } from '@/features/canvas/models';
import { ProviderModelSelect } from '@/features/canvas/ui/ProviderModelSelect';
import { NodeSimpleModelSelect } from '@/features/canvas/ui/NodeSimpleModelSelect';
import { DramaAssetSection, DRAMA_ASSET_TYPES } from './DramaAssetSection';
import { getDramaAssetTemplate } from '@/features/project/dramaProjectService';
import { isPreviousPrompt } from '@/features/canvas/previousPromptDefaults';
import { DramaStoryboard } from './DramaStoryboard';
import { DramaRoleReviewBar } from './DramaRoleReviewBar';
import { analyzeDramaEpisodeAssets, analyzeProjectStoryboard, dramaAssetId, getDramaWorkflowNodes, matchDramaSegments, migrateDramaCreatureAssets, patchDramaWorkflow, repairDramaEpisodes, repairEpisodeRoles, splitPastedScript, syncDramaSegments, type DramaWorkflow } from './dramaEditorService';
import { readDramaText } from '@/features/project/readDramaText';
import { uploadDramaAssetImage, type DramaImageTarget } from './dramaAssetService';
import { uploadDramaStoryboardImage } from './dramaStoryboardService';
import { nudgeAfterNativeDialog, type DramaPickedImage } from './dramaImagePicker';
import { DramaComposePanel } from './DramaComposePanel';
import { useDramaComposePolling } from './useDramaComposePolling';
import { useDramaVideoPolling } from './useDramaVideoPolling';
import { DramaEpisodePicker } from './DramaEpisodePicker';
import type { DramaScriptEpisode } from '@/features/canvas/domain/canvasNodes';
import { DRAMA_WORKFLOW_STYLE_PRESETS, DramaWorkflowStyleSelector, normalizeDramaStylePrompt } from '@/features/canvas/application/workflowStyle';
import { humanizeDramaError } from './dramaErrorMessage';
import { DramaTaskLog } from './DramaTaskLog';
import { enqueueDramaTasks, kickDramaQueue, useDramaTaskQueue } from './dramaTaskQueue';
import { recoverVideoTasks } from './dramaVideoTasks';

export function DramaProjectEditor({ project, onOpenCanvas, onCloseProject }: {
  project: Project; onOpenCanvas: () => void; onCloseProject: () => void;
}) {
  const { t } = useTranslation();
  const workflowNodes = getDramaWorkflowNodes(project);
  const input = workflowNodes.input!;
  const workflow = input.data.dramaWorkflow!;
  const assets = workflowNodes.assets?.data.assetsList || [];
  const episodes = workflowNodes.episodes?.data.segments || [];
  const projectScenes = workflowNodes.storyboard?.data.scenes || [];
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const setGlobalMediaOutputDefaults = useSettingsStore((state) => state.setGlobalMediaOutputDefaults);
  const lastTextModelId = useSettingsStore((state) => state.lastSelectedModelIds?.text);
  const imageModels = useMemo(() => listImageModels(customProviders, providerEnabled), [customProviders, providerEnabled]);
  const textModels = useMemo(() => listTextModels(customProviders, providerEnabled), [customProviders, providerEnabled]);
  const videoModels = useMemo(() => listVideoModels(customProviders, providerEnabled), [customProviders, providerEnabled]);
  const imageModel = findAvailableMediaModel(imageModels, workflow.imageModel);
  const resolutions = imageModel ? resolveImageModelResolutions(imageModel, imageModel.defaultExtraParams) : [];
  const [title, setTitle] = useState(input.data.scriptTitle || project.name);
  const [scriptEpisodes, setScriptEpisodes] = useState<DramaScriptEpisode[]>(() => (
    workflow.scriptEpisodes?.length
      ? workflow.scriptEpisodes
      : episodes.length
        ? episodes.map((segment) => ({ id: segment.id, title: segment.title, text: segment.text }))
        : [{ id: 'ep-1', title: t('dramaStudio.episodeN', { n: 1 }), text: input.data.scriptText }]
  ));
  const [activeScriptEpisodeId, setActiveScriptEpisodeId] = useState(workflow.activeScriptEpisodeId || workflow.scriptEpisodes?.[0]?.id || episodes[0]?.id || 'ep-1');
  const activeScriptEpisode = scriptEpisodes.find((episode) => episode.id === activeScriptEpisodeId) || scriptEpisodes[0];
  const segmentsByEpisode = useMemo(() => matchDramaSegments(scriptEpisodes, episodes), [scriptEpisodes, episodes]);
  const activeSegment = activeScriptEpisode && segmentsByEpisode.get(activeScriptEpisode.id);
  const segmentId = activeSegment?.id;
  const historyId = segmentId ?? activeScriptEpisode.id;
  const report = workflow.episodeAnalysis?.find(item => item.episodeId === historyId);
  // 旧版聊天没有集号，保留在第一集，切换或删除剧集时不再漂移。
  useEffect(() => {
    if (!workflow.assistantMessages?.some(m => !m.episodeId)) return;
    const firstId = segmentsByEpisode.get(scriptEpisodes[0].id)?.id ?? scriptEpisodes[0].id;
    patchDramaWorkflow(project.id, { assistantMessages: workflow.assistantMessages.map(m =>
      m.episodeId ? m : { ...m, episodeId: firstId }) });
  }, [project.id, workflow.assistantMessages, scriptEpisodes, segmentsByEpisode]);
  const scenes = useMemo(() => segmentId ? projectScenes.filter((scene) => scene.segmentId === segmentId) : [], [projectScenes, segmentId]);
  const analysisHistory = workflowNodes.storyboard?.data.analysisHistory?.filter((record) => record.episodeId === segmentId);
  const composeJobs = workflow.composeJobs?.filter((job) => job.episodeId === segmentId) || [];
  const composeStatus = useDramaComposePolling(project.id, workflow.composeJobs);
  const [textModel, setTextModel] = useState(input.data.model || textModels.find(item => item.id === lastTextModelId)?.id || textModels[0]?.id || '');
  const analysisModel = textModels.length ? getTextModel(textModel, customProviders, providerEnabled) : undefined;
  const libraryTemplate = useMemo(() => getDramaAssetTemplate(true), [aiWorkflowRules]);
  const storedTemplate = workflow.analysisTemplate ?? '';
  const savedTemplate = !workflow.analysisTemplateMode && (isPreviousPrompt('assets', storedTemplate)
    || storedTemplate.trim() === libraryTemplate.trim()) ? '' : storedTemplate;
  const templateMode = workflow.analysisTemplateMode ?? (savedTemplate.trim() ? 'saved' : 'shared');
  const analysisTemplate = templateMode === 'shared' ? libraryTemplate
    : templateMode === 'saved' ? savedTemplate : workflow.analysisTemplateDraft ?? '';
  const canAnalyze = templateMode === 'shared' || (templateMode === 'saved' && !!analysisTemplate.trim());
  const [showAnalysisTemplate, setShowAnalysisTemplate] = useState(templateMode !== 'shared');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [reviewedSegment, setReviewedSegment] = useState<string>();
  const [pendingEpisodeDelete, setPendingEpisodeDelete] = useState<{ id: string; title: string; shotCount: number; analysisCount: number; hasScript: boolean; hasJobs: boolean; hasMessages: boolean } | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [errorOpen, setErrorOpen] = useState(false);
  useEffect(() => {
    setStatus('');
    setError('');
  }, [activeScriptEpisode.id]);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setErrorOpen(false); setCopied(false); }, [error]);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (workflow.step === 'style') patchDramaWorkflow(project.id, { step: 'assets' });
  }, [project.id, workflow.step]);
  // 旧项目里的「生物」素材并入「道具」，写回一次后不再出现生物分类
  useEffect(() => { migrateDramaCreatureAssets(project.id); }, [project.id]);
  // 老项目：集号带「｜」等分隔符时识别不出来，整本剧本被当成一集，这里按新规则修一次。
  // 修完把本地剧本状态一起换掉，否则界面还显示旧的一集（且会被 onBlur 写回数据库）。
  useEffect(() => {
    if (!repairDramaEpisodes(project.id)) return;
    const current = useProjectStore.getState().currentProject;
    const repaired = (current ? getDramaWorkflowNodes(current).episodes?.data.segments : []) || [];
    if (!repaired.length) return;
    const items = repaired.map(({ id, title, text }) => ({ id, title, text }));
    setScriptEpisodes(items);
    setActiveScriptEpisodeId(items[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);
  // 重新打开项目时，把上次没跑完的队列接着跑（暂停状态则等用户点继续）
  useEffect(() => {
    recoverVideoTasks(project.id);
    const hasPending = useDramaTaskQueue.getState().items
      .some((task) => task.projectId === project.id && task.status === 'pending');
    if (hasPending) void kickDramaQueue(project.id);
  }, [project.id]);
  const isActive = () => mounted.current && useProjectStore.getState().currentProjectId === project.id;
  useDramaVideoPolling(project.id, projectScenes, isActive);
  const patch = (value: Partial<DramaWorkflow>) => patchDramaWorkflow(project.id, value);
  const persistEpisodes = (items: DramaScriptEpisode[], activeId: string, changes?: { removedSegmentId?: string; setup?: string }) => {
    syncDramaSegments(project.id, items, { activeId, title, model: textModel, ...changes });
  };
  const commitDraft = () => {
    persistEpisodes(scriptEpisodes, activeScriptEpisode.id);
    const store = useProjectStore.getState();
    if (store.currentProjectId === project.id && title.trim() && title.trim() !== store.currentProject?.name) {
      store.renameProject(project.id, title.trim());
    }
  };
  const updateEpisodeText = (text: string) => {
    const id = activeScriptEpisode?.id;
    if (!id) return;
    const next = scriptEpisodes.map((episode) => (episode.id === id ? { ...episode, text } : episode));
    setScriptEpisodes(next);
    persistEpisodes(next, id);
  };
  const selectEpisode = (id: string) => {
    setActiveScriptEpisodeId(id);
    patch({ activeScriptEpisodeId: id });
  };
  const addEpisode = () => {
    const id = `ep-${Date.now()}`;
    let n = scriptEpisodes.length + 1;
    while (scriptEpisodes.some((episode) => episode.title === t('dramaStudio.episodeN', { n }))) n++;
    const next = [...scriptEpisodes, { id, title: t('dramaStudio.episodeN', { n }), text: '' }];
    setScriptEpisodes(next);
    setActiveScriptEpisodeId(id);
    persistEpisodes(next, id);
  };
  const performDeleteEpisode = (id: string) => {
    if (scriptEpisodes.length <= 1) return;
    const removedSegmentId = segmentsByEpisode.get(id)?.id || id;
    const next = scriptEpisodes.filter((episode) => episode.id !== id);
    const nextActiveId = activeScriptEpisode?.id === id ? next[0].id : activeScriptEpisode?.id || next[0].id;
    setScriptEpisodes(next);
    setActiveScriptEpisodeId(nextActiveId);
    persistEpisodes(next, nextActiveId, { removedSegmentId });
    useDramaTaskQueue.getState().cancelScenes(project.id, projectScenes.filter((scene) => scene.segmentId === removedSegmentId).map((scene) => scene.id));
    setPendingEpisodeDelete(null);
  };
  // 空白集直接删；已经分析出分镜/资产的集先确认一次，避免误删
  const deleteEpisode = (id: string) => {
    if (scriptEpisodes.length <= 1) return;
    const index = scriptEpisodes.findIndex((episode) => episode.id === id);
    const removed = scriptEpisodes[index];
    const targetId = segmentsByEpisode.get(id)?.id || id;
    const shotCount = projectScenes.filter((scene) => scene.segmentId === targetId).length;
    const analysisCount = (workflowNodes.storyboard?.data.analysisHistory || []).filter((record) => record.episodeId === targetId).length;
    // 剧本正文也算内容：只有真正空白（没正文、没分镜、没分析记录）的集才直接删
    const hasScript = Boolean((removed?.text || '').trim());
    const hasJobs = Boolean(workflow.composeJobs?.some((job) => job.episodeId === targetId));
    const hasMessages = Boolean(workflow.assistantMessages?.some(m => m.episodeId === targetId)
      || workflow.episodeAnalysis?.some(item => item.episodeId === targetId));
    if (!hasMessages && !hasScript && shotCount === 0 && analysisCount === 0 && !hasJobs) {
      performDeleteEpisode(id);
      return;
    }
    setPendingEpisodeDelete({ id, title: removed?.title || '', shotCount, analysisCount, hasScript, hasJobs, hasMessages });
  };
  const scriptFileInput = useRef<HTMLInputElement>(null);
  // 导入的如果是整本多集剧本（含「第1集｜…」这类标题），直接按集拆开，
  // 而不是把整本塞进当前这一集——否则分镜会拿别的集去分析。
  const applyScriptText = (text: string) => {
    const split = splitPastedScript(text);
    if (!split) { updateEpisodeText(text); return false; }
    const items = split.episodes.map((episode) => ({ ...episode, id: crypto.randomUUID() }));
    setScriptEpisodes(items);
    setActiveScriptEpisodeId(items[0].id);
    persistEpisodes(items, items[0].id, { setup: split.setup });
    return true;
  };
  const importScript = async (file?: File) => {
    if (!file || running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setStatus(t('dramaStudio.importing'));
    try {
      const text = (await readDramaText(file)).replace(/\r\n/g, '\n').trim();
      if (!isActive()) return;
      if (!text) throw new Error(t('dramaStudio.importEmpty'));
      if (!activeScriptEpisode) throw new Error(t('dramaStudio.importFailed'));
      const splitted = applyScriptText(text);
      if (mounted.current) setStatus(splitted
        ? t('dramaStudio.importedEpisodes', { name: file.name, count: splitPastedScript(text)?.episodes.length ?? 0 })
        : t('dramaStudio.importedScript', { name: file.name, count: text.length }));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (mounted.current) setError(message && message !== 'Unsupported file' ? message : t('dramaStudio.importUnsupported'));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
      if (scriptFileInput.current) scriptFileInput.current.value = '';
    }
  };
  const analyzeCurrentEpisode = () => {
    const episode = activeScriptEpisode;
    if (!episode) return;
    let result = { added: 0, skipped: 0 };
    void execute(async () => {
      commitDraft();
      result = await analyzeDramaEpisodeAssets(project.id, {
        episodeId: segmentId ?? episode.id, title: episode.title, text: episode.text, model: textModel,
        template: analysisTemplate || undefined, instructions: analysisTemplate,
        setup: workflow.setupScript,
      }, (message) => { if (mounted.current) setStatus(message); }, isActive);
      if (isActive()) setReviewedSegment(segmentId ?? episode.id);
    }, () => t('dramaStudio.episodeAnalyzed', { title: episode.title, added: result.added, skipped: result.skipped }));
  };
  const selectTemplate = (mode: NonNullable<DramaWorkflow['analysisTemplateMode']>, draft = '') => {
    patch({ analysisTemplateMode: mode, analysisTemplate: savedTemplate, analysisTemplateDraft: draft });
    setShowAnalysisTemplate(true);
  };
  const go = (step: DramaWorkflow['step']) => {
    if (running.current) return;
    setStatus('');
    setError('');
    patch({ step });
  };
  const execute = async (action: () => Promise<void>, doneMessage?: () => string) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try { await action(); if (isActive()) setStatus(doneMessage?.() ?? ''); }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { running.current = false; if (mounted.current) setBusy(false); }
  };
  // 单条生成走队列：不再占用全局 busy，角色/场景/道具可以同时点、同时生成
  const enqueueAssetImage = (assetId: string, variantId?: string) => {
    const asset = assets.find((item, index) => dramaAssetId(item, index) === assetId);
    const variant = asset?.variants?.find((item) => item.id === variantId);
    const added = enqueueDramaTasks([{
      projectId: project.id,
      kind: 'assetImage',
      assetId,
      variantId,
      label: [asset?.name || t('dramaStudio.assetMissing'), variant?.title || t('dramaStudio.taskAssetImage')]
        .filter(Boolean).join(' · '),
    }]);
    setError('');
    setStatus(added ? t('dramaStudio.taskQueued', { count: added }) : t('dramaStudio.taskDuplicated'));
  };
  const runImage = (assetId: string, variantId?: string, file?: DramaPickedImage) => {
    if (!file) {
      enqueueAssetImage(assetId, variantId);
      return;
    }
    void execute(async () => {
      setStatus(t('dramaStudio.uploading'));
      await uploadDramaAssetImage(project.id, assetId, file, variantId, isActive);
    });
  };
  const generateGroup = (targets: DramaImageTarget[]) => {
    const byId = new Map(assets.map((asset, index) => [dramaAssetId(asset, index), asset]));
    const added = enqueueDramaTasks(targets.map((target) => {
      const asset = byId.get(target.assetId);
      const variant = asset?.variants?.find((item) => item.id === target.variantId);
      return {
        projectId: project.id,
        kind: 'assetImage' as const,
        assetId: target.assetId,
        variantId: target.variantId,
        label: [asset?.name || t('dramaStudio.assetMissing'), variant?.title || t('dramaStudio.taskAssetImage')]
          .filter(Boolean).join(' · '),
      };
    }));
    setError('');
    setStatus(added ? t('dramaStudio.taskQueued', { count: added }) : t('dramaStudio.taskDuplicated'));
  };
  const sceneLabel = (sceneId: string, kind: 'image' | 'video') => {
    const index = scenes.findIndex((scene) => scene.id === sceneId);
    return `#${index + 1} ${scenes[index]?.title || ''} · ${t(kind === 'image' ? 'dramaStudio.taskSceneImage' : 'dramaStudio.taskSceneVideo')}`;
  };
  const enqueueSceneImage = (sceneId: string) => {
    const added = enqueueDramaTasks([{ projectId: project.id, kind: 'sceneImage', sceneId, label: sceneLabel(sceneId, 'image') }]);
    setError('');
    setStatus(added ? t('dramaStudio.taskQueued', { count: added }) : t('dramaStudio.taskDuplicated'));
    return added > 0;
  };
  const jump = (type: string) => {
    setFilter(type);
    go('assets');
  };
  const steps: Exclude<DramaWorkflow['step'], 'style'>[] = ['script', 'assets', 'storyboard', 'compose'];
  const activeStep = workflow.step === 'style' ? 'assets' : workflow.step;
  const mainRef = useRef<HTMLElement>(null);
  const [visibleAsset, setVisibleAsset] = useState('');
  useEffect(() => {
    const main = mainRef.current;
    if (!main || workflow.step !== 'assets' || filter !== 'all') return;
    const sections = DRAMA_ASSET_TYPES.map(type => ({ type, node: main.querySelector('#drama-' + type) }));
    const update = () => {
      const view = main.getBoundingClientRect();
      let current = '';
      let mostVisible = 0;
      for (const { type, node } of sections) {
        if (!node) continue;
        const rect = node.getBoundingClientRect();
        const height = Math.min(view.bottom, rect.bottom) - Math.max(view.top, rect.top);
        if (height > mostVisible) {
          current = type;
          mostVisible = height;
        }
      }
      setVisibleAsset(current);
    };
    const observer = new ResizeObserver(update);
    observer.observe(main);
    if (main.firstElementChild) observer.observe(main.firstElementChild);
    for (const { node } of sections) if (node) observer.observe(node);
    main.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      main.removeEventListener('scroll', update);
    };
  }, [workflow.step, filter]);
  const activeShortcut = activeStep === 'assets' ? (filter === 'all' ? visibleAsset : filter) : activeStep;
  const shortcutProps = (key: string) => ({
    disabled: busy,
    'aria-current': activeShortcut === key ? 'location' as const : undefined,
    className: activeShortcut === key ? '!bg-accent/40 !text-white ring-1 ring-inset ring-accent' : '',
  });
  const stylePromptText = normalizeDramaStylePrompt(workflow.stylePrompt);
  const selectedDramaStyle = DRAMA_WORKFLOW_STYLE_PRESETS.find((style) => style.prompt === stylePromptText)
    || { id: stylePromptText ? 'custom' : '', label: stylePromptText ? t('dramaStudio.customStyle') : '', prompt: stylePromptText };
  // 供应商常常回一整页 HTML 报错，先压成人能看懂的一句话再显示
  const readableError = error ? humanizeDramaError(error) : '';
  return <div className="drama-project-workspace absolute inset-0 flex min-h-0 flex-col bg-bg-dark text-text-dark">
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border-dark px-5">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <UiButton onClick={onCloseProject} className="shrink-0 gap-1"><ArrowLeft className="h-3.5 w-3.5" />{t('dramaStudio.home')}</UiButton>
        <h1 className="min-w-0 truncate text-base font-semibold">{project.name}</h1>
        <DramaEpisodePicker items={scriptEpisodes} activeId={activeScriptEpisode?.id || ''} disabled={busy}
          onSelect={selectEpisode} onAdd={addEpisode} onDelete={deleteEpisode} />
      </div>
      <nav className="flex shrink-0 items-center gap-2" aria-label={t('dramaStudio.quickJump')}>
        {DRAMA_ASSET_TYPES.map((type) => <UiButton key={type} {...shortcutProps(type)} onClick={() => jump(type)}>{t(`dramaStudio.types.${type}`)}</UiButton>)}
        <UiButton {...shortcutProps('storyboard')} onClick={() => go('storyboard')}>{t('dramaStudio.steps.storyboard')}</UiButton>
      </nav>
      <div className="flex flex-1 items-center justify-end gap-2">
        {isTauri() && <UiButton disabled={busy} title="打开本机生成素材文件夹"
          onClick={() => void invoke('open_generated_media_folder').catch(reason => setError(reason instanceof Error ? reason.message : String(reason)))}
          className="shrink-0 gap-2"><FolderOpen className="h-4 w-4" />打开资源库</UiButton>}
        <UiButton disabled={busy} onClick={onOpenCanvas} className="shrink-0 gap-2"><Layers className="h-4 w-4" />{t('dramaStudio.openCanvas')}</UiButton>
      </div>
    </header>
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[100px] shrink-0 flex-col border-r border-border-dark p-2 md:w-[138px] md:p-3 xl:w-[clamp(138px,6vw_+_86px,300px)]">
        <div className="shrink-0">
          <p className="px-2 py-3 text-xs text-text-muted">{t('dramaStudio.workflow')}</p>
          {steps.map((step, index) => <button key={step} disabled={busy} onClick={() => go(step)}
            className={`mb-2 flex w-full items-center gap-2 rounded-xl px-2 py-3 text-sm transition-colors disabled:opacity-50 ${activeStep === step ? 'bg-accent/20 text-[#e5deff]' : 'text-text-muted hover:bg-surface-dark'}`}>
            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${index <= steps.indexOf(activeStep) ? 'bg-accent/25 text-[#e5deff]' : 'border border-border-dark'}`}>{index < steps.indexOf(activeStep) ? <Check className="h-3 w-3" /> : index + 1}</span>
            {t(`dramaStudio.steps.${step}`)}</button>)}
        </div>
        <DramaTaskLog projectId={project.id} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
      <main ref={mainRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 xl:py-8">
        <div className={`w-full ${workflow.step === 'script' ? 'flex h-full min-h-0 flex-col' : 'space-y-5'}`}>
          {activeSegment && workflowNodes.assets && activeStep !== 'compose'
            && (activeStep !== 'script' || assets.length || scenes.length || reviewedSegment === activeSegment.id) &&
            <DramaRoleReviewBar key={activeSegment.id} episode={activeSegment} scenes={scenes} assets={assets} busy={busy}
              dismissedSignature={workflow.roleReviewDismissals?.find(item => item.episodeId === activeSegment.id)?.signature}
              onRepair={names => {
                const { added, linked } = repairEpisodeRoles(project.id, activeSegment.id, names);
                if (added && activeStep === 'assets') setFilter('role');
                setError('');
                setStatus(t('dramaStudio.roleReview.done', { added, linked }));
              }}
              onDismiss={signature => patch({
                roleReviewDismissals: [
                  ...(workflow.roleReviewDismissals || []).filter(item => item.episodeId !== activeSegment.id),
                  { episodeId: activeSegment.id, signature },
                ],
              })} />}
          {workflow.step === 'assets' && <>
            <h2 className="text-xl font-semibold">{t('dramaStudio.assetsTitle')}</h2>
            <UiPanel className="drama-major-panel rounded-2xl p-5"><h3 className="mb-4 text-sm font-semibold">{t('dramaStudio.globalSettings')}</h3>
              <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
                <div className="space-y-2 text-xs text-text-muted"><span className="block">{t('dramaStudio.shortDramaStyle')}</span>
                  <DramaWorkflowStyleSelector className="w-full" buttonClassName="!h-9 !w-full !max-w-none !justify-start !gap-1.5 !rounded-lg !border-[rgba(153,168,201,0.2)] !bg-white/[0.045] !px-3 !text-xs !text-text-dark !shadow-none"
                    value={selectedDramaStyle} onChange={(style) => patch({ stylePrompt: style.prompt })} />
                </div>
                <label className="space-y-2 text-xs text-text-muted"><span>{t('dramaStudio.imageModel')}</span><ProviderModelSelect className="w-full" value={imageModel?.id || ''} disabled={busy}
                  placeholder={t('dramaStudio.chooseImageModel')} placeholderDisabled models={imageModels} onChange={(modelId) => {
                    const model = imageModels.find((item) => item.id === modelId);
                    if (model) {
                      const preferredRatio = model.aspectRatios.some((item) => item.value === useSettingsStore.getState().globalMediaOutputDefaults.imageAspectRatio)
                        ? useSettingsStore.getState().globalMediaOutputDefaults.imageAspectRatio
                        : model.aspectRatios.find((item) => item.value === '16:9')?.value || model.defaultAspectRatio;
                      const preferredSize = resolveImageModelResolutions(model, model.defaultExtraParams).find((item) => item.value === useSettingsStore.getState().globalMediaOutputDefaults.imageResolution)?.value
                        || model.defaultResolution;
                      patch({ imageModel: model.id, imageOptions: {}, size: preferredSize, aspectRatio: preferredRatio });
                      setLastSelectedModelId('image', model.id);
                    }
                  }} /></label>
                <label className="space-y-2 text-xs text-text-muted"><span>{t('dramaStudio.resolution')}</span><UiSelect className="w-full" disabled={busy || !imageModel} value={resolutions.find((item) => item.value === workflow.size)?.value || imageModel?.defaultResolution || ''} onChange={(event) => { patch({ size: event.target.value }); setGlobalMediaOutputDefaults({ imageResolution: event.target.value }); }}>{resolutions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</UiSelect></label>
                <label className="space-y-2 text-xs text-text-muted"><span>{t('dramaStudio.aspectRatio')}</span><UiSelect className="w-full" disabled={busy || !imageModel} value={imageModel?.aspectRatios.find((item) => item.value === workflow.aspectRatio)?.value || imageModel?.defaultAspectRatio || ''} onChange={(event) => { patch({ aspectRatio: event.target.value }); setGlobalMediaOutputDefaults({ imageAspectRatio: event.target.value }); }}>{imageModel?.aspectRatios.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</UiSelect></label>
                <DramaImageQuality model={imageModel} options={workflow.imageOptions} disabled={busy}
                  onChange={imageOptions => patch({ imageOptions })} />
                {imageModel && <DramaJikImagePrice model={imageModel} size={workflow.size} />}
              </div>
            </UiPanel>
            <div className="flex flex-wrap gap-2"><UiButton onClick={() => setFilter('all')} className={filter === 'all' ? 'border-accent bg-accent/30 text-white' : ''}>{t('dramaStudio.allAssets', { count: assets.length })}</UiButton>
              {DRAMA_ASSET_TYPES.map((type) => <UiButton key={type} onClick={() => setFilter(type)} className={filter === type ? 'border-accent bg-accent/30 text-white' : ''}>{t(`dramaStudio.types.${type}`)} <span className="ml-2 text-text-muted">{assets.filter((asset) => asset.type === type).length}</span></UiButton>)}</div>
            {DRAMA_ASSET_TYPES.filter((type) => filter === 'all' || filter === type).map((type) => <DramaAssetSection key={type} projectId={project.id} type={type} assets={assets} busy={busy} groupSettings={workflowNodes.assets?.data.assetGroupSettings?.[type]} globalModelId={workflow.imageModel} imageModels={imageModels} runImage={runImage} generateGroup={generateGroup} runTask={execute} isActive={isActive} />)}
            <div className="flex justify-end"><UiButton onClick={() => go('storyboard')} disabled={busy} variant="primary">{t('dramaStudio.nextStoryboard')}</UiButton></div>
          </>}
          {workflow.step === 'script' && <>
            <UiPanel className="drama-major-panel flex min-h-0 flex-1 flex-col gap-3 rounded-2xl p-5">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-semibold">{t('dramaStudio.scriptTitle')}</h2>
                <div className="ml-auto flex items-center gap-2">
                  <input ref={scriptFileInput} type="file" accept=".txt,.md,.markdown,.text,.docx,.pdf" className="sr-only"
                    onChange={(event) => { void nudgeAfterNativeDialog(); void importScript(event.target.files?.[0]); }} />
                  <UiButton disabled={busy} className="gap-1.5" title={t('dramaStudio.importScriptHint')}
                    onClick={() => scriptFileInput.current?.click()}>
                    <FileUp className="h-3.5 w-3.5" />{t('dramaStudio.importScript')}
                  </UiButton>
                </div>
              </div>
              <UiInput aria-label={t('dramaWorkbench.name')} value={title} onChange={(event) => {
                const nextTitle = event.target.value;
                setTitle(nextTitle);
                syncDramaSegments(project.id, scriptEpisodes, {
                  activeId: activeScriptEpisode.id, model: textModel, title: nextTitle,
                });
              }} disabled={busy}
                onBlur={() => { if (!running.current) commitDraft(); }} />
              <UiTextArea rows={18} className="min-h-[260px] w-full flex-1 resize-none" value={activeScriptEpisode?.text || ''}
                placeholder={t('dramaStudio.scriptPlaceholder')}
                onChange={(event) => updateEpisodeText(event.target.value)} disabled={busy} aria-label={t('dramaStudio.scriptTitle')} />

              <div className="grid gap-4 border-t border-border-dark pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_auto]">
                <label className="space-y-2 text-xs text-text-muted">
                  <span className="block">{t('dramaStudio.analysisModel')}</span>
                  {/* 用画布节点里同款的文本模型选择 chip：供应商图标 + 模型名 + 供应商 + 两栏面板 */}
                  {analysisModel ? <NodeSimpleModelSelect models={textModels} selectedModel={analysisModel} onModelChange={(modelId) => {
                    setTextModel(modelId);
                    setLastSelectedModelId('text', modelId);
                    syncDramaSegments(project.id, scriptEpisodes, { activeId: activeScriptEpisode.id, title, model: modelId });
                  }}
                    showProviderName
                    chipClassName="!h-9 !min-h-9 !rounded-lg !px-3 !gap-2 !border-[color:var(--ui-border-soft)] !bg-[var(--ui-surface-field)]"
                    modelChipClassName="!w-auto !justify-start !shrink-0"
                    iconClassName="h-4 w-4"
                    modelTextClassName="text-xs font-medium leading-none"
                    providerTextClassName="text-xs leading-none text-text-muted" />
                    : <div className="flex h-9 items-center rounded-lg border border-[color:var(--ui-border-soft)] px-3 text-xs text-text-muted">{t('dramaWorkbench.preview.noModel')}</div>}
                </label>
                <div className="space-y-2 text-xs text-text-muted">
                  <span className="block">{t('dramaStudio.sharedTemplate')}</span>
                  <div className="flex items-center gap-2">
                    <UiSelect className="h-9 min-w-0 flex-1" disabled={busy} value={templateMode}
                      aria-label={t('dramaStudio.sharedTemplate')}
                      onChange={(event) => {
                        const mode = event.target.value as NonNullable<DramaWorkflow['analysisTemplateMode']>;
                        if (mode === 'shared') {
                          patch({ analysisTemplateMode: 'shared' });
                          setShowAnalysisTemplate(false);
                        } else if (mode === 'custom') {
                          selectTemplate('custom', '');
                        } else {
                          patch({ analysisTemplateMode: 'saved' });
                          setShowAnalysisTemplate(true);
                        }
                      }}>
                      <option value="shared">{t('dramaStudio.sharedTemplateBuiltin')}</option>
                      <option value="custom">{t('dramaStudio.sharedTemplateCustom')}</option>
                      {savedTemplate.trim() && <option value="saved">{t('dramaStudio.savedAssetTemplate')}</option>}
                    </UiSelect>
                    <UiButton className="shrink-0 gap-1" disabled={busy} aria-expanded={showAnalysisTemplate} onClick={() => setShowAnalysisTemplate((value) => !value)}>
                      {t('dramaStudio.more')}<ChevronDown className={`h-3 w-3 transition-transform ${showAnalysisTemplate ? 'rotate-180' : ''}`} />
                    </UiButton>
                    <UiButton size="sm" variant="ghost" className="shrink-0 gap-1" disabled={busy} title={t('dramaStudio.sharedTemplateHint')}
                      onClick={() => { patch({ analysisTemplateMode: 'shared' }); setShowAnalysisTemplate(true); }}>
                      <RefreshCw className="h-3 w-3" />{t('dramaStudio.refresh')}
                    </UiButton>
                  </div>
                </div>
                <div className="flex h-full items-end justify-end">
                  <UiButton variant="primary" className="h-9 shrink-0 px-4" disabled={busy || !canAnalyze || !activeScriptEpisode?.text.trim() || !analysisModel?.providerId} onClick={analyzeCurrentEpisode}>{t('dramaStudio.analyzeEpisode')}</UiButton>
                </div>
              </div>
              {showAnalysisTemplate && <div className="space-y-2">
                <UiTextArea rows={12} value={analysisTemplate} disabled={busy} aria-label={t('dramaStudio.sharedTemplateText')}
                  placeholder={templateMode === 'custom' ? t('dramaStudio.assetTemplatePlaceholder') : undefined}
                  className="text-[11px] leading-5" onChange={(event) => selectTemplate('custom', event.target.value)} />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UiButton size="sm" className="gap-1" disabled={busy || templateMode !== 'custom' || !analysisTemplate.trim()} onClick={() => patch({
                      analysisTemplate: analysisTemplate.trim(),
                      analysisTemplateMode: 'saved',
                      analysisTemplateDraft: '',
                    })}>
                      <Check className="h-3 w-3" />{t(templateMode === 'custom' && savedTemplate.trim() ? 'dramaStudio.replaceAssetTemplate' : 'dramaStudio.saveAssetTemplate')}
                    </UiButton>
                    <UiButton size="sm" variant="ghost" className="gap-1" disabled={busy} onClick={() => patch({ analysisTemplateMode: 'shared', analysisTemplateDraft: '' })}>
                      <RotateCcw className="h-3 w-3" />{t('dramaStudio.resetToLibrary')}
                    </UiButton>
                  </div>
                  <span className="text-[10px] text-text-muted">{t('dramaStudio.sharedTemplateChars', { count: analysisTemplate.trim().length })}</span>
                </div>
              </div>}

            </UiPanel>
          </>}
          {workflow.step === 'storyboard' && <DramaStoryboard key={activeScriptEpisode?.id} projectId={project.id} currentEpisode={activeSegment} scenes={scenes} assets={assets}
            analysisHistory={analysisHistory} busy={busy} runTask={execute}
            models={textModels} initialModel={workflowNodes.storyboard?.data.model || input.data.model}
            storyboardRule={workflow.storyboardRule}
            presetSettings={{ items: workflow.storyboardPresets ?? [], save: items => patch({ storyboardPresets: items }) }}
            onStoryboardRule={(value) => patch({ storyboardRule: value.trim() ? value : undefined })}
            videoModels={videoModels} videoModelId={workflow.videoModel} videoMode={workflow.videoMode} videoSize={workflow.videoSize}
            videoAspectRatio={workflow.videoAspectRatio}
            imageModels={imageModels} storyboardImageModel={workflow.storyboardImageModel}
            storyboardImageSize={workflow.storyboardImageSize} defaultImageSize={workflow.size}
            imageOptions={workflow.storyboardImageModel ? workflow.storyboardImageOptions : workflow.imageOptions}
            storyboardImageAspectRatio={workflow.storyboardImageAspectRatio}
            defaultImageModel={workflow.imageModel} defaultImageAspectRatio={workflow.aspectRatio}
            onImageSettings={(settings) => patch(settings)}
            onVideoSettings={(settings) => {
              patch(settings);
              setGlobalMediaOutputDefaults({
                ...(settings.videoSize ? { videoResolution: settings.videoSize } : {}),
                ...(settings.videoAspectRatio && settings.videoAspectRatio !== 'adaptive' && settings.videoAspectRatio !== 'auto'
                  ? { videoAspectRatio: settings.videoAspectRatio } : {}),
              });
            }}
            onAnalyze={(ids, model) => void execute(() => analyzeProjectStoryboard(project.id, ids, model,
              (message) => { if (isActive()) setStatus(message); }, isActive))}
            onGenerateImage={enqueueSceneImage}
            onUploadImage={(sceneId, file) => void execute(async () => {
              const pending = useDramaTaskQueue.getState().items.find(task => task.projectId === project.id
                && task.sceneId === sceneId && task.kind === 'sceneImage' && task.status === 'unknown' && task.imageIssue);
              await uploadDramaStoryboardImage(project.id, sceneId, file, isActive);
              if (pending && isActive()) useDramaTaskQueue.getState().acknowledge(pending.id);
            })}
            onGenerateImages={(sceneIds) => {
              const indexById = new Map(scenes.map((scene, index) => [scene.id, index]));
              const added = enqueueDramaTasks(sceneIds.map((sceneId) => ({
                projectId: project.id,
                kind: 'sceneImage' as const,
                sceneId,
                label: `#${(indexById.get(sceneId) ?? 0) + 1} ${scenes.find((scene) => scene.id === sceneId)?.title || ''} · ${t('dramaStudio.taskSceneImage')}`,
              })));
              setError('');
              setStatus(added ? t('dramaStudio.taskQueued', { count: added }) : t('dramaStudio.taskDuplicated'));
            }}
            onGenerateVideos={(requests) => {
              const added = enqueueDramaTasks(requests.map(({ sceneId, video }) => ({
                projectId: project.id,
                kind: 'sceneVideo' as const,
                sceneId,
                video,
                label: sceneLabel(sceneId, 'video'),
              })));
              setError('');
              setStatus(added ? '' : t('dramaStudio.taskDuplicated'));
            }} />}
          {workflow.step === 'compose' && <DramaComposePanel key={activeScriptEpisode?.id} episodes={scriptEpisodes} episodeId={activeScriptEpisode?.id || ''}
            projectId={project.id} segmentId={segmentId} aspectRatio={workflow.storyboardImageAspectRatio || workflow.aspectRatio} {...composeStatus}
            onSelectEpisode={selectEpisode} scenes={scenes} jobs={composeJobs} />}
        </div>
      </main>
      <aside className="flex max-h-[65vh] shrink-0 flex-col gap-4 overflow-y-auto border-border-dark p-3 lg:max-h-none lg:w-[clamp(300px,14vw_+_146px,640px)] lg:border-l lg:p-4">
        <h2 className="hidden items-center gap-2 text-sm font-semibold lg:flex"><Sparkles className="h-4 w-4" />{t('dramaStudio.analysisTitle')}</h2>
        <UiPanel className="drama-major-panel hidden shrink-0 rounded-xl p-4 lg:block"><p className="mb-3 text-sm">{t(report?.wholeScript ? 'dramaStudio.reportWhole' : report ? 'dramaStudio.analysisComplete' : 'dramaStudio.analysisEmpty')}</p><div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-text-muted">
          {DRAMA_ASSET_TYPES.map((type) => <div key={type} className="flex justify-between gap-2"><span>{t(`dramaStudio.types.${type}`)}</span><span>{type === 'creature' ? 0 : report?.[type] ?? 0}</span></div>)}
          <div className="flex justify-between gap-2"><span>{t('dramaStudio.steps.storyboard')}</span><span>{scenes.length}</span></div>
          <div className="flex justify-between gap-2"><span>{t('dramaStudio.reportAdded')}</span><span>{report?.added ?? 0}</span></div>
          <div className="flex justify-between gap-2"><span>{t('dramaStudio.reportSkipped')}</span><span>{report?.skipped ?? 0}</span></div>
        </div></UiPanel>
        <DramaAssistant key={historyId} episodeId={historyId} projectId={project.id} workflow={workflow} models={textModels} initialModel={textModel}
          episode={activeScriptEpisode?.text || ''} scenes={scenes} busy={busy} isActive={isActive} />
      </aside>
      </div>
    </div>
    <UiModal isOpen={Boolean(pendingEpisodeDelete)} zIndex={200} title={t('dramaStudio.deleteEpisodeConfirmTitle')}
      onClose={() => setPendingEpisodeDelete(null)}
      footer={<div className="flex justify-end gap-2">
        <UiButton onClick={() => setPendingEpisodeDelete(null)}>{t('common.cancel')}</UiButton>
        <UiButton variant="primary" className="!bg-red-500 !text-white hover:!bg-red-400"
          onClick={() => { if (pendingEpisodeDelete) performDeleteEpisode(pendingEpisodeDelete.id); }}>{t('dramaStudio.deleteEpisodeConfirmDelete')}</UiButton>
      </div>}>
      <p className="text-sm leading-6 text-text-muted">
        {t('dramaStudio.deleteEpisodeConfirmDesc', {
          title: pendingEpisodeDelete?.title || '',
          content: [
            pendingEpisodeDelete?.hasMessages ? t('dramaStudio.deleteEpisodeMessages') : '',
            pendingEpisodeDelete?.hasScript ? t('dramaStudio.deleteEpisodeText') : '',
            pendingEpisodeDelete?.shotCount ? t('dramaStudio.deleteEpisodeShots', { count: pendingEpisodeDelete.shotCount }) : '',
            pendingEpisodeDelete?.analysisCount ? t('dramaStudio.deleteEpisodeAnalysis', { count: pendingEpisodeDelete.analysisCount }) : '',
            pendingEpisodeDelete?.hasJobs ? t('dramaStudio.deleteEpisodeCompositions') : '',
          ].filter(Boolean).join('、'),
        })}
      </p>
    </UiModal>
    {(status || error || busy) && <div role={error ? 'alert' : 'status'} className={`flex shrink-0 items-start gap-2 border-t border-border-dark px-5 py-3 text-xs ${error ? 'text-red-400' : 'text-text-muted'}`}>
      {busy && <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" />}
      <span className={`min-w-0 flex-1 whitespace-pre-wrap break-all ${error && errorOpen ? 'max-h-40 overflow-y-auto' : ''}`}
        style={error && !errorOpen ? { maxHeight: '3.6rem', overflow: 'hidden' } : undefined}>{error ? readableError : status}</span>
      {error && readableError.length > 160 && <>
        <button type="button" className="shrink-0 underline-offset-2 hover:underline" onClick={() => setErrorOpen((value) => !value)}>
          {errorOpen ? t('dramaStudio.errorCollapse') : t('dramaStudio.errorExpand', { count: readableError.length })}
        </button>
        <button type="button" className="shrink-0 hover:underline" onClick={() => {
          navigator.clipboard?.writeText(error).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});
        }}>{copied ? t('nodeToolbar.copied') : t('nodeToolbar.copy')}</button>
      </>}
    </div>}
  </div>;
}
