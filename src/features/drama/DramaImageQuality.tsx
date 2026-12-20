import type { DramaImageOptions } from '@/features/canvas/domain/canvasNodes';
import type { ImageModelDefinition } from '@/features/canvas/models/types';
import { ImageQualitySettings } from '@/features/canvas/ui/ImageQualityControl';
import { dramaImageParams } from './dramaImageOptions';

export function DramaImageQuality({ model, options, disabled, onChange }: {
  model?: ImageModelDefinition;
  options?: DramaImageOptions;
  disabled?: boolean;
  onChange: (options: DramaImageOptions) => void;
}) {
  if (!model) return null;
  return <ImageQualitySettings model={model} params={dramaImageParams(model, options)} disabled={disabled}
    onSelect={(key, value) => onChange(key === 'quality' ? { ...options, quality: value } : { variant: value })} />;
}
