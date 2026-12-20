import i18n from '@/i18n';
import { useCanvasStore, type CanvasNode, type CanvasNodeData } from '@/stores/canvasStore';
import { useProjectStore, projectSaves } from '@/stores/projectStore';
import type { GenerationJobStatus } from '@/commands/ai';
import { CANVAS_NODE_TYPES as types } from '../domain/canvasNodes';
import { isUncertainError } from './generationOutcome';

type Patch = Partial<CanvasNodeData>;
type Receipt = { requestId: string; ids: string[]; providerId: string; expected: number };
const running = new Set<string>();
const jobNodes = new Set<string>([types.imageEdit, types.exportImage, types.videoGen,
  types.audioGen, types.textGen, types.storyboardGen]);
const keyFor = (project: string, canvas: string, node: string) =>
  `huayi:submission:${JSON.stringify([project, canvas, node])}`;

function readReceipt(key: string): Receipt | undefined {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? undefined; }
  catch { return undefined; }
}

function receiptPatch({ ids, providerId, expected }: Receipt): Patch {
  const unknown = ids.length < expected;
  return {
    generationProviderId: providerId, generationJobId: ids[0] ?? null, generationJobIds: ids,
    generationExpectedResultCount: expected, isGenerating: !!ids.length,
    generationUnconfirmed: unknown,
    generationError: ids.length ? null : i18n.t('ai.unknownSubmission'),
    generationErrorDetails: unknown && ids.length
      ? i18n.t('ai.partialSubmission', { received: ids.length, missing: expected - ids.length }) : null,
  };
}

export function restoreSubmissionNodes(projectId: string, canvasId: string, nodes: CanvasNode[]) {
  return nodes.map(node => {
    const data = node.data;
    if (!jobNodes.has(node.type) || (!data.isGenerating && !data.generationUnconfirmed)
      || data.generationJobId || running.has(String(data.generationRequestId))) return node;
    const saved = readReceipt(keyFor(projectId, canvasId, node.id));
    if (!data.isGenerating && (!saved?.ids?.length || saved.requestId !== data.generationRequestId)) return node;
    const patch = saved && saved.requestId === data.generationRequestId && Array.isArray(saved.ids)
      ? receiptPatch(saved)
      : { isGenerating: false, generationUnconfirmed: true, generationError: i18n.t('ai.unknownSubmission') };
    return { ...node, data: { ...data, ...patch } as CanvasNodeData };
  });
}

export function beginSubmission(nodeId: string, providerId: string, initial: Patch, expected = 1) {
  const project = useProjectStore.getState().currentProject;
  const node = useCanvasStore.getState().nodes.find(item => item.id === nodeId);
  if (!project || !node || !providerId || node.data.isGenerating || node.data.generationJobId) return null;
  if (node.data.generationUnconfirmed && !window.confirm(i18n.t('ai.confirmResubmit'))) return null;
  const { id: projectId, activeCanvasId: canvasId } = project;
  const requestId = crypto.randomUUID();
  const key = keyFor(projectId, canvasId, nodeId);
  const receipt: Receipt = { requestId, ids: [], providerId, expected };
  const remember = () => {
    try { localStorage.setItem(key, JSON.stringify(receipt)); }
    catch (error) { console.warn('Could not cache job receipt', error); }
  };
  const write = (patch: Patch, start = false) => {
    const store = useProjectStore.getState();
    if (store.currentProjectId !== projectId) return false;
    if (store.currentProject?.activeCanvasId !== canvasId) {
      return store.patchInactiveGeneration(projectId, canvasId, nodeId, requestId, patch);
    }
    const target = useCanvasStore.getState().nodes.find(item => item.id === nodeId);
    if (!target || (!start && target.data.generationRequestId !== requestId)) return false;
    useCanvasStore.getState().updateNodeData(nodeId, patch, { recordHistory: false });
    const state = useCanvasStore.getState();
    store.saveCurrentProject(state.nodes, state.edges, state.currentViewport, state.history, { immediate: true });
    return true;
  };
  running.add(requestId);
  remember();
  write({ ...initial, generationRequestId: requestId, generationUnconfirmed: false, generationUnconfirmedJobIds: [],
    generationJobId: null, generationJobIds: [], isGenerating: true }, true);
  const progress = (ids: string[]) => {
    const saved = readReceipt(key);
    if (saved && saved.requestId !== requestId) return;
    receipt.ids = [...new Set(ids.filter(Boolean))];
    remember();
  };
  const timeout = setTimeout(() => {
    running.delete(requestId);
    write(receiptPatch(receipt));
  }, 120000);
  const finish = (patch: Patch) => {
    clearTimeout(timeout);
    running.delete(requestId);
    const ids = Array.isArray(patch.generationJobIds) && patch.generationJobIds.length
      ? patch.generationJobIds : patch.generationJobId ? [String(patch.generationJobId)] : [];
    if (ids.length) progress(ids);
    const unknown = !patch.generationError || patch.generationError === i18n.t('ai.unknownSubmission')
      || isUncertainError(patch.generationError);
    const result = receipt.ids.length ? { ...patch, ...receiptPatch(receipt) }
      : { ...patch, isGenerating: false, generationUnconfirmed: unknown,
          ...(unknown ? { generationError: i18n.t('ai.unknownSubmission') } : {}) };
    if (write(result)) void projectSaves.flush(projectId).then(ok => {
      if (ok && readReceipt(key)?.requestId === requestId) localStorage.removeItem(key);
    });
  };
  return { progress, finish };
}

export async function submitBatch(count: number, submit: () => Promise<string>, progress: (ids: string[]) => void) {
  const slots: string[] = [];
  const outcomes = await Promise.allSettled(Array.from({ length: count }, async (_, index) => {
    const jobId = (await submit()).trim();
    if (!jobId) throw new Error(i18n.t('ai.unknownSubmission'));
    slots[index] = jobId;
    progress(slots.filter(Boolean));
  }));
  const ids = [...new Set(slots.filter(Boolean))];
  if (!ids.length) {
    const failures = outcomes.filter(item => item.status === 'rejected');
    throw failures.find(item => isUncertainError(item.reason))?.reason
      ?? failures[0]?.reason ?? new Error(i18n.t('ai.unknownSubmission'));
  }
  return ids;
}

export async function pollUniqueJobs(ids: string[], poll: (id: string) => Promise<GenerationJobStatus>) {
  return Promise.all([...new Set(ids)].map(async id => {
    try { return await poll(id); } catch { return null; }
  }));
}
