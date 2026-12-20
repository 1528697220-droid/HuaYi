import type { StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import { isUnfinished, type DramaTask } from './dramaTaskQueue';

// A retry reuses its original queue position. Active work takes priority over newer history.
export function sceneImageTasks(projectId: string, items: DramaTask[]) {
  const tasks = new Map<string, DramaTask>();
  for (const task of items) {
    if (task.projectId !== projectId || task.kind !== 'sceneImage' || !task.sceneId) continue;
    const previous = tasks.get(task.sceneId);
    if (previous && !isUnfinished(task) && (isUnfinished(previous)
      || (previous.finishedAt ?? previous.createdAt) > (task.finishedAt ?? task.createdAt))) continue;
    tasks.set(task.sceneId, task);
  }
  return tasks;
}

export function canQueueSceneImage(scene: StoryboardPromptSceneItem, task?: DramaTask) {
  return !(task && isUnfinished(task)) && Boolean(scene.prompt.trim() || scene.shots?.some(line => line.trim()));
}
