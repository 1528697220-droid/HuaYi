import type { Viewport } from '@xyflow/react';
import type { CanvasEdge, CanvasHistoryState, CanvasNode } from '@/stores/canvasStore';

const SNAPSHOT_STORAGE_KEY = 'suifeng-canvas:local-project-snapshots:v1';
const MAX_SNAPSHOTS_PER_PROJECT = 20;

export interface LocalProjectSnapshot {
  id: string;
  projectId: string;
  name: string;
  createdAt: number;
  nodeCount: number;
  edgeCount: number;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  history: CanvasHistoryState;
}

type SnapshotMap = Record<string, LocalProjectSnapshot[]>;

function readSnapshotMap(): SnapshotMap {
  if (typeof localStorage === 'undefined') {
    return {};
  }
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SnapshotMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    console.warn('[projectSnapshots] failed to read local snapshots', error);
    return {};
  }
}

function writeSnapshotMap(map: SnapshotMap): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(map));
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createSnapshotId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function listLocalProjectSnapshots(projectId: string): LocalProjectSnapshot[] {
  const map = readSnapshotMap();
  return [...(map[projectId] ?? [])].sort((a, b) => b.createdAt - a.createdAt);
}

export function createLocalProjectSnapshot(input: {
  projectId: string;
  name?: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  history: CanvasHistoryState;
}): LocalProjectSnapshot {
  const map = readSnapshotMap();
  const createdAt = Date.now();
  const snapshot: LocalProjectSnapshot = {
    id: createSnapshotId(),
    projectId: input.projectId,
    name: input.name?.trim() || `本地快照 ${new Date(createdAt).toLocaleString()}`,
    createdAt,
    nodeCount: input.nodes.length,
    edgeCount: input.edges.length,
    nodes: cloneJson(input.nodes),
    edges: cloneJson(input.edges),
    viewport: cloneJson(input.viewport),
    history: cloneJson(input.history),
  };

  const nextList = [snapshot, ...(map[input.projectId] ?? [])]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_SNAPSHOTS_PER_PROJECT);
  map[input.projectId] = nextList;
  writeSnapshotMap(map);
  return snapshot;
}

export function deleteLocalProjectSnapshot(projectId: string, snapshotId: string): void {
  const map = readSnapshotMap();
  map[projectId] = (map[projectId] ?? []).filter((snapshot) => snapshot.id !== snapshotId);
  writeSnapshotMap(map);
}

export function getLocalProjectSnapshot(
  projectId: string,
  snapshotId: string
): LocalProjectSnapshot | null {
  return listLocalProjectSnapshots(projectId).find((snapshot) => snapshot.id === snapshotId) ?? null;
}
