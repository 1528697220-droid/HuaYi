import { useTranslation } from 'react-i18next';
import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import { canvasAiGateway } from '../application/canvasServices';
import { isHuayiImageJob } from '../infrastructure/huayiImageJobs';

export function RetrieveImageButton({ id, data }: { id: string; data: Record<string, unknown> }) {
  const { t } = useTranslation();
  const ids = data.generationUnconfirmed && !data.isGenerating ? data.generationUnconfirmedJobIds : undefined;
  if (!Array.isArray(ids) || !ids.length || !ids.every(isHuayiImageJob)) return null;

  async function retrieve(jobIds: string[]) {
    await Promise.all(jobIds.map(job => canvasAiGateway.getGenerateImageJob(job, true)));
    const state = useCanvasStore.getState();
    const current = state.nodes.find(node => node.id === id)?.data;
    if (current?.isGenerating || current?.generationUnconfirmedJobIds !== jobIds) return;
    state.updateNodeData(id, {
      generationJobId: jobIds[0], generationJobIds: jobIds, generationExpectedResultCount: jobIds.length,
      generationProviderId: 'custom-huayi', isGenerating: true, generationStartedAt: Date.now(),
      generationUnconfirmed: false, generationUnconfirmedJobIds: [], generationError: null, generationErrorDetails: null,
    }, { recordHistory: false });
    const saved = useCanvasStore.getState();
    useProjectStore.getState().saveCurrentProject(saved.nodes, saved.edges, saved.currentViewport, saved.history, { immediate: true });
  }
  return <button type="button" className="nodrag nopan shrink-0 rounded-md bg-accent/15 px-2 py-1 text-xs text-accent hover:bg-accent/25"
    title={t('dramaStudio.imageResult.retrieveHint')}
    onClick={event => { event.stopPropagation(); void retrieve(ids); }}>
    {t('dramaStudio.imageResult.retrieve')}
  </button>;
}
