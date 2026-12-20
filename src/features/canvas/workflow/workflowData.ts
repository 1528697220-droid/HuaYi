import {
  CANVAS_NODE_TYPES,
  type AudioGenNodeData,
  type CanvasEdge,
  type CanvasNode,
  type ExportImageNodeData,
  type ImageEditNodeData,
  type ScriptAnalysisNodeData,
  type ScriptInputNodeData,
  type ScriptSegmentNodeData,
  type StoryboardPromptNodeData,
  type SubjectExtractNodeData,
  type TextGenNodeData,
  type UploadImageNodeData,
  type VideoGenNodeData,
} from '@/features/canvas/domain/canvasNodes';
import {
  buildScriptDialogueText,
  buildShotVisualPrompt,
  parseStructuredScript,
  type StructuredScriptPayload,
} from './structuredScript';
import { getDramaProjectSettingsText, isDramaProjectSettingsData } from './projectSettings';
import { buildScriptInputOutput, parseScriptInputOutput } from '../nodes/scriptNodeUtils';

export interface UpstreamNodePayload {
  texts: string[];
  images: string[];
  videos: string[];
  audios: string[];
  projectSettings: string[];
  scripts: StructuredScriptPayload[];
  shotPrompts: string[];
  dialogues: string[];
}

export function collectUpstreamPayload(
  nodeId: string,
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): UpstreamNodePayload {
  const nodeMap = new Map(nodes.map((node) => [node.id, node] as const));
  const visited = new Set<string>();
  const payload: UpstreamNodePayload = {
    texts: [],
    images: [],
    videos: [],
    audios: [],
    projectSettings: [],
    scripts: [],
    shotPrompts: [],
    dialogues: [],
  };

  const visit = (targetId: string) => {
    const sourceEdges = edges.filter((edge) => edge.target === targetId);
    for (const edge of sourceEdges) {
      if (visited.has(edge.source)) {
        continue;
      }
      visited.add(edge.source);
      const sourceNode = nodeMap.get(edge.source);
      if (!sourceNode) {
        continue;
      }
      appendNodePayload(sourceNode, payload);
      visit(sourceNode.id);
    }
  };

  visit(nodeId);
  return payload;
}

export function collectDirectUpstreamPayload(
  nodeId: string,
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): UpstreamNodePayload {
  const nodeMap = new Map(nodes.map((node) => [node.id, node] as const));
  const payload: UpstreamNodePayload = {
    texts: [],
    images: [],
    videos: [],
    audios: [],
    projectSettings: [],
    scripts: [],
    shotPrompts: [],
    dialogues: [],
  };

  edges
    .filter((edge) => edge.target === nodeId)
    .forEach((edge) => {
      const sourceNode = nodeMap.get(edge.source);
      if (sourceNode) {
        appendNodePayload(sourceNode, payload);
      }
    });

  return payload;
}

export function buildPromptWithUpstream(
  basePrompt: string,
  payload: UpstreamNodePayload,
  label = '上游节点输出'
): string {
  const parts = [basePrompt.trim()].filter(Boolean);
  if (payload.projectSettings.length > 0) {
    parts.push(`短剧项目全局设定：\n${payload.projectSettings.join('\n\n')}`);
  }
  if (payload.texts.length > 0) {
    parts.push(`${label}:\n${payload.texts.join('\n\n')}`);
  }
  if (payload.shotPrompts.length > 0) {
    parts.push(`可用分镜提示词：\n${payload.shotPrompts.join('\n')}`);
  }
  if (payload.dialogues.length > 0) {
    parts.push(`可用台词/旁白：\n${payload.dialogues.join('\n\n')}`);
  }
  if (payload.images.length > 0) {
    parts.push(`参考图片数量：${payload.images.length}`);
  }
  if (payload.videos.length > 0) {
    parts.push(`参考视频数量：${payload.videos.length}`);
  }
  if (payload.audios.length > 0) {
    parts.push(`参考音频数量：${payload.audios.length}`);
  }
  return parts.join('\n\n');
}

export function appendNodePayload(node: CanvasNode, payload: UpstreamNodePayload): void {
  if (node.type === CANVAS_NODE_TYPES.textGen) {
    const data = node.data as TextGenNodeData;
    const isProjectSettingsNode = isDramaProjectSettingsData(data as unknown as Record<string, unknown>);
    const projectSettingsText = getDramaProjectSettingsText(data as unknown as Record<string, unknown>);
    if (isProjectSettingsNode && projectSettingsText) {
      payload.projectSettings.push(projectSettingsText);
      return;
    }
    if (data.content?.trim()) {
      const structuredScript = data.structuredScript ?? parseStructuredScript(data.content.trim());
      if (structuredScript) {
        appendStructuredScriptPayload(structuredScript, payload);
      }
      payload.texts.push(normalizeScriptTextForDownstream(data.content.trim(), structuredScript));
    } else if (data.prompt?.trim()) {
      payload.texts.push(data.prompt.trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.scriptInput) {
    const data = node.data as ScriptInputNodeData;
    const parsedContent = data.content ? parseScriptInputOutput(data.content) : null;
    const text = (data.scriptText || parsedContent?.scriptText || '').trim();
    const structuredScript = data.structuredScript ?? (data.content ? parseStructuredScript(data.content) : null);
    if (structuredScript) {
      appendStructuredScriptPayload(structuredScript, payload);
      payload.texts.push(normalizeScriptTextForDownstream(data.content || JSON.stringify(structuredScript), structuredScript));
      return;
    }
    if (text || data.scriptTitle?.trim()) {
      payload.texts.push(JSON.stringify(buildScriptInputOutput(data.scriptTitle ?? '', text), null, 2));
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.scriptSegment) {
    const data = node.data as ScriptSegmentNodeData;
    if (data.segments?.length > 0) {
      const text = data.segments
        .map((segment, index) => [
          `#${index + 1} ${segment.title}`,
          segment.duration ? `时长：${segment.duration}` : '',
          segment.characters?.length ? `角色：${segment.characters.join('、')}` : '',
          segment.text,
        ].filter(Boolean).join('\n'))
        .join('\n\n');
      payload.texts.push(text);
    } else if ((data.scriptText || data.content || '').trim()) {
      payload.texts.push((data.scriptText || data.content || '').trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.scriptAnalysis) {
    const data = node.data as ScriptAnalysisNodeData;
    if (data.analysisResult) {
      payload.texts.push(JSON.stringify(data.analysisResult, null, 2));
    } else if ((data.scriptText || data.content || '').trim()) {
      payload.texts.push((data.scriptText || data.content || '').trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.subjectExtract) {
    const data = node.data as SubjectExtractNodeData;
    if (data.assetsList?.length > 0) {
      payload.texts.push(JSON.stringify(data.assetsList, null, 2));
      payload.shotPrompts.push(...data.assetsList.map((asset) => `${asset.name}: ${asset.prompt}`));
    } else if ((data.scriptText || data.content || '').trim()) {
      payload.texts.push((data.scriptText || data.content || '').trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.storyboardPrompt) {
    const data = node.data as StoryboardPromptNodeData;
    if (data.scenes?.length > 0) {
      payload.shotPrompts.push(
        data.scenes.map((scene, index) => `Scene ${index + 1} ${scene.title}\n${scene.prompt}`).join('\n\n')
      );
      payload.texts.push(
        data.scenes.map((scene, index) => `Scene ${index + 1} ${scene.title}\n${scene.videoPrompt || scene.prompt}`).join('\n\n')
      );
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.upload) {
    const data = node.data as UploadImageNodeData;
    const mediaType = data.mediaType || (data.videoUrl ? 'video' : data.audioUrl ? 'audio' : data.fileUrl ? 'file' : 'image');
    if (mediaType === 'video' && data.videoUrl) {
      payload.videos.push(data.videoUrl);
    } else if (mediaType === 'audio' && data.audioUrl) {
      payload.audios.push(data.audioUrl);
    } else if (mediaType === 'file' && data.fileUrl) {
      const label = data.sourceFileName ? `文件素材：${data.sourceFileName}` : '文件素材';
      payload.texts.push(`${label}\n${data.fileUrl}`);
    } else {
      const imageUrl = data.imageUrl || data.previewImageUrl;
      if (imageUrl) {
        payload.images.push(imageUrl);
      }
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.imageEdit || node.type === CANVAS_NODE_TYPES.storyboardGen) {
    const data = node.data as ImageEditNodeData;
    const imageUrl = data.imageUrl || data.previewImageUrl;
    if (imageUrl) {
      payload.images.push(imageUrl);
    }
    if (data.prompt?.trim()) {
      payload.texts.push(data.prompt.trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.videoGen) {
    const data = node.data as VideoGenNodeData;
    const videoUrl = data.videoUrl || data.imageUrl || data.previewImageUrl;
    if (videoUrl) {
      payload.videos.push(videoUrl);
    }
    if (data.prompt?.trim()) {
      payload.texts.push(data.prompt.trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.audioGen) {
    const data = node.data as AudioGenNodeData;
    if (data.audioUrl) {
      payload.audios.push(data.audioUrl);
    }
    if (data.prompt?.trim()) {
      payload.texts.push(data.prompt.trim());
    }
    return;
  }

  if (node.type === CANVAS_NODE_TYPES.exportImage) {
    const data = node.data as ExportImageNodeData;
    const imageUrl = data.imageUrl || data.previewImageUrl;
    if (imageUrl) {
      payload.images.push(imageUrl);
    }
  }
}

function appendStructuredScriptPayload(value: StructuredScriptPayload, payload: UpstreamNodePayload): void {
  payload.scripts.push(value);
  payload.shotPrompts.push(
    ...(value.shots ?? [])
      .map((shot) => buildShotVisualPrompt(shot))
      .filter((prompt) => prompt.trim().length > 0)
  );
  const dialogueText = buildScriptDialogueText(value);
  if (dialogueText.trim()) {
    payload.dialogues.push(dialogueText);
  }
}

function normalizeScriptTextForDownstream(text: string, structuredScript?: StructuredScriptPayload | null): string {
  const value = structuredScript ?? parseStructuredScript(text);
  if (!value) {
    return text;
  }
  const parts: string[] = [];
  if (value.title) parts.push(`标题：${value.title}`);
  if (value.summary) parts.push(`摘要：${value.summary}`);
  if (Array.isArray(value.characters) && value.characters.length > 0) {
    parts.push(`角色：${value.characters.map((item) => `${item.name ?? ''} ${item.description ?? ''}`).join('；')}`);
  }
  parts.push('分镜：');
  value.shots?.forEach((shot, index) => {
    parts.push([
      `#${shot.index ?? index + 1}`,
      shot.visual_prompt ? `画面：${shot.visual_prompt}` : '',
      shot.action ? `动作：${shot.action}` : '',
      shot.dialogue ? `台词：${shot.dialogue}` : '',
      shot.narration ? `旁白：${shot.narration}` : '',
      shot.emotion ? `情绪：${shot.emotion}` : '',
    ].filter(Boolean).join('；'));
  });
  return parts.join('\n');
}
