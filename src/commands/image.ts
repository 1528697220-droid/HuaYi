import { invoke, isTauri } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';

interface SaveFileFilter {
  name: string;
  extensions: string[];
}

function normalizeExtension(extension?: string): string {
  const cleaned = (extension ?? '')
    .trim()
    .replace(/^\.+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return cleaned || 'png';
}

function getFileExtension(fileName?: string): string | undefined {
  const match = (fileName ?? '').trim().match(/\.([a-zA-Z0-9]+)$/);
  return match ? normalizeExtension(match[1]) : undefined;
}

function ensureFileNameExtension(fileName: string, extension: string): string {
  const trimmed = fileName.trim() || `huayi-export.${extension}`;
  return /\.[a-zA-Z0-9]+$/.test(trimmed) ? trimmed : `${trimmed}.${extension}`;
}

function buildSaveFilters(extension: string): SaveFileFilter[] {
  const normalized = normalizeExtension(extension);
  const mediaExtensions = Array.from(new Set([
    normalized,
    'png',
    'jpg',
    'jpeg',
    'webp',
    'gif',
    'mp4',
    'webm',
    'mov',
    'm4v',
    'mp3',
    'wav',
    'm4a',
  ]));
  return [
    { name: `${normalized.toUpperCase()} 文件`, extensions: [normalized] },
    { name: '媒体文件', extensions: mediaExtensions },
    { name: '所有文件', extensions: ['*'] },
  ];
}

export async function pickMediaSavePath(suggestedFileName?: string, extension?: string): Promise<string | null> {
  if (!isTauri()) {
    return null;
  }

  const resolvedExtension = normalizeExtension(extension ?? getFileExtension(suggestedFileName));
  const defaultPath = ensureFileNameExtension(suggestedFileName ?? `huayi-export.${resolvedExtension}`, resolvedExtension);
  const selectedPath = await save({
    title: '选择保存位置',
    defaultPath,
    filters: buildSaveFilters(resolvedExtension),
  });

  return typeof selectedPath === 'string' && selectedPath.trim().length > 0 ? selectedPath : null;
}

export async function saveImageSourceWithDialog(
  source: string,
  suggestedFileName?: string,
  extension?: string
): Promise<string | null> {
  const targetPath = await pickMediaSavePath(suggestedFileName, extension);
  if (!targetPath) {
    return null;
  }

  return await saveImageSourceToPath(source, targetPath);
}

export async function splitImage(
  imageBase64: string,
  rows: number,
  cols: number,
  lineThickness = 0
): Promise<string[]> {
  return await invoke('split_image', {
    imageBase64,
    rows,
    cols,
    lineThickness,
  });
}

export async function splitImageSource(
  source: string,
  rows: number,
  cols: number,
  lineThickness = 0
): Promise<string[]> {
  return await invoke('split_image_source', {
    source,
    rows,
    cols,
    lineThickness,
  });
}

export interface MergeStoryboardImagesPayload {
  frameSources: string[];
  rows: number;
  cols: number;
  cellGap: number;
  outerPadding: number;
  noteHeight: number;
  fontSize: number;
  backgroundColor: string;
  maxDimension: number;
  showFrameIndex?: boolean;
  showFrameNote?: boolean;
  notePlacement?: 'overlay' | 'bottom';
  imageFit?: 'cover' | 'contain';
  frameIndexPrefix?: string;
  textColor?: string;
  frameNotes?: string[];
}

export interface StoryboardImageMetadata {
  gridRows: number;
  gridCols: number;
  frameNotes: string[];
}

export interface PrepareNodeImageSourceResult {
  imagePath: string;
  previewImagePath: string;
  aspectRatio: string;
}

export interface CropImageSourcePayload {
  source: string;
  aspectRatio?: string;
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
}

export interface MergeStoryboardImagesResult {
  imagePath: string;
  canvasWidth: number;
  canvasHeight: number;
  cellWidth: number;
  cellHeight: number;
  gap: number;
  padding: number;
  noteHeight: number;
  fontSize: number;
  textOverlayApplied: boolean;
}

export async function mergeStoryboardImages(
  payload: MergeStoryboardImagesPayload
): Promise<MergeStoryboardImagesResult> {
  return await invoke('merge_storyboard_images', { payload });
}

export async function readStoryboardImageMetadata(
  source: string
): Promise<StoryboardImageMetadata | null> {
  return await invoke('read_storyboard_image_metadata', { source });
}

export async function embedStoryboardImageMetadata(
  source: string,
  metadata: StoryboardImageMetadata
): Promise<string> {
  return await invoke('embed_storyboard_image_metadata', { source, metadata });
}

export async function prepareNodeImageSource(
  source: string,
  maxPreviewDimension = 512
): Promise<PrepareNodeImageSourceResult> {
  return await invoke('prepare_node_image_source', {
    source,
    maxPreviewDimension,
  });
}

export async function prepareNodeImageBinary(
  bytes: Uint8Array,
  extension?: string,
  maxPreviewDimension = 512
): Promise<PrepareNodeImageSourceResult> {
  return await invoke('prepare_node_image_binary', {
    bytes: Array.from(bytes),
    extension,
    maxPreviewDimension,
  });
}

export async function cropImageSource(
  payload: CropImageSourcePayload
): Promise<string> {
  return await invoke('crop_image_source', { payload });
}

export async function loadImage(filePath: string): Promise<string> {
  return await invoke('load_image', {
    filePath,
  });
}

export async function loadImageSourceAsDataUrl(source: string): Promise<string> {
  return await invoke('load_image_source_as_data_url', {
    source,
  });
}

export async function persistImageSource(source: string, options?: { preview: boolean }): Promise<string> {
  return await invoke('persist_image_source', { source, preview: options?.preview ?? false });
}

export async function prepareImageSourceForPhotoshop(
  source: string,
  suggestedFileName?: string
): Promise<string> {
  return await invoke('prepare_image_source_for_photoshop', {
    source,
    suggestedFileName,
  });
}

export async function findPhotoshopExecutable(): Promise<string | null> {
  return await invoke('find_photoshop_executable');
}

export async function openImageInPhotoshop(
  imagePath: string,
  photoshopPath?: string | null
): Promise<string> {
  return await invoke('open_image_in_photoshop', {
    imagePath,
    photoshopPath: photoshopPath?.trim() || null,
  });
}

export async function postProcessPanoramaImage(source: string): Promise<string> {
  return await invoke('post_process_panorama_image', { source });
}

export async function persistImageBinary(
  bytes: Uint8Array,
  extension = 'png'
): Promise<string> {
  return await invoke('persist_image_binary', {
    bytes: Array.from(bytes),
    extension,
  });
}

export async function saveImageSourceToDownloads(
  source: string,
  suggestedFileName?: string
): Promise<string> {
  return await invoke('save_image_source_to_downloads', {
    source,
    suggestedFileName,
  });
}

export async function saveImageSourceToPath(
  source: string,
  targetPath: string
): Promise<string> {
  return await invoke('save_image_source_to_path', {
    source,
    targetPath,
  });
}

export async function saveImageSourceToDirectory(
  source: string,
  targetDir: string,
  suggestedFileName?: string
): Promise<string> {
  return await invoke('save_image_source_to_directory', {
    source,
    targetDir,
    suggestedFileName,
  });
}

export async function saveImageSourceToAppDebugDir(
  source: string,
  category = 'grid',
  suggestedFileName?: string
): Promise<string> {
  return await invoke('save_image_source_to_app_debug_dir', {
    source,
    category,
    suggestedFileName,
  });
}

export async function copyImageSourceToClipboard(source: string): Promise<void> {
  await invoke('copy_image_source_to_clipboard', { source });
}
