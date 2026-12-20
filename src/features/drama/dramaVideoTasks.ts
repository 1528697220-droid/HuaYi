import { useProjectStore } from '@/stores/projectStore';
import { getDramaWorkflowNodes } from './dramaEditorService';
import { patchScene, type DramaPollResult } from './dramaStoryboardService';
import { isUnfinished, useDramaTaskQueue, type DramaTask } from './dramaTaskQueue';

export function activeSceneVideoTasks(projectId: string, items: DramaTask[], scenes: { id: string; videoJobId?: string }[] = []) {
  const jobs = new Map(scenes.map(scene => [scene.id, scene.videoJobId]));
  const tasks = new Map<string, DramaTask>();
  for (const task of items) {
    if (task.projectId !== projectId || task.kind !== 'sceneVideo' || !task.sceneId || !isUnfinished(task)) continue;
    // A restored queue may also contain an older receipt. Prefer the job the scene is polling.
    const job = jobs.get(task.sceneId);
    if (job && tasks.get(task.sceneId)?.receipt?.videoJobId === job) continue;
    tasks.set(task.sceneId, task);
  }
  return tasks;
}

export function recoverVideoTasks(projectId: string) {
  const project = useProjectStore.getState().currentProject;
  if (project?.id !== projectId) return;
  const scenes = getDramaWorkflowNodes(project).storyboard?.data.scenes ?? [];
  const queue = useDramaTaskQueue.getState();
  const tracked = activeSceneVideoTasks(projectId, queue.items, scenes);
  const adopted: DramaTask[] = [];
  for (const scene of scenes) {
    if (!scene.videoJobId) continue;
    const existing = tracked.get(scene.id);
    if (existing && (!existing.receipt || existing.receipt.videoJobId === scene.videoJobId)) continue;
    const task: DramaTask = {
      id: crypto.randomUUID(), projectId, kind: 'sceneVideo', sceneId: scene.id,
      status: scene.videoError ? 'unknown' : 'submitted', error: scene.videoError || undefined,
      label: scene.title || scene.id, createdAt: Date.now(),
      receipt: { videoJobId: scene.videoJobId, videoProviderId: scene.videoProviderId || '', videoModel: scene.videoModel || '' },
    };
    tracked.set(scene.id, task);
    adopted.push(task);
  }
  if (adopted.length) useDramaTaskQueue.setState({ items: [...queue.items, ...adopted] });
  for (const task of queue.items) {
    if (task.projectId !== projectId || task.kind !== 'sceneVideo' || !isUnfinished(task)) continue;
    const scene = scenes.find(item => item.id === task.sceneId);
    if (task.status === 'running') continue;
    if (!scene) {
      queue._finish(task.id, 'unknown');
      continue;
    }
    if (scene.videoJobId) {
      if (task.receipt && task.receipt.videoJobId !== scene.videoJobId) {
        queue._finish(task.id, 'unknown');
      } else if (!task.receipt) {
        queue._finish(task.id, scene.videoError ? 'unknown' : 'submitted', scene.videoError || undefined, {
          videoJobId: scene.videoJobId, videoModel: scene.videoModel || '', videoProviderId: scene.videoProviderId || '',
        });
      }
    } else if (task.receipt && tracked.get(scene.id)?.id === task.id) {
      patchScene(projectId, scene.id, { ...task.receipt, videoError: null });
    }
  }
}

export function recordVideoProgress(projectId: string, sceneId: string, jobId: string, result: DramaPollResult) {
  if (result === 'stale') return;
  const queue = useDramaTaskQueue.getState();
  const task = queue.items.find(item => item.projectId === projectId && item.sceneId === sceneId
    && item.receipt?.videoJobId === jobId && isUnfinished(item));
  const status = result === 'running' ? 'generating' : result;
  if (!task || task.status === status) return;
  const project = useProjectStore.getState().currentProject;
  if (project?.id !== projectId) return;
  const scene = getDramaWorkflowNodes(project).storyboard?.data.scenes.find(item => item.id === sceneId);
  if (!scene || (scene.videoJobId && scene.videoJobId !== jobId)) return;
  if (result === 'done' && (!scene.videoUrl || scene.videoJobId)) return;
  queue._finish(task.id, status, scene.videoError || undefined);
}
