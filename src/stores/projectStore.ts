import { isScriptInputNode } from '@/features/canvas/domain/canvasNodes';
import { create } from 'zustand';
import { createProjectSaveQueue } from './projectSaveQueue';
import { v4 as uuidv4 } from 'uuid';
import type { Viewport } from '@xyflow/react';
import { decodeViewports, encodeViewports } from './projectViewports';
import {
  useCanvasStore,
  type CanvasEdge,
  type CanvasHistoryState,
  type CanvasNode,
  type CanvasNodeData,
} from './canvasStore';
import {
  deleteProjectRecord,
  getProjectRecord,
  listProjectSummaries,
  renameProjectRecord,
  updateProjectViewportRecord,
  upsertProjectRecord,
  type ProjectRecord,
  type ProjectSummaryRecord,
} from '@/commands/projectState';
import {
  createEmptyAgentProjectState,
  type AgentProjectState,
} from '@/features/agent/types';

const DEFAULT_VIEWPORT: Viewport = {
  x: 0,
  y: 0,
  zoom: 1,
};

function createEmptyHistory(): CanvasHistoryState {
  return {
    past: [],
    future: [],
  };
}

function createEmptyProjectCanvas(name = '画布 1', now = Date.now()): ProjectCanvas {
  return {
    id: uuidv4(),
    name,
    createdAt: now,
    updatedAt: now,
    nodes: [],
    edges: [],
    viewport: DEFAULT_VIEWPORT,
    history: createEmptyHistory(),
  };
}

const IMAGE_REF_PREFIX = '__img_ref__:';
const LAST_OPEN_PROJECT_STORAGE_KEY = 'suifeng-canvas:last-open-project-id:v1';
let openProjectRequestSeq = 0;
const UPSERT_DEBOUNCE_MS = 260;
const VIEWPORT_UPSERT_DEBOUNCE_MS = 280;
const VIEWPORT_EPSILON = 0.001;
const MAX_PERSISTED_HISTORY_STEPS = 12;
const MAX_HISTORY_RESTORE_JSON_CHARS = 1_500_000;
export const projectSaves = createProjectSaveQueue(
  (project) => upsertProjectRecord(toProjectRecord(project)),
  (project) => updateProjectViewportRecord(project.id, encodeViewports(project))
);
const deletingProjectIds = new Set<string>();

function readLastOpenProjectId(): string | null {
  if (typeof localStorage === 'undefined') {
    return null;
  }
  try {
    const value = localStorage.getItem(LAST_OPEN_PROJECT_STORAGE_KEY)?.trim() ?? '';
    return value || null;
  } catch {
    return null;
  }
}

function writeLastOpenProjectId(projectId: string): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(LAST_OPEN_PROJECT_STORAGE_KEY, projectId);
  } catch {
    // ignore storage failures in private / restricted modes
  }
}

function clearLastOpenProjectId(projectId?: string): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    if (projectId) {
      const current = localStorage.getItem(LAST_OPEN_PROJECT_STORAGE_KEY);
      if (current !== projectId) {
        return;
      }
    }
    localStorage.removeItem(LAST_OPEN_PROJECT_STORAGE_KEY);
  } catch {
    // ignore storage failures in private / restricted modes
  }
}

export interface ProjectSummary {
  isDrama?: boolean;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  nodeCount: number;
}

export interface ProjectCanvas {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  history: CanvasHistoryState;
}

export interface Project extends ProjectSummary {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  history: CanvasHistoryState;
  canvases: ProjectCanvas[];
  activeCanvasId: string;
  agentState: AgentProjectState;
}

type PersistedProject = Project & {
  imagePool?: string[];
};

function resolveActiveCanvas(project: Project): ProjectCanvas {
  return project.canvases.find((canvas) => canvas.id === project.activeCanvasId)
    ?? project.canvases[0]
    ?? {
      id: project.activeCanvasId || uuidv4(),
      name: '画布 1',
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      nodes: project.nodes,
      edges: project.edges,
      viewport: project.viewport ?? DEFAULT_VIEWPORT,
      history: project.history ?? createEmptyHistory(),
    };
}

function withActiveCanvasSnapshot(
  project: Project,
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  viewport: Viewport,
  history: CanvasHistoryState,
  updatedAt = Date.now()
): Project {
  const activeCanvas = resolveActiveCanvas(project);
  const nextCanvas: ProjectCanvas = {
    ...activeCanvas,
    nodes,
    edges,
    viewport,
    history,
    updatedAt,
  };
  const canvases = project.canvases.length > 0
    ? project.canvases.map((canvas) => (canvas.id === nextCanvas.id ? nextCanvas : canvas))
    : [nextCanvas];
  return {
    ...project,
    nodes,
    edges,
    viewport,
    history,
    canvases,
    activeCanvasId: nextCanvas.id,
    nodeCount: nodes.length,
    updatedAt,
  };
}

function encodeImageReference(
  imageUrl: string | null | undefined,
  imagePool: string[],
  imageIndexMap: Map<string, number>
): string | null | undefined {
  if (typeof imageUrl !== 'string' || imageUrl.length === 0) {
    return imageUrl;
  }

  const existingIndex = imageIndexMap.get(imageUrl);
  if (typeof existingIndex === 'number') {
    return `${IMAGE_REF_PREFIX}${existingIndex}`;
  }

  const nextIndex = imagePool.length;
  imagePool.push(imageUrl);
  imageIndexMap.set(imageUrl, nextIndex);
  return `${IMAGE_REF_PREFIX}${nextIndex}`;
}

function decodeImageReference(
  imageUrl: string | null | undefined,
  imagePool: string[] | undefined
): string | null | undefined {
  if (typeof imageUrl !== 'string' || !imagePool || !imageUrl.startsWith(IMAGE_REF_PREFIX)) {
    return imageUrl;
  }

  const index = Number.parseInt(imageUrl.slice(IMAGE_REF_PREFIX.length), 10);
  if (!Number.isFinite(index) || index < 0) {
    return imageUrl;
  }

  return imagePool[index] ?? null;
}

const NODE_IMAGE_REFERENCE_KEYS = [
  'imageUrl',
  'previewImageUrl',
  'sourceUrl',
  'thumbUrl',
  'localPath',
  'sourceImageUrl',
  'videoUrl',
  'remoteVideoUrl',
  'voiceUrl',
] as const;

function mapImageReferenceRecordFields(
  value: unknown,
  mapImageUrl: (imageUrl: string | null | undefined) => string | null | undefined
): unknown {
  if (!value || typeof value !== 'object') {
    return value;
  }

  const record = value as Record<string, unknown>;
  const nextRecord: Record<string, unknown> = { ...record };
  let didChange = false;

  for (const key of NODE_IMAGE_REFERENCE_KEYS) {
    if (key in nextRecord) {
      nextRecord[key] = mapImageUrl(nextRecord[key] as string | null | undefined) ?? null;
      didChange = true;
    }
  }

  for (const key of ['variants', 'imageHistory', 'videoHistory', 'scenes', 'analysisHistory']) {
    if (Array.isArray(record[key])) {
      nextRecord[key] = (record[key] as unknown[]).map((item) => mapImageReferenceRecordFields(item, mapImageUrl));
      didChange = true;
    }
  }

  return didChange ? nextRecord : value;
}

function mapNodeImageReferences(
  nodes: CanvasNode[],
  mapImageUrl: (imageUrl: string | null | undefined) => string | null | undefined
): CanvasNode[] {
  return nodes.map((node) => {
    const nodeData = node.data as Record<string, unknown>;
    const nextData: Record<string, unknown> = { ...nodeData };

    if ('imageUrl' in nextData) {
      nextData.imageUrl = mapImageUrl(nextData.imageUrl as string | null | undefined) ?? null;
    }
    if ('previewImageUrl' in nextData) {
      nextData.previewImageUrl =
        mapImageUrl(nextData.previewImageUrl as string | null | undefined) ?? null;
    }

    if (Array.isArray(nextData.assetsList)) {
      nextData.assetsList = nextData.assetsList.map((asset) => mapImageReferenceRecordFields(asset, mapImageUrl));
    }
    for (const key of ['scenes', 'analysisHistory']) {
      if (Array.isArray(nextData[key])) {
        nextData[key] = (nextData[key] as unknown[]).map((item) => mapImageReferenceRecordFields(item, mapImageUrl));
      }
    }

    if (Array.isArray(nextData.images)) {
      nextData.images = nextData.images.map((imageItem) =>
        mapImageReferenceRecordFields(imageItem, mapImageUrl)
      );
    }

    if (Array.isArray(nextData.frames)) {
      nextData.frames = nextData.frames.map((frame) => {
        if (!frame || typeof frame !== 'object') {
          return frame;
        }

        const frameRecord = frame as Record<string, unknown>;
        if (!('imageUrl' in frameRecord)) {
          return frame;
        }

        return mapImageReferenceRecordFields(frameRecord, mapImageUrl);
      });
    }

    return {
      ...node,
      data: nextData as CanvasNodeData,
    };
  });
}

function mapHistoryImageReferences(
  history: CanvasHistoryState,
  mapImageUrl: (imageUrl: string | null | undefined) => string | null | undefined
): CanvasHistoryState {
  return {
    past: history.past.map((snapshot) => ({
      ...snapshot,
      nodes: mapNodeImageReferences(snapshot.nodes, mapImageUrl),
    })),
    future: history.future.map((snapshot) => ({
      ...snapshot,
      nodes: mapNodeImageReferences(snapshot.nodes, mapImageUrl),
    })),
  };
}

function mapCanvasImageReferences(
  canvas: ProjectCanvas,
  mapImageUrl: (imageUrl: string | null | undefined) => string | null | undefined
): ProjectCanvas {
  return {
    ...canvas,
    nodes: mapNodeImageReferences(canvas.nodes, mapImageUrl),
    history: mapHistoryImageReferences(canvas.history, mapImageUrl),
  };
}

function trimHistoryForPersistence(history: CanvasHistoryState): CanvasHistoryState {
  return {
    past: history.past.slice(-MAX_PERSISTED_HISTORY_STEPS),
    future: history.future.slice(-MAX_PERSISTED_HISTORY_STEPS),
  };
}

function trimCanvasHistoryForPersistence(canvas: ProjectCanvas): ProjectCanvas {
  return {
    ...canvas,
    history: trimHistoryForPersistence(canvas.history),
  };
}

function encodeProject(project: Project): PersistedProject {
  const imagePool: string[] = [];
  const imageIndexMap = new Map<string, number>();
  const encode = (imageUrl: string | null | undefined) =>
    encodeImageReference(imageUrl, imagePool, imageIndexMap);

  return {
    ...project,
    nodes: mapNodeImageReferences(project.nodes, encode),
    history: mapHistoryImageReferences(project.history, encode),
    canvases: project.canvases.map((canvas) => mapCanvasImageReferences(canvas, encode)),
    imagePool,
  };
}

function decodeProject(project: PersistedProject): Project {
  const decode = (imageUrl: string | null | undefined) =>
    decodeImageReference(imageUrl, project.imagePool);

  return {
    ...project,
    nodes: mapNodeImageReferences(project.nodes, decode),
    history: mapHistoryImageReferences(project.history, decode),
    canvases: project.canvases.map((canvas) => mapCanvasImageReferences(canvas, decode)),
  };
}

function safeParseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

interface PersistedHistoryPayload {
  past?: CanvasHistoryState['past'];
  future?: CanvasHistoryState['future'];
  imagePool?: string[];
  schemaVersion?: number;
  canvases?: unknown;
  activeCanvasId?: unknown;
  agentState?: unknown;
}

function parsePersistedHistoryPayload(historyJson: string): PersistedHistoryPayload {
  try {
    const parsed = JSON.parse(historyJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('History payload is not an object');
    }
    return parsed as PersistedHistoryPayload;
  } catch (error) {
    // A malformed multi-canvas payload must never silently fall back to one
    // canvas, because a later autosave would overwrite the recoverable data.
    if (/"canvases"\s*:/.test(historyJson)) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to parse persisted multi-canvas project data: ${reason}`);
    }
    return {};
  }
}

function normalizePersistedCanvas(
  value: unknown,
  restoreHistory: boolean,
  record: ProjectRecord
): ProjectCanvas | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const canvas = value as Partial<ProjectCanvas>;
  if (
    typeof canvas.id !== 'string'
    || !canvas.id
    || !Array.isArray(canvas.nodes)
    || !Array.isArray(canvas.edges)
  ) {
    return null;
  }

  const history = restoreHistory
    && canvas.history
    && Array.isArray(canvas.history.past)
    && Array.isArray(canvas.history.future)
    ? canvas.history
    : createEmptyHistory();

  return {
    id: canvas.id,
    name: typeof canvas.name === 'string' && canvas.name.trim() ? canvas.name : '画布',
    createdAt: typeof canvas.createdAt === 'number' ? canvas.createdAt : record.createdAt,
    updatedAt: typeof canvas.updatedAt === 'number' ? canvas.updatedAt : record.updatedAt,
    nodes: canvas.nodes,
    edges: canvas.edges,
    viewport: canvas.viewport ?? DEFAULT_VIEWPORT,
    history,
  };
}

function extractImagePoolFromHistoryJson(historyJson: string): string[] {
  const imagePoolKey = '"imagePool"';
  const keyIndex = historyJson.indexOf(imagePoolKey);
  if (keyIndex < 0) {
    return [];
  }

  const arrayStart = historyJson.indexOf('[', keyIndex + imagePoolKey.length);
  if (arrayStart < 0) {
    return [];
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  let arrayEnd = -1;

  for (let index = arrayStart; index < historyJson.length; index += 1) {
    const char = historyJson[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '[') {
      depth += 1;
      continue;
    }

    if (char === ']') {
      depth -= 1;
      if (depth === 0) {
        arrayEnd = index;
        break;
      }
    }
  }

  if (arrayEnd < 0) {
    return [];
  }

  const rawArrayJson = historyJson.slice(arrayStart, arrayEnd + 1);
  const parsed = safeParseJson<unknown>(rawArrayJson, []);
  if (!Array.isArray(parsed)) {
    return [];
  }

  return parsed.filter((item): item is string => typeof item === 'string');
}

function hasDramaWorkflow(project: Project): boolean {
  return project.canvases.some(canvas => canvas.nodes.some(node => isScriptInputNode(node) && !!node.data.dramaWorkflow));
}

function toProjectSummary(record: ProjectSummaryRecord): ProjectSummary {
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    nodeCount: record.nodeCount,
    isDrama: record.isDrama,
  };
}

function toProjectRecord(project: Project): ProjectRecord {
  const encodedProject = encodeProject(project);
  const persistedNodes = encodedProject.nodes;
  const persistedHistory = trimHistoryForPersistence(encodedProject.history);
  const persistedCanvases = encodedProject.canvases.map(trimCanvasHistoryForPersistence);

  return {
    id: encodedProject.id,
    name: encodedProject.name,
    createdAt: encodedProject.createdAt,
    updatedAt: encodedProject.updatedAt,
    nodeCount: encodedProject.nodeCount,
    isDrama: hasDramaWorkflow(project),
    nodesJson: JSON.stringify(persistedNodes),
    edgesJson: JSON.stringify(encodedProject.edges),
    viewportJson: encodeViewports(project),
    historyJson: JSON.stringify({
      ...persistedHistory,
      imagePool: encodedProject.imagePool ?? [],
      schemaVersion: 2,
      canvases: persistedCanvases,
      activeCanvasId: encodedProject.activeCanvasId,
      agentState: encodedProject.agentState,
    }),
  };
}

function fromProjectRecord(record: ProjectRecord): Project {
  const parsedNodes = safeParseJson<CanvasNode[]>(record.nodesJson, []);
  const parsedEdges = safeParseJson<CanvasEdge[]>(record.edgesJson, []);
  const viewports = decodeViewports(record.viewportJson, DEFAULT_VIEWPORT);
  const shouldRestoreHistory = record.historyJson.length <= MAX_HISTORY_RESTORE_JSON_CHARS;
  const extractedImagePool = extractImagePoolFromHistoryJson(record.historyJson);
  // Always parse the structural multi-canvas data. The size limit only
  // controls whether undo/redo snapshots are restored.
  const parsedHistoryPayload = parsePersistedHistoryPayload(record.historyJson);
  const hasPersistedCanvases = Object.prototype.hasOwnProperty.call(parsedHistoryPayload, 'canvases');
  if (hasPersistedCanvases && !Array.isArray(parsedHistoryPayload.canvases)) {
    throw new Error(`Invalid persisted canvas list for project ${record.id}`);
  }
  const parsedCanvases = Array.isArray(parsedHistoryPayload.canvases)
    ? parsedHistoryPayload.canvases
        .map((canvas) => normalizePersistedCanvas(canvas, shouldRestoreHistory, record))
        .filter((canvas): canvas is ProjectCanvas => canvas !== null)
    : [];

  if (hasPersistedCanvases && parsedCanvases.length === 0) {
    throw new Error(`Persisted canvas list is empty or invalid for project ${record.id}`);
  }

  if (!shouldRestoreHistory) {
    console.warn(
      `Skip restoring oversized undo history (${record.historyJson.length} chars) for project ${record.id}; canvas data was preserved`
    );
  }

  const parsedHistory = {
    past: shouldRestoreHistory && Array.isArray(parsedHistoryPayload.past)
      ? parsedHistoryPayload.past
      : [],
    future: shouldRestoreHistory && Array.isArray(parsedHistoryPayload.future)
      ? parsedHistoryPayload.future
      : [],
  };
  const activeCanvasId = typeof parsedHistoryPayload.activeCanvasId === 'string'
    ? parsedHistoryPayload.activeCanvasId
    : '';
  const fallbackCanvas: ProjectCanvas = {
    id: activeCanvasId || uuidv4(),
    name: '画布 1',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    nodes: parsedNodes,
    edges: parsedEdges,
    viewport: viewports.active,
    history: parsedHistory,
  };
  const canvases = parsedCanvases.length > 0 ? parsedCanvases.map((canvas) => ({
    ...canvas, viewport: viewports.get(canvas.id, canvas.viewport),
  })) : [fallbackCanvas];
  const resolvedActiveCanvas = canvases.find((canvas) => canvas.id === activeCanvasId) ?? canvases[0] ?? fallbackCanvas;

  const persistedProject: PersistedProject = {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    nodeCount: resolvedActiveCanvas.nodes.length,
    nodes: resolvedActiveCanvas.nodes,
    edges: resolvedActiveCanvas.edges,
    viewport: resolvedActiveCanvas.viewport ?? DEFAULT_VIEWPORT,
    history: resolvedActiveCanvas.history ?? createEmptyHistory(),
    canvases,
    activeCanvasId: resolvedActiveCanvas.id,
    imagePool: Array.isArray(parsedHistoryPayload.imagePool)
      ? parsedHistoryPayload.imagePool
      : extractedImagePool,
    agentState: normalizeAgentState(parsedHistoryPayload.agentState),
  };

  const decodedProject = decodeProject(persistedProject);
  return {
    ...decodedProject,
    nodeCount: decodedProject.nodes.length,
    viewport: decodedProject.viewport ?? DEFAULT_VIEWPORT,
    history: decodedProject.history ?? createEmptyHistory(),
    canvases: decodedProject.canvases.length > 0 ? decodedProject.canvases : [fallbackCanvas],
    activeCanvasId: decodedProject.activeCanvasId || decodedProject.canvases[0]?.id || fallbackCanvas.id,
    agentState: decodedProject.agentState ?? createEmptyAgentProjectState(),
  };
}

function normalizeAgentState(value: unknown): AgentProjectState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return createEmptyAgentProjectState();
  }
  const raw = value as Partial<AgentProjectState>;
  const messages = Array.isArray(raw.messages)
    ? raw.messages.filter((message): message is AgentProjectState['messages'][number] => (
      Boolean(message)
      && typeof message === 'object'
      && typeof message.id === 'string'
      && (message.role === 'user' || message.role === 'assistant' || message.role === 'system')
      && typeof message.content === 'string'
      && typeof message.createdAt === 'number'
    )).slice(-80)
    : [];
  const plan = raw.plan && typeof raw.plan === 'object' && !Array.isArray(raw.plan)
    ? raw.plan
    : null;
  const conversationHistory = Array.isArray(raw.conversationHistory)
    ? raw.conversationHistory.filter((conversation): conversation is AgentProjectState['conversationHistory'][number] => (
      Boolean(conversation)
      && typeof conversation === 'object'
      && typeof conversation.id === 'string'
      && typeof conversation.title === 'string'
      && typeof conversation.createdAt === 'number'
      && typeof conversation.updatedAt === 'number'
      && Array.isArray(conversation.messages)
      && conversation.messages.every((message) => (
        Boolean(message)
        && typeof message === 'object'
        && typeof message.id === 'string'
        && (message.role === 'user' || message.role === 'assistant' || message.role === 'system')
        && typeof message.content === 'string'
        && typeof message.createdAt === 'number'
      ))
      && (conversation.plan === null || (typeof conversation.plan === 'object' && !Array.isArray(conversation.plan)))
      && typeof conversation.modelId === 'string'
      && (conversation.skillId === undefined || typeof conversation.skillId === 'string')
    )).slice(0, 30)
    : [];
  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments.filter((attachment): attachment is AgentProjectState['attachments'][number] => (
      Boolean(attachment)
      && typeof attachment === 'object'
      && typeof attachment.id === 'string'
      && typeof attachment.name === 'string'
      && (attachment.type === 'image' || attachment.type === 'video' || attachment.type === 'audio' || attachment.type === 'file')
      && typeof attachment.source === 'string'
      && (attachment.mimeType === undefined || typeof attachment.mimeType === 'string')
      && (attachment.size === undefined || typeof attachment.size === 'number')
      && (attachment.assetId === undefined || typeof attachment.assetId === 'string')
    )).slice(-8)
    : [];
  return {
    messages,
    plan: plan as AgentProjectState['plan'],
    modelId: typeof raw.modelId === 'string' ? raw.modelId.trim() : '',
    conversationHistory,
    imageModelId: typeof raw.imageModelId === 'string' ? raw.imageModelId.trim() : '',
    videoModelId: typeof raw.videoModelId === 'string' ? raw.videoModelId.trim() : '',
    audioModelId: typeof raw.audioModelId === 'string' ? raw.audioModelId.trim() : '',
    generationMode: raw.generationMode === 'auto' ? 'auto' : 'manual',
    attachments,
    skillId: typeof raw.skillId === 'string' ? raw.skillId.trim() : '',
  };
}

interface PersistProjectOptions {
  immediate?: boolean;
  debounceMs?: number;
}

function hasViewportMeaningfulDelta(current: Viewport, next: Viewport): boolean {
  return (
    Math.abs(current.x - next.x) > VIEWPORT_EPSILON ||
    Math.abs(current.y - next.y) > VIEWPORT_EPSILON ||
    Math.abs(current.zoom - next.zoom) > VIEWPORT_EPSILON
  );
}

function normalizeViewport(viewport: Viewport): Viewport {
  return {
    x: Number(viewport.x.toFixed(2)),
    y: Number(viewport.y.toFixed(2)),
    zoom: Number(viewport.zoom.toFixed(4)),
  };
}

function persistProject(project: Project, options?: PersistProjectOptions): void {
  if (deletingProjectIds.has(project.id)) return;
  projectSaves.enqueue(project, options?.immediate ? 0 : options?.debounceMs ?? UPSERT_DEBOUNCE_MS);
}

function persistProjectDelete(projectId: string): void {
  deletingProjectIds.add(projectId);
  const lastWrite = projectSaves.discard(projectId);
  void Promise.resolve(lastWrite).then(() => deleteProjectRecord(projectId))
    .catch((error) => console.error('Failed to delete project record', error))
    .finally(() => deletingProjectIds.delete(projectId));
}

function updateProjectSummary(
  summaries: ProjectSummary[],
  updated: ProjectSummary
): ProjectSummary[] {
  const next = summaries.map((summary) => (summary.id === updated.id ? updated : summary));
  next.sort((a, b) => b.updatedAt - a.updatedAt);
  return next;
}

interface ProjectState {
  projects: ProjectSummary[];
  currentProjectId: string | null;
  currentProject: Project | null;
  isHydrated: boolean;
  isOpeningProject: boolean;

  hydrate: () => Promise<void>;
  createProject: (name: string) => string;
  importLocalProject: (input: {
    name: string;
    nodes: CanvasNode[];
    edges: CanvasEdge[];
    viewport: Viewport;
    history: CanvasHistoryState;
  } | Pick<Project, 'name' | 'canvases' | 'activeCanvasId' | 'agentState'>) => string;
  deleteProject: (id: string) => void;
  renameProject: (id: string, name: string) => void;
  openProject: (id: string) => void;
  createCanvas: (name?: string) => string | null;
  openCanvas: (canvasId: string) => void;
  patchInactiveGeneration: (projectId: string, canvasId: string, nodeId: string, requestId: string,
    patch: Partial<CanvasNodeData>) => boolean;
  renameCanvas: (canvasId: string, name: string) => void;
  deleteCanvas: (canvasId: string) => void;
  closeProject: (options?: { useStoredSnapshot?: boolean }) => Promise<boolean>;
  getCurrentProject: () => Project | null;
  saveCurrentProject: (
    nodes: CanvasNode[],
    edges: CanvasEdge[],
    viewport?: Viewport,
    history?: CanvasHistoryState,
    options?: PersistProjectOptions
  ) => void;
  saveCurrentProjectAgentState: (agentState: AgentProjectState) => void;
  saveCurrentProjectViewport: (viewport: Viewport) => void;
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  projects: [],
  currentProjectId: null,
  currentProject: null,
  isHydrated: false,
  isOpeningProject: false,

  hydrate: async () => {
    if (get().isHydrated) {
      return;
    }

    try {
      const records = await listProjectSummaries();
      const projects = records.map(toProjectSummary).sort((a, b) => b.updatedAt - a.updatedAt);
      const lastOpenProjectId = readLastOpenProjectId();
      const projectToRestore = lastOpenProjectId
        ? projects.find((project) => project.id === lastOpenProjectId)
        : null;
      set({
        projects,
        currentProjectId: null,
        currentProject: null,
        isHydrated: true,
        isOpeningProject: Boolean(projectToRestore),
      });
      if (projectToRestore) {
        get().openProject(projectToRestore.id);
      }
    } catch (error) {
      console.error('Failed to hydrate project summaries from SQLite', error);
      set({
        projects: [],
        currentProjectId: null,
        currentProject: null,
        isHydrated: true,
      });
    }
  },

  createProject: (name) => {
    const id = uuidv4();
    const now = Date.now();
    const canvas = createEmptyProjectCanvas('画布 1', now);
    const project: Project = {
      id,
      name,
      createdAt: now,
      updatedAt: now,
      nodeCount: 0,
      nodes: canvas.nodes,
      edges: canvas.edges,
      viewport: canvas.viewport,
      history: canvas.history,
      canvases: [canvas],
      activeCanvasId: canvas.id,
      agentState: createEmptyAgentProjectState(),
    };

    set((state) => ({
      projects: [{ ...project, isDrama: hasDramaWorkflow(project) }, ...state.projects],
      currentProjectId: id,
      currentProject: project,
      isOpeningProject: false,
    }));
    writeLastOpenProjectId(id);
    persistProject(project, { immediate: true });
    return id;
  },

  importLocalProject: (input) => {
    const id = uuidv4();
    const now = Date.now();
    const activeIndex = 'canvases' in input ? input.canvases.findIndex(item => item.id === input.activeCanvasId) : 0;
    const canvases: ProjectCanvas[] = 'canvases' in input
      ? input.canvases.map(item => ({ ...item, id: uuidv4() }))
      : [{
          ...createEmptyProjectCanvas('画布 1', now),
          nodes: input.nodes,
          edges: input.edges,
          viewport: input.viewport ?? DEFAULT_VIEWPORT,
          history: input.history ?? createEmptyHistory(),
        }];
    const canvas = canvases[activeIndex];
    if (!canvas) throw new Error('Missing active canvas');
    const project: Project = {
      id,
      name: input.name.trim() || '导入项目',
      createdAt: now,
      updatedAt: now,
      nodeCount: canvas.nodes.length,
      nodes: canvas.nodes,
      edges: canvas.edges,
      viewport: canvas.viewport,
      history: canvas.history,
      canvases,
      activeCanvasId: canvas.id,
      agentState: 'agentState' in input ? normalizeAgentState(input.agentState) : createEmptyAgentProjectState(),
    };

    set((state) => ({
      projects: [{ ...project, isDrama: hasDramaWorkflow(project) }, ...state.projects],
      currentProjectId: id,
      currentProject: project,
      isOpeningProject: false,
    }));
    writeLastOpenProjectId(id);
    persistProject(project, { immediate: true });
    return id;
  },

  deleteProject: (id) => {
    set((state) => ({
      projects: state.projects.filter((project) => project.id !== id),
      currentProjectId: state.currentProjectId === id ? null : state.currentProjectId,
      currentProject: state.currentProject?.id === id ? null : state.currentProject,
      isOpeningProject: false,
    }));

    persistProjectDelete(id);
    clearLastOpenProjectId(id);
  },

  renameProject: (id, name) => {
    const now = Date.now();

    set((state) => {
      const projects = state.projects.map((summary) =>
        summary.id === id
          ? {
              ...summary,
              name,
              updatedAt: now,
            }
          : summary
      );

      return {
        projects: projects.sort((a, b) => b.updatedAt - a.updatedAt),
        currentProject:
          state.currentProject?.id === id
            ? {
                ...state.currentProject,
                name,
                updatedAt: now,
              }
            : state.currentProject,
      };
    });

    const nextCurrentProject = get().currentProject?.id === id ? get().currentProject : null;
    if (nextCurrentProject) {
      persistProject(nextCurrentProject, { immediate: true });
      return;
    }

    void renameProjectRecord(id, name, now).catch((error) => {
      console.error('Failed to rename project record', error);
    });
  },

  openProject: (id) => {
    const reqSeq = ++openProjectRequestSeq;
    useCanvasStore.getState().closeImageViewer();
    set({ isOpeningProject: true });

    void (async () => {
      try {
        if (!await projectSaves.flush(id)) throw new Error('Pending project changes could not be saved');
        const record = await getProjectRecord(id);
        if (reqSeq !== openProjectRequestSeq) {
          return;
        }
        if (!record) {
          set({ isOpeningProject: false });
          return;
        }

        const project = fromProjectRecord(record);
        writeLastOpenProjectId(id);
        set((state) => ({
          currentProjectId: id,
          currentProject: project,
          isOpeningProject: false,
          projects: updateProjectSummary(state.projects, {
            id: project.id,
            name: project.name,
            createdAt: project.createdAt,
            updatedAt: project.updatedAt,
            nodeCount: project.nodeCount,
            isDrama: hasDramaWorkflow(project),
          }),
        }));
      } catch (error) {
        if (reqSeq !== openProjectRequestSeq) {
          return;
        }
        console.error('Failed to open project', error);
        set({ isOpeningProject: false });
      }
    })();
  },

  createCanvas: (name) => {
    const currentProject = get().getCurrentProject();
    if (!currentProject) {
      return null;
    }
    const canvasState = useCanvasStore.getState();
    const now = Date.now();
    const syncedProject = withActiveCanvasSnapshot(
      currentProject,
      canvasState.nodes,
      canvasState.edges,
      canvasState.currentViewport ?? currentProject.viewport ?? DEFAULT_VIEWPORT,
      canvasState.history ?? currentProject.history ?? createEmptyHistory(),
      now
    );
    const canvas = createEmptyProjectCanvas(
      name?.trim() || `画布 ${syncedProject.canvases.length + 1}`,
      now
    );
    const nextProject: Project = {
      ...syncedProject,
      nodes: canvas.nodes,
      edges: canvas.edges,
      viewport: canvas.viewport,
      history: canvas.history,
      canvases: [...syncedProject.canvases, canvas],
      activeCanvasId: canvas.id,
      nodeCount: 0,
      updatedAt: now,
    };
    set((state) => ({
      currentProject: nextProject,
      projects: updateProjectSummary(state.projects, {
        id: nextProject.id,
        name: nextProject.name,
        createdAt: nextProject.createdAt,
        updatedAt: nextProject.updatedAt,
        nodeCount: nextProject.nodeCount,
        isDrama: hasDramaWorkflow(nextProject),
      }),
    }));
    persistProject(nextProject, { immediate: true });
    return canvas.id;
  },

  openCanvas: (canvasId) => {
    const currentProject = get().getCurrentProject();
    if (!currentProject || currentProject.activeCanvasId === canvasId) {
      return;
    }
    const targetCanvas = currentProject.canvases.find((canvas) => canvas.id === canvasId);
    if (!targetCanvas) {
      return;
    }
    const canvasState = useCanvasStore.getState();
    const now = Date.now();
    const syncedProject = withActiveCanvasSnapshot(
      currentProject,
      canvasState.nodes,
      canvasState.edges,
      canvasState.currentViewport ?? currentProject.viewport ?? DEFAULT_VIEWPORT,
      canvasState.history ?? currentProject.history ?? createEmptyHistory(),
      now
    );
    const nextTargetCanvas = syncedProject.canvases.find((canvas) => canvas.id === canvasId) ?? targetCanvas;
    const nextProject: Project = {
      ...syncedProject,
      nodes: nextTargetCanvas.nodes,
      edges: nextTargetCanvas.edges,
      viewport: nextTargetCanvas.viewport ?? DEFAULT_VIEWPORT,
      history: nextTargetCanvas.history ?? createEmptyHistory(),
      activeCanvasId: nextTargetCanvas.id,
      nodeCount: nextTargetCanvas.nodes.length,
      updatedAt: now,
    };
    set((state) => ({
      currentProject: nextProject,
      projects: updateProjectSummary(state.projects, {
        id: nextProject.id,
        name: nextProject.name,
        createdAt: nextProject.createdAt,
        updatedAt: nextProject.updatedAt,
        nodeCount: nextProject.nodeCount,
        isDrama: hasDramaWorkflow(nextProject),
      }),
    }));
    persistProject(nextProject, { immediate: true });
  },

  renameCanvas: (canvasId, name) => {
    const currentProject = get().getCurrentProject();
    const nextName = name.trim();
    if (!currentProject || !nextName) {
      return;
    }
    const now = Date.now();
    const nextCanvases = currentProject.canvases.map((canvas) => (
      canvas.id === canvasId ? { ...canvas, name: nextName, updatedAt: now } : canvas
    ));
    const activeCanvas = nextCanvases.find((canvas) => canvas.id === currentProject.activeCanvasId) ?? nextCanvases[0];
    if (!activeCanvas) {
      return;
    }
    const nextProject: Project = {
      ...currentProject,
      canvases: nextCanvases,
      nodes: activeCanvas.nodes,
      edges: activeCanvas.edges,
      viewport: activeCanvas.viewport,
      history: activeCanvas.history,
      updatedAt: now,
    };
    set({ currentProject: nextProject });
    persistProject(nextProject, { immediate: true });
  },

  deleteCanvas: (canvasId) => {
    const currentProject = get().getCurrentProject();
    if (!currentProject || currentProject.canvases.length <= 1) {
      return;
    }
    const now = Date.now();
    const remainingCanvases = currentProject.canvases.filter((canvas) => canvas.id !== canvasId);
    const activeCanvas = currentProject.activeCanvasId === canvasId
      ? remainingCanvases[0]
      : remainingCanvases.find((canvas) => canvas.id === currentProject.activeCanvasId) ?? remainingCanvases[0];
    if (!activeCanvas) {
      return;
    }
    const nextProject: Project = {
      ...currentProject,
      canvases: remainingCanvases,
      activeCanvasId: activeCanvas.id,
      nodes: activeCanvas.nodes,
      edges: activeCanvas.edges,
      viewport: activeCanvas.viewport ?? DEFAULT_VIEWPORT,
      history: activeCanvas.history ?? createEmptyHistory(),
      nodeCount: activeCanvas.nodes.length,
      updatedAt: now,
    };
    set((state) => ({
      currentProject: nextProject,
      projects: updateProjectSummary(state.projects, {
        id: nextProject.id,
        name: nextProject.name,
        createdAt: nextProject.createdAt,
        updatedAt: nextProject.updatedAt,
        nodeCount: nextProject.nodeCount,
        isDrama: hasDramaWorkflow(nextProject),
      }),
    }));
    persistProject(nextProject, { immediate: true });
  },
  patchInactiveGeneration: (projectId, canvasId, nodeId, requestId, patch) => {
    const project = get().currentProject;
    if (!project || project.id !== projectId || project.activeCanvasId === canvasId) return false;
    const canvas = project.canvases.find(item => item.id === canvasId);
    const target = canvas?.nodes.find(node => node.id === nodeId);
    if (!canvas || !target || target.data.generationRequestId !== requestId) return false;
    const updatedAt = Date.now();
    const nodes = canvas.nodes.map(node => node !== target ? node
      : { ...node, data: { ...node.data, ...patch } as CanvasNodeData });
    const canvases = project.canvases.map(item => item === canvas ? { ...item, nodes, updatedAt } : item);
    const next = { ...project, canvases, updatedAt };
    set({ currentProject: next });
    persistProject(next, { immediate: true });
    return true;
  },
  closeProject: async (options) => {
    openProjectRequestSeq += 1;
    useCanvasStore.getState().closeImageViewer();
    const { currentProjectId, currentProject } = get();
    let persistedSummary: ProjectSummary | null = null;

    if (currentProjectId && currentProject && currentProject.id === currentProjectId) {
      const canvasState = useCanvasStore.getState();
      if (!options?.useStoredSnapshot) {
        get().saveCurrentProject(canvasState.nodes, canvasState.edges, canvasState.currentViewport,
          canvasState.history, { immediate: true });
      }
      if (!await projectSaves.flush(currentProjectId) || get().currentProjectId !== currentProjectId) return false;
      const nextProject = get().currentProject!;

      persistedSummary = {
        id: nextProject.id,
        name: nextProject.name,
        createdAt: nextProject.createdAt,
        updatedAt: nextProject.updatedAt,
        nodeCount: nextProject.nodeCount,
        isDrama: hasDramaWorkflow(nextProject),
      };
    }

    set((state) => ({
      projects: persistedSummary
        ? updateProjectSummary(state.projects, persistedSummary)
        : state.projects,
      currentProjectId: null,
      currentProject: null,
      isOpeningProject: false,
    }));
    clearLastOpenProjectId(currentProjectId ?? undefined);
    return true;
  },

  getCurrentProject: () => {
    const { currentProjectId, currentProject } = get();
    if (!currentProjectId || !currentProject) {
      return null;
    }
    if (currentProject.id !== currentProjectId) {
      return null;
    }
    return currentProject;
  },

  saveCurrentProject: (nodes, edges, viewport, history, options) => {
    const { currentProjectId, currentProject } = get();
    if (!currentProjectId || !currentProject || currentProject.id !== currentProjectId) {
      return;
    }

    const nextViewport = viewport ?? currentProject.viewport ?? DEFAULT_VIEWPORT;
    const nextHistory = history ?? currentProject.history ?? createEmptyHistory();
    const nextNodeCount = nodes.length;
    const activeCanvas = resolveActiveCanvas(currentProject);

    const hasChanged =
      currentProject.nodes !== nodes ||
      currentProject.edges !== edges ||
      currentProject.history !== nextHistory ||
      currentProject.nodeCount !== nextNodeCount ||
      activeCanvas.nodes !== nodes ||
      activeCanvas.edges !== edges ||
      activeCanvas.history !== nextHistory;
    if (!hasChanged) {
      get().saveCurrentProjectViewport(nextViewport);
      if (options?.immediate) void projectSaves.flush(currentProjectId);
      return;
    }

    const nextProject: Project = withActiveCanvasSnapshot(
      currentProject,
      nodes,
      edges,
      nextViewport,
      nextHistory,
      Date.now()
    );

    set((state) => ({
      currentProject: nextProject,
      projects: updateProjectSummary(state.projects, {
        id: nextProject.id,
        name: nextProject.name,
        createdAt: nextProject.createdAt,
        updatedAt: nextProject.updatedAt,
        nodeCount: nextProject.nodeCount,
        isDrama: hasDramaWorkflow(nextProject),
      }),
    }));
    persistProject(nextProject, options);
  },

  saveCurrentProjectAgentState: (agentState) => {
    const { currentProjectId, currentProject } = get();
    if (!currentProjectId || !currentProject || currentProject.id !== currentProjectId) {
      return;
    }
    const nextProject: Project = {
      ...currentProject,
      agentState: normalizeAgentState(agentState),
      updatedAt: Date.now(),
    };
    set((state) => ({
      currentProject: nextProject,
      projects: updateProjectSummary(state.projects, {
        id: nextProject.id,
        name: nextProject.name,
        createdAt: nextProject.createdAt,
        updatedAt: nextProject.updatedAt,
        nodeCount: nextProject.nodeCount,
        isDrama: hasDramaWorkflow(nextProject),
      }),
    }));
    persistProject(nextProject);
  },

  saveCurrentProjectViewport: (viewport) => {
    const { currentProjectId, currentProject } = get();
    if (!currentProjectId || !currentProject || currentProject.id !== currentProjectId) {
      return;
    }

    const nextViewport = normalizeViewport(viewport);
    const hasChanged = hasViewportMeaningfulDelta(currentProject.viewport, nextViewport);
    if (!hasChanged) {
      return;
    }

    const activeCanvas = resolveActiveCanvas(currentProject);
    const nextCanvas = { ...activeCanvas, viewport: nextViewport, updatedAt: Date.now() };
    const nextProject: Project = {
      ...currentProject,
      viewport: nextViewport,
      canvases: currentProject.canvases.map((canvas) => (
        canvas.id === nextCanvas.id ? nextCanvas : canvas
      )),
    };

    set({ currentProject: nextProject });
    if (!deletingProjectIds.has(currentProjectId)) {
      projectSaves.enqueueViewport(nextProject, VIEWPORT_UPSERT_DEBOUNCE_MS);
    }
  },
}));
