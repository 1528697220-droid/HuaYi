import { parseAspectRatio } from './imageData';

export interface ImageNodeSize {
  width: number;
  height: number;
}

export interface ImageNodeMinSize {
  minWidth: number;
  minHeight: number;
}

// AI CanvasPro 的媒体/生成卡片用“短边固定”为基准：横图固定高度，竖图固定宽度。
// 例如 16:9 => 512×288，9:16 => 288×512。
export const MEDIA_CARD_DEFAULT_WIDTH = 288;
export const MEDIA_CARD_MIN_EDGE = 96;

function roundPositive(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(1, Math.round(value));
}

export function resolveAspectRatioValue(aspectRatio: string): number {
  return Math.max(0.1, parseAspectRatio(aspectRatio));
}

function resolveMinSizeByRatio(
  ratio: number,
  constraints: ImageNodeMinSize
): ImageNodeSize {
  const safeRatio = Math.max(0.1, ratio);
  const minWidth = roundPositive(constraints.minWidth);
  const minHeight = roundPositive(constraints.minHeight);
  const minRatio = minWidth / Math.max(1, minHeight);

  if (safeRatio >= minRatio) {
    return {
      width: roundPositive(minHeight * safeRatio),
      height: minHeight,
    };
  }

  return {
    width: minWidth,
    height: roundPositive(minWidth / safeRatio),
  };
}

export function resolveMinEdgeFittedSize(
  aspectRatio: string,
  constraints: ImageNodeMinSize
): ImageNodeSize {
  const ratio = resolveAspectRatioValue(aspectRatio);
  return resolveMinSizeByRatio(ratio, constraints);
}

export function resolveMediaCardDisplaySize(
  aspectRatio: string,
  options: {
    width?: number;
    minWidth?: number;
    minHeight?: number;
    maxHeight?: number;
  } = {}
): ImageNodeSize {
  const ratio = resolveAspectRatioValue(aspectRatio);
  const minHeight = options.minHeight ?? MEDIA_CARD_MIN_EDGE;
  const minWidth = options.minWidth ?? MEDIA_CARD_MIN_EDGE;
  const maxHeight = options.maxHeight ?? Number.POSITIVE_INFINITY;
  const referenceShortEdge = roundPositive(options.width ?? MEDIA_CARD_DEFAULT_WIDTH);
  let width = ratio >= 1
    ? roundPositive(referenceShortEdge * ratio)
    : referenceShortEdge;
  let height = ratio >= 1
    ? referenceShortEdge
    : roundPositive(referenceShortEdge / ratio);

  if (height > maxHeight) {
    height = roundPositive(maxHeight);
    width = roundPositive(height * ratio);
  }

  if (width < minWidth) {
    width = roundPositive(minWidth);
    height = roundPositive(width / ratio);
  }

  if (height < minHeight) {
    height = roundPositive(minHeight);
    width = roundPositive(height * ratio);
  }

  if (height > maxHeight) {
    height = roundPositive(maxHeight);
    width = roundPositive(height * ratio);
  }

  return {
    width: roundPositive(width),
    height: roundPositive(height),
  };
}

export function resolveImageEditCardSize(aspectRatio: string, shortEdge = MEDIA_CARD_DEFAULT_WIDTH): ImageNodeSize {
  return resolveMediaCardDisplaySize(aspectRatio, { width: shortEdge, maxHeight: 960 });
}

export function resolveResizeMinConstraintsByAspect(
  aspectRatio: string,
  constraints: ImageNodeMinSize
): ImageNodeMinSize {
  void resolveAspectRatioValue(aspectRatio);
  const minWidth = roundPositive(constraints.minWidth);
  const minHeight = roundPositive(constraints.minHeight);
  return { minWidth, minHeight };
}

export function resolveSizeInsideTargetBox(
  aspectRatio: string,
  target: ImageNodeSize
): ImageNodeSize {
  const ratio = resolveAspectRatioValue(aspectRatio);
  const targetWidth = roundPositive(target.width);
  const targetHeight = roundPositive(target.height);
  const targetRatio = targetWidth / Math.max(1, targetHeight);

  if (ratio >= targetRatio) {
    return {
      width: targetWidth,
      height: roundPositive(targetWidth / ratio),
    };
  }

  return {
    width: roundPositive(targetHeight * ratio),
    height: targetHeight,
  };
}

export function ensureAtLeastOneMinEdge(
  size: ImageNodeSize,
  constraints: ImageNodeMinSize
): ImageNodeSize {
  const minWidth = roundPositive(constraints.minWidth);
  const minHeight = roundPositive(constraints.minHeight);
  const width = roundPositive(size.width);
  const height = roundPositive(size.height);
  const ratio = width / Math.max(1, height);

  if (width >= minWidth && height >= minHeight) {
    return { width, height };
  }

  return resolveMinSizeByRatio(ratio, { minWidth, minHeight });
}
