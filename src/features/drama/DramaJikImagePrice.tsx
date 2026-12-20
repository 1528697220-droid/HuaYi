import type { ImageModelDefinition } from '@/features/canvas/models/types';
import { ModelPriceBadge } from '@/features/canvas/ui/ModelPriceBadge';

type Props = { model: ImageModelDefinition; size?: string };

function supportedSize(model: ImageModelDefinition, size?: string) {
  return model.resolutions.find(item => item.value === size)?.value;
}

/**
 * 漫剧图片价格：与画布图片节点共用同一套取价（按张单价 / 批量总价），
 * 不再只服务即客模型，任何有价目表的图片模型都会显示。
 */
export function DramaJikImagePrice({ model, size }: Props) {
  const resolution = supportedSize(model, size) || model.defaultResolution;
  return (
    <div className="col-span-full flex flex-wrap items-center justify-end gap-x-2">
      <ModelPriceBadge model={model} resolution={resolution} />
    </div>
  );
}
