import { formatImagePromptPresetTag } from '../imagePromptPresets';
import type { ImageEditNodeData, RoleImageVariant } from '../domain/canvasNodes';
const ORIGINAL_ROLE_VARIANT_ID = 'role-variant-original';
const ROLE_THREE_VIEW_TAG = formatImagePromptPresetTag('角色三视图');

export function ensureRoleThreeViewTag(prompt: string): string {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return ROLE_THREE_VIEW_TAG;
  }
  return trimmed.includes(ROLE_THREE_VIEW_TAG) ? trimmed : `${ROLE_THREE_VIEW_TAG} ${trimmed}`;
}

export function makeRoleVariantId(title: string): string {
  const safeTitle = title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `role-variant-${safeTitle || 'style'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeRoleVariants(data: Partial<ImageEditNodeData>): RoleImageVariant[] {
  const defaultVariantTitlePattern = /^(默认造型|原始造型|基础造型|主图|主造型|默认|原始)$/i;
  const variants = Array.isArray(data.roleImageVariants)
    ? data.roleImageVariants.filter((item): item is RoleImageVariant =>
      Boolean(item?.id)
      && item.id !== ORIGINAL_ROLE_VARIANT_ID
      && item.source !== 'original'
      && !(item?.source === 'assetExtract' && defaultVariantTitlePattern.test((item.title ?? '').trim()))
    )
    : [];
  return variants.map((variant) => ({
    ...variant,
    prompt: ensureRoleThreeViewTag(variant.prompt || variant.description || variant.title),
  }));
}
