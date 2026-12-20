import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { ArrowLeft, Camera, Columns4, Grid3X3, Maximize, RotateCcw, Rows3 } from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { UI_CONTENT_OVERLAY_INSET_CLASS } from '@/components/ui/motion';
import { loadImageSourceAsDataUrl, saveImageSourceWithDialog } from '@/commands/image';

export interface PanoramaViewerModalProps {
  open: boolean;
  imageUrl: string;
  imageList: string[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (direction: 'prev' | 'next') => void;
}

const MIN_FOV = 35;
const MAX_FOV = 105;
const DEG_TO_RAD = Math.PI / 180;

type PanoramaSourcePixels = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

const panoramaSourcePixelsCache = new WeakMap<HTMLImageElement, PanoramaSourcePixels>();

export function clampPanoramaValue(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function downloadPanoramaDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function savePanoramaDataUrl(dataUrl: string, filename: string): Promise<void> {
  if (isTauri()) {
    await saveImageSourceWithDialog(dataUrl, filename, 'png');
    return;
  }

  downloadPanoramaDataUrl(dataUrl, filename);
}

function getPanoramaSourcePixels(image: HTMLImageElement): PanoramaSourcePixels | null {
  const cached = panoramaSourcePixelsCache.get(image);
  if (
    cached
    && cached.width === image.naturalWidth
    && cached.height === image.naturalHeight
  ) {
    return cached;
  }

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = image.naturalWidth;
  sourceCanvas.height = image.naturalHeight;
  const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceCtx) {
    return null;
  }
  sourceCtx.drawImage(image, 0, 0);
  const pixels = {
    width: sourceCanvas.width,
    height: sourceCanvas.height,
    data: sourceCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data,
  };
  panoramaSourcePixelsCache.set(image, pixels);
  return pixels;
}

export function renderPanorama(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  yawDeg: number,
  pitchDeg: number,
  fovDeg: number,
  showGrid: boolean
): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return;
  }

  const width = canvas.width;
  const height = canvas.height;
  const sourcePixels = getPanoramaSourcePixels(image);
  if (!sourcePixels) {
    return;
  }
  const source = sourcePixels.data;
  const output = ctx.createImageData(width, height);
  const target = output.data;
  const sourceWidth = sourcePixels.width;
  const sourceHeight = sourcePixels.height;
  const yaw = yawDeg * DEG_TO_RAD;
  const pitch = pitchDeg * DEG_TO_RAD;
  const sinYaw = Math.sin(yaw);
  const cosYaw = Math.cos(yaw);
  const sinPitch = Math.sin(pitch);
  const cosPitch = Math.cos(pitch);
  const fov = fovDeg * DEG_TO_RAD;
  const focal = 1 / Math.tan(fov / 2);
  const aspect = width / Math.max(1, height);

  for (let y = 0; y < height; y += 1) {
    const ndcY = (0.5 - (y + 0.5) / height) * 2;
    for (let x = 0; x < width; x += 1) {
      const ndcX = ((x + 0.5) / width - 0.5) * 2;
      let rx = ndcX * aspect;
      let ry = ndcY;
      let rz = focal;
      const len = Math.hypot(rx, ry, rz) || 1;
      rx /= len;
      ry /= len;
      rz /= len;

      const py = ry * cosPitch - rz * sinPitch;
      const pz = ry * sinPitch + rz * cosPitch;
      const px = rx;

      const dx = px * cosYaw + pz * sinYaw;
      const dz = -px * sinYaw + pz * cosYaw;
      const dy = py;

      const lon = Math.atan2(dx, dz);
      const lat = Math.asin(clampPanoramaValue(dy, -1, 1));
      let u = (lon / (Math.PI * 2) + 0.5) * sourceWidth;
      let v = (0.5 - lat / Math.PI) * sourceHeight;
      u = ((u % sourceWidth) + sourceWidth) % sourceWidth;
      v = clampPanoramaValue(v, 0, sourceHeight - 1);
      const sx0 = Math.floor(u);
      const sy0 = Math.floor(v);
      const sx1 = (sx0 + 1) % sourceWidth;
      const sy1 = Math.min(sy0 + 1, sourceHeight - 1);
      const tx = u - sx0;
      const ty = v - sy0;
      const sourceOffset00 = (sy0 * sourceWidth + sx0) * 4;
      const sourceOffset10 = (sy0 * sourceWidth + sx1) * 4;
      const sourceOffset01 = (sy1 * sourceWidth + sx0) * 4;
      const sourceOffset11 = (sy1 * sourceWidth + sx1) * 4;
      const targetOffset = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const top = source[sourceOffset00 + channel]
          + (source[sourceOffset10 + channel] - source[sourceOffset00 + channel]) * tx;
        const bottom = source[sourceOffset01 + channel]
          + (source[sourceOffset11 + channel] - source[sourceOffset01 + channel]) * tx;
        target[targetOffset + channel] = top + (bottom - top) * ty;
      }
    }
  }

  ctx.putImageData(output, 0, 0);
  if (showGrid) {
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 175, 255, 0.26)';
    ctx.lineWidth = Math.max(1, Math.round(width / 640));
    for (let x = width / 6; x < width; x += width / 6) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = height / 4; y < height; y += height / 4) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function PanoramaViewerModal({
  open,
  imageUrl,
  imageList,
  currentIndex,
  onClose,
  onNavigate,
}: PanoramaViewerModalProps): JSX.Element | null {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const redrawRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [yaw, setYaw] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [fov, setFov] = useState(76);
  const [showGrid, setShowGrid] = useState(false);

  const loadPanoramaImageElement = useCallback(async (source: string): Promise<HTMLImageElement> => {
    const resolvedSource = isTauri() ? await loadImageSourceAsDataUrl(source) : source;
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      if (!resolvedSource.startsWith('data:')) {
        image.crossOrigin = 'anonymous';
      }
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('全景图片加载失败'));
      image.src = resolvedSource;
    });
  }, []);

  const loadPanoramaPreviewImageElement = useCallback(async (source: string): Promise<HTMLImageElement> => {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('全景图片加载失败'));
      image.src = source;
    });
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    const root = rootRef.current;
    if (!canvas || !image || !root || !image.complete) {
      return;
    }
    const rect = root.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetWidth = Math.max(320, Math.min(1280, Math.round(rect.width * dpr)));
    const targetHeight = Math.max(180, Math.min(720, Math.round(rect.height * dpr)));
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    renderPanorama(canvas, image, yaw, pitch, fov, showGrid);
  }, [fov, pitch, showGrid, yaw]);

  useEffect(() => {
    redrawRef.current = redraw;
  }, [redraw]);

  useEffect(() => {
    if (!open) {
      setIsVisible(false);
      return;
    }
    setIsVisible(true);
    setYaw(0);
    setPitch(0);
    setFov(76);
  }, [imageUrl, open]);

  useEffect(() => {
    if (!open || !imageUrl) {
      return;
    }
    let cancelled = false;
    imageRef.current = null;
    void loadPanoramaPreviewImageElement(imageUrl)
      .then((image) => {
        if (cancelled) {
          return;
        }
        imageRef.current = image;
        redrawRef.current?.();
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn('[PanoramaViewerModal] failed to load panorama source', error);
        }
      });
    return () => {
      cancelled = true;
      imageRef.current = null;
    };
  }, [imageUrl, loadPanoramaPreviewImageElement, open]);

  useEffect(() => {
    if (!isVisible) {
      return;
    }
    redraw();
  }, [isVisible, redraw]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleResize = () => redraw();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      } else if (event.key === 'ArrowLeft') {
        onNavigate('prev');
      } else if (event.key === 'ArrowRight') {
        onNavigate('next');
      }
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, onNavigate, open, redraw]);

  const resetView = useCallback(() => {
    setYaw(0);
    setPitch(0);
    setFov(76);
  }, []);

  const captureView = useCallback(async (options?: {
    yaw?: number;
    pitch?: number;
    fov?: number;
    filename?: string;
  }) => {
    let image = imageRef.current;
    if (!image || !image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      try {
        image = await loadPanoramaImageElement(imageUrl);
      } catch (error) {
        console.warn('[PanoramaViewerModal] failed to load panorama source for capture', error);
        return;
      }
    }
    if (!image) {
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    renderPanorama(
      canvas,
      image,
      options?.yaw ?? yaw,
      options?.pitch ?? pitch,
      options?.fov ?? fov,
      showGrid
    );
    await savePanoramaDataUrl(canvas.toDataURL('image/png'), options?.filename ?? '全景截图-当前视角.png');
  }, [fov, imageUrl, loadPanoramaImageElement, pitch, showGrid, yaw]);

  const captureViews = useCallback((views: Array<{
    yaw: number;
    pitch?: number;
    fov?: number;
    filename: string;
  }>) => {
    void (async () => {
      for (const view of views) {
        await captureView(view);
      }
    })();
  }, [captureView]);

  const captureFourViews = useCallback(() => {
    captureViews([
      { yaw: 0, pitch: 0, fov: 76, filename: '全景截图-前方.png' },
      { yaw: 270, pitch: 0, fov: 76, filename: '全景截图-左侧.png' },
      { yaw: 180, pitch: 0, fov: 76, filename: '全景截图-后方.png' },
      { yaw: 90, pitch: 0, fov: 76, filename: '全景截图-右侧.png' },
    ]);
  }, [captureViews]);

  const captureTwelveViews = useCallback(() => {
    captureViews(Array.from({ length: 12 }, (_, index) => {
      const viewYaw = index * 30;
      return {
        yaw: viewYaw,
        pitch: 0,
        fov: 76,
        filename: `全景截图-${viewYaw}度.png`,
      };
    }));
  }, [captureViews]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, yaw, pitch };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    setYaw(drag.yaw - (event.clientX - drag.x) * 0.16);
    setPitch(clampPanoramaValue(drag.pitch + (event.clientY - drag.y) * 0.12, -82, 82));
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleWheel = (event: WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    setFov((value) => clampPanoramaValue(value + Math.sign(event.deltaY) * 5, MIN_FOV, MAX_FOV));
  };

  if (!isVisible) {
    return null;
  }

  const controlClass =
    'inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-[#101116]/82 px-3 text-xs font-medium text-white/82 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl transition-colors hover:bg-white/10';

  return (
    <div className={`fixed ${UI_CONTENT_OVERLAY_INSET_CLASS} z-[110] overflow-hidden bg-black/94 backdrop-blur-lg`}>
      <div ref={rootRef} className="absolute inset-0">
        <canvas
          ref={canvasRef}
          className="h-full w-full cursor-grab select-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onWheel={handleWheel}
        />
      </div>
      <div className="pointer-events-none absolute left-1/2 top-5 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/10 bg-[#101116]/78 p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl">
        <button className={`pointer-events-auto ${controlClass}`} onClick={onClose} title="返回">
          <ArrowLeft className="h-4 w-4" />
          返回
        </button>
        <button className={`pointer-events-auto ${controlClass}`} onClick={() => void captureView()} title="当前视角截图">
          <Camera className="h-4 w-4" />
          当前截图
        </button>
        <button className={`pointer-events-auto ${controlClass}`} onClick={captureFourViews} title="前方、左方、后方、右方 4 视角截图">
          <Columns4 className="h-4 w-4" />
          4视角
        </button>
        <button className={`pointer-events-auto ${controlClass}`} onClick={captureTwelveViews} title="每 30° 一张，共 12 视角截图">
          <Rows3 className="h-4 w-4" />
          12视角
        </button>
        <button className={`pointer-events-auto ${controlClass}`} onClick={resetView} title="重置视角">
          <RotateCcw className="h-4 w-4" />
          重置
        </button>
        <button className={`pointer-events-auto ${controlClass}`} onClick={() => setShowGrid((value) => !value)} title="网格">
          <Grid3X3 className="h-4 w-4" />
          网格{showGrid ? '开' : '关'}
        </button>
        <button
          className={`pointer-events-auto ${controlClass}`}
          onClick={() => rootRef.current?.requestFullscreen?.()}
          title="全屏预览"
        >
          <Maximize className="h-4 w-4" />
          全屏
        </button>
        {imageList.length > 1 ? (
          <span className="px-2 text-xs text-white/55">{currentIndex + 1} / {imageList.length}</span>
        ) : null}
      </div>
      <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full border border-white/10 bg-black/42 px-3 py-1.5 text-xs text-white/55 backdrop-blur-xl">
        拖拽环视 · 滚轮缩放 · 双击图片进入全景
      </div>
    </div>
  );
}
