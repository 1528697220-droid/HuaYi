import type { ImageModelDefinition } from '@/features/canvas/models/types';

import {
  DEFAULT_GRSAI_CREDIT_TIER_ID,
  GRSAI_CREDIT_TIERS,
  type GrsaiCreditTierDefinition,
  type GrsaiCreditTierId,
  type ModelPricingDefinition,
  type PriceComputationContext,
  type PriceCurrency,
  type PriceDisplayCurrencyMode,
  type PricingSettingsSnapshot,
} from './types';

type ResolutionPriceTable = Record<string, number>;

interface FixedResolutionPricingConfig {
  currency: PriceCurrency;
  standardRates: ResolutionPriceTable;
  discountedRates?: ResolutionPriceTable;
}

interface MultiplierPricingConfig {
  currency: PriceCurrency;
  baseAmount: number;
  resolutionMultipliers: ResolutionPriceTable;
  resolveExtraCharges?: (context: PriceComputationContext) => number;
}

interface ModelPriceDisplay {
  label: string;
  nativeLabel?: string;
  originalLabel?: string;
  pointsCost?: number;
  grsaiCreditTier?: GrsaiCreditTierDefinition;
}

const DEFAULT_PRICING_SETTINGS: PricingSettingsSnapshot = {
  displayCurrencyMode: 'auto',
  usdToCnyRate: 7.2,
  preferDiscountedPrice: false,
  grsaiCreditTierId: DEFAULT_GRSAI_CREDIT_TIER_ID,
};


function toFiniteAmount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function normalizeStringParam(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim().toLowerCase() : null;
}

function convertCurrency(amount: number, from: PriceCurrency, to: PriceCurrency, usdToCnyRate: number): number {
  const safeRate = Number.isFinite(usdToCnyRate) && usdToCnyRate > 0 ? usdToCnyRate : 7.2;
  if (from === to) {
    return amount;
  }

  if (from === 'USD' && to === 'CNY') {
    return amount * safeRate;
  }

  return amount / safeRate;
}

function formatCurrency(amount: number, currency: PriceCurrency, language: string): string {
  const locale = language.startsWith('zh') ? 'zh-CN' : 'en-US';
  // 单价常常小到 0.02 这种量级，固定 2 位小数会把 0.022 抹成 0.02，小额时多留一位。
  const maximumFractionDigits = toFiniteAmount(amount) < 1 ? 3 : 2;

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits,
  }).format(toFiniteAmount(amount));
}

function formatCnyPlain(amount: number, language: string): string {
  if (!language.startsWith('zh')) {
    return formatCurrency(amount, 'CNY', language);
  }

  const normalized = toFiniteAmount(amount);
  const amountText = normalized.toFixed(4).replace(/0+$/u, '').replace(/\.$/u, '');
  return `${amountText}元`;
}

function formatPriceLabel(amount: number, currency: PriceCurrency, language: string): string {
  if (currency === 'CNY' && language.startsWith('zh')) {
    return formatCnyPlain(amount, language);
  }

  return formatCurrency(amount, currency, language);
}

export function resolvePriceDisplayCurrency(
  language: string,
  mode: PriceDisplayCurrencyMode
): PriceCurrency {
  if (mode === 'cny') {
    return 'CNY';
  }

  if (mode === 'usd') {
    return 'USD';
  }

  return language.startsWith('zh') ? 'CNY' : 'USD';
}

export function getGrsaiCreditTier(
  tierId: GrsaiCreditTierId | string | null | undefined
): GrsaiCreditTierDefinition {
  return (
    GRSAI_CREDIT_TIERS.find((tier) => tier.id === tierId) ??
    GRSAI_CREDIT_TIERS.find((tier) => tier.id === DEFAULT_GRSAI_CREDIT_TIER_ID) ??
    GRSAI_CREDIT_TIERS[0]
  );
}

export function createFixedResolutionPricing(
  config: FixedResolutionPricingConfig
): ModelPricingDefinition {
  return {
    quote: ({ resolution, settings }) => {
      const standardAmount = config.standardRates[resolution];
      if (!Number.isFinite(standardAmount)) {
        return null;
      }

      const discountedAmount =
        settings.preferDiscountedPrice && config.discountedRates
          ? config.discountedRates[resolution]
          : undefined;

      if (typeof discountedAmount === 'number' && Number.isFinite(discountedAmount)) {
        return {
          amount: discountedAmount,
          currency: config.currency,
          originalAmount: standardAmount,
          originalCurrency: config.currency,
        };
      }

      return {
        amount: standardAmount,
        currency: config.currency,
      };
    },
  };
}

export function createMultiplierPricing(
  config: MultiplierPricingConfig
): ModelPricingDefinition {
  return {
    quote: (context) => {
      const multiplier = config.resolutionMultipliers[context.resolution];
      if (!Number.isFinite(multiplier)) {
        return null;
      }

      const extraCharges = config.resolveExtraCharges?.(context) ?? 0;
      return {
        amount: config.baseAmount * multiplier + extraCharges,
        currency: config.currency,
      };
    },
  };
}

export function createGrsaiPointsPricing(
  resolvePointsCost: (context: PriceComputationContext) => number
): ModelPricingDefinition {
  return {
    quote: (context) => {
      const pointsCost = resolvePointsCost(context);
      if (!Number.isFinite(pointsCost) || pointsCost <= 0) {
        return null;
      }

      const creditTier = getGrsaiCreditTier(context.settings.grsaiCreditTierId);
      return {
        amount: (creditTier.priceCny * pointsCost) / creditTier.credits,
        currency: 'CNY',
        pointsCost,
        metadata: {
          grsaiCreditTierId: creditTier.id,
        },
      };
    },
  };
}

export function resolveModelPriceDisplay(
  model: ImageModelDefinition,
  options: {
    resolution: string;
    extraParams?: Record<string, unknown>;
    settings?: Partial<PricingSettingsSnapshot>;
    language: string;
  }
): ModelPriceDisplay | null {
  if (!model.pricing) {
    return null;
  }

  const pricingSettings: PricingSettingsSnapshot = {
    ...DEFAULT_PRICING_SETTINGS,
    ...options.settings,
  };
  const quote = model.pricing.quote({
    resolution: options.resolution,
    extraParams: options.extraParams,
    settings: pricingSettings,
  });
  if (!quote) {
    return null;
  }

  const displayCurrency = resolvePriceDisplayCurrency(
    options.language,
    pricingSettings.displayCurrencyMode
  );
  const displayAmount = convertCurrency(
    quote.amount,
    quote.currency,
    displayCurrency,
    pricingSettings.usdToCnyRate
  );
  const perRunSuffix = quote.metadata?.unit === 'image'
    ? (options.language.startsWith('zh') ? '/张' : '/image')
    : quote.metadata?.unit === 'run'
      ? (options.language.startsWith('zh') ? '/条' : '/clip')
      : quote.metadata?.unit === 'second'
        ? (options.language.startsWith('zh') ? '/秒' : '/sec')
        : (options.language.startsWith('zh') ? '/次' : '/run');
  const nativeLabel =
    quote.currency === displayCurrency
      ? undefined
      : `${formatPriceLabel(quote.amount, quote.currency, options.language)}${perRunSuffix}`;
  const originalDisplayAmount =
    quote.originalAmount != null
      ? convertCurrency(
        quote.originalAmount,
        quote.originalCurrency ?? quote.currency,
        displayCurrency,
        pricingSettings.usdToCnyRate
      )
      : null;
  const grsaiCreditTierId = normalizeStringParam(quote.metadata?.grsaiCreditTierId);

  return {
    label: `${formatPriceLabel(displayAmount, displayCurrency, options.language)}${perRunSuffix}`,
    nativeLabel,
    originalLabel:
      originalDisplayAmount != null
        ? `${formatPriceLabel(originalDisplayAmount, displayCurrency, options.language)}${perRunSuffix}`
        : undefined,
    pointsCost: quote.pointsCost,
    grsaiCreditTier: grsaiCreditTierId ? getGrsaiCreditTier(grsaiCreditTierId) : undefined,
  };
}

export function isHighThinkingEnabled(extraParams: Record<string, unknown> | undefined): boolean {
  return normalizeStringParam(extraParams?.thinking_level) === 'high';
}

/**
 * 节点上的价格文案（图片 / 视频节点共用）。
 * unit 为 'second' 时按秒计价，其余一律按次。
 */
export function formatNodePriceLabel(
  amount: number,
  currency: PriceCurrency,
  language: string,
  settings: PricingSettingsSnapshot,
  unit?: string | number | boolean
): string {
  const displayCurrency: PriceCurrency = settings.displayCurrencyMode === 'cny'
    ? 'CNY'
    : settings.displayCurrencyMode === 'usd'
      ? 'USD'
      : language.startsWith('zh')
        ? 'CNY'
        : 'USD';
  const rate = Number.isFinite(settings.usdToCnyRate) && settings.usdToCnyRate > 0
    ? settings.usdToCnyRate
    : 7.2;
  const displayAmount = currency === displayCurrency
    ? amount
    : currency === 'USD'
      ? amount * rate
      : amount / rate;
  const label = new Intl.NumberFormat(language.startsWith('zh') ? 'zh-CN' : 'en-US', {
    style: 'currency',
    currency: displayCurrency,
    minimumFractionDigits: 2,
    maximumFractionDigits: displayAmount < 1 ? 3 : 2,
  }).format(displayAmount);
  if (unit === 'total') return label;
  const unitLabel = unit === 'second'
    ? (language.startsWith('zh') ? '/秒' : '/sec')
    : unit === 'image'
      ? (language.startsWith('zh') ? '/张' : '/image')
      : unit === 'run'
        ? (language.startsWith('zh') ? '/条' : '/clip')
        : (language.startsWith('zh') ? '/次' : '/run');
  return `${label}${unitLabel}`;
}







