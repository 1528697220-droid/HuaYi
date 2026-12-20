import type { BaseModelDefinition } from '@/features/canvas/models/types';
import { useModelPriceLabel } from '@/features/canvas/pricing/useModelPriceLabel';
import { NodePriceBadge } from './NodePriceBadge';

type PricingModel = BaseModelDefinition & { defaultResolution?: string };

type ModelPriceBadgeProps = {
  model?: PricingModel | null;
  resolution?: string;
  durationSeconds?: number;
  itemCount?: number;
  extraParams?: Record<string, unknown>;
  /** 只显示单价（¥0.38/秒），设置区做参考报价时用。 */
  unitOnly?: boolean;
};

/**
 * 画布节点与漫剧工作流共用的价格徽标：图片 / 视频 / 文本都走这一份取价逻辑，
 * 按秒计费与批量出图只显示总价，不再展示「单价 × 数量」的公式。
 */
export function ModelPriceBadge({ model, resolution, durationSeconds, itemCount, extraParams, unitOnly }: ModelPriceBadgeProps) {
  const price = useModelPriceLabel({ model, resolution, durationSeconds, itemCount, extraParams, unitOnly });
  if (!price.show || !price.label) return null;
  return <NodePriceBadge label={price.label} title={price.title} />;
}
