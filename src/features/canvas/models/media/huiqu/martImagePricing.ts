import type { ModelPricingDefinition, PriceComputationContext } from '@/features/canvas/pricing/types';
import { createFixedResolutionPricing } from '@/features/canvas/pricing';

/**
 * APIMart（providerId: mart）图片模型的官方价格表。
 *
 * 数据来源：APIMart 官网各模型定价页（apib.ai/zh/model/*），
 * 取「黄金会员价」（页面标注的当前价格＝原价 8 折），单位 USD / 张。
 * 抓取日期：2026-12-11。官网价格会调整，改价时只需改这里。
 *
 * 注意：GPT Image 2.5 / 2.6 系列按 token 计费，官网只给 1K 参考价，
 * 2K/4K 按经验倍率（1 : 1.76 : 2.6，取自 gpt-image-2 的官方档位比）折算，
 * 因此这些模型的价格只能当作预估值。
 */

const RESOLUTION_SCALE: Record<string, number> = {
  '1K': 1,
  '1.5K': 1.32,
  '2K': 1.76,
  '3K': 3.2,
  '4K': 2.6,
};

/** 固定每张单价的模型（与分辨率无关）。 */
export function createFlatImagePricing(amount: number): ModelPricingDefinition {
  return {
    quote: () => ({ amount, currency: 'USD', metadata: { unit: 'image', priceSource: 'apimart' } }),
  };
}

/** 按分辨率档位计价的模型。表里没有的档位返回 null（不显示价格，也不瞎猜）。 */
export function createResolutionImagePricing(rates: Record<string, number>): ModelPricingDefinition {
  return createFixedResolutionPricing({ currency: 'USD', standardRates: rates });
}

/**
 * 按 quality 计价、分辨率再乘倍率的模型（GPT Image 2.5 / 2.6，token 计费）。
 * baseByQuality 填 1K 的官方参考价；未命中的 quality 落到 default。
 */
export function createQualityImagePricing(config: {
  baseByQuality: Record<string, number>;
  defaultQuality?: string;
}): ModelPricingDefinition {
  return {
    quote: (context: PriceComputationContext) => {
      const quality = typeof context.extraParams?.quality === 'string'
        ? context.extraParams.quality.trim().toLowerCase()
        : '';
      const base = config.baseByQuality[quality]
        ?? config.baseByQuality[config.defaultQuality ?? 'medium'];
      if (!Number.isFinite(base)) {
        return null;
      }
      const scale = RESOLUTION_SCALE[context.resolution] ?? 1;
      const amount = Math.round(base * scale * 10000) / 10000;
      return {
        amount,
        currency: 'USD',
        metadata: {
          unit: 'image',
          priceSource: 'apimart',
          // token 计费：官网只给 1K 参考价，其余档位为折算值
          estimated: scale === 1 ? false : true,
        },
      };
    },
  };
}
