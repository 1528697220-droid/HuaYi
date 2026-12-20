import { useEffect, useMemo } from 'react';

import {
  DEFAULT_TEXT_MODEL_ID,
  getTextModel,
  listTextModels,
} from '@/features/canvas/models';
import {
  NODE_CONTROL_CHIP_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import { NodeSimpleModelSelect } from '@/features/canvas/ui/NodeSimpleModelSelect';
import { useSettingsStore } from '@/stores/settingsStore';

interface NodeTextModelSelectProps {
  value?: string;
  onChange: (modelId: string) => void;
  label?: string;
}

export function NodeTextModelSelect({
  value,
  onChange,
}: NodeTextModelSelectProps) {
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const lastSelectedModelIds = useSettingsStore((state) => state.lastSelectedModelIds);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const textModels = useMemo(() => listTextModels(customApiProviders, providerEnabled), [customApiProviders, providerEnabled]);
  const selectedModel = useMemo(() => {
    const candidate = value || lastSelectedModelIds.text || DEFAULT_TEXT_MODEL_ID;
    return getTextModel(candidate, customApiProviders, providerEnabled);
  }, [customApiProviders, lastSelectedModelIds.text, providerEnabled, value]);

  useEffect(() => {
    if (!value && selectedModel.id) {
      onChange(selectedModel.id);
    }
  }, [onChange, selectedModel.id, value]);

  return (
    <div className="nodrag flex min-w-0 shrink-0 items-center gap-1">
      <NodeSimpleModelSelect
        models={textModels}
        selectedModel={selectedModel}
        onModelChange={(modelId) => {
          setLastSelectedModelId('text', modelId);
          onChange(modelId);
        }}
        chipClassName={NODE_CONTROL_CHIP_CLASS}
        modelChipClassName={NODE_CONTROL_MODEL_CHIP_CLASS}
      />
    </div>
  );
}
