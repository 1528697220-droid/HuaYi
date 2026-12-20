import type { Viewport } from '@xyflow/react';
import type { Project } from './projectStore';

// Older clients still read x/y/zoom directly.
export function encodeViewports(project: Pick<Project, 'viewport' | 'canvases'>) {
  const { x, y, zoom } = project.viewport;
  return JSON.stringify({ x, y, zoom, byCanvas: Object.fromEntries(
    project.canvases.map(({ id, viewport }) => [id, viewport])
  ) });
}

function valid(value: unknown): value is Viewport {
  const v = value as Viewport | null;
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.zoom) && v.zoom > 0;
}

export function decodeViewports(json: string, fallback: Viewport) {
  let data: { byCanvas?: Record<string, unknown> } & Partial<Viewport>;
  try { data = JSON.parse(json) ?? {}; } catch { data = {}; }
  const overrides = data.byCanvas;
  return {
    active: valid(data) ? { x: data.x, y: data.y, zoom: data.zoom } : fallback,
    get(id: string, previous: Viewport) {
      const viewport = overrides?.[id];
      return valid(viewport) ? viewport : previous;
    },
  };
}
