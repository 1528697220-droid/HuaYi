import { Play } from 'lucide-react';
import { NODE_CONTROL_CHIP_CLASS } from './nodeControlStyles';

export interface VideoModeOption {
  value: string;
  label: string;
}

type VideoModeChipProps = {
  options: VideoModeOption[];
  value: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (value: string) => void;
  disabled?: boolean;
  title?: string;
  /** 下拉相对筹码的展开方向 */
  align?: 'start' | 'end';
};

/**
 * 生成方式筹码（文生视频 / 图生视频 / 首尾帧…）。
 * 画布视频节点与漫剧分镜视频卡共用，保证两边交互与外观一致。
 */
export function VideoModeChip({
  options,
  value,
  open,
  onOpenChange,
  onChange,
  disabled,
  title = '选择生成方式',
  align = 'start',
}: VideoModeChipProps) {
  const selected = options.find((item) => item.value === value) ?? options[0];
  return (
    <div className="relative shrink-0" title={title}>
      <button
        type="button"
        disabled={disabled || options.length === 0}
        className={`${NODE_CONTROL_CHIP_CLASS} inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[10px] font-medium text-white/76 transition-colors hover:bg-white/[0.07] hover:text-white disabled:pointer-events-none disabled:opacity-45`}
        onClick={(event) => {
          event.stopPropagation();
          onOpenChange(!open);
        }}
      >
        <Play className="h-3 w-3 text-white/62" />
        <span>{selected?.label ?? title}</span>
      </button>
      {open ? (
        <div
          data-canvas-editor-popover="true"
          className={`absolute bottom-full z-[90] mb-1.5 min-w-[128px] rounded-xl border border-white/10 bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)] ${
            align === 'end' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`flex h-8 w-full items-center rounded-lg px-2 text-left text-[10px] font-semibold transition-colors ${
                item.value === selected?.value
                  ? 'bg-white/12 text-white'
                  : 'text-white/48 hover:bg-white/[0.07] hover:text-white/78'
              }`}
              onClick={(event) => {
                event.stopPropagation();
                onChange(item.value);
                onOpenChange(false);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
