import i18n from '@/i18n';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useProjectStore } from '@/stores/projectStore';
import { isRetryProhibited, isUncertainError } from '@/features/canvas/application/generationOutcome';
import { applyDramaAssetImage, generateDramaAssetImage, regenerateDramaAssetImage, type DramaImageReceipt, type DramaRegenRequest } from './dramaAssetService';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import { ImageRejected, waitForImage } from '@/features/canvas/infrastructure/huayiImageJobs';
import { getDramaWorkflowNodes } from './dramaEditorService';
import { generateDramaStoryboardImage, patchScene, submitDramaSceneVideo } from './dramaStoryboardService';
import { sceneImageSettings, type SceneImageSettings } from './dramaSceneImageSettings';
import { forgetImageResult, imageResultAvailable, ImageResultError, prepareAssetResult, type ImageResultIssue } from './dramaImageResult';

export type DramaTaskKind = 'assetImage' | 'sceneImage' | 'sceneVideo';
export type DramaTaskStatus = 'pending' | 'running' | 'submitted' | 'generating' | 'unknown' | 'done' | 'failed' | 'canceled';
type Receipt = Awaited<ReturnType<typeof submitDramaSceneVideo>>;

export interface DramaTaskVideoSettings {
  modelId: string;
  mode: string;
  size: string;
  ratio: string;
  duration?: number;
}

export interface DramaTaskInput {
  projectId: string;
  kind: DramaTaskKind;
  /** 展示用名称，例如「顾昭 · 主图」「#3 雨夜对峙 · 视频」 */
  label: string;
  assetId?: string;
  variantId?: string;
  sceneId?: string;
  image?: SceneImageSettings;
  video?: DramaTaskVideoSettings;
  /** 「修改重生」弹窗里的自定义参数：有值时按弹窗设置生成，否则沿用素材自身设置 */
  asset?: DramaRegenRequest;
}

export interface DramaTask extends DramaTaskInput {
  imageReceipt?: DramaImageReceipt;
  imageIssue?: ImageResultIssue;
  assetRemaining?: number;
  receipt?: Receipt;
  id: string;
  status: DramaTaskStatus;
  error?: string;
  /** 正在等待当前请求结束，结束后标记为已取消 */
  canceling?: boolean;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

interface DramaTaskQueueState {
  items: DramaTask[];
  pausedProjects: Record<string, boolean>;
  enqueue: (inputs: DramaTaskInput[]) => number;
  setPaused: (projectId: string, paused: boolean) => void;
  acknowledge: (id: string) => void;
  cancelProject: (projectId: string) => void;
  cancelScenes: (projectId: string, sceneIds: string[]) => void;
  retryTask: (id: string) => void;
  retrieveImage: (id: string) => void;
  retryFailed: (projectId: string) => number;
  removeFinished: (projectId: string) => void;
  _start: (id: string) => void;
  _finish: (id: string, status: DramaTaskStatus, error?: string, receipt?: Receipt, imageIssue?: ImageResultIssue) => void;
}

export function isUnfinished(task: DramaTask) {
  return !['done', 'failed', 'canceled'].includes(task.status);
}

function limitHistory(items: DramaTask[]) {
  const history = new Set(items.filter(task => !isUnfinished(task)).slice(-120));
  return items.filter(task => isUnfinished(task) || history.has(task));
}

function restoreImageTasks(items: DramaTask[]) {
  const latest = new Map<string, DramaTask>();
  for (const task of items) {
    if (task.kind !== 'sceneImage') continue;
    const key = `${task.projectId}|${task.sceneId}`;
    const previous = latest.get(key);
    if (!previous || isUnfinished(task) || (!isUnfinished(previous)
      && (task.finishedAt ?? task.createdAt) >= (previous.finishedAt ?? previous.createdAt))) latest.set(key, task);
  }
  return items.map((task): DramaTask => {
    if (task.imageReceipt) {
      if (task.canceling) return { ...task, status: 'canceled', canceling: false, imageReceipt: undefined };
      return task.status === 'running' ? { ...task, status: 'pending' } : task;
    }
    // Older builds mislabeled a returned JIK result as a failed generation. Never bulk-resubmit it.
    const legacy = task.kind === 'sceneImage' && task.status === 'failed'
      && task.image?.model?.startsWith('jik/') && task.error === '生成结果无法解析为图片';
    if (legacy && latest.get(`${task.projectId}|${task.sceneId}`) !== task) return { ...task, status: 'canceled' };
    if (legacy || (task.imageIssue && isUnfinished(task) && !task.canceling)) {
      if (task.kind === 'assetImage') {
        return { ...task, status: 'unknown', error: i18n.t('dramaStudio.assetResultUnavailable') };
      }
      return { ...task, status: 'unknown', imageIssue: 'expired', error: i18n.t('dramaStudio.imageResult.expired') };
    }
    return task;
  });
}

// Queue order is creation order. An older failure must never overwrite a newer success.
export function retryableTaskIds(items: DramaTask[]) {
  const active = new Set<string>();
  const latest = new Map<string, DramaTask>();
  for (const task of items) {
    const key = `${task.projectId}|${taskKey(task)}`;
    if (isUnfinished(task)) active.add(key);
    latest.set(key, task);
  }
  const ids = new Set<string>();
  for (const [key, task] of latest) {
    if (active.has(key) || task.status !== 'failed' || task.imageIssue) continue;
    if (isRetryProhibited(task.error) || isUncertainError(task.error) || task.error?.includes('生成结果无法解析为图片')) continue;
    ids.add(task.id);
  }
  return ids;
}

function retryItems(items: DramaTask[], filter: (task: DramaTask) => boolean) {
  const retryable = retryableTaskIds(items);
  return items.map(task => {
    if (!retryable.has(task.id) || !filter(task)) return task;
    return { ...task, status: 'pending' as const, error: undefined, receipt: undefined,
      canceling: false, startedAt: undefined, finishedAt: undefined };
  });
}

function taskKey(task: Pick<DramaTask, 'kind' | 'assetId' | 'variantId' | 'sceneId'>): string {
  return task.kind === 'assetImage'
    ? `assetImage:${task.assetId || ''}:${task.variantId || ''}`
    : `${task.kind}:${task.sceneId || ''}`;
}

/** 已请求取消的任务：生成函数据此跳过写回，避免取消后仍然覆盖素材/分镜。 */
const canceledTaskIds = new Set<string>();

function projectIsOpen(projectId: string): boolean {
  return useProjectStore.getState().currentProject?.id === projectId;
}

function taskIsActive(taskId: string, projectId: string): boolean {
  return !canceledTaskIds.has(taskId) && projectIsOpen(projectId);
}

export function enqueueDramaTasks(inputs: DramaTaskInput[]): number {
  return useDramaTaskQueue.getState().enqueue(inputs);
}

export const useDramaTaskQueue = create<DramaTaskQueueState>()(
  persist(
    (set, get) => ({
      items: [],
      pausedProjects: {},
      enqueue: (inputs) => {
        if (!inputs.length) return 0;
        const projectId = inputs[0].projectId;
        const project = useProjectStore.getState().currentProject;
        const nodes = project && inputs.some(item => item.kind === 'sceneImage' && item.projectId === project.id)
          ? getDramaWorkflowNodes(project) : undefined;
        const workflow = nodes?.input?.data.dramaWorkflow;
        const shots = new Map(nodes?.storyboard?.data.scenes.map(scene => [scene.id, scene]));
        let added = 0;
        set((state) => {
          const activeKeys = new Set(
            state.items
              .filter(isUnfinished)
              .map((task) => `${task.projectId}|${taskKey(task)}`),
          );
          const items = [...state.items];
          for (const input of inputs) {
            const key = `${input.projectId}|${taskKey(input)}`;
            if (activeKeys.has(key)) continue;
            activeKeys.add(key);
            const scene = input.kind === 'sceneImage' && input.projectId === project?.id && input.sceneId
              ? shots.get(input.sceneId) : undefined;
            items.push({
              ...input,
              ...(scene && workflow && !input.image ? { image: sceneImageSettings(scene, workflow) } : {}),
              id: crypto.randomUUID(),
              status: 'pending',
              createdAt: Date.now(),
            });
            added += 1;
          }
          if (!added) return {};
          return { items: limitHistory(items) };
        });
        if (added) void kickDramaQueue(useProjectStore.getState().currentProjectId || projectId);
        return added;
      },
      setPaused: (projectId, paused) => {
        set(state => ({ pausedProjects: { ...state.pausedProjects, [projectId]: paused } }));
        if (!paused) void kickDramaQueue(projectId);
      },
      acknowledge: (id) => {
        const task = get().items.find(item => item.id === id);
        if (task?.status !== 'unknown' || !projectIsOpen(task.projectId)) return;
        const scene = getDramaWorkflowNodes(useProjectStore.getState().currentProject!).storyboard?.data.scenes
          .find(item => item.id === task.sceneId);
        if (scene?.videoJobId && scene.videoJobId === task.receipt?.videoJobId) {
          patchScene(task.projectId, scene.id, { videoJobId: undefined, videoProviderId: undefined, videoError: null });
        }
        get()._finish(id, 'canceled');
      },
      cancelScenes: (projectId, sceneIds) => {
        const removed = new Set(sceneIds);
        if (!removed.size) return;
        set((state) => ({
          items: state.items.filter((task) => {
            if (task.projectId !== projectId || !task.sceneId || !removed.has(task.sceneId)) return true;
            forgetImageResult(task.id);
            if (task.status === 'running') canceledTaskIds.add(task.id);
            return false;
          }),
        }));
      },
      cancelProject: (projectId) => {
        // 并发跑的时候可能有多个任务在途，全部标记取消
        get().items.forEach((task) => {
          if (task.projectId === projectId && task.status === 'running') canceledTaskIds.add(task.id);
        });
        set((state) => ({
          items: state.items.map((task) => {
            if (task.projectId !== projectId) return task;
            if (task.status === 'pending') {
              forgetImageResult(task.id);
              return { ...task, status: 'canceled' as const, finishedAt: Date.now() };
            }
            if (task.status === 'running') {
              return { ...task, canceling: true };
            }
            return task;
          }),
        }));
      },
      retryFailed: (projectId) => {
        const before = get().items;
        const items = retryItems(before, task => task.projectId === projectId);
        const count = items.filter((task, index) => task !== before[index]).length;
        set({ items });
        void kickDramaQueue(projectId);
        return count;
      },
      retryTask: (id) => {
        const target = get().items.find((task) => task.id === id);
        if (!target) return;
        set(state => ({ items: retryItems(state.items, task => task.id === id) }));
        void kickDramaQueue(target.projectId);
      },
      retrieveImage: (id) => {
        const task = get().items.find(item => item.id === id);
        if (task?.status !== 'unknown' || !projectIsOpen(task.projectId)) return;
        if (!task.imageReceipt && (task.kind !== 'sceneImage' || !task.imageIssue)) return;
        if (!task.imageReceipt && !imageResultAvailable(task)) {
          get()._finish(id, 'unknown', i18n.t('dramaStudio.imageResult.expired'), undefined, 'expired');
          return;
        }
        // Preserve imageIssue while queued: even after a restart this must never submit a new generation.
        set(state => ({ items: state.items.map(item => item.id === id
          ? { ...item, status: 'pending' as const, error: undefined, startedAt: undefined,
              imageIssue: item.imageReceipt ? 'download' as const : item.imageIssue } : item) }));
        void kickDramaQueue(task.projectId);
      },
      removeFinished: (projectId) => set((state) => ({
        // 清除历史：只保留还在排队/执行中的任务；完成、失败、取消、待核实（含报错信息）一律清掉。
        items: state.items.filter((task) => task.projectId !== projectId
          || ['pending', 'running', 'submitted', 'generating'].includes(task.status)),
      })),
      _start: (id) => set((state) => ({
        items: state.items.map((task) => (task.id === id
          ? { ...task, status: 'running' as const, error: undefined, startedAt: Date.now() }
          : task)),
      })),
      _finish: (id, status, error, receipt, imageIssue) => {
        if (status !== 'unknown') forgetImageResult(id);
        set((state) => ({
          items: limitHistory(state.items.map((task) => (task.id === id
            ? { ...task, status, error, imageIssue, receipt: receipt ?? task.receipt, canceling: false,
                imageReceipt: status === 'unknown' || status === 'pending' ? task.imageReceipt : undefined,
                finishedAt: ['done', 'failed', 'canceled'].includes(status) ? Date.now() : undefined }
            : task))),
        }));
      },
    }),
    {
      name: 'drama-task-queue-storage',
      version: 1,
      partialize: (state) => ({
        pausedProjects: state.pausedProjects,
        items: limitHistory(state.items),
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<DramaTaskQueueState> & { paused?: boolean };
        const items = restoreImageTasks(stored.items ?? []).map((task): DramaTask => {
          if (task.status !== 'running') return task;
          return { ...task, canceling: false, status: task.canceling ? 'canceled' : task.receipt ? 'submitted' : 'unknown' };
        });
        const pausedProjects = stored.pausedProjects ?? (stored.paused
          ? Object.fromEntries(items.map(task => [task.projectId, true])) : {});
        return { ...current, items: limitHistory(items), pausedProjects };
      },
    },
  ),
);

async function executeTask(task: DramaTask): Promise<Receipt | undefined> {
  const isActive = () => taskIsActive(task.id, task.projectId);
  const remember = (imageReceipt: DramaImageReceipt) => useDramaTaskQueue.setState(state => ({
    items: state.items.map(item => item.id === task.id ? { ...item, imageReceipt } : item),
  }));
  // Recovery must not resolve a new model or re-read modified prompts and submit them.
  if (task.imageReceipt) {
    const { id, model, prompt } = task.imageReceipt;
    const source = await waitForImage(id, canvasAiGateway.getGenerateImageJob, isActive, true);
    if (!isActive()) return;
    if (task.kind === 'sceneImage' && task.sceneId) {
      await generateDramaStoryboardImage(task.projectId, task.sceneId, isActive, task.image, task.id, true,
        undefined, { source, model, prompt });
    } else if (task.kind === 'assetImage' && task.assetId) {
      const image = await prepareAssetResult(source, model);
      if (!isActive()) return;
      applyDramaAssetImage(task.projectId, task.assetId, task.variantId, image, prompt, model);
      // A manual retrieval only recovers the paid image. Continue remaining slots on automatic resume.
      const remaining = (task.assetRemaining ?? task.asset?.count ?? 1) - 1;
      if (task.asset && !task.imageIssue && remaining > 0) {
        const next = { ...task, imageReceipt: undefined, assetRemaining: remaining };
        useDramaTaskQueue.setState(state => ({ items: state.items.map(item => item.id === task.id
          ? { ...item, imageReceipt: undefined, assetRemaining: remaining } : item) }));
        return executeTask(next);
      }
    } else throw new Error(i18n.t('ai.imageCheckLater'));
    return;
  }
  if (task.kind === 'assetImage') {
    if (!task.assetId) throw new Error('missing asset id');
    if (task.asset) {
      // 「修改重生」带了自己的提示词 / 模型 / 参考图，直接按弹窗设置出图
      const request = { ...task.asset, count: task.assetRemaining ?? task.asset.count };
      await regenerateDramaAssetImage(task.projectId, task.assetId, task.variantId, request, (index, total) => {
        // The previous image has been saved before the next iteration starts.
        if (index <= 1 || !isActive()) return;
        useDramaTaskQueue.setState(state => ({
          items: state.items.map(item => item.id === task.id
            ? { ...item, imageReceipt: undefined, assetRemaining: total - index + 1 } : item),
        }));
      }, isActive, remember);
      return;
    }
    await generateDramaAssetImage(task.projectId, task.assetId, task.variantId, isActive, remember);
    return;
  }
  if (task.kind === 'sceneImage') {
    if (!task.sceneId) throw new Error('missing scene id');
    await generateDramaStoryboardImage(task.projectId, task.sceneId, isActive, task.image, task.id, !!task.imageIssue, remember);
    return;
  }
  if (!task.sceneId) throw new Error('missing scene id');
  const project = useProjectStore.getState().currentProject;
  if (!project || project.id !== task.projectId) throw new Error('project closed');
  const { storyboard } = getDramaWorkflowNodes(project);
  const scene = storyboard?.data.scenes.find((item) => item.id === task.sceneId);
  if (!scene) throw new Error('scene missing');
  if (scene.videoJobId) return { videoJobId: scene.videoJobId, videoProviderId: scene.videoProviderId || '', videoModel: scene.videoModel || '' };
  if (!task.video) throw new Error('missing video settings');
  return submitDramaSceneVideo(task.projectId, task.sceneId, task.video.modelId, task.video.mode,
    task.video.size, task.video.ratio, task.video.duration, isActive);
}

/** 同时最多跑几个任务：单条生成互不阻塞，又不会一次把接口打爆 */
const MAX_CONCURRENT_TASKS = 3;
let activeCount = 0;
let pumping = false;

async function runQueuedTask(projectId: string, task: DramaTask): Promise<void> {
  let status: DramaTaskStatus = 'done';
  let error: string | undefined;
  let receipt: Receipt | undefined;
  let imageIssue: ImageResultIssue | undefined;
  try {
    receipt = await executeTask(task);
    if (canceledTaskIds.has(task.id)) status = 'canceled';
    else if (receipt) status = 'submitted';
    else if (!projectIsOpen(projectId)) {
      status = 'unknown';
      if (imageResultAvailable(task)) imageIssue = 'download';
      error = imageIssue ? i18n.t('dramaStudio.imageResult.download') : i18n.t('ai.unknownSubmission');
    }
  } catch (reason) {
    status = canceledTaskIds.has(task.id) ? 'canceled' : 'failed';
    error = reason instanceof Error ? reason.message : String(reason);
    const remote = useDramaTaskQueue.getState().items.find(item => item.id === task.id)?.imageReceipt;
    if (status === 'failed' && remote) {
      if (!(reason instanceof ImageRejected)) {
        status = 'unknown';
        if (reason instanceof ImageResultError) error = i18n.t('dramaStudio.imageResult.save');
      }
    } else if (status === 'failed' && (reason instanceof ImageResultError || task.imageIssue || imageResultAvailable(task))) {
      status = 'unknown';
      imageIssue = reason instanceof ImageResultError ? reason.issue : 'save';
      error = task.kind === 'assetImage' ? i18n.t('dramaStudio.assetResultUnavailable') : i18n.t(`dramaStudio.imageResult.${imageIssue}`);
    } else if (status === 'failed' && (isUncertainError(error)
      || error === i18n.t('ai.unknownSubmission'))) {
      status = 'unknown';
      if (task.kind === 'sceneImage') error = i18n.t('dramaStudio.imageUnconfirmed');
    }
  } finally {
    if (status === 'unknown' && !projectIsOpen(projectId)
      && useDramaTaskQueue.getState().items.some(item => item.id === task.id && item.imageReceipt)) {
      status = 'pending';
      imageIssue = task.imageIssue;
      error = undefined;
    }
    canceledTaskIds.delete(task.id);
    activeCount -= 1;
    useDramaTaskQueue.getState()._finish(task.id, status, error, receipt, imageIssue);
    // 有任务结束就继续补位，保证队列不会停在一半
    const currentId = useProjectStore.getState().currentProjectId;
    if (currentId) void kickDramaQueue(currentId);
  }
}

/** 启动队列里的待办：最多同时 MAX_CONCURRENT_TASKS 个，其余继续排队。重复调用会被忽略。 */
export async function kickDramaQueue(projectId: string): Promise<void> {
  if (pumping) return;
  if (!projectIsOpen(projectId)) return;
  pumping = true;
  try {
    for (;;) {
      const state = useDramaTaskQueue.getState();
      if (state.pausedProjects[projectId]) break;
      if (!projectIsOpen(projectId)) break;
      if (activeCount >= MAX_CONCURRENT_TASKS) break;
      const next = state.items.find((task) => task.projectId === projectId && task.status === 'pending');
      if (!next) break;
      state._start(next.id);
      activeCount += 1;
      void runQueuedTask(projectId, next);
    }
  } finally {
    pumping = false;
  }
}
