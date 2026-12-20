import { useEffect, useMemo, useRef } from 'react';
import type { StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import { pollDramaSceneVideo } from './dramaStoryboardService';
import { recordVideoProgress } from './dramaVideoTasks';

export function useDramaVideoPolling(projectId: string, scenes: StoryboardPromptSceneItem[], isActive: () => boolean) {
  const isActiveRef = useRef(isActive);
  const scenesRef = useRef(scenes);
  isActiveRef.current = isActive;
  scenesRef.current = scenes;
  const jobSignature = useMemo(() => scenes.filter((scene) => scene.videoJobId).map((scene) => `${scene.id}:${scene.videoJobId}`).sort().join('|'), [scenes]);
  useEffect(() => {
    let cancelled = false;
    if (!jobSignature) return () => { cancelled = true; };
    const jobs = scenesRef.current.filter((scene) => scene.videoJobId).map((scene) => ({ sceneId: scene.id, jobId: scene.videoJobId! }));
    const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    void Promise.all(jobs.map(async ({ sceneId, jobId }) => {
      let attempt = 0;
      while (!cancelled && isActiveRef.current()) {
        await wait(Math.min(10000, 1800 + attempt * 500));
        if (cancelled || !isActiveRef.current()) return;
        try {
          const result = await pollDramaSceneVideo(projectId, sceneId, jobId);
          recordVideoProgress(projectId, sceneId, jobId, result);
          if (result !== 'running' && result !== 'unknown') return;
          attempt = Math.min(attempt + 1, 16);
        } catch (error) {
          if (!cancelled && attempt >= 3) recordVideoProgress(projectId, sceneId, jobId, 'unknown');
          console.warn('[DramaStoryboard] video job poll failed; will retry', { sceneId, jobId, error });
          attempt = Math.min(attempt + 1, 16);
        }
      }
    }));
    return () => { cancelled = true; };
  }, [jobSignature, projectId]);
}
