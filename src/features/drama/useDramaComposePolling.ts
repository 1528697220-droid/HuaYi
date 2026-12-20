import { useEffect, useState } from 'react';
import type { DramaComposeJobRecord } from '@/features/canvas/domain/canvasNodes';
import { useAuthStore } from '@/stores/authStore';
import { hasActiveDramaComposeJob, pollDramaEpisodeComposition, recoverComposeSubmission } from './dramaComposeService';

export function useDramaComposePolling(projectId: string, jobs?: DramaComposeJobRecord[]) {
  const token = useAuthStore((state) => state.token);
  const [retrying, setRetrying] = useState(false);
  const loggedIn = Boolean(token && token !== 'dev-local-token');
  useEffect(() => {
    const active = jobs?.filter((job) => job.status === 'running') ?? [];
    setRetrying(false);
    if (!active.length || !loggedIn) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const results = await Promise.allSettled(active.map(async ({ id, jobId }) => {
        if (!jobId) recoverComposeSubmission(projectId, id);
        else if (hasActiveDramaComposeJob(projectId, jobId)) await pollDramaEpisodeComposition(projectId, jobId);
      }));
      if (stopped) return;
      const failed = results.some((result) => result.status === 'rejected');
      setRetrying(failed);
      timer = setTimeout(check, failed ? 10000 : 4000);
    };
    timer = setTimeout(check, 500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [projectId, jobs, loggedIn]);
  return { loggedIn, retrying };
}
