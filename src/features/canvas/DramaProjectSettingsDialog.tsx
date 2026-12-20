import { useMemo, useState } from 'react';
import { Settings2, WandSparkles, X } from 'lucide-react';

import { UiButton, UiInput, UiSelect, UiTextArea } from '@/components/ui';
import {
  CANVAS_NODE_TYPES,
  type CanvasNodeData,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';

export interface DramaProjectSettings {
  title: string;
  episodeCount: number;
  episodeDurationSeconds: number;
  aspectRatio: string;
  visualStyle: string;
}

interface DramaProjectSettingsDialogProps {
  isOpen: boolean;
  defaultTitle: string;
  onClose: () => void;
  onAddNode: (type: CanvasNodeType, data?: Partial<CanvasNodeData>) => void;
  onMessage?: (message: string) => void;
}

const DEFAULT_SETTINGS: DramaProjectSettings = {
  title: '逆袭归来',
  episodeCount: 12,
  episodeDurationSeconds: 45,
  aspectRatio: '9:16',
  visualStyle: '都市短剧，写实电影感，冷暖对比，高反差灯光，人物表演克制但情绪强烈',
};

export function DramaProjectSettingsDialog({
  isOpen,
  defaultTitle,
  onClose,
  onAddNode,
  onMessage,
}: DramaProjectSettingsDialogProps) {
  const [settings, setSettings] = useState<DramaProjectSettings>(() => ({
    ...DEFAULT_SETTINGS,
    title: defaultTitle || DEFAULT_SETTINGS.title,
  }));

  const projectPrompt = useMemo(() => buildProjectSettingsPrompt(settings), [settings]);

  if (!isOpen) {
    return null;
  }

  const updateSettings = <K extends keyof DramaProjectSettings>(
    key: K,
    value: DramaProjectSettings[K]
  ) => {
    setSettings((current) => ({ ...current, [key]: value }));
  };

  const handleCreateSettingsNode = () => {
    onAddNode(CANVAS_NODE_TYPES.textGen, {
      displayName: '短剧项目设定',
      prompt: projectPrompt,
      content: '',
    });
    onMessage?.('已创建短剧项目设定节点，可连接到小说剧本、角色、分镜节点。');
    onClose();
  };

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-white/10 bg-[#14151a]/96 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.055] text-accent">
              <Settings2 className="h-4.5 w-4.5" />
            </span>
            <div>
              <div className="text-sm font-semibold text-white/90">短剧项目设置</div>
              <div className="text-[11px] text-white/42">这些参数会生成一个可连接的项目设定节点</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-3 p-4 md:grid-cols-2">
          <label className="block text-[11px] text-white/45">
            剧名
            <UiInput
              value={settings.title}
              onChange={(event) => updateSettings('title', event.target.value)}
              className="mt-1 h-8 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25"
              placeholder="例如：逆袭归来"
            />
          </label>
          <label className="block text-[11px] text-white/45">
            目标集数
            <UiInput
              type="number"
              min={1}
              max={200}
              value={settings.episodeCount}
              onChange={(event) =>
                updateSettings('episodeCount', clampInteger(event.target.value, 1, 200, DEFAULT_SETTINGS.episodeCount))
              }
              className="mt-1 h-8 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white"
            />
          </label>
          <label className="block text-[11px] text-white/45">
            单集时长
            <UiSelect
              value={String(settings.episodeDurationSeconds)}
              onChange={(event) => updateSettings('episodeDurationSeconds', Number(event.target.value))}
              className="mt-1 h-8 text-xs"
            >
              <option value="30">30 秒</option>
              <option value="45">45 秒</option>
              <option value="60">60 秒</option>
              <option value="90">90 秒</option>
            </UiSelect>
          </label>
          <label className="block text-[11px] text-white/45">
            默认画面比例
            <UiSelect
              value={settings.aspectRatio}
              onChange={(event) => updateSettings('aspectRatio', event.target.value)}
              className="mt-1 h-8 text-xs"
            >
              <option value="9:16">9:16 竖屏短剧</option>
              <option value="16:9">16:9 横屏</option>
              <option value="1:1">1:1 方屏</option>
              <option value="4:5">4:5 信息流</option>
            </UiSelect>
          </label>
          <label className="block text-[11px] text-white/45 md:col-span-2">
            默认视觉风格
            <UiTextArea
              value={settings.visualStyle}
              onChange={(event) => updateSettings('visualStyle', event.target.value)}
              className="mt-1 h-20 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25"
              placeholder="例如：都市短剧，写实电影感..."
            />
          </label>
          <div className="rounded-xl border border-white/10 bg-black/20 p-3 md:col-span-2">
            <div className="mb-2 text-xs font-semibold text-white/82">将写入项目设定节点的提示词</div>
            <div className="ui-scrollbar max-h-28 overflow-y-auto whitespace-pre-wrap text-xs leading-5 text-white/45">
              {projectPrompt}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 px-4 py-3">
          <UiButton type="button" size="sm" onClick={onClose}>
            取消
          </UiButton>
          <UiButton type="button" size="sm" variant="primary" onClick={handleCreateSettingsNode} className="gap-1.5 bg-white text-black hover:bg-white/88">
            <WandSparkles className="h-3.5 w-3.5" />
            生成项目设定节点
          </UiButton>
        </div>
      </div>
    </div>
  );
}

function clampInteger(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function buildProjectSettingsPrompt(settings: DramaProjectSettings): string {
  return [
    `短剧项目：《${settings.title || DEFAULT_SETTINGS.title}》`,
    `目标集数：${settings.episodeCount} 集`,
    `单集时长：${settings.episodeDurationSeconds} 秒`,
    `默认画面比例：${settings.aspectRatio}`,
    `默认视觉风格：${settings.visualStyle}`,
    '',
    '请后续所有小说剧本、角色设定、文生分镜、图生视频、AI 配音节点都遵循以上项目设定。',
    '输出时优先适配竖屏短剧节奏：开头强钩子、中段冲突升级、结尾反转或悬念。',
  ].join('\n');
}
