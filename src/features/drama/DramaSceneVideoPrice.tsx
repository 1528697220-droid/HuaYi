import type { VideoModelDefinition } from '@/features/canvas/models/types';
import { ModelPriceBadge } from '@/features/canvas/ui/ModelPriceBadge';

type Props = {
  model?: VideoModelDefinition;
  size: string;
  seconds: number;
};

/**
 * 漫剧分镜视频卡的价格，直接复用画布视频节点的取价与文案
 * （按秒「¥5.76」、按次「¥5.00/次」），两边显示完全一致。
 */
export function DramaSceneVideoPrice({ model, size, seconds }: Props) {
  return <ModelPriceBadge model={model} resolution={size} durationSeconds={seconds} />;
}
