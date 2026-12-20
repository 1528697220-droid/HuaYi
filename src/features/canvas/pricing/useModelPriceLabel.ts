import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BaseModelDefinition } from '@/features/canvas/models/types';
import { useSettingsStore } from '@/stores/settingsStore';
import { formatNodePriceLabel } from './index';
import { useJikAccountPrices } from './jikAccountPrices';
import type { PricingSettingsSnapshot } from './types';

type PricingModel = BaseModelDefinition & { defaultResolution?: string };

export interface ModelPriceLabelInput {
  model?: PricingModel | null;
  /** 当前选中的分辨率档位；为空时退回模型默认档位 */
  resolution?: string;
  /** 视频按秒计费时用于换算总额 */
  durationSeconds?: number;
  /** 图片批量张数；大于 1 时直接显示总价 */
  itemCount?: number;
  extraParams?: Record<string, unknown>;
  referenceVideoCount?: number;
  /** 只显示单价（如「¥0.38/秒」），不按当前时长换算总价；用于设置区做参考报价。 */
  unitOnly?: boolean;
}

export interface ModelPriceLabelResult {
  /** 价格是否应该在界面上显示（受设置里的「显示价格」开关控制） */
  show: boolean;
  /** 按次「¥5.00/次」、单张「¥0.09/张」；按秒 / 批量只给这一次的总价「¥5.76」；无报价时「未配置价格」 */
  label: string | null;
  /** 悬停提示：即客账号价 / 即客参考价 */
  title?: string;
}

/**
 * 视频 / 图片 / 文本节点共用的价格文案。
 * 画布节点与漫剧工作流都从这里取价，保证同一模型在两处显示一致；
 * 按秒计费、批量出图一律只显示总价，不再展示「单价 × 数量」的换算公式。
 */
export function useModelPriceLabel({
  model,
  resolution,
  durationSeconds,
  itemCount,
  extraParams,
  referenceVideoCount,
  unitOnly,
}: ModelPriceLabelInput): ModelPriceLabelResult {
  const { t, i18n } = useTranslation();
  const showNodePrice = useSettingsStore((state) => state.showNodePrice);
  const displayCurrencyMode = useSettingsStore((state) => state.priceDisplayCurrencyMode);
  const usdToCnyRate = useSettingsStore((state) => state.usdToCnyRate);
  const preferDiscountedPrice = useSettingsStore((state) => state.preferDiscountedPrice);
  const grsaiCreditTierId = useSettingsStore((state) => state.grsaiCreditTierId);
  const jikUnitPrices = useJikAccountPrices((state) => state.rates);

  const settings = useMemo<PricingSettingsSnapshot>(() => ({
    jikUnitPrices,
    displayCurrencyMode,
    usdToCnyRate,
    preferDiscountedPrice,
    grsaiCreditTierId,
  }), [displayCurrencyMode, grsaiCreditTierId, jikUnitPrices, preferDiscountedPrice, usdToCnyRate]);

  const resolvedResolution = resolution || model?.defaultResolution || '1K';
  const count = Math.max(1, Math.round(itemCount ?? 1) || 1);

  const quote = useMemo(() => {
    if (!model?.pricing) return null;
    const price = model.pricing.quote({
      resolution: resolvedResolution,
      // 单价一律按 1 个单位报价，数量由这里统一乘，避免模型内已乘过又重复计算
      extraParams: extraParams ? { ...extraParams, batchSize: 1 } : undefined,
      referenceVideoCount,
      settings,
    });
    return price && Number.isFinite(price.amount) ? price : null;
  }, [extraParams, model, referenceVideoCount, resolvedResolution, settings]);

  return useMemo(() => {
    if (showNodePrice && model?.providerId === 'custom-huayi' && model.mediaType === 'text') {
      return { show: true, label: t('pricing.byToken') };
    }
    // 没有价目表的模型（大多数文本模型）不显示任何价格，避免满屏「未配置价格」
    if (!showNodePrice || !model || !model.pricing) return { show: false, label: null };
    if (!quote) return { show: true, label: t('pricing.unquoted') };

    const unit = quote.metadata?.unit;
    const total = (quantity: number) =>
      formatNodePriceLabel(quote.amount * quantity, quote.currency, i18n.language, settings, 'total');
    // 按秒计费只显示这一次的总价；批量出图数量大于 1 时同样只给总价
    const label = unitOnly
      ? formatNodePriceLabel(quote.amount, quote.currency, i18n.language, settings, unit)
      : unit === 'second'
        ? total(durationSeconds ?? 0)
        : count > 1
          ? total(count)
          : formatNodePriceLabel(quote.amount, quote.currency, i18n.language, settings, unit);

    let title: string | undefined;
    if (model.providerId === 'jik') {
      const requestModel = model.resolveRequest({
        referenceImageCount: 0,
        resolution: resolvedResolution,
      })?.requestModel ?? '';
      const unitKey = requestModel.slice(4);
      title = t(jikUnitPrices?.[unitKey] != null ? 'pricing.jikAccount' : 'pricing.jikStandard');
    }
    return { show: true, label, title };
  }, [count, durationSeconds, i18n.language, jikUnitPrices, model, quote, resolvedResolution, settings, showNodePrice, t, unitOnly]);
}
