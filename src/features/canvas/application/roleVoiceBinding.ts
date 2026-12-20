import {
  CANVAS_NODE_TYPES,
  isImportedImageNode,
  type CanvasNode,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';

export interface RoleVoiceSource {
  nodeId: string;
  roleName: string;
  imageUrl?: string;
  voiceUrl?: string;
  voicePresetId?: string;
  voicePresetName?: string;
  voicePresetPreviewUrl?: string;
  voiceFileName?: string;
}

export interface DetectedRoleVoiceSource extends RoleVoiceSource {
  mentionIndex: number;
  voiceMentionName: string;
}

const SPEECH_ACTIONS = [
  '低声说',
  '轻声说',
  '高声说',
  '说道',
  '说',
  '对白',
  '台词',
  '问',
  '询问',
  '回答',
  '回应',
  '喊',
  '叫',
  '念',
  '讲',
  '开口',
  '讲话',
  '发言',
  '喃喃',
  '嘀咕',
  '旁白',
  '朗读',
  '念白',
  '独白',
  '内心独白',
  '画外内心',
  '画外音',
  '心声',
  '默念',
];

const SPEECH_VERBS = [
  '低声说',
  '轻声说',
  '高声说',
  '说道',
  '说',
  '问',
  '询问',
  '回答',
  '回应',
  '喊',
  '叫',
  '念',
  '讲',
  '开口',
  '讲话',
  '发言',
  '喃喃',
  '嘀咕',
  '旁白',
  '朗读',
  '念白',
  '独白',
  '内心独白',
  '画外内心',
  '画外音',
  '心声',
  '默念',
];

const VOICE_SPEECH_VERBS = [
  '低声说',
  '轻声说',
  '高声说',
  '说',
  '说道',
  '讲话',
  '发言',
  '对白',
  '念',
  '读',
  '问',
  '询问',
  '回答',
  '回应',
  '喊',
  '叫',
  '讲',
  '旁白',
  '朗读',
  '念白',
  '独白',
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 括号里出现这些词，说明它是台词/旁白标签，不是「日/外」这类场景标注 */
const SPEECH_LABEL_MARKER = /(独白|旁白|画外|内心|心声|口型|默念|念白)/;

function uniqByNodeId(values: DetectedRoleVoiceSource[]): DetectedRoleVoiceSource[] {
  const seen = new Set<string>();
  const result: DetectedRoleVoiceSource[] = [];
  for (const value of values) {
    if (seen.has(value.nodeId)) {
      continue;
    }
    seen.add(value.nodeId);
    result.push(value);
  }
  return result;
}

function stripLeadingSpeechPunctuation(value: string): string {
  return value.replace(/^[\s，。,.、：:；;！!？?"'“”‘’「」『』（()）【】]+/u, '');
}

function hasVoice(source: RoleVoiceSource): boolean {
  return Boolean(
    source.voiceUrl?.trim()
    || source.voicePresetPreviewUrl?.trim()
  );
}

export function collectRoleVoiceSources(nodes: CanvasNode[]): RoleVoiceSource[] {
  return nodes.flatMap((node) => {
    if (node.type !== CANVAS_NODE_TYPES.imageEdit && !isImportedImageNode(node)) {
      return [];
    }

    const data = node.data as Record<string, unknown>;
    const voiceUrl = typeof data.voiceUrl === 'string' ? data.voiceUrl.trim() : '';
    const voicePresetId = typeof data.voicePresetId === 'string' ? data.voicePresetId.trim() : '';
    const voicePresetPreviewUrl = typeof data.voicePresetPreviewUrl === 'string'
      ? data.voicePresetPreviewUrl.trim()
      : '';
    if (!voiceUrl && !voicePresetPreviewUrl) {
      return [];
    }

    const imageUrl = typeof data.imageUrl === 'string' && data.imageUrl.trim()
      ? data.imageUrl.trim()
      : typeof data.previewImageUrl === 'string' && data.previewImageUrl.trim()
        ? data.previewImageUrl.trim()
        : '';
    if (!imageUrl) {
      return [];
    }

    const roleName = typeof data.displayName === 'string' && data.displayName.trim()
      ? data.displayName.trim()
      : resolveNodeDisplayName(node.type as typeof node.type, node.data);
    if (!roleName.trim()) {
      return [];
    }

    const voicePresetName = typeof data.voicePresetName === 'string' ? data.voicePresetName.trim() : '';
    const voiceFileName = typeof data.voiceFileName === 'string' ? data.voiceFileName.trim() : '';

    return [{
      nodeId: node.id,
      roleName: roleName.trim(),
      imageUrl,
      ...(voiceUrl ? { voiceUrl } : {}),
      ...(voicePresetId ? { voicePresetId } : {}),
      ...(voicePresetName ? { voicePresetName } : {}),
      ...(voicePresetPreviewUrl ? { voicePresetPreviewUrl } : {}),
      ...(voiceFileName ? { voiceFileName } : {}),
    }];
  });
}

export function roleVoiceMentionName(roleName: string): string {
  return `${roleName.trim()}音色`;
}

export function promptIncludesRoleVoiceMention(prompt: string, roleName: string): boolean {
  const voiceMention = `@${roleVoiceMentionName(roleName)}`;
  return prompt.includes(voiceMention);
}

export function findRoleSpeakingMentionIndex(prompt: string, roleName: string): number {
  const mention = `@${roleName}`;
  let searchIndex = 0;
  while (searchIndex < prompt.length) {
    const mentionIndex = prompt.indexOf(mention, searchIndex);
    if (mentionIndex === -1) {
      return -1;
    }

    const afterMention = stripLeadingSpeechPunctuation(
      prompt.slice(mentionIndex + mention.length, mentionIndex + mention.length + 72)
    );
    const actionMatched = SPEECH_ACTIONS.some((action) => afterMention.startsWith(action));
    if (actionMatched) {
      return mentionIndex;
    }

    const escapedRoleName = escapeRegExp(roleName);
    const voiceActionPattern = new RegExp(
      `^(?:使用|用)\\s*@?${escapedRoleName}\\s*(?:的声音|音色)\\s*(?:${VOICE_SPEECH_VERBS.map(escapeRegExp).join('|')})`,
      'u'
    );
    if (voiceActionPattern.test(afterMention)) {
      return mentionIndex;
    }

    searchIndex = mentionIndex + mention.length;
  }

  return -1;
}

export function detectSpeakingRoleVoiceSources(
  prompt: string,
  sources: RoleVoiceSource[]
): DetectedRoleVoiceSource[] {
  const detected = sources
    .filter((source) => source.roleName.trim() && hasVoice(source))
    .sort((left, right) => right.roleName.length - left.roleName.length)
    .flatMap((source) => {
      const explicitVoiceIndex = prompt.indexOf(`@${roleVoiceMentionName(source.roleName)}`);
      const speakingIndex = findRoleSpeakingMentionIndex(prompt, source.roleName);
      const mentionIndex = explicitVoiceIndex >= 0
        ? explicitVoiceIndex
        : speakingIndex;
      if (mentionIndex < 0) {
        return [];
      }
      return [{
        ...source,
        mentionIndex,
        voiceMentionName: roleVoiceMentionName(source.roleName),
      }];
    })
    .sort((left, right) => left.mentionIndex - right.mentionIndex);

  return uniqByNodeId(detected);
}

export function rewritePromptWithDetectedRoleVoices(
  prompt: string,
  detectedSources: DetectedRoleVoiceSource[]
): string {
  let nextPrompt = prompt;
  const fallbackVoiceLines: string[] = [];

  for (const source of detectedSources) {
    const roleName = source.roleName.trim();
    if (!roleName || promptIncludesRoleVoiceMention(nextPrompt, roleName)) {
      continue;
    }

    const escapedRoleName = escapeRegExp(roleName);
    const roleMention = `@${roleName}`;
    const voiceMention = `@${source.voiceMentionName}`;
    let replaced = false;

    const selfVoicePattern = new RegExp(
      `@${escapedRoleName}(\\s*(?:使用|用)\\s*@?${escapedRoleName}\\s*的声音(?=\\s*(?:${VOICE_SPEECH_VERBS.map(escapeRegExp).join('|')})))`,
      'gu'
    );
    nextPrompt = nextPrompt.replace(selfVoicePattern, (_match, prefix: string) => {
      replaced = true;
      return `${roleMention}${prefix}${voiceMention}`;
    });

    const plainVoicePattern = new RegExp(
      `((?:使用|用)\\s*)@?${escapedRoleName}\\s*的声音(?=\\s*(?:${VOICE_SPEECH_VERBS.map(escapeRegExp).join('|')}))`,
      'gu'
    );
    nextPrompt = nextPrompt.replace(plainVoicePattern, (_match, prefix: string) => {
      replaced = true;
      return `${prefix}${voiceMention}`;
    });

    const roleVoicePattern = new RegExp(
      `@${escapedRoleName}\\s*的声音(?=\\s*(?:${VOICE_SPEECH_VERBS.map(escapeRegExp).join('|')}))`,
      'gu'
    );
    nextPrompt = nextPrompt.replace(roleVoicePattern, () => {
      replaced = true;
      return `${roleMention}使用${voiceMention}`;
    });

    // 带括号标签的写法：@顾昭（内心独白，口型：无，画外人声）：{…}
    // 把括号一起吃掉再原样拼回，否则会变成 @顾昭使用@顾昭音色（内心独白…）（内心独白…）
    const labeledPattern = new RegExp(
      `@${escapedRoleName}(\\s*[（(][^）)]{0,60}[）)])`,
      'gu'
    );
    nextPrompt = nextPrompt.replace(labeledPattern, (_match, paren: string) => {
      // 只有括号里像台词/旁白标签才改，@定国公府（日/外）这类场景标注保持原样
      if (!SPEECH_LABEL_MARKER.test(paren)) return `${roleMention}${paren}`;
      replaced = true;
      return `${roleMention}${paren}使用${voiceMention}`;
    });

    const speechVerbPattern = new RegExp(
      `@${escapedRoleName}(\\s*)(${SPEECH_VERBS.map(escapeRegExp).join('|')})(?=[\\s，,。；;：:！!？?{「“”]|$)`,
      'gu'
    );
    nextPrompt = nextPrompt.replace(speechVerbPattern, (_match, spacing: string, verb: string) => {
      replaced = true;
      return `${roleMention}${spacing}使用${voiceMention}${verb}`;
    });

    if (!replaced && !promptIncludesRoleVoiceMention(nextPrompt, roleName)) {
      fallbackVoiceLines.push(`${voiceMention}：对应角色说话时使用此音色参考。`);
    }
  }

  if (fallbackVoiceLines.length === 0) {
    return nextPrompt;
  }

  return `${nextPrompt.trim()}\n\n【自动音色资产】\n${fallbackVoiceLines.join('\n')}`;
}
