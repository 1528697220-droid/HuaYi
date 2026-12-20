import type { CanvasNode } from '../domain/canvasNodes';

type MediaType = 'image' | 'video' | 'audio' | 'file';

export function collectCanvasMedia(
  canvas: { id: string; name: string; nodes: CanvasNode[] },
  title: (node: CanvasNode) => string
) {
  return canvas.nodes.flatMap((node) => {
    const name = title(node);
    const seen = new Set<string>();
    const items: Array<{
      id: string; name: string; source: string; sourceNodeId: string; sourceCanvasId: string;
      url: string; type: MediaType; filePath?: string; primary: boolean;
    }> = [];
    function add(type: MediaType, value: unknown, path?: unknown, suffix = '', primary = false) {
      if (typeof value !== 'string' || !value.trim()) return;
      const url = value.trim();
      const key = `${type}:${url}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push({
        id: `${canvas.id}:${node.id}:${items.length}`, name: `${name}${suffix}`,
        source: canvas.name, sourceNodeId: node.id, sourceCanvasId: canvas.id, type, url, primary,
        filePath: typeof path === 'string' && path.trim() ? path.trim() : undefined,
      });
    }
    const data = node.data as Record<string, unknown>;
    const video = data.resultKind === 'video' || data.mediaType === 'video';
    add('video', data.videoUrl || data.remoteVideoUrl || (video && data.imageUrl), data.localVideoPath, '', true);
    add('audio', data.audioUrl, data.localAudioPath, '', true);
    add('file', data.fileUrl, data.localFilePath, '', true);
    if (video || data.videoUrl) add('image', data.videoPosterUrl || data.previewImageUrl);
    if (!video && data.imageUrl !== data.videoUrl) {
      add('image', data.imageUrl || data.previewImageUrl, data.localImagePath, '', true);
    } else if (!video && !data.videoUrl) add('image', data.previewImageUrl);
    add('video', data.exportedVideoUrl, data.exportedVideoPath);
    for (const list of [data.images, data.frames, data.scenes, data.assetsList]) {
      if (!Array.isArray(list)) continue;
      list.forEach((entry, index) => {
        const suffix = ` · ${index + 1}`;
        if (typeof entry === 'string') {
          if (list === data.images) add('image', entry, undefined, suffix);
          return;
        }
        if (!entry || typeof entry !== 'object') return;
        add('image', entry.imageUrl || entry.previewImageUrl || entry.sourceUrl, entry.localPath, suffix);
        add('video', entry.videoUrl || entry.remoteVideoUrl, entry.localVideoPath, suffix);
        add('audio', entry.audioUrl, entry.localAudioPath, suffix);
      });
    }
    return items;
  });
}
