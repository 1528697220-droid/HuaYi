import catalog from './catalog.json';
import type { ModelPricingDefinition } from '../../../pricing/types';

export type JikModelId = keyof typeof catalog;
export const jikCatalog = catalog;
export const jikModelIds = Object.keys(catalog) as JikModelId[];

export function jikSupportsGenerateAudio(spec: typeof catalog[JikModelId]) {
  return 'minSeconds' in spec && (!('supportsGenerateAudio' in spec) || spec.supportsGenerateAudio);
}

function splitModelId(id: JikModelId) {
  const split = id.lastIndexOf('-');
  const suffix = id.slice(split + 1);
  const value = /^\d+$/.test(suffix) ? `${suffix}p` : suffix;
  return { id, family: id.slice(0, split), value, label: value.toUpperCase() === '4K' ? '4K' : value };
}

const resolutionOrder = (value: string) => parseFloat(value) * (/k$/i.test(value) ? 1024 : 1);
const variants = jikModelIds.map(splitModelId).sort((a, b) => resolutionOrder(a.value) - resolutionOrder(b.value));
const billingLabels = new Map<string, string>(variants.filter(({ id }) => catalog[id].type === 'video').map(({ id, family }) =>
  [`jik/${family}`, catalog[id].billing === 'per_second' ? 'pricing.perSecond' : 'pricing.perCall'] as const
));

export function withJikBilling(id: string, name: string, t: (key: string) => string) {
  const label = billingLabels.get(id);
  return label ? `${t(label)} · ${name}` : name;
}
export function jikFamilies(type: 'image' | 'video') {
  return Array.from(new Set(variants.filter(v => catalog[v.id].type === type).map(v => v.family)));
}

export function getJikVariant(id: string) {
  return variants.find(variant => variant.id === id);
}

export function jikFamilyOptions(family: string) {
  const tiers = variants.filter(variant => variant.family === family);
  if (!tiers.length) throw new Error(`Unknown JIK model family: ${family}`);
  const defaultResolution = tiers[0].value;
  const variantAt = (resolution = defaultResolution) => {
    const variant = tiers.find(tier => tier.value === resolution);
    if (!variant) throw new Error(`JIK ${family}: unsupported resolution ${resolution}`);
    return variant.id;
  };
  return {
    id: `jik/${family}`, providerId: 'jik', displayName: family, description: `即客 JIK · ${family}`,
    providerModelIds: tiers.map(tier => tier.id), eta: '', defaultResolution,
    resolutions: tiers.map(({ value, label }) => ({ value, label })),
    pricing: jikPricing(variantAt),
    resolveRequest: ({ resolution }: { resolution?: string }) => ({
      requestModel: `jik/${variantAt(resolution)}`,
      modeLabel: catalog[tiers[0].id].type === 'image' ? '图片生成' : '视频生成',
    }),
  };
}

export const jikVideoRatios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
export function jikImageRatios(model: string) {
  const common = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9'];
  return /^image-2\.[56]-/.test(model)
    ? [...common, '3:2', '2:3', '9:21', '4:5', '5:4', '1:2', '2:1', '1:3', '3:1']
    : common;
}

export function jikUnitQuote(id: JikModelId, rates?: Record<string, number>, referenceVideoCount = 0) {
  const spec = catalog[id];
  const multiplier = referenceVideoCount && 'videoMultiplier' in spec ? spec.videoMultiplier : 1;
  return {
    amount: (rates?.[id] ?? spec.price) * multiplier,
    unit: spec.billing === 'per_second' ? 'second' : spec.type === 'video' ? 'run' : 'image',
    account: rates?.[id] != null,
  };
}

export function jikImageEstimate(modelId: string, size: string, rates?: Record<string, number>) {
  const variant = variants.find(v => `jik/${v.family}` === modelId && v.value === size);
  if (!variant || catalog[variant.id].type !== 'image') return;
  return jikUnitQuote(variant.id, rates);
}

export function jikVideoEstimate(modelId: string, size: string, seconds: number, rates?: Record<string, number>) {
  const variant = variants.find(v => `jik/${v.family}` === modelId && v.value === size);
  if (!variant) return;
  const spec = catalog[variant.id];
  if (!('minSeconds' in spec) || !Number.isInteger(seconds) || seconds < spec.minSeconds || seconds > spec.maxSeconds) return;
  const quote = jikUnitQuote(variant.id, rates);
  const quantity = quote.unit === 'second' ? seconds : 1;
  return { ...quote, total: Math.round(quote.amount * quantity * 1000) / 1000 };
}

function jikPricing(variantAt: (resolution: string) => JikModelId): ModelPricingDefinition {
  return { quote: ({ resolution, settings, referenceVideoCount }) => {
    const id = variantAt(resolution);
    const { amount, unit } = jikUnitQuote(id, settings.jikUnitPrices, referenceVideoCount);
    return {
      currency: 'CNY',
      amount,
      metadata: { unit, jikModelId: id },
    };
  } };
}
