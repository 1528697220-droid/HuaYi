import i18n from '@/i18n';
import { createComposeMp4JobApi, getComposeMp4JobApi } from '@/api/composeApi';
import { ApiError } from '@/api/http';
import { useAuthStore } from '@/stores/authStore';
import { useProjectStore } from '@/stores/projectStore';
import { buildComposeProjectManifest, type ComposeProjectManifest } from '@/features/canvas/workflow/composeManifest';
import { isScriptInputNode, type DramaComposeJobRecord, type StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import { getDramaWorkflowNodes, updateDramaNodes } from './dramaEditorService';
import { parseDramaDurationSeconds } from './dramaStoryboardService';

export const MAX_COMPOSE_SHOTS = 80;

export function composeVideoSource(scene: StoryboardPromptSceneItem): string {
  for (const value of [scene.remoteVideoUrl, scene.videoUrl]) {
    if (!value || !/^https?:\/\//i.test(value)) continue;
    try {
      const url = new URL(value);
      if (!url.username && !url.password && !/^(?:asset\.localhost|localhost|127\.0\.0\.1|\[::1\])$/i.test(url.hostname)) return value;
    } catch { /* Try the alternate URL. */ }
  }
  return '';
}

const resolutions = new Map([
  ['9:16', '1080x1920'], ['16:9', '1920x1080'], ['1:1', '1080x1080'],
  ['4:3', '1440x1080'], ['3:4', '1080x1440'], ['21:9', '2520x1080'],
]);

export function resolveComposeOutput(ratio?: string) {
  const aspectRatio = ratio && resolutions.has(ratio) ? ratio : '9:16';
  return { aspectRatio, resolution: resolutions.get(aspectRatio)! };
}

export function buildDramaEpisodeManifest(projectId: string, episodeId: string, aspectRatio: string): ComposeProjectManifest {
  const project = useProjectStore.getState().currentProject;
  if (!project || project.id !== projectId) throw new Error(i18n.t('dramaStudio.projectClosed'));
  const { episodes, storyboard } = getDramaWorkflowNodes(project);
  const episode = episodes?.data.segments.find((item) => item.id === episodeId);
  if (!episode || !storyboard) throw new Error(i18n.t('dramaStudio.missingStoryboardNodes'));
  const scenes = storyboard.data.scenes.filter((scene) => scene.segmentId === episodeId);
  if (!scenes.length) throw new Error(i18n.t('dramaStudio.noEpisodeShots'));
  if (scenes.length > MAX_COMPOSE_SHOTS) throw new Error(i18n.t('dramaStudio.composeLimit', { count: MAX_COMPOSE_SHOTS }));
  const videoUrls = scenes.map(composeVideoSource);
  const missing = videoUrls.filter((url) => !url);
  if (missing.length) throw new Error(i18n.t('dramaStudio.episodeVideosMissing', { count: missing.length }));
  // 时长写法可能是 "8秒" / "约 8 秒" / "0-4s"，统一按秒解析，解析不出来退回 4 秒
  const timelineDetails = scenes.map((scene) => parseDramaDurationSeconds(scene.duration, 4));
  const manifest = buildComposeProjectManifest({
    texts: [], images: [], videos: videoUrls, audios: [], projectSettings: [], scripts: [], shotPrompts: [],
    dialogues: [],
  }, resolveComposeOutput(aspectRatio));
  let startSeconds = 0;
  manifest.timeline = manifest.timeline.map((item, index) => {
    const durationSeconds = timelineDetails[index] ?? 4;
    const updated = { ...item, startSeconds, durationSeconds, keepVideoAudio: true };
    startSeconds += durationSeconds;
    return updated;
  });
  manifest.assets.videos = videoUrls;
  manifest.ffmpegPlan = [
    `1. 按分镜顺序合并 ${videoUrls.length} 个已生成的视频。`,
    `2. 输出比例 ${manifest.recommendedOutput.aspectRatio}，分辨率 ${manifest.recommendedOutput.resolution}。`,
    '3. 保留每个镜头视频原有音轨，并按镜头时长拼接。',
  ];
  return manifest;
}

function updateComposeJobs(projectId: string, transform: (jobs: DramaComposeJobRecord[]) => DramaComposeJobRecord[]) {
  updateDramaNodes(projectId, (nodes) => {
    const input = getDramaWorkflowNodes({ nodes }).input;
    return nodes.map((node) => {
      if (node.id !== input?.id || !isScriptInputNode(node) || !node.data.dramaWorkflow) return node;
      const jobs = transform(node.data.dramaWorkflow.composeJobs || []);
      return { ...node, data: { ...node.data, dramaWorkflow: { ...node.data.dramaWorkflow, composeJobs: jobs } } };
    });
  });
}

const pending = new Set<string>();
const receiptKey = (projectId: string, id: string) => `drama-compose:${projectId}:${id}`;

export function recoverComposeSubmission(projectId: string, id: string) {
  if (pending.has(id)) return;
  const jobId = localStorage.getItem(receiptKey(projectId, id));
  updateComposeJobs(projectId, (jobs) => jobs.map((job) => job.id !== id || job.jobId ? job
    : jobId ? { ...job, jobId } : { ...job, status: 'failed', error: i18n.t('dramaStudio.composeUnknown') }));
}

export async function submitDramaEpisodeComposition(projectId: string, episodeId: string, aspectRatio: string) {
  const token = useAuthStore.getState().token;
  if (!token || token === 'dev-local-token') throw new Error(i18n.t('dramaStudio.composeLoginRequired'));
  const manifest = buildDramaEpisodeManifest(projectId, episodeId, aspectRatio);
  const id = crypto.randomUUID();
  updateComposeJobs(projectId, (jobs) => {
    if (jobs.some((job) => job.episodeId === episodeId && job.status === 'running')) {
      throw new Error(i18n.t('dramaStudio.composing'));
    }
    let finished = 0;
    return [{ id, episodeId, status: 'running' as const, createdAt: new Date().toISOString() },
      ...jobs.filter((job) => job.status === 'running' || ++finished <= 20)];
  });
  pending.add(id);
  try {
    const job = await createComposeMp4JobApi(token, manifest);
    if (!job.job_id?.trim()) throw new Error(i18n.t('dramaStudio.composeUnknown'));
    try { localStorage.setItem(receiptKey(projectId, id), job.job_id); } catch { /* Project record remains primary. */ }
    updateComposeJobs(projectId, (jobs) => jobs.map((item) => item.id === id ? { ...item, jobId: job.job_id } : item));
    return job.job_id;
  } catch (error) {
    updateComposeJobs(projectId, (jobs) => jobs.map((item) => item.id === id ? { ...item, status: 'failed', error: error instanceof Error ? error.message : String(error) } : item));
    throw error;
  } finally {
    pending.delete(id);
  }
}

export async function pollDramaEpisodeComposition(projectId: string, jobId: string) {
  const token = useAuthStore.getState().token;
  if (!token || token === 'dev-local-token') {
    return 'running' as const;
  }
  let result: Awaited<ReturnType<typeof getComposeMp4JobApi>>;
  try { result = await getComposeMp4JobApi(token, jobId); }
  catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      updateComposeJobs(projectId, (jobs) => jobs.map((item) => item.jobId === jobId ? { ...item, status: 'failed', error: error.message } : item));
      return 'done' as const;
    }
    throw error;
  }
  if (result.status === 'failed' || result.status === 'not_found' || result.status === 'cancelled') {
    updateComposeJobs(projectId, (jobs) => jobs.map((item) => item.jobId === jobId ? { ...item, status: 'failed', error: result.error || result.message } : item));
    return 'done' as const;
  }
  if (result.status === 'queued' || result.status === 'pending' || result.status === 'running' || result.status === 'processing') return 'running' as const;
  if (result.status !== 'succeeded' || !result.result?.url) {
    updateComposeJobs(projectId, (jobs) => jobs.map((item) => item.jobId === jobId ? {
      ...item, status: 'failed', error: result.error || result.message || `Unknown compose status: ${result.status}`,
    } : item));
    return 'done' as const;
  }
  updateComposeJobs(projectId, (jobs) => jobs.map((item) => item.jobId === jobId ? {
    ...item, status: 'succeeded', resultUrl: result.result!.url, filename: result.result!.filename,
    warnings: result.result!.warnings,
  } : item));
  return 'done' as const;
}

export function hasActiveDramaComposeJob(projectId: string, jobId: string) {
  const project = useProjectStore.getState().currentProject;
  if (!project || project.id !== projectId) return false;
  const job = getDramaWorkflowNodes(project).input?.data.dramaWorkflow?.composeJobs?.find((item) => item.jobId === jobId);
  return job?.status === 'running';
}
