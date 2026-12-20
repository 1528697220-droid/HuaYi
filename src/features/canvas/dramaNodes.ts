import {
  Type,
  FileText,
  ListChecks,
  Music,
  Upload,
  Video,
  Boxes,
  ImageIcon,
  View,
  type LucideIcon,
} from 'lucide-react';

import {
  CANVAS_NODE_TYPES,
  type CanvasNodeData,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';
export interface DramaNodeMenuItem {
  id: string;
  label: string;
  description: string;
  type: CanvasNodeType;
  icon: LucideIcon;
  defaultData: Partial<CanvasNodeData>;
}

export const basicNodeMenuItems: DramaNodeMenuItem[] = [
  {
    id: 'basic-upload-image',
    label: '上传素材',
    description: '上传图片 / 视频 / 音频 / 文件作为素材',
    type: CANVAS_NODE_TYPES.upload,
    icon: Upload,
    defaultData: {
      displayName: '上传素材',
      imageUrl: null,
      previewImageUrl: null,
      aspectRatio: '1:1',
      sourceFileName: null,
      mediaType: 'image',
      videoUrl: null,
      audioUrl: null,
      fileUrl: null,
    },
  },
  {
    id: 'basic-text',
    label: '文本',
    description: '输入提示词或生成文字内容',
    type: CANVAS_NODE_TYPES.textGen,
    icon: Type,
    defaultData: {
      displayName: '文本',
      prompt: '',
      content: '',
    },
  },
  {
    id: 'basic-image',
    label: '图片',
    description: '文生图 / 图生图，可绑定音色和管理造型',
    type: CANVAS_NODE_TYPES.imageEdit,
    icon: ImageIcon,
    defaultData: {
      displayName: '图片',
      imageCardType: 'roleImage',
      prompt: '',
      requestAspectRatio: '16:9',
      aspectRatio: '16:9',
      size: '2K',
    },
  },

  {
    id: 'basic-video',
    label: '视频',
    description: '图片或提示词生成视频',
    type: CANVAS_NODE_TYPES.videoGen,
    icon: Video,
    defaultData: {
      displayName: '视频',
      prompt: '',
      requestAspectRatio: 'auto',
      aspectRatio: '1:1',
      size: '720p',
    },
  },
  {
    id: 'basic-audio',
    label: '音频',
    description: '台词 / 旁白转语音',
    type: CANVAS_NODE_TYPES.audioGen,
    icon: Music,
    defaultData: {
      displayName: '音频',
      prompt: '',
    },
  },
];

export const dramaNodeMenuItems: DramaNodeMenuItem[] = [
  {
    id: 'script-input',
    label: '剧本上传',
    description: '写入/上传剧本 → 下游分段',
    type: CANVAS_NODE_TYPES.scriptInput,
    icon: FileText,
    defaultData: {
      displayName: '剧本上传',
      scriptTitle: '',
      scriptText: '',
      wordCount: 0,
      content: JSON.stringify({ title: '', scriptText: '', wordCount: 0 }, null, 2),
    },
  },
  {
    id: 'script-segment',
    label: '剧本分段',
    description: '剧本 → 剧本段落',
    type: CANVAS_NODE_TYPES.scriptSegment,
    icon: ListChecks,
    defaultData: {
      displayName: '剧本分段',
      scriptText: '',
      segments: [],
      history: [],
      content: '',
    },
  },
  {
    id: 'subject-extract',
    label: '主体提取',
    description: '提取角色/场景/道具 → 图片',
    type: CANVAS_NODE_TYPES.subjectExtract,
    icon: Boxes,
    defaultData: {
      displayName: '主体提取',
      scriptText: '',
      assetsList: [],
      content: '',
    },
  },
  {
    id: 'director-desk',
    label: '3D导演台',
    description: '在3D空间中搭建场景并进行多视角截图',
    type: CANVAS_NODE_TYPES.directorDesk,
    icon: View,
    defaultData: {
      displayName: '导演台',
      directorDeskInstanceId: null,
      description: '在3D空间中搭建场景并进行多视角截图',
    },
  },
];

