import type { ModelPricingDefinition, PriceComputationContext } from '@/features/canvas/pricing/types';

/**
 * Grsai（grsai.com / grsai.ai）官方价目表。
 *
 * 数据来源：Grsai 官网「模型列表」页 https://grsai.ai/zh/models（控制台模型列表同源），
 * 抓取日期：2026-12-11。官网说明「图片模型按次计费，所有分辨率价格一致」，
 * 因此图片一律按次报价，与分辨率无关；视频按秒计费，随档位变化。
 *
 * 官网 1 元 ≈ 20,000 积分（站点标注 CNW 参考价 = 积分 / 20,000），
 * points 字段即官网该模型「每次调用消耗积分」，用于在节点上补充展示。
 * 官网价格会调整，改价时只改这里。
 */

interface GrsaiImagePrice {
  /** 每次调用价格（人民币）。 */
  amountCny: number;
  /** 每次调用消耗积分（官网未标注时不填）。 */
  points?: number;
}

const GRSAI_IMAGE_PRICES: Record<string, GrsaiImagePrice> = {
  // Nano Banana 系列
  'nano-banana': { amountCny: 0.07 },
  'nano-banana-3': { amountCny: 0.07, points: 1400 },
  'nano-banana-fast': { amountCny: 0.022, points: 440 },
  'nano-banana-pro': { amountCny: 0.09, points: 1800 },
  // Nano Banana 2.1：1K/2K/4K 同价，1200 积分/次
  'nano-banana-2.1': { amountCny: 0.06, points: 1200 },
  // GPT Image 2.5 / 2.6 Flare / Sunburst：1K/2K/4K 同价
  'gpt-image-2.5-flare': { amountCny: 0.13, points: 2600 },
  'gpt-image-2.5-sunburst': { amountCny: 0.14, points: 2800 },
  'gpt-image-2.6-flare': { amountCny: 0.13, points: 2600 },
  'gpt-image-2.6-sunburst': { amountCny: 0.14, points: 2800 },
};

/** Grsai 图片模型按次计价；表里没有的模型返回 undefined（不显示价格，也不瞎猜）。 */
export function createGrsaiImagePricing(model: string): ModelPricingDefinition | undefined {
  const price = GRSAI_IMAGE_PRICES[model];
  if (!price) {
    return undefined;
  }
  return {
    quote: () => ({
      amount: price.amountCny,
      currency: 'CNY',
      pointsCost: price.points,
      metadata: { unit: 'image', priceSource: 'grsai' },
    }),
  };
}

/** 视频模型按秒计价：不同分辨率档位单价不同。 */
export function createGrsaiVideoPricing(
  ratesCnyPerSecond: Record<string, number>,
  pointsPerSecond?: Record<string, number>
): ModelPricingDefinition {
  return {
    quote: (context: PriceComputationContext) => {
      const rate = ratesCnyPerSecond[context.resolution];
      if (!Number.isFinite(rate)) {
        return null;
      }
      return {
        amount: rate,
        currency: 'CNY',
        pointsCost: pointsPerSecond?.[context.resolution],
        metadata: { unit: 'second', priceSource: 'grsai' },
      };
    },
  };
}

export const GRSAI_VIDEO_RATES_CNY_PER_SECOND: Record<string, Record<string, number>> = {
  'minimax-h3': { '480p': 0.05, '768p': 0.07, '1080p': 0.15 },
  'wan-3.0': { '480p': 0.135, '720p': 0.27, '1080p': 0.54 },
  happywan: { '480p': 0.255, '720p': 0.51, '1080p': 1.02 },
  'agnes-video-2.5': { '720p': 0.1, '1080p': 0.17, '2k': 0.23 },
};
