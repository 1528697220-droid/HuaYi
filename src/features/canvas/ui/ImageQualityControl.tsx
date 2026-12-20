import { useTranslation } from 'react-i18next';
import { UiSelect } from '@/components/ui';
import { imageQuality, imageQualityVariant } from '../models/imageQuality';
import type { ImageModelDefinition } from '../models/types';

interface Props {
  model: ImageModelDefinition;
  params?: Record<string, unknown>;
  disabled?: boolean;
  compact?: boolean;
  onChange: (value: string) => void;
}

export function ImageQualitySettings({ model, params, disabled, compact, onSelect }: Omit<Props, 'onChange'> & {
  onSelect: (key: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const variant = imageQualityVariant(model);
  return <>
    {variant && <label className="block space-y-1.5 text-xs text-text-muted">
      <span>{t('modelParams.imageVersion')}</span>
      <UiSelect className="h-9 w-full" disabled={disabled} menuZIndex={190}
        value={String(params?.[variant.key] ?? variant.defaultValue)}
        onChange={event => onSelect(variant.key, event.target.value)}>
        {variant.options?.map(item => <option key={item.value} value={item.value}>
          {t(`modelParams.versions.${item.value}`)}
        </option>)}
      </UiSelect>
    </label>}
    <ImageQualityControl model={model} params={params} disabled={disabled} compact={compact}
      onChange={quality => onSelect('quality', quality)} />
  </>;
}

export function ImageQualityControl({ model, params, disabled, compact, onChange }: Props) {
  const { t } = useTranslation();
  const quality = imageQuality(model, params);
  if (!quality) return null;
  const label = t('modelParams.quality');
  const columns = quality.options.length === 4 ? 'grid-cols-4' : quality.options.length === 2 ? 'grid-cols-2' : 'grid-cols-3';
  return (
    <div role="group" aria-label={label} className={compact ? 'mt-2 text-[10px]' : 'min-w-0 text-xs'}>
      <div className={compact ? 'mb-1 font-semibold text-text-muted' : 'mb-1.5 text-text-muted'}>{label}</div>
      <div className={`grid gap-0.5 rounded-lg border border-border-dark p-0.5 ${columns}`}>
        {quality.options.map(option => {
          const active = quality.value === option.value;
          const text = option.labelKey ? t(option.labelKey) : option.label;
          return (
            <button key={option.value} type="button" disabled={disabled} aria-pressed={active}
              className={`rounded-md font-semibold transition-colors disabled:opacity-50 ${compact ? 'min-h-7' : 'min-h-8'} ${
                active ? 'bg-accent/25 text-text-dark ring-1 ring-inset ring-accent/60' : 'text-text-muted hover:bg-accent/10 hover:text-text-dark'
              }`}
              onClick={event => { event.stopPropagation(); onChange(String(option.value)); }}>
              {text}
            </button>
          );
        })}
      </div>
    </div>
  );
}
