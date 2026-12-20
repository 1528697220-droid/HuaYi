import type { CanvasHistorySnapshot } from '@/stores/canvasStore';
import type { Project, ProjectCanvas } from '@/stores/projectStore';

type Backup = Pick<Project, 'name' | 'canvases' | 'activeCanvasId' | 'agentState'>;

export function serializeProjectBackup({ name, canvases, activeCanvasId, agentState }: Project) {
  return JSON.stringify({
    kind: 'huayi-project-backup', version: 1,
    project: { name, canvases, activeCanvasId, agentState },
  });
}

function validSnapshot(snapshot: CanvasHistorySnapshot) {
  if (!Array.isArray(snapshot?.nodes) || !Array.isArray(snapshot.edges)) return false;
  const ids = new Set<string>();
  for (const node of snapshot.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id)
      || typeof node.type !== 'string' || !node.data || typeof node.data !== 'object'
      || !Number.isFinite(node.position?.x) || !Number.isFinite(node.position?.y)) return false;
    ids.add(node.id);
  }
  return snapshot.edges.every(edge => edge && typeof edge.id === 'string'
    && ids.has(edge.source) && ids.has(edge.target));
}

function validCanvas(canvas: ProjectCanvas) {
  return validSnapshot(canvas) && typeof canvas.id === 'string' && canvas.id.length > 0
    && typeof canvas.name === 'string' && Number.isFinite(canvas.viewport?.x)
    && Number.isFinite(canvas.viewport.y) && Number.isFinite(canvas.viewport.zoom) && canvas.viewport.zoom > 0
    && Array.isArray(canvas.history?.past) && canvas.history.past.every(validSnapshot)
    && Array.isArray(canvas.history?.future) && canvas.history.future.every(validSnapshot);
}

export function parseProjectBackup(json: string): Backup {
  const payload = JSON.parse(json) as { kind: string; version: number; project: Backup };
  const project = payload?.project;
  if (payload?.kind !== 'huayi-project-backup' || payload.version !== 1
    || typeof project?.name !== 'string' || !project.name.trim()
    || !Array.isArray(project.canvases) || !project.canvases.every(validCanvas)
    || new Set(project.canvases.map(canvas => canvas.id)).size !== project.canvases.length
    || !project.canvases.some(canvas => canvas.id === project.activeCanvasId)) {
    throw new Error('Invalid project backup');
  }
  return project;
}
