import type { VideoModelDefinition } from '@/features/canvas/models/types';
import type { StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';

export function videoFrameIssue(provider: string, mode: string, count: number) {
  if (mode === 'first_last_frame' && provider === 'jik') {
    return count < 1 || count > 2 ? 'dramaStudio.jikFrameCount' : undefined;
  }
  if (['first_last_frame', 'keyframes'].includes(mode) && count < 2) return 'dramaStudio.videoNeedsTwoImages';
}

export function parseDramaDurationSeconds(value: unknown, fallback = 5): number {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : fallback;
  const match = /^(?:约|大约|~)?\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?(?:\s*(?:->|[-~～—–至到])\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?)?$/i.exec(String(value ?? '').trim());
  if (!match) return fallback;
  const seconds = match[2] === undefined ? Number(match[1]) : Number(match[2]) - Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : fallback;
}

const range = /^\s*(?:镜头\s*\d+\s*[:：]?\s*)?[(（【\[]?\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*(?:->|[-~～—–至到])\s*(\d+(?:\.\d+)?)\s*(?:s|秒)/i;

// Legacy untimed prompts remain valid. Timed prompts must cover the actual request.
export function validDramaTimeline(lines: string[], duration: number, required = false) {
  let end = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = range.exec(line);
    if (!match) {
      if (required) return false;
      continue;
    }
    if (Number(match[1]) !== end || Number(match[2]) <= end) return false;
    end = Number(match[2]);
  }
  return end ? end === duration : !required;
}

export function resolveDurationBounds(model?: VideoModelDefinition) {
  const min = 3;
  const max = Math.max(min, model?.maxDurationSeconds ?? model?.defaultDurationSeconds ?? 5);
  // 漫剧工作台允许从 3 秒开始按整秒自由调整；模型自身步长只作为黄色兼容性提醒，不能限制滑块。
  return { min, max, step: 1 };
}

export function checkVideoDurationSupport(scene: StoryboardPromptSceneItem, model: VideoModelDefinition) {
  const duration = Math.max(3, parseDramaDurationSeconds(scene.duration, String(scene.duration ?? '').trim() ? 0 : model.defaultDurationSeconds || 5));
  const min = model.minDurationSeconds ?? 3;
  const max = Math.max(min, model.maxDurationSeconds ?? model.defaultDurationSeconds ?? 5);
  const step = Math.max(0.1, model.durationStepSeconds ?? 1);
  const steps = (duration - min) / step;
  if (duration < min || duration > max || Math.abs(steps - Math.round(steps)) > 1e-6) {
    return { key: 'dramaStudio.durationUnsupported', values: { duration, min, max, step } };
  }
  return null;
}

export function checkVideoTiming(scene: StoryboardPromptSceneItem, model: VideoModelDefinition, requested?: number) {
  const supportIssue = checkVideoDurationSupport(scene, model);
  if (supportIssue) return supportIssue;
  const duration = Math.max(3, parseDramaDurationSeconds(scene.duration, String(scene.duration ?? '').trim() ? 0 : model.defaultDurationSeconds || 5));
  const lines = scene.shots?.some(s => s.trim()) ? scene.shots : (scene.videoPrompt || '').split('\n');
  if ((requested !== undefined && requested !== duration) || !validDramaTimeline(lines, duration)) {
    return { key: 'dramaStudio.timelineMismatch', values: { duration } };
  }
  return null;
}
