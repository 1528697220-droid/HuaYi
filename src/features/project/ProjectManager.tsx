import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Film, LayoutDashboard, Plus, FolderOpen, Pencil, Trash2, FileUp, Loader2 } from 'lucide-react';
import { showErrorDialog } from '@/features/canvas/application/errorDialog';
import { parseProjectBackup } from './projectBackup';
import { useProjectStore } from '@/stores/projectStore';
import {
  getConfiguredApiKeyCount,
  getConfiguredCustomApiProviderCount,
  useSettingsStore,
} from '@/stores/settingsStore';
import { UI_CONTENT_OVERLAY_INSET_CLASS } from '@/components/ui/motion';
import { UiButton, UiSelect } from '@/components/ui/primitives';
import { MissingApiKeyHint } from '@/features/settings/MissingApiKeyHint';
import { listModelProviders } from '@/features/canvas/models';
import { RenameDialog } from './RenameDialog';
import { DramaWorkbench } from './DramaWorkbench';

type ProjectSortField = 'name' | 'createdAt' | 'updatedAt';
type SortDirection = 'asc' | 'desc';

export function ProjectManager() {
  const { t } = useTranslation();
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [sortField, setSortField] = useState<ProjectSortField>('createdAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const providerIds = useMemo(() => listModelProviders().map((provider) => provider.id), []);
  const hasConfiguredAiProvider = useSettingsStore((state) =>
    getConfiguredApiKeyCount(state.apiKeys, providerIds) > 0
    || getConfiguredCustomApiProviderCount(state.customApiProviders) > 0
  );

  const { projects, isOpeningProject, createProject, deleteProject, renameProject, openProject } =
    useProjectStore();
  const backupInput = useRef<HTMLInputElement>(null);
  const [restoring, setRestoring] = useState(false);
  const restoreBackup = async (file: File) => {
    setRestoring(true);
    try {
      const backup = parseProjectBackup(await file.text());
      const store = useProjectStore.getState();
      if (!backupInput.current || store.isOpeningProject || store.currentProjectId) return;
      store.importLocalProject({ ...backup, name: t('project.restoredName', { name: backup.name }) });
    } catch {
      void showErrorDialog(t('project.invalidBackup'), t('project.restoreBackup'));
    } finally {
      setRestoring(false);
    }
  };

  const handleCreateProject = () => {
    setEditingProjectId(null);
    setEditingProjectName('');
    setShowRenameDialog(true);
  };

  const handleRenameClick = (id: string, name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingProjectId(id);
    setEditingProjectName(name);
    setShowRenameDialog(true);
  };

  const handleDeleteClick = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const project = projects.find((item) => item.id === id);
    setDeleteTarget({ id, name: project?.name || '未命名项目' });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) {
      return;
    }
    deleteProject(deleteTarget.id);
    setDeleteTarget(null);
  };

  const handleConfirm = (name: string) => {
    if (editingProjectId) {
      renameProject(editingProjectId, name);
    } else {
      createProject(name);
    }
  };

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleDateString();
  };

  const sortedProjects = useMemo(() => {
    const list = [...projects];
    const direction = sortDirection === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      if (sortField === 'name') {
        return a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'base' }) * direction;
      }

      const left = sortField === 'createdAt' ? a.createdAt : a.updatedAt;
      const right = sortField === 'createdAt' ? b.createdAt : b.updatedAt;
      return (left - right) * direction;
    });

    return list;
  }, [projects, sortDirection, sortField]);

  return (
    <div className="ui-scrollbar h-full w-full overflow-auto bg-[#080809] p-6 text-white">
      <div className="pointer-events-none fixed inset-0 opacity-70">
        <div className="absolute left-[16%] top-[16%] h-56 w-56 rounded-full bg-accent/12 blur-3xl" />
        <div className="absolute bottom-[14%] right-[16%] h-64 w-64 rounded-full bg-purple-500/10 blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.018)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.018)_1px,transparent_1px)] bg-[size:32px_32px]" />
      </div>
      <div className="relative mx-auto max-w-4xl">
        <DramaWorkbench />
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img
              src="/app-icon.png"
              alt=""
              aria-hidden="true"
              className="h-9 w-9 rounded-xl object-cover"
              draggable={false}
            />
            <div>
              <h1 className="text-base font-semibold text-white/92">{t('project.title')}</h1>
            </div>
            <div className="flex items-center gap-2">
              <UiSelect
                aria-label={t('project.sortBy')}
                value={sortField}
                onChange={(event) => setSortField(event.target.value as ProjectSortField)}
                className="h-8 w-[92px] rounded-lg text-xs"
              >
                <option value="name">{t('project.sortByName')}</option>
                <option value="createdAt">{t('project.sortByCreatedAt')}</option>
                <option value="updatedAt">{t('project.sortByUpdatedAt')}</option>
              </UiSelect>
              <UiSelect
                aria-label={t('project.sortDirection')}
                value={sortDirection}
                onChange={(event) => setSortDirection(event.target.value as SortDirection)}
                className="h-8 w-[58px] rounded-lg text-xs"
              >
                <option value="asc">{t('project.sortAsc')}</option>
                <option value="desc">{t('project.sortDesc')}</option>
              </UiSelect>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <input type="file" ref={backupInput} hidden accept=".json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void restoreBackup(file);
            }} />
            <UiButton type="button" size="sm" title={t('project.restoreBackup')} aria-label={t('project.restoreBackup')}
              disabled={isOpeningProject || restoring} onClick={() => backupInput.current?.click()}>
              <FileUp className="h-4 w-4" />
            </UiButton>
            <UiButton type="button" variant="primary" size="sm" onClick={handleCreateProject} className="gap-1.5 bg-white text-black hover:bg-white/88">
              <Plus className="h-3.5 w-3.5" />
              {t('project.newProject')}
            </UiButton>
          </div>
        </div>

        {!hasConfiguredAiProvider && <MissingApiKeyHint className="mb-5" />}

        {projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#14151a]/70 py-16 text-white/45 shadow-[0_18px_48px_rgba(0,0,0,0.42)] backdrop-blur-xl">
            <FolderOpen className="mb-4 h-12 w-12 opacity-45" />
            <p className="text-sm text-white/70">{t('project.empty')}</p>
            <p className="mt-2 text-xs">{t('project.emptyHint')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {sortedProjects.map((project) => (
              <div
                key={project.id}
                onClick={() => openProject(project.id)}
                className="group cursor-pointer rounded-2xl border border-white/10 bg-[#14151a]/82 p-3 shadow-[0_12px_34px_rgba(0,0,0,0.32)] backdrop-blur-xl transition-all hover:border-white/22 hover:bg-[#191a20]/92"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${project.isDrama ? 'bg-violet-500/15 text-violet-200 ring-1 ring-inset ring-violet-400/25' : 'bg-sky-400/15 text-sky-200 ring-1 ring-inset ring-sky-300/25'}`}>
                    {project.isDrama ? <Film size={12} aria-hidden /> : <LayoutDashboard size={12} aria-hidden />}
                    {t(project.isDrama ? 'project.kindDrama' : 'project.kindCanvas')}
                  </span>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={(e) => handleRenameClick(project.id, project.name, e)}
                      className="rounded-lg p-1 text-white/45 hover:bg-white/10 hover:text-white"
                      title={t('project.rename')}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteClick(project.id, e)}
                      className="rounded-lg p-1 text-white/45 hover:bg-white/10 hover:text-red-300"
                      title={t('project.delete')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <h3 className="mb-2 truncate text-sm font-semibold text-white/88">{project.name}</h3>
                <div className="space-y-0.5 text-[11px] text-white/38">
                  <p>
                    {t('project.modified')}: {formatDate(project.updatedAt)}
                  </p>
                  <p>
                    {t('project.created')}: {formatDate(project.createdAt)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {isOpeningProject && (
        <div className={`pointer-events-none fixed ${UI_CONTENT_OVERLAY_INSET_CLASS} z-[90] flex items-center justify-center bg-black/35 backdrop-blur-[2px]`}>
          <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#14151a]/92 px-4 py-2.5 text-sm text-white/82 shadow-[0_18px_48px_rgba(0,0,0,0.5)]">
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />
            <span>{t('project.openingProject')}</span>
          </div>
        </div>
      )}

      <RenameDialog
        isOpen={showRenameDialog}
        title={editingProjectId ? t('project.renameTitle') : t('project.newProjectTitle')}
        defaultValue={editingProjectName}
        onClose={() => setShowRenameDialog(false)}
        onConfirm={handleConfirm}
      />

      {deleteTarget ? (
        <div className={`fixed ${UI_CONTENT_OVERLAY_INSET_CLASS} z-[100] flex items-center justify-center`}>
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setDeleteTarget(null)}
          />
          <div className="relative w-80 rounded-2xl border border-white/10 bg-[#14151a]/96 p-4 text-white/82 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
            <div className="mb-3 text-sm font-semibold text-white/90">删除项目</div>
            <div className="text-xs leading-5 text-white/55">
              确定删除「{deleteTarget.name}」吗？此操作不可恢复。
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-lg px-3 py-1.5 text-xs text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
                onClick={() => setDeleteTarget(null)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="rounded-lg bg-red-500/16 px-3 py-1.5 text-xs font-medium text-red-100 transition-colors hover:bg-red-500/24"
                onClick={handleConfirmDelete}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

