import { Grid2X2, MapPinned, UserRound, type LucideIcon } from 'lucide-react';
import { DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE } from '@/features/canvas/nodes/storyboardPromptUtils';

export interface PromptPresetItem {
  id: string;
  title: string;
  description?: string;
  prompt: string;
}

export interface PromptPresetGroup {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  items: PromptPresetItem[];
}

export interface ImagePromptPresetOverride {
  title?: string;
  description?: string;
  prompt?: string;
}

export type ImagePromptPresetOverrides = Record<string, ImagePromptPresetOverride>;

export const IMAGE_PROMPT_PRESET_VERSION = '2026-12-12.storyboard-layout.1';

const gridContent = '按Scene时间顺序，从左到右、从上到下，每格一个关键画面。仅使用原文与参考图中的主体和事件，保持角色身份、空间和画风连续，服装、光线和道具状态仅随剧情变化。按请求画幅均匀分格，格内独立构图，不拉伸主体。无字幕、编号、水印、气泡、界面或装饰边框。';
export const SMART_STORYBOARD_GRID_PROMPT = `根据实际镜头数生成1至12格连续分镜图，优先紧凑矩形，最多4列。若无法排满，只允许最后一行末尾空格用纯黑填充，不重复画面。${gridContent}`;

function gridStoryboard(rows: number, columns: number) {
  return `生成一张${rows}行${columns}列、共${rows * columns}格的连续分镜图。每行恰好${columns}格，不多不少，全部填满。${gridContent}`;
}
export const GRID_STORYBOARD_4_PROMPT = gridStoryboard(2, 2);
export const GRID_STORYBOARD_6_PROMPT = gridStoryboard(2, 3);
export const GRID_STORYBOARD_9_PROMPT = gridStoryboard(3, 3);
export const GRID_STORYBOARD_12_PROMPT = gridStoryboard(3, 4);

export const STORYBOARD_BOARD_PROMPT = DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE;

export interface ImageQuickActionItem {
  id: string;
  title: string;
  description: string;
  prompt: string;
  promptTag?: string;
  icon: LucideIcon;
}

export const DEFAULT_PROMPT_PRESET_GROUPS: PromptPresetGroup[] = [
  {
    id: 'role',
    title: '人设参考',
    description: '人物三视图、脸部、服装与角色解析',
    icon: UserRound,
    items: [
      {
        id: 'role-three-view-face',
        title: '角色三视图',
        description: '三视图加脸部特写，便于保持一致性',
        prompt:
          '纯白背景，三视图加面部特写，按画幅规整分四区。面部清晰，正面、90°侧面、背面三幅全身像等高对齐，同一人物、同一造型与材质，无透视畸变和多余元素。',
      },
      {
        id: 'role-analysis',
        title: '人设解析图',
        description: '角色外貌、服装、气质、关键道具',
        prompt:
          '人设解析图：展示角色全身形象、脸部特写、服装细节和原文明确的关键道具，版式清晰，沿用项目画风。',
      },
    ],
  },
  {
    id: 'scene',
    title: '场景参考',
    description: '场景 4 视图、空间结构、氛围参考',
    icon: MapPinned,
    items: [
      {
        id: 'scene-four-view',
        title: '场景4视图',
        description: '远景、中景、近景、细节四宫格',
        prompt:
          '场景四景别参考图：同一无人场景以四宫格展示远景空间、中景动线、近景主体区域、关键陈设细节，光线与空间关系统一。',
      },
      {
        id: 'scene-layout',
        title: '场景空间解析',
        description: '空间布局、机位、光线和关键陈设',
        prompt:
          '场景空间解析图：展示无人空间布局、机位方向、入口出口、关键陈设、光线来源与色彩，保证方位和尺度一致。',
      },
      {
        id: 'scene-atmosphere',
        title: '场景氛围板',
        description: '灯光、色调、材质与情绪氛围',
        prompt:
          '场景氛围参考板：展示同一无人场景的灯光、色调、材质及原文指定的天气或时间变化，保持空间结构一致。',
      },
    ],
  },
  {
    id: 'grid',
    title: '多宫格',
    description: '资产展示、分镜、表情和动作组合',
    icon: Grid2X2,
    items: [
      {
        id: 'asset-grid',
        title: '资产六宫格',
        description: '同一资产六个角度细节展示',
        prompt:
          '资产六宫格：2行3列展示同一主体的正面、侧面、背面、近景、材质和结构细节，不引入手或使用者。保持造型、颜色、材质、比例一致，均匀排版。',
      },
      {
        id: 'expression-grid',
        title: '表情动作组',
        description: '角色常用表情和动作姿态',
        prompt:
          '角色表情动作组：同一角色展示多种情绪表情和常用动作姿态，保持脸型、发型、服装一致，设计稿排版清晰。',
      },
      {
        id: 'storyboard-grid',
        title: '故事板分镜',
        description: '带分镜、运镜和声音标注的导演制作板',
        prompt: STORYBOARD_BOARD_PROMPT,
      },
      {
        id: 'smart-storyboard-grid',
        title: '智能宫格分镜图',
        description: '按 Scene 镜头数量智能生成 1-12 个关键帧',
        prompt: SMART_STORYBOARD_GRID_PROMPT,
      },
      {
        id: 'grid-storyboard-4',
        title: '4宫格分镜图',
        description: '一个 Scene 拆成 4 个连续分镜画面',
        prompt: GRID_STORYBOARD_4_PROMPT,
      },
      {
        id: 'grid-storyboard-6',
        title: '6宫格分镜图',
        description: '一个 Scene 拆成 6 个连续分镜画面',
        prompt: GRID_STORYBOARD_6_PROMPT,
      },
      {
        id: 'grid-storyboard-9',
        title: '9宫格分镜图',
        description: '一个 Scene 拆成 9 个连续分镜画面',
        prompt: GRID_STORYBOARD_9_PROMPT,
      },
      {
        id: 'grid-storyboard-12',
        title: '12宫格分镜图',
        description: '一个 Scene 拆成 12 个连续分镜画面',
        prompt: GRID_STORYBOARD_12_PROMPT,
      },
      {
        id: 'grid-9-angle',
        title: '多视角九宫格',
        description: '同一主体或场景拆成 9 个镜头角度',
        prompt:
          '多视角九宫格：按3行3列展示参考图同一主体或同一场景的正面、侧面、背面、左前、右前、俯拍、仰拍、近景和局部细节。保持同一时刻、造型和空间结构，不推进剧情。',
      },
      {
        id: 'grid-25-angle',
        title: '多视角25宫格',
        description: '更完整的镜头角度与局部细节',
        prompt:
          '多视角25宫格：同一主体或场景按5行5列排列。行依次为正面、侧面、背面、俯拍、仰拍，列依次为远景、全景、中景、近景、细节。保持同一时刻、造型、空间和光线，不推进剧情。',
      },
    ],
  }
];

export function resolvePromptPresetGroups(
  overrides: ImagePromptPresetOverrides = {}
): PromptPresetGroup[] {
  return DEFAULT_PROMPT_PRESET_GROUPS.map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      ...(overrides[item.id] ?? {}),
    })),
  }));
}

export function buildImageQuickActionGroups(
  overrides: ImagePromptPresetOverrides = {}
): Array<{ id: string; title: string; icon: LucideIcon; items: ImageQuickActionItem[] }> {
  const promptPresetGroups = resolvePromptPresetGroups(overrides);
  return [
    {
      id: 'preset-role',
      title: '人设',
      icon: UserRound,
      items: (promptPresetGroups.find((group) => group.id === 'role')?.items ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description ?? '角色参考预设',
        prompt: item.prompt,
        promptTag: item.title,
        icon: UserRound,
      })),
    },
    {
      id: 'preset-scene',
      title: '场景',
      icon: MapPinned,
      items: (promptPresetGroups.find((group) => group.id === 'scene')?.items ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description ?? '场景参考预设',
        prompt: item.prompt,
        promptTag: item.title,
        icon: MapPinned,
      })),
    },
    {
      id: 'grid',
      title: '多宫格',
      icon: Grid2X2,
      items: (promptPresetGroups.find((group) => group.id === 'grid')?.items ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description ?? '多宫格预设',
        prompt: item.prompt,
        promptTag: item.title,
        icon: Grid2X2,
      })),
    },
  ];
}

export function buildImagePromptPresetMap(
  overrides: ImagePromptPresetOverrides = {}
): Map<string, ImageQuickActionItem> {
  const presetMap = new Map<string, ImageQuickActionItem>();
  buildImageQuickActionGroups(overrides).forEach((group) => {
    group.items.forEach((item) => {
      if (item.promptTag) {
        presetMap.set(item.promptTag, item);
      }

      const aliasesById: Record<string, string[]> = {
        'role-three-view-face': ['角色三视图', '三视图+脸部'],
        'role-analysis': ['人设解析图'],
        'scene-layout': ['场景空间解析'],
        'scene-four-view': ['场景4视图'],
        'storyboard-grid': ['故事板'],
        'smart-storyboard-grid': ['智能宫格分镜图'],
        'grid-storyboard-4': ['4宫格分镜图'],
        'grid-storyboard-6': ['6宫格分镜图'],
        'grid-storyboard-9': ['9宫格分镜图'],
        'grid-storyboard-12': ['12宫格分镜图'],
      };

      (aliasesById[item.id] ?? []).forEach((alias) => {
        presetMap.set(alias, item);
      });
    });
  });
  return presetMap;
}

export function formatImagePromptPresetTag(title: string): string {
  return `【${title}】`;
}

export function expandImagePromptPresetTags(
  prompt: string,
  overrides: ImagePromptPresetOverrides = {}
): string {
  if (!prompt.trim()) {
    return prompt;
  }
  const presetMap = buildImagePromptPresetMap(overrides);
  if (presetMap.size === 0) {
    return prompt;
  }

  const expandedPrompts: string[] = [];
  let visiblePrompt = prompt;
  presetMap.forEach((item, tagTitle) => {
    const tag = formatImagePromptPresetTag(tagTitle);
    if (visiblePrompt.includes(tag)) {
      expandedPrompts.push(`${tag} ${item.prompt}`);
      visiblePrompt = visiblePrompt.split(tag).join('').trim();
    }
  });

  return [...expandedPrompts, visiblePrompt].filter(Boolean).join('\n\n').trim();
}
