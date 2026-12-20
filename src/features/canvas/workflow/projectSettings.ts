import { CANVAS_NODE_TYPES, type CanvasNode } from '@/features/canvas/domain/canvasNodes';

export function isDramaProjectSettingsNode(node: CanvasNode): boolean {
  if (node.type !== CANVAS_NODE_TYPES.textGen) {
    return false;
  }
  const data = node.data as Record<string, unknown>;
  return isDramaProjectSettingsData(data);
}

export function isDramaProjectSettingsData(data: Record<string, unknown>): boolean {
  const name = typeof data.displayName === 'string' ? data.displayName : '';
  if (name.includes('短剧项目设定') || name.includes('项目设定')) {
    return true;
  }
  const text = getDramaProjectSettingsText(data);
  return text.includes('短剧项目：')
    && text.includes('目标集数：')
    && text.includes('默认画面比例：');
}

export function getDramaProjectSettingsText(data: Record<string, unknown>): string {
  return [
    typeof data.content === 'string' ? data.content : '',
    typeof data.prompt === 'string' ? data.prompt : '',
  ].filter((item) => item.trim()).join('\n\n').trim();
}

export function parseDramaProjectSettingsText(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  text.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    const separatorIndex = trimmed.indexOf('：');
    if (separatorIndex <= 0) {
      return;
    }
    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if (key && value) {
      result[key] = value;
    }
  });
  return result;
}
