import { useProjectStore } from '@/stores/projectStore';
import type { AgentPlan } from './types';

type Scope = NonNullable<AgentPlan['scope']>;

export function isActiveAgentScope(scope?: Scope) {
  const { currentProject, currentProjectId } = useProjectStore.getState();
  return !!scope && currentProjectId === scope.projectId && currentProject?.id === scope.projectId
    && currentProject.activeCanvasId === scope.canvasId;
}

// A -> B -> A also requires an explicit confirmation.
export function watchAgentScope(scope: Scope, onLeave: () => void) {
  let left = false;
  const check = () => {
    if (!left && !isActiveAgentScope(scope)) {
      left = true;
      onLeave();
    }
  };
  check();
  return useProjectStore.subscribe(check);
}
