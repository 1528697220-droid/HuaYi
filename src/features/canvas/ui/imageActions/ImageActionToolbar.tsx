import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Crop, Download, Edit3, Globe2, PenLine, Scissors } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NODE_TOOL_TYPES, type ImageEditNodeData, type NodeToolType } from '../../domain/canvasNodes';
import { canvasEventBus } from '../../application/canvasServices';
import { createDownstreamImageNodeWithPresetTag, panoramaPreset, lineArtPreset, type ImageActionPreset } from '../../application/quickImagePresetNode';
import { downloadNodeImage } from '../../application/downloadNodeImage';
import { resolveErrorContent, showErrorDialog } from '../../application/errorDialog';
import { buildImageQuickActionGroups } from '../../imagePromptPresets';
import { useImagePresetOverrides } from '../useImagePresetOverrides';
import { ImageVariantMenu } from './ImageVariantMenu';
import { ImageVoiceMenu } from './ImageVoiceMenu';

interface Props {
  id: string;
  data: Partial<ImageEditNodeData>;
  title: string;
  downloadName: string;
  source: string | null | undefined;
  onEmptyPreset?: (preset: ImageActionPreset) => void;
}

export function ImageActionToolbar({ id, data, title, downloadName, source, onEmptyPreset }: Props) {
  const { t } = useTranslation();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [isDownloadingImage, setIsDownloadingImage] = useState(false);
  const showAnnotationToolMenu = menu === 'annotation';
  const close = () => setMenu(null);
  const toggle = (key: string) => setMenu(current => current === key ? null : key);
  const overrides = useImagePresetOverrides();
  const imageQuickActionGroups = useMemo(() => buildImageQuickActionGroups(overrides), [overrides]);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (!toolbarRef.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [menu]);
  const applyPreset = (preset: ImageActionPreset) => {
    if (source) createDownstreamImageNodeWithPresetTag({sourceNodeId: id, ...preset});
    else onEmptyPreset?.(preset);
    close();
  };
  const runQuickAction = (fallbackPrompt: string, promptTag?: string) => applyPreset({ fallbackPrompt, promptTag });
  const openImageToolDialog = (toolType: NodeToolType) => {
    close();
    canvasEventBus.publish('tool-dialog/open', {nodeId: id, toolType});
  };
  const handleDownloadGeneratedImage = async () => {
    if (!source || isDownloadingImage) return;
    setIsDownloadingImage(true);
    try { await downloadNodeImage(source, downloadName); }
    catch (error) { void showErrorDialog(resolveErrorContent(error, t('ai.error')).message, t('common.error')); }
    finally { setIsDownloadingImage(false); }
  };
  return (
    <div
      ref={toolbarRef}
      className="nodrag absolute left-1/2 top-0 z-[90] flex max-w-[min(760px,calc(100vw-64px))] origin-bottom -translate-x-1/2 -translate-y-[calc(100%+30px)] scale-[0.7] items-center gap-0.5 rounded-xl border border-white/10 bg-[#15161b]/94 px-1.5 py-1 shadow-[0_14px_42px_rgba(0,0,0,0.48)] backdrop-blur-xl"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="relative shrink-0">
        <button
          type="button"
          className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium transition-colors ${
            showAnnotationToolMenu ? 'bg-[rgba(50,101,188,0.18)] text-white' : 'text-white/58 hover:bg-white/[0.07] hover:text-white'
          }`}
          title="图像工具"
          onClick={() => toggle('annotation')}
        >
          <PenLine className="h-4 w-4" color="#3265bc" />
          标注
          <ChevronDown className={`h-2.5 w-2.5 transition-transform ${showAnnotationToolMenu ? 'rotate-180' : ''}`} />
        </button>
        {showAnnotationToolMenu ? (
          <div className="absolute left-0 top-full mt-1.5 w-[180px] overflow-hidden rounded-xl border border-[rgba(50,101,188,0.36)] bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)]">
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-[10px] font-semibold text-white/90 transition-colors hover:bg-[rgba(50,101,188,0.18)]"
              onClick={() => {
                close();
                runQuickAction('图像编辑模式：以参考图为基础进行轻量重绘，保持整体构图、服装道具、场景结构和视觉风格，只优化画面清晰度、光影、质感、色彩和细节完成度，不添加敏感内容，不改变画面主题，16:9 横版构图');
              }}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                <Edit3 className="h-3.5 w-3.5" color="#3265bc" />
              </span>
              编辑
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-[10px] font-semibold text-white/90 transition-colors hover:bg-[rgba(50,101,188,0.18)] disabled:cursor-not-allowed disabled:text-white/32"
              disabled={!data.imageUrl && !data.previewImageUrl}
              onClick={() => openImageToolDialog(NODE_TOOL_TYPES.annotate)}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                <PenLine className="h-3.5 w-3.5" color="#3265bc" />
              </span>
              标注
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-[10px] font-semibold text-white/90 transition-colors hover:bg-[rgba(50,101,188,0.18)] disabled:cursor-not-allowed disabled:text-white/32"
              disabled={!data.imageUrl && !data.previewImageUrl}
              onClick={() => openImageToolDialog(NODE_TOOL_TYPES.crop)}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                <Crop className="h-3.5 w-3.5" color="#3265bc" />
              </span>
              裁剪
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-[10px] font-semibold text-white/90 transition-colors hover:bg-[rgba(50,101,188,0.18)] disabled:cursor-not-allowed disabled:text-white/32"
              disabled={!data.imageUrl && !data.previewImageUrl}
              onClick={() => openImageToolDialog(NODE_TOOL_TYPES.splitStoryboard)}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                <Scissors className="h-3.5 w-3.5" color="#3265bc" />
              </span>
              切分
            </button>
          </div>
        ) : null}
      </div>
      <ImageVariantMenu id={id} data={data} title={title} showVariantMenu={menu === 'variants'} onToggle={() => toggle('variants')} />
      <ImageVoiceMenu id={id} data={data} showVoiceMenu={menu === 'voice'} onToggle={() => toggle('voice')} onClose={close} />
      {imageQuickActionGroups.map((group) => {
        const Icon = group.icon;
        const isOpen = menu === group.id;
        return (
          <div key={group.id} className="relative shrink-0">
            <button
              type="button"
              className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium transition-colors ${
                isOpen ? 'bg-[rgba(50,101,188,0.18)] text-white' : 'text-white/58 hover:bg-white/[0.07] hover:text-white'
              }`}
              onClick={() => toggle(group.id)}
            >
              <Icon className="h-4 w-4" color="#3265bc" />
              <span>{group.title}</span>
              <ChevronDown className={`h-2.5 w-2.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>
            {isOpen ? (
              <div className="absolute left-0 top-full mt-1.5 w-[240px] overflow-hidden rounded-xl border border-[rgba(50,101,188,0.36)] bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)]">
                <div className="border-b border-white/10 px-1.5 pb-1.5 text-[10px] font-semibold text-white/78">{group.title}预设</div>
                <div className="ui-scrollbar mt-1 max-h-[360px] overflow-y-auto">
                  {group.items.map((item) => {
                    const ItemIcon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="flex w-full items-start gap-1.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-[rgba(50,101,188,0.18)]"
                        onClick={() => runQuickAction(item.prompt, item.promptTag)}
                      >
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[rgba(50,101,188,0.32)] bg-[rgba(50,101,188,0.10)]">
                          <ItemIcon className="h-3.5 w-3.5" color="#3265bc" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[10px] font-semibold text-white/92">{item.title}</span>
                          <span className="mt-0.5 block text-[9px] leading-3 text-white/58">{item.description}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      <button
        type="button"
        className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/58 transition-colors hover:bg-white/[0.07] hover:text-white"
        title="生成可环视的 2:1 球形全景图，建议使用 GPT-image2"
        onClick={() => applyPreset(panoramaPreset)}
      >
        <Globe2 className="h-4 w-4" color="#3265bc" />
        720°全景图
      </button>
      <button
        type="button"
        className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/58 transition-colors hover:bg-white/[0.07] hover:text-white"
        onClick={() => applyPreset(lineArtPreset)}
      >
        <PenLine className="h-4 w-4" color="#3265bc" />
        转线稿图
      </button>
      <button
        type="button"
        className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/58 transition-colors hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:text-white/32"
        title={isDownloadingImage ? '正在下载当前图片' : '下载当前图片'}
        onClick={handleDownloadGeneratedImage}
        disabled={!source || isDownloadingImage}
      >
        <Download className="h-4 w-4" color="#3265bc" />
        下载
      </button>
    </div>
  );
}
