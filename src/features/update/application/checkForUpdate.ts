import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { fetchUpdateManifest, type UpdateManifest } from '../../../commands/update';

const UPDATE_MANIFEST_URL = `${(import.meta.env.VITE_API_BASE_URL ?? 'https://huayi-canvas.top').replace(/\/+$/u, '')}/updates/latest.json`;
const VERSION_SUPPRESSION_STORAGE_KEY = 'storyboard:update-check:version-suppressions';

export interface UpdateCheckResult {
  hasUpdate: boolean;
  latestVersion?: string;
  currentVersion?: string;
  notes?: string;
  url?: string;
  size?: number;
  pubDate?: string;
  error?: 'network' | 'unknown';
  force?: boolean;
}

interface UpdateManifestWithPlatforms extends UpdateManifest {
  platforms?: Record<string, UpdateManifest>;
}

type VersionSuppressionMode = 'today' | 'forever';

interface VersionSuppressionRecord {
  mode: VersionSuppressionMode;
  dayKey?: string;
}

type VersionSuppressionMap = Record<string, VersionSuppressionRecord>;

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '');
}

function getLocalDateKey(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readVersionSuppressions(): VersionSuppressionMap {
  try {
    const raw = localStorage.getItem(VERSION_SUPPRESSION_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }

    return Object.entries(parsed as Record<string, unknown>).reduce<VersionSuppressionMap>(
      (acc, [version, value]) => {
        if (!version || typeof value !== 'object' || value === null) {
          return acc;
        }
        const mode = (value as { mode?: unknown }).mode;
        if (mode !== 'today' && mode !== 'forever') {
          return acc;
        }
        const dayKey = (value as { dayKey?: unknown }).dayKey;
        acc[version] = {
          mode,
          dayKey: typeof dayKey === 'string' ? dayKey : undefined,
        };
        return acc;
      },
      {}
    );
  } catch {
    return {};
  }
}

function writeVersionSuppressions(map: VersionSuppressionMap): void {
  try {
    localStorage.setItem(VERSION_SUPPRESSION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage failures
  }
}

export function suppressUpdateVersion(version: string, mode: VersionSuppressionMode): void {
  const normalized = normalizeVersion(version);
  if (!normalized) {
    return;
  }

  const map = readVersionSuppressions();
  map[normalized] =
    mode === 'today'
      ? {
          mode: 'today',
          dayKey: getLocalDateKey(new Date()),
        }
      : { mode: 'forever' };

  writeVersionSuppressions(map);
}

export function isUpdateVersionSuppressed(version: string): boolean {
  const normalized = normalizeVersion(version);
  if (!normalized) {
    return false;
  }

  const map = readVersionSuppressions();
  const record = map[normalized];
  if (!record) {
    return false;
  }

  if (record.mode === 'forever') {
    return true;
  }

  const today = getLocalDateKey(new Date());
  return record.dayKey === today;
}

function parseVersionParts(version: string): number[] {
  const core = normalizeVersion(version).split('-')[0] ?? '';
  return core.split('.').map((part) => {
    const parsed = Number.parseInt(part, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
}

function compareVersions(left: string, right: string): number {
  const leftParts = parseVersionParts(left);
  const rightParts = parseVersionParts(right);
  const maxLength = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < maxLength; index += 1) {
    const leftValue = leftParts[index] ?? 0;
    const rightValue = rightParts[index] ?? 0;
    if (leftValue > rightValue) {
      return 1;
    }
    if (leftValue < rightValue) {
      return -1;
    }
  }

  return 0;
}

export async function checkForUpdate(
  manifestFetcher: typeof fetchUpdateManifest = fetchUpdateManifest,
  versionReader: typeof getVersion = getVersion,
): Promise<UpdateCheckResult> {
  try {
    const currentVersion = normalizeVersion(await versionReader());
    if (!currentVersion) {
      return { hasUpdate: false };
    }

    // The native updater chooses the installer for the actual build target.
    let manifest: UpdateManifest | null = null;
    if (isTauri()) {
      manifest = await manifestFetcher(UPDATE_MANIFEST_URL).catch(() => null);
    } else {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(UPDATE_MANIFEST_URL, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) {
          return { hasUpdate: false, error: 'network' };
        }
        const data = await response.json() as UpdateManifestWithPlatforms;
        const isMac = /Mac|iPhone|iPad|iPod/i.test(
          `${navigator.platform} ${navigator.userAgent}`
        );
        manifest = data.platforms?.[isMac ? 'macos' : 'windows'] ?? data;
      } finally {
        window.clearTimeout(timeoutId);
      }
    }
    if (!manifest?.version || !manifest.url) {
      return { hasUpdate: false, error: 'network' };
    }
    const latestTag = normalizeVersion(manifest.version);

    if (compareVersions(latestTag, currentVersion) > 0) {
      return {
        hasUpdate: true,
        latestVersion: latestTag,
        currentVersion,
        notes: manifest.notes ?? '',
        url: manifest.url,
        size: manifest.size ?? undefined,
        pubDate: manifest.pubDate ?? '',
        force: false,
      };
    }

    return { hasUpdate: false };
  } catch {
    return { hasUpdate: false, error: 'unknown' };
  }
}
