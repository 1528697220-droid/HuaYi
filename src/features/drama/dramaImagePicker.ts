import { isTauri } from '@tauri-apps/api/core';

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp';
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

/**
 * 系统文件对话框选中的本地图片：只带路径。
 * 读取、解码、落盘全部交给 Rust 侧（prepare_node_image），
 * 避免大图在 WebView 里再走一遍 base64，也绕开 <input type=file> 的原生选择器。
 */
export interface PickedImageFile {
  path: string;
  name: string;
  size: number;
  type: string;
}

export type DramaPickedImage = File | PickedImageFile;

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** 网页版兜底：临时造一个 file input 选图。 */
function pickWithInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.style.display = 'none';
    document.body.appendChild(input);
    const done = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => done(null), { once: true });
    input.click();
  });
}

/**
 * 选一张本地图片。
 * 桌面端走 Tauri 原生对话框（不经过 WebView2 自带的文件选择器，
 * 那个选择器关闭后在这台机器上会让窗口只剩一条画面）。
 */
export async function pickDramaImageFile(): Promise<DramaPickedImage | null> {
  if (!isTauri()) {
    return pickWithInput();
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    directory: false,
    title: '选择图片',
    filters: [{ name: '图片', extensions: IMAGE_EXTENSIONS }],
  });
  if (!selected || Array.isArray(selected)) {
    return null;
  }
  return { path: selected, name: basename(selected), size: 0, type: '' };
}

/**
 * 系统对话框关掉以后，强制重排一次页面。
 * Windows + WebView2 上偶发「只画了上半屏、下面全黑」，这一步是兜底。
 */
export async function nudgeAfterNativeDialog(): Promise<void> {
  if (!isTauri()) {
    return;
  }
  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    // 缩放 0.1% 再还原：肉眼不可见，但会逼 Chromium 重排 + 重绘整页
    const body = document.body;
    body.style.zoom = '1.001';
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    body.style.zoom = '';
    window.dispatchEvent(new Event('resize'));
  } catch {
    /* 只是重绘兜底，失败不影响功能 */
  }
}
