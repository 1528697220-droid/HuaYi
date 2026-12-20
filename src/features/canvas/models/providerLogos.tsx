import type { ReactNode } from 'react';

export const PROVIDER_LOGO_PATHS: Record<string, string> = {
  agnes: '/provider-logos/agnes.svg',
  ark: '/provider-logos/volcengine.svg',
  // 内置「华艺 API」直接用华艺画布自己的品牌图标（与标题栏、登录页、门户站点同一张）。
  'custom-huayi': '/app-icon.png',
  'custom-cli-workbuddy': '/provider-logos/workbuddy.png',
  'custom-cli-codex': '/provider-logos/codex.png',
  deepseek: '/provider-logos/deepseek.svg',
  dreamina: '/jimeng.png',
  grsai: '/provider-logos/grsai.png',
  mart: '/provider-logos/apimart.svg',
  runninghub: '/provider-logos/runninghub.png',
};

export function getProviderLogoPath(providerId: string | null | undefined): string | null {
  if (!providerId) {
    return null;
  }
  return PROVIDER_LOGO_PATHS[providerId] ?? null;
}

interface ProviderLogoProps {
  providerId: string | null | undefined;
  className?: string;
}

export function ProviderLogo({ providerId, className = 'h-4 w-4' }: ProviderLogoProps) {
  const logoPath = getProviderLogoPath(providerId);
  if (!logoPath) {
    return null;
  }
  return (
    <img
      src={logoPath}
      alt=""
      className={`${className} shrink-0 rounded-sm object-contain`}
      draggable={false}
    />
  );
}

export function renderProviderModelLabel(
  providerId: string,
  providerLabel: string,
  modelDisplayName: string
): ReactNode {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <ProviderLogo providerId={providerId} className="h-4 w-4" />
      <span className="min-w-0 truncate">
        {providerLabel} · {modelDisplayName}
      </span>
    </span>
  );
}
