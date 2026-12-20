import type { Viewport } from '@xyflow/react';
import type { CanvasEdge, CanvasHistoryState, CanvasNode } from '@/stores/canvasStore';

const LOCAL_PROJECT_SCHEMA_VERSION = 1;

export interface LocalProjectFilePayload {
  app: 'suifeng-canvas';
  kind: 'local-project';
  schemaVersion: number;
  exportedAt: string;
  project: {
    name: string;
    nodes: CanvasNode[];
    edges: CanvasEdge[];
    viewport: Viewport;
    history: CanvasHistoryState;
  };
}

export interface ParsedLocalProjectFile {
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  history: CanvasHistoryState;
}

const DEFAULT_VIEWPORT: Viewport = {
  x: 0,
  y: 0,
  zoom: 1,
};

const EMPTY_HISTORY: CanvasHistoryState = {
  past: [],
  future: [],
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sanitizeFileName(value: string): string {
  const trimmed = value.trim() || '短剧 AI 画布项目';
  return trimmed.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
}

export function createLocalProjectFilePayload(input: {
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  history: CanvasHistoryState;
}): LocalProjectFilePayload {
  return {
    app: 'suifeng-canvas',
    kind: 'local-project',
    schemaVersion: LOCAL_PROJECT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    project: {
      name: input.name.trim() || '短剧 AI 画布项目',
      nodes: cloneJson(input.nodes),
      edges: cloneJson(input.edges),
      viewport: cloneJson(input.viewport ?? DEFAULT_VIEWPORT),
      history: cloneJson(input.history ?? EMPTY_HISTORY),
    },
  };
}

export function downloadLocalProjectJson(payload: LocalProjectFilePayload): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `${sanitizeFileName(payload.project.name)}-${date}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function parseLocalProjectJsonFile(file: File): Promise<ParsedLocalProjectFile> {
  const raw = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('JSON 文件解析失败，请选择由本软件导出的项目文件。');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('项目文件格式不正确。');
  }

  const payload = parsed as Partial<LocalProjectFilePayload> & {
    project?: Partial<LocalProjectFilePayload['project']>;
  };
  if (payload.app !== 'suifeng-canvas' || payload.kind !== 'local-project') {
    throw new Error('这不是有效的随风画布本地项目文件。');
  }
  if (!payload.project || typeof payload.project !== 'object') {
    throw new Error('项目文件缺少 project 数据。');
  }

  const name = typeof payload.project.name === 'string' && payload.project.name.trim()
    ? payload.project.name.trim()
    : file.name.replace(/\.json$/i, '') || '导入项目';
  const nodes = Array.isArray(payload.project.nodes)
    ? payload.project.nodes as CanvasNode[]
    : [];
  const edges = Array.isArray(payload.project.edges)
    ? payload.project.edges as CanvasEdge[]
    : [];
  const viewport = isViewport(payload.project.viewport)
    ? payload.project.viewport
    : DEFAULT_VIEWPORT;
  const history = isHistory(payload.project.history)
    ? payload.project.history
    : EMPTY_HISTORY;

  return {
    name,
    nodes,
    edges,
    viewport,
    history,
  };
}

function isViewport(value: unknown): value is Viewport {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.x === 'number'
    && typeof record.y === 'number'
    && typeof record.zoom === 'number';
}

function isHistory(value: unknown): value is CanvasHistoryState {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as Record<string, unknown>;
  return Array.isArray(record.past) && Array.isArray(record.future);
}
