import { API_BASE_URL } from '@/api/http';
import {
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
} from '@/features/canvas/models';
import {
  useSettingsStore,
  type CustomApiModel,
  type CustomApiModelVariant,
  type CustomApiProvider,
  type CustomVideoGenerationModeId,
} from '@/stores/settingsStore';

import { HUAYI_FALLBACK_MODELS, type HuayiModelSnapshot } from './huayiFallbackModels';

export const HUAYI_PROVIDER_ID = 'custom-huayi';
export const HUAYI_PROVIDER_NAME = '华艺 API';
// 默认选中的是「族 id」，分辨率由画布尺寸栏决定（默认档位见 DEFAULT_IMAGE_VARIANT / DEFAULT_VIDEO_VARIANT）。
const PREFERRED_IMAGE_MODEL = 'pear/default/doubao-seedream-5-0-260128';
const PREFERRED_VIDEO_MODEL = 'C5-happywan';
const DEFAULT_IMAGE_VARIANT = '2K';
const DEFAULT_VIDEO_VARIANT = '720p';

/** 一个模型族：同一个模型名，只是分辨率档位被拆成多个在架 id。 */
interface HuayiModelFamily {
  /** 给画布用的族 id，如 `pear/default/gpt-image-2.5-flare`、`C5-happywan` */
  familyId: string;
  displayName: string;
  kind: 'image' | 'video';
  /** 按分辨率从低到高 */
  variants: Array<{ value: string; label: string; model: HuayiModelSnapshot }>;
}

function resolutionRank(value: string): number {
  const normalized = value.trim().toLowerCase();
  const digits = Number.parseFloat(normalized);
  if (!Number.isFinite(digits)) return Number.MAX_SAFE_INTEGER;
  return normalized.endsWith('k') ? digits * 1024 : digits;
}

function normalizeTierLabel(value: string): string {
  const normalized = value.trim();
  return /^\d+k$/iu.test(normalized) ? normalized.toUpperCase() : normalized;
}

/** 分族结果：key 是族 id（同一族的多个在架 id 共用一个），value 是该条的分辨率档位。 */
interface HuayiFamilyDescriptor {
  key: string;
  value: string;
  /** 族显示名；缺省由族 id 推导 */
  label?: string;
}

/** pear 图片：`pear/<tier>/<raw>/<pixel>/<sec|call>`，像素档位在倒数第二段。 */
function pearImageFamilyKey(model: HuayiModelSnapshot): HuayiFamilyDescriptor | null {
  const segments = model.id.split('/');
  if (segments.length < 5) return null;
  const raw = (model.raw || segments[2] || '').trim();
  if (!raw) return null;
  const pixels = (model.pixels || segments[3] || '').trim();
  return {
    key: `pear/${segments[1] || 'default'}/${raw}`,
    value: pixels.toUpperCase(),
  };
}

/** pear 视频：`pear/<tier>/<raw>/<resolution>/<sec|call>`，同一 raw 目前只有一档。 */
function pearVideoFamilyKey(model: HuayiModelSnapshot): HuayiFamilyDescriptor | null {
  const segments = model.id.split('/');
  if (segments.length < 5) return null;
  const raw = (model.raw || segments[2] || '').trim();
  if (!raw) return null;
  const resolution = (model.resolution || segments[3] || '').trim();
  return {
    key: `pear/${segments[1] || 'call'}/${raw}`,
    // pear 视频目前只有「按条」一种规格，标出来才和 888 同名模型区分得开。
    label: model.unit === '条' ? `${raw}（按条）` : raw,
    value: normalizeTierLabel(resolution),
  };
}

/**
 * 灵动：id 形如 `lingdong/<raw>`，版本/分辨率/优惠都写在 raw 里，每个 raw 是独立档位。
 * 默认显示原始名（去掉渠道前缀），自定义显示名由外层统一覆盖。
 */
function lingdongFamilyKey(model: HuayiModelSnapshot): HuayiFamilyDescriptor {
  const raw = (model.raw || model.id.replace(/^lingdong\//u, '')).trim() || model.id;
  const tier = (model.resolution || model.pixels || '').trim();
  return { key: raw, label: raw, value: normalizeTierLabel(tier) || 'HD' };
}

/**
 * 888 渠道：模型 id 自身带分辨率与计价后缀，如
 * `C5-happywan-720p`、`C3-happywan4-480p-sec`、`C3-happywan4-480p-call`、
 * `C3-seedance2.5-flash-1080p`。
 *
 * 分族规则：去掉尾部 `-<480p|720p|1080p|4k>` 与随后的 `-sec|-call` 计价后缀。
 * `-sec` / `-call` 决定计费方式（按秒 / 按条），合并后尺寸栏只有分辨率一维、
 * 没有地方选计费方式，所以两种计价各自成一个族，避免直接把「按条」这档弄丢。
 */
function eightEightFamilyKey(model: HuayiModelSnapshot): HuayiFamilyDescriptor | null {
  const matched = model.id.match(/^(.*)-(\d{3,4}p|4k)(?:-(sec|call))?$/iu);
  if (!matched) {
    // 名字里没有分辨率后缀（如 MF-NanoBanana-2.1-HD）：本身就是一个独立单档模型，
    // 档位取它声明的像素 / 分辨率，用模型 id 当族名。
    const tier = (model.pixels || model.resolution || '').trim();
    return { key: model.id, label: model.id, value: normalizeTierLabel(tier) || 'HD' };
  }
  const perCall = matched[3] === 'call';
  return {
    key: perCall ? `${matched[1]}-call` : matched[1],
    label: perCall ? `${matched[1]}（按条）` : matched[1],
    value: normalizeTierLabel(matched[2]),
  };
}

function buildHuayiModelFamilies(source: HuayiModelSnapshot[]): HuayiModelFamily[] {
  const families = new Map<string, HuayiModelFamily>();
  const seenIds = new Set<string>();

  for (const item of source) {
    if (!item || typeof item.id !== 'string' || seenIds.has(item.id)) continue;
    if (item.online === false || (item.kind !== 'image' && item.kind !== 'video')) continue;
    seenIds.add(item.id);

    const descriptor = item.provider === 'pear'
      ? (item.kind === 'image' ? pearImageFamilyKey(item) : pearVideoFamilyKey(item))
      : item.provider === 'lingdong'
        ? lingdongFamilyKey(item)
        : eightEightFamilyKey(item);
    if (!descriptor) continue;
    if (item.kind === 'video' && /pCall$/iu.test(item.id)) {
      descriptor.label = item.id.replace(/-\d+pCall$/iu, '') + '（按条）';
    }

    const baseLabel = descriptor.label
      ?? (item.provider === 'pear'
        ? ((item.raw || descriptor.key).replace(/^pear\//u, '') || descriptor.key)
        : descriptor.key);
    const customName = typeof item.displayName === 'string' ? item.displayName.trim() : '';
    // 自定义显示名替换基础名；按条计费的模型族仍保留「（按条）」区分。
    const label = customName
      ? `${customName}${/（按条）$/u.test(baseLabel) ? '（按条）' : ''}`
      : baseLabel;

    const familyKey = `${item.kind}:${descriptor.key}`;
    let family = families.get(familyKey);
    if (!family) {
      const created: HuayiModelFamily = {
        familyId: descriptor.key,
        displayName: label,
        kind: item.kind,
        variants: [],
      };
      families.set(familyKey, created);
      family = created;
    }

    if (family.variants.some((variant) => variant.value === descriptor.value)) continue;
    family.variants.push({ value: descriptor.value, label: descriptor.value, model: item });
  }

  const built = Array.from(families.values()).map((family) => ({
    ...family,
    variants: [...family.variants].sort((a, b) => resolutionRank(a.value) - resolutionRank(b.value)),
  }));
  // 不同族共用同一个自定义显示名时（例如灵动的 480p / 720p 都叫同一名字），
  // 菜单里会出现两条一模一样的选项、分不清是哪一档；在重名的族后补上分辨率档位。
  const nameCounts = new Map<string, number>();
  for (const family of built) {
    const key = `${family.kind}:${family.displayName}`;
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  return built.map((family) => {
    if ((nameCounts.get(`${family.kind}:${family.displayName}`) ?? 0) < 2) return family;
    const tiers = Array.from(new Set(family.variants.map((variant) => variant.label || variant.value).filter(Boolean)));
    if (!tiers.length) return family;
    return { ...family, displayName: `${family.displayName}（${tiers.join('/')}）` };
  });
}

function priceOf(model: HuayiModelSnapshot): { priceYuan?: number; priceUnit?: CustomApiModel['priceUnit'] } {
  // 3088 的 price 以 1/10000 元为单位（4500 → 0.45 元）；unit 是「秒 / 张 / 条」。
  const priceYuan = typeof model.price === 'number' && Number.isFinite(model.price) && model.price > 0
    ? model.price / 10000
    : undefined;
  const priceUnit: CustomApiModel['priceUnit'] | undefined =
    model.unit === '秒' ? 'second' : model.unit === '张' ? 'image' : model.unit === '条' ? 'run' : undefined;
  return {
    ...(priceYuan != null ? { priceYuan } : {}),
    ...(priceUnit ? { priceUnit } : {}),
  };
}

function toVariant(variant: { value: string; label: string; model: HuayiModelSnapshot }): CustomApiModelVariant {
  return {
    value: variant.value,
    label: variant.label,
    requestModel: variant.model.id,
    ...priceOf(variant.model),
  };
}

export function buildHuayiProviderModels(source: HuayiModelSnapshot[]): CustomApiModel[] {
  const models: CustomApiModel[] = [];
  for (const family of buildHuayiModelFamilies(source)) {
    if (!family.variants.length) continue;
    const variants = family.variants;
    const defaultVariant = family.kind === 'image'
      ? (variants.find((variant) => variant.value === DEFAULT_IMAGE_VARIANT) ?? variants[0])
      : (variants.find((variant) => variant.value === DEFAULT_VIDEO_VARIANT) ?? variants[variants.length - 1]);
    const representative = defaultVariant.model;

    if (family.kind === 'image') {
      models.push({
        id: family.familyId,
        displayName: family.displayName,
        // 族 id 就是发给画布的 requestModel；实际请求按尺寸栏选中的档位换成 variant.requestModel。
        requestModel: family.familyId,
        mediaType: 'image',
        huayiRatios: representative.sizes ?? representative.ratios,
        imageParams: representative.imageParams,
        huayiRefs: representative.refs ?? [
          representative.id === 'MF-NanoBanana-2.1-HD' || representative.raw?.startsWith('nano-banana') ? 14
            : representative.raw?.includes('seedream') ? 10 : representative.provider === 'pear' ? 16 : 0, 0, 0,
        ],
        enabled: true,
        ...priceOf(representative),
        variants: variants.map(toVariant),
      });
      continue;
    }

    // 新网关返回精确能力。旧清单缺字段时，只对已经核实的型号做兼容。
    const m = representative;
    const happy = m.id.startsWith('C3-happywan4-');
    const flash = m.id.startsWith('C3-seedance2.5-flash-');
    const seed = m.id.startsWith('C3-seedance2.0-');
    const pearHappy = m.provider === 'pear' && m.raw === 'happywan';
    const refs = m.refs ?? (happy ? [50, 0, 10] : flash ? [10, 5, 5] : seed ? [9, 3, 3]
      : pearHappy || m.id.startsWith('C5-happywan-') ? [50, 10, 10]
      : m.requiresImage ? [1, 0, 0] : [0, 0, 0]);
    const modes = m.videoModes;
    const generationModes: CustomVideoGenerationModeId[] = [];
    if (!m.requiresImage && (!modes || modes.includes('text2video'))) generationModes.push('text_to_video');
    if (refs[0] && (!modes || modes.includes('image2video'))) generationModes.push('image_to_video');
    // 首尾帧：首帧、尾帧按 images 数组顺序传递；单首帧用法也归在这个模式下。
    if (refs[0] > 0 && modes?.includes('first_last_frame')) generationModes.push('first_last_frame');
    if ((refs[0] > 1 || refs[1] || refs[2]) && (!modes || modes.includes('reference2video'))) generationModes.push('universal_reference');
    if (m.provider === 'pear' && refs[1] && (modes?.includes('video2video') ?? pearHappy)) generationModes.push('video_edit');
    if (!generationModes.length) generationModes.push(m.requiresImage ? 'image_to_video' : 'text_to_video');
    const ratios = m.ratios?.length ? m.ratios : ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', ...(happy ? ['auto'] : [])];
    // 同族各档位的时长范围必须取「最严格的」那个：合并后用户可能切到限制更紧的档位，
    // 拿最宽松的值放行会被上游按档位拒绝。
    const ranges = variants
      .map((variant) => ({ min: Number(variant.model.min), max: Number(variant.model.max) }))
      .filter((range) => Number.isFinite(range.min) || Number.isFinite(range.max));
    const maxSeconds = ranges.length ? Math.min(...ranges.map((range) => range.max)) : Number.NaN;
    const minSeconds = ranges.length ? Math.max(...ranges.map((range) => range.min)) : Number.NaN;
    models.push({
      id: family.familyId,
      displayName: family.displayName,
      requestModel: family.familyId,
      mediaType: 'video',
      enabled: true,
      generationModes,
      huayiRatios: ratios,
      huayiRefs: refs,
      huayiTotal: m.refTotal ?? (happy ? 50 : seed ? 9 : flash ? 10 : undefined),
      huayiAudioNeedsVisual: m.audioNeedsVisual ?? (happy || seed || (m.unit === '条' && m.provider !== 'pear')),
      defaultGenerationMode: generationModes.includes('universal_reference') ? 'universal_reference' : generationModes[0],
      defaultDurationSeconds: 5,
      ...(Number.isFinite(minSeconds) && minSeconds > 0 ? { minDurationSeconds: Math.round(minSeconds) } : {}),
      maxDurationSeconds: Number.isFinite(maxSeconds) && maxSeconds > 0 ? Math.round(maxSeconds) : 15,
      durationStepSeconds: 1,
      ...priceOf(representative),
      variants: variants.map(toVariant),
    });
  }
  // 文本行的 text/ 前缀只用于门户管理，聊天请求使用 Done Hub 的原始型号。
  const seen = new Set<string>();
  for (const item of source) {
    if (item?.kind !== 'text' || item.online !== true || typeof item.raw !== 'string') continue;
    const raw = item.raw.trim();
    if (!/^[\w.-]{1,128}$/u.test(raw) || seen.has(raw)) continue;
    seen.add(raw);
    const displayName = typeof item.displayName === 'string' && item.displayName.trim()
      ? item.displayName.trim()
      : raw;
    models.push({ id: raw, requestModel: raw, displayName, mediaType: 'text', enabled: true });
  }
  return models;
}

async function fetchHuayiModels(): Promise<HuayiModelSnapshot[] | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const response = await fetch(`${API_BASE_URL}/studio/state`, {
      method: 'GET',
      // 带时间戳 + no-store：站点前面有 CDN/网关缓存时，刷新也必须拿到最新在架清单，
      // 否则后台加了模型、画布刷新还是旧列表。
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!response.ok) return null;
    const payload = await response.json() as { models?: HuayiModelSnapshot[] };
    if (!Array.isArray(payload?.models)) return null;
    const models = payload.models.filter((item) => item && item.online !== false
      && (item.kind === 'image' || item.kind === 'video' || item.kind === 'text'));
    // 注意：这里不能因为「一个模型都没有」就返回 null。后台把模型全下架时，
    // 返回 null 会让调用方误以为是接口失败、继续用旧清单，画布上还留着一堆已下架的模型。
    return models;
  } catch {
    return null;
  }
}

let syncing: Promise<void> | null = null;
let syncVersion = 0;
let nextSyncAt = 0;
const SYNC_INTERVAL_MS = 3 * 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 5 * 60 * 1000;

// 公开模型目录与登录、计费凭证相互独立。刷新结束时保留最新的手填值。
export function syncHuayiProvider(force = false): Promise<void> {
  if (syncing) return syncing;
  const startedAt = Date.now();
  if (!force && startedAt < nextSyncAt) return Promise.resolve();
  const version = ++syncVersion;
  syncing = (async () => {
    const live = await fetchHuayiModels();
    if (version !== syncVersion) return;
    const store = useSettingsStore.getState();
    const existing = store.customApiProviders.find((provider) => provider.id === HUAYI_PROVIDER_ID);
    // live === null 表示接口没拿到（断网 / 未登录 / 服务异常），保留旧清单；
    // live 是数组（哪怕是空数组）表示拿到了真实在架清单，空数组就代表「全部下架」。
    const fetched = live !== null;
    nextSyncAt = startedAt + (fetched ? SYNC_INTERVAL_MS : RETRY_INTERVAL_MS);
    if (!fetched && existing) return;
    const builtModels = buildHuayiProviderModels(live ?? HUAYI_FALLBACK_MODELS);
    // 刷新时保留用户在设置页勾选的启用状态（按 requestModel + 媒体类型匹配），
    // 新增的模型默认勾选，API 站删掉的模型自然从列表里消失。
    const previousEnabled = new Map<string, boolean>();
    (existing?.models ?? []).forEach((model) => {
      previousEnabled.set(`${model.mediaType}:${model.requestModel}`, model.enabled !== false);
      // 老配置是按「每个分辨率一条」存的（pear/default/xxx/2k/call），合并成族之后
      // 族 id 变了，要把旧 id 的勾选结果迁到新族上，否则用户之前全部取消的模型会复活。
      (model.variants ?? []).forEach((variant) => {
        previousEnabled.set(`${model.mediaType}:${variant.requestModel}`, model.enabled !== false);
      });
    });
    const models = builtModels.map((model) => {
      const keys = [model.requestModel, ...(model.variants ?? []).map((variant) => variant.requestModel)];
      const known = keys
        .map((key) => previousEnabled.get(`${model.mediaType}:${key}`))
        .filter((value): value is boolean => typeof value === 'boolean');
      // 只要有一档被勾选过就算启用；全都没记录（新增模型）时用默认值。
      return {
        ...model,
        enabled: known.length ? known.some(Boolean) : model.enabled !== false,
      };
    });
    // 只有在「接口确实没拿到」且本地也没有任何模型时才放弃写入。
    if (!models.length && !fetched) return;
    const next: CustomApiProvider = {
      id: HUAYI_PROVIDER_ID,
      name: HUAYI_PROVIDER_NAME,
      baseUrl: `${API_BASE_URL}/v1`,
      apiKey: existing?.apiKey ?? '',
      model: models.find((item) => item.mediaType === 'image')?.requestModel ?? models[0]?.requestModel ?? '',
      enabled: existing?.enabled !== false,
      models,
      interfaceTemplates: {
        text: 'openai-chat',
        image: 'openai-image',
        video: 'openai-video-videos',
        audio: 'openai-audio-speech',
      },
      protocol: 'openai-image',
      mediaType: 'image',
    };
    const unchanged = existing
      && existing.apiKey === next.apiKey
      && existing.baseUrl === next.baseUrl
      && existing.name === next.name
      && existing.enabled === next.enabled
      && JSON.stringify(existing.models) === JSON.stringify(next.models);
    if (!unchanged) {
      const others = store.customApiProviders.filter((provider) => provider.id !== HUAYI_PROVIDER_ID);
      store.setCustomApiProviders([...others, next]);
    }
    // 新装或仍指向未配置的 mart 默认模型时，把默认选中项切到华艺 API。
    const current = useSettingsStore.getState();
    const pick = (mediaType: 'image' | 'video' | 'text', preferred?: string) => {
      const list = models.filter((item) => item.mediaType === mediaType && item.enabled !== false);
      return list.find((item) => item.requestModel === preferred) ?? list[0];
    };
    const selected = current.lastSelectedModelIds ?? {};
    const imagePick = pick('image', PREFERRED_IMAGE_MODEL);
    const videoPick = pick('video', PREFERRED_VIDEO_MODEL);
    const textPick = pick('text');
    if (textPick && (!selected.text || selected.text === DEFAULT_TEXT_MODEL_ID)) {
      current.setLastSelectedModelId('text', `${HUAYI_PROVIDER_ID}/${textPick.requestModel}`);
    }
    if (imagePick && (!selected.image || selected.image === DEFAULT_IMAGE_MODEL_ID)) {
      current.setLastSelectedModelId('image', `${HUAYI_PROVIDER_ID}/${imagePick.requestModel}`);
    }
    if (videoPick && (!selected.video || selected.video === DEFAULT_VIDEO_MODEL_ID)) {
      current.setLastSelectedModelId('video', `${HUAYI_PROVIDER_ID}/${videoPick.requestModel}`);
    }
    // 用户在 API 站把模型下架后，本地还记着它，画布节点会停在「模型不可用」。
    // 只要当前选中项是这个已消失 / 已取消勾选的华艺模型，就顺手换成一个可用的。
    (['image', 'video', 'text'] as const).forEach((mediaType) => {
      const currentSelected = useSettingsStore.getState().lastSelectedModelIds?.[mediaType] ?? '';
      if (!currentSelected.startsWith(`${HUAYI_PROVIDER_ID}/`)) return;
      const requestModel = currentSelected.slice(HUAYI_PROVIDER_ID.length + 1);
      // 老版本按分辨率存的 id（pear/default/<raw>/2k/call、C5-happywan-720p）现在都归到族上，
      // 命中族里的某一档就迁移过去，而不是直接当成「已下架」跳到默认模型。
      const family = models.find((item) => {
        if (item.mediaType !== mediaType) return false;
        if (item.requestModel === requestModel) return true;
        return (item.variants ?? []).some((variant) => variant.requestModel === requestModel);
      });
      if (family && family.enabled !== false) {
        if (family.requestModel !== requestModel) {
          useSettingsStore.getState().setLastSelectedModelId(mediaType, `${HUAYI_PROVIDER_ID}/${family.requestModel}`);
        }
        return;
      }
      const fallback = pick(mediaType, mediaType === 'image' ? PREFERRED_IMAGE_MODEL
        : mediaType === 'video' ? PREFERRED_VIDEO_MODEL : undefined);
      if (fallback) {
        useSettingsStore.getState().setLastSelectedModelId(mediaType, `${HUAYI_PROVIDER_ID}/${fallback.requestModel}`);
      }
    });
  })().finally(() => {
    if (version === syncVersion) syncing = null;
  });
  return syncing;
}

/** 退出登录时清空内置供应商的密钥（保留模型清单，下次登录刷新）。 */
export function clearHuayiProvider(): void {
  syncVersion++;
  syncing = null;
  nextSyncAt = 0;
  const store = useSettingsStore.getState();
  const existing = store.customApiProviders.find((provider) => provider.id === HUAYI_PROVIDER_ID);
  if (!existing || !existing.apiKey) return;
  store.setCustomApiProviders(
    store.customApiProviders.map((provider) => (
      provider.id === HUAYI_PROVIDER_ID ? { ...provider, apiKey: '' } : provider
    )),
  );
}
