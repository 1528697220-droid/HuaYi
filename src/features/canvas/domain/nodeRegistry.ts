import {
  CANVAS_NODE_TYPES,
  DEFAULT_ASPECT_RATIO,
  type ImageSize,
  type CanvasNodeData,
  type CanvasNodeType,
  type ExportImageNodeData,
  type GroupNodeData,
  type ImageEditNodeData,
  type StoryboardSplitNodeData,
  type StoryboardGenNodeData,
  type TextAnnotationNodeData,
  type UploadImageNodeData,
  type TextGenNodeData,
  type VideoGenNodeData,
  type AudioGenNodeData,
  type ScriptInputNodeData,
  type ScriptSegmentNodeData,
  type StoryboardPromptNodeData,
  type ScriptAnalysisNodeData,
  type SubjectExtractNodeData,
  type DirectorDeskNodeData,
} from './canvasNodes';
import { DEFAULT_NODE_DISPLAY_NAME } from './nodeDisplay';
import {
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_AUDIO_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
  listAudioModels, listImageModels, listTextModels, listVideoModels,
  getImageModel, getVideoModel, resolveImageModelResolution, resolveVideoModelResolutions,
} from '../models';
import { useSettingsStore, type LastSelectedModelMediaType } from '@/stores/settingsStore';

export type MenuIconKey = 'upload' | 'sparkles' | 'layout' | 'text';

function getLastSelectedModelId(mediaType: LastSelectedModelMediaType, fallback: string): string {
  const { lastSelectedModelIds, customApiProviders, providerEnabled } = useSettingsStore.getState();
  const models = { image: listImageModels, audio: listAudioModels, text: listTextModels, video: listVideoModels }
    [mediaType](customApiProviders, providerEnabled);
  return models.find(model => model.id === lastSelectedModelIds?.[mediaType])?.id
    ?? models.find(model => model.id === fallback)?.id ?? models[0]?.id ?? fallback;
}

function getDefaultImageOutputSettings(modelId: string) {
  const settings = useSettingsStore.getState();
  const model = getImageModel(modelId, settings.customApiProviders, settings.providerEnabled);
  const defaults = settings.globalMediaOutputDefaults;
  const aspectRatio = model.aspectRatios.some((item) => item.value === defaults?.imageAspectRatio)
    ? defaults.imageAspectRatio
    : model.aspectRatios.find((item) => item.value === '16:9')?.value ?? model.defaultAspectRatio;
  const resolution = resolveImageModelResolution(model, defaults?.imageResolution, model.defaultExtraParams).value;
  return { aspectRatio, resolution };
}

function getDefaultVideoOutputSettings(modelId: string) {
  const settings = useSettingsStore.getState();
  const model = getVideoModel(modelId, settings.customApiProviders, settings.providerEnabled);
  const defaults = settings.globalMediaOutputDefaults;
  const aspectRatio = model.aspectRatios.some((item) => item.value === defaults?.videoAspectRatio)
    ? defaults.videoAspectRatio
    : model.aspectRatios.find((item) => item.value === '16:9')?.value ?? model.defaultAspectRatio;
  const resolutions = resolveVideoModelResolutions(model, { extraParams: model.defaultExtraParams });
  const resolution = resolutions.find((item) => item.value === defaults?.videoResolution)?.value
    ?? resolutions.find((item) => item.value === model.defaultResolution)?.value
    ?? resolutions[0]?.value
    ?? model.defaultResolution;
  return { aspectRatio, resolution };
}

export interface CanvasNodeCapabilities {
  toolbar: boolean;
  promptInput: boolean;
}

export interface CanvasNodeConnectivity {
  sourceHandle: boolean;
  targetHandle: boolean;
  connectMenu: {
    fromSource: boolean;
    fromTarget: boolean;
  };
}

export interface CanvasNodeDefinition<TData extends CanvasNodeData = CanvasNodeData> {
  type: CanvasNodeType;
  menuLabelKey: string;
  menuIcon: MenuIconKey;
  visibleInMenu: boolean;
  agentCreatable?: boolean;
  capabilities: CanvasNodeCapabilities;
  connectivity: CanvasNodeConnectivity;
  createDefaultData: () => TData;
}

const uploadNodeDefinition: CanvasNodeDefinition<UploadImageNodeData> = {
  type: CANVAS_NODE_TYPES.upload,
  menuLabelKey: 'node.menu.uploadImage',
  menuIcon: 'upload',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: false,
      fromTarget: true,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.upload],
    imageUrl: null,
    previewImageUrl: null,
    aspectRatio: '1:1',
    isSizeManuallyAdjusted: false,
    sourceFileName: null,
    mediaType: 'image',
    videoUrl: null,
    audioUrl: null,
    fileUrl: null,
    sourceMimeType: null,
    sourceFileSize: null,
  }),
};

const imageEditNodeDefinition: CanvasNodeDefinition<ImageEditNodeData> = {
  type: CANVAS_NODE_TYPES.imageEdit,
  menuLabelKey: 'node.menu.aiImageGeneration',
  menuIcon: 'sparkles',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => {
    const model = getLastSelectedModelId('image', DEFAULT_IMAGE_MODEL_ID);
    const output = getDefaultImageOutputSettings(model);
    return ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.imageEdit],
    imageCardType: 'roleImage',
    imageUrl: null,
    previewImageUrl: null,
    aspectRatio: output.aspectRatio,
    isSizeManuallyAdjusted: false,
    requestAspectRatio: output.aspectRatio,
    prompt: '',
    model,
    size: output.resolution as ImageSize,
    extraParams: {},
    isGenerating: false,
    generationStartedAt: null,
    generationDurationMs: 60000,
    });
  },
};

const exportImageNodeDefinition: CanvasNodeDefinition<ExportImageNodeData> = {
  type: CANVAS_NODE_TYPES.exportImage,
  menuLabelKey: 'node.menu.uploadImage',
  menuIcon: 'upload',
  visibleInMenu: false,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: false,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.exportImage],
    imageUrl: null,
    previewImageUrl: null,
    aspectRatio: DEFAULT_ASPECT_RATIO,
    isSizeManuallyAdjusted: false,
    resultKind: 'generic',
  }),
};

const groupNodeDefinition: CanvasNodeDefinition<GroupNodeData> = {
  type: CANVAS_NODE_TYPES.group,
  menuLabelKey: 'node.menu.storyboard',
  menuIcon: 'layout',
  visibleInMenu: false,
  capabilities: {
    toolbar: false,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: false,
    targetHandle: false,
    connectMenu: {
      fromSource: false,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.group],
    label: '组',
  }),
};

const textAnnotationNodeDefinition: CanvasNodeDefinition<TextAnnotationNodeData> = {
  type: CANVAS_NODE_TYPES.textAnnotation,
  menuLabelKey: 'node.menu.textAnnotation',
  menuIcon: 'text',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: false,
    targetHandle: false,
    connectMenu: {
      fromSource: false,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.textAnnotation],
    content: '',
  }),
};

const directorDeskNodeDefinition: CanvasNodeDefinition<DirectorDeskNodeData> = {
  type: CANVAS_NODE_TYPES.directorDesk,
  menuLabelKey: 'node.menu.directorDesk',
  menuIcon: 'layout',
  visibleInMenu: false,
  agentCreatable: true,
  capabilities: {
    toolbar: false,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: true,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.directorDesk],
    directorDeskInstanceId: null,
    description: '在3D空间中搭建场景并进行多视角截图',
  }),
};

const storyboardSplitDefinition: CanvasNodeDefinition<StoryboardSplitNodeData> = {
  type: CANVAS_NODE_TYPES.storyboardSplit,
  menuLabelKey: 'node.menu.storyboard',
  menuIcon: 'layout',
  visibleInMenu: false,
  capabilities: {
    toolbar: false,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: false,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.storyboardSplit],
    aspectRatio: DEFAULT_ASPECT_RATIO,
    frameAspectRatio: DEFAULT_ASPECT_RATIO,
    gridRows: 2,
    gridCols: 2,
    frames: [],
    exportOptions: {
      showFrameIndex: false,
      showFrameNote: false,
      notePlacement: 'overlay',
      imageFit: 'cover',
      frameIndexPrefix: 'S',
      cellGap: 8,
      outerPadding: 0,
      fontSize: 4,
      backgroundColor: '#0f1115',
      textColor: '#f8fafc',
    },
  }),
};

const storyboardGenNodeDefinition: CanvasNodeDefinition<StoryboardGenNodeData> = {
  type: CANVAS_NODE_TYPES.storyboardGen,
  menuLabelKey: 'node.menu.storyboardGen',
  menuIcon: 'sparkles',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => {
    const model = getLastSelectedModelId('image', DEFAULT_IMAGE_MODEL_ID);
    const output = getDefaultImageOutputSettings(model);
    return ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.storyboardGen],
    gridRows: 2,
    gridCols: 2,
    frames: [],
    ratioControlMode: 'cell',
    model,
    size: output.resolution as ImageSize,
    requestAspectRatio: output.aspectRatio,
    extraParams: {},
    imageUrl: null,
    previewImageUrl: null,
    aspectRatio: DEFAULT_ASPECT_RATIO,
    isGenerating: false,
    generationStartedAt: null,
    generationDurationMs: 60000,
    });
  },
};

const textGenNodeDefinition: CanvasNodeDefinition<TextGenNodeData> = {
  type: CANVAS_NODE_TYPES.textGen,
  menuLabelKey: 'node.menu.textGen',
  menuIcon: 'text',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.textGen],
    prompt: '',
    model: getLastSelectedModelId('text', DEFAULT_TEXT_MODEL_ID),
    content: '',
    extraParams: {},
    isGenerating: false,
    generationStartedAt: null,
    generationDurationMs: 10000,
  }),
};

const videoGenNodeDefinition: CanvasNodeDefinition<VideoGenNodeData> = {
  type: CANVAS_NODE_TYPES.videoGen,
  menuLabelKey: 'node.menu.videoGen',
  menuIcon: 'sparkles',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => {
    const model = getLastSelectedModelId('video', DEFAULT_VIDEO_MODEL_ID);
    const output = getDefaultVideoOutputSettings(model);
    return ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.videoGen],
    imageUrl: null,
    previewImageUrl: null,
    aspectRatio: DEFAULT_ASPECT_RATIO,
    isSizeManuallyAdjusted: false,
    requestAspectRatio: output.aspectRatio,
    prompt: '',
    model,
    size: output.resolution,
    extraParams: {},
    isGenerating: false,
    generationStartedAt: null,
    generationDurationMs: 120000,
    });
  },
};

const audioGenNodeDefinition: CanvasNodeDefinition<AudioGenNodeData> = {
  type: CANVAS_NODE_TYPES.audioGen,
  menuLabelKey: 'node.menu.audioGen',
  menuIcon: 'sparkles',
  visibleInMenu: false,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.audioGen],
    prompt: '',
    model: getLastSelectedModelId('audio', DEFAULT_AUDIO_MODEL_ID),
    audioUrl: null,
    isGenerating: false,
    generationStartedAt: null,
    generationDurationMs: 60000,
  }),
};

const scriptInputNodeDefinition: CanvasNodeDefinition<ScriptInputNodeData> = {
  type: CANVAS_NODE_TYPES.scriptInput,
  menuLabelKey: 'node.menu.scriptInput',
  menuIcon: 'text',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: false,
    connectMenu: {
      fromSource: false,
      fromTarget: true,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.scriptInput],
    scriptTitle: '',
    scriptText: '',
    model: getLastSelectedModelId('text', DEFAULT_TEXT_MODEL_ID),
    wordCount: 0,
    sourceFileName: null,
    content: JSON.stringify({ title: '', scriptText: '', wordCount: 0 }, null, 2),
  }),
};

const scriptSegmentNodeDefinition: CanvasNodeDefinition<ScriptSegmentNodeData> = {
  type: CANVAS_NODE_TYPES.scriptSegment,
  menuLabelKey: 'node.menu.scriptSegment',
  menuIcon: 'layout',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.scriptSegment],
    scriptText: '',
    model: getLastSelectedModelId('text', DEFAULT_TEXT_MODEL_ID),
    segments: [],
    history: [],
    content: '',
    isSegmenting: false,
    segmentMode: 'smart',
    durationMode: 'smart',
    targetDuration: '2 分钟',
    fixedSegmentCount: 8,
  }),
};

const storyboardPromptNodeDefinition: CanvasNodeDefinition<StoryboardPromptNodeData> = {
  type: CANVAS_NODE_TYPES.storyboardPrompt,
  menuLabelKey: 'node.menu.storyboardPrompt',
  menuIcon: 'layout',
  visibleInMenu: false,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.storyboardPrompt],
    model: getLastSelectedModelId('text', DEFAULT_TEXT_MODEL_ID),
    scenes: [],
    isGenerating: false,
    generationError: null,
  }),
};

const scriptAnalysisNodeDefinition: CanvasNodeDefinition<ScriptAnalysisNodeData> = {
  type: CANVAS_NODE_TYPES.scriptAnalysis,
  menuLabelKey: 'node.menu.scriptAnalysis',
  menuIcon: 'sparkles',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.scriptAnalysis],
    scriptText: '',
    model: getLastSelectedModelId('text', DEFAULT_TEXT_MODEL_ID),
    analysisResult: null,
    analysisError: null,
    isAnalyzing: false,
    content: '',
  }),
};

const subjectExtractNodeDefinition: CanvasNodeDefinition<SubjectExtractNodeData> = {
  type: CANVAS_NODE_TYPES.subjectExtract,
  menuLabelKey: 'node.menu.subjectExtract',
  menuIcon: 'sparkles',
  visibleInMenu: true,
  agentCreatable: true,
  capabilities: {
    toolbar: true,
    promptInput: false,
  },
  connectivity: {
    sourceHandle: true,
    targetHandle: true,
    connectMenu: {
      fromSource: true,
      fromTarget: false,
    },
  },
  createDefaultData: () => ({
    displayName: DEFAULT_NODE_DISPLAY_NAME[CANVAS_NODE_TYPES.subjectExtract],
    scriptText: '',
    model: getLastSelectedModelId('text', DEFAULT_TEXT_MODEL_ID),
    assetsList: [],
    isExtracting: false,
    extractError: null,
    content: '',
  }),
};

export const canvasNodeDefinitions: Record<CanvasNodeType, CanvasNodeDefinition> = {
  [CANVAS_NODE_TYPES.upload]: uploadNodeDefinition,
  [CANVAS_NODE_TYPES.imageEdit]: imageEditNodeDefinition,
  [CANVAS_NODE_TYPES.exportImage]: exportImageNodeDefinition,
  [CANVAS_NODE_TYPES.textAnnotation]: textAnnotationNodeDefinition,
  [CANVAS_NODE_TYPES.directorDesk]: directorDeskNodeDefinition,
  [CANVAS_NODE_TYPES.group]: groupNodeDefinition,
  [CANVAS_NODE_TYPES.storyboardSplit]: storyboardSplitDefinition,
  [CANVAS_NODE_TYPES.storyboardGen]: storyboardGenNodeDefinition,
  [CANVAS_NODE_TYPES.textGen]: textGenNodeDefinition,
  [CANVAS_NODE_TYPES.videoGen]: videoGenNodeDefinition,
  [CANVAS_NODE_TYPES.audioGen]: audioGenNodeDefinition,
  [CANVAS_NODE_TYPES.scriptInput]: scriptInputNodeDefinition,
  [CANVAS_NODE_TYPES.scriptSegment]: scriptSegmentNodeDefinition,
  [CANVAS_NODE_TYPES.storyboardPrompt]: storyboardPromptNodeDefinition,
  [CANVAS_NODE_TYPES.scriptAnalysis]: scriptAnalysisNodeDefinition,
  [CANVAS_NODE_TYPES.subjectExtract]: subjectExtractNodeDefinition,
};

export function getNodeDefinition(type: CanvasNodeType): CanvasNodeDefinition {
  return canvasNodeDefinitions[type];
}

export function isAgentCreatableNodeType(type: CanvasNodeType): boolean {
  return canvasNodeDefinitions[type]?.agentCreatable === true;
}

export function getMenuNodeDefinitions(): CanvasNodeDefinition[] {
  return Object.values(canvasNodeDefinitions).filter((definition) => definition.visibleInMenu);
}

export function nodeHasSourceHandle(type: CanvasNodeType): boolean {
  return canvasNodeDefinitions[type].connectivity.sourceHandle;
}

export function nodeHasTargetHandle(type: CanvasNodeType): boolean {
  return canvasNodeDefinitions[type].connectivity.targetHandle;
}

export function getConnectMenuNodeTypes(handleType: 'source' | 'target'): CanvasNodeType[] {
  const fromSource = handleType === 'source';
  return Object.values(canvasNodeDefinitions)
    .filter((definition) => (fromSource
      ? definition.connectivity.connectMenu.fromSource
      : definition.connectivity.connectMenu.fromTarget))
    .filter((definition) => (fromSource
      ? definition.connectivity.targetHandle
      : definition.connectivity.sourceHandle))
    .map((definition) => definition.type);
}

