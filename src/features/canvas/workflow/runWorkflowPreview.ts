import { useCanvasStore } from '@/stores/canvasStore';
import { buildWorkflowPlan } from './workflowGraph';
import { runWorkflowNode } from './nodeRunner';

const WORKFLOW_NODE_WAIT_TIMEOUT_MS = 20 * 60 * 1000;
const WORKFLOW_NODE_WAIT_INTERVAL_MS = 500;

export type WorkflowNodeRunStatus = 'completed' | 'failed' | 'timeout' | 'skipped';

export interface RunWorkflowPreviewOptions {
  signal?: AbortSignal;
  nodeIds?: string[];
  onLog?: (log: string) => void;
  onNodeStart?: (nodeId: string, label: string) => void;
  onNodeEnd?: (nodeId: string, label: string, status: WorkflowNodeRunStatus) => void;
}

export async function runWorkflowPreview(options: RunWorkflowPreviewOptions = {}): Promise<{
  ok: boolean;
  message: string;
  logs: string[];
  failedNodeIds: string[];
}> {
  const { signal, nodeIds, onLog, onNodeStart, onNodeEnd } = options;
  const { nodes, edges, updateNodeData } = useCanvasStore.getState();
  const fullPlan = buildWorkflowPlan(nodes, edges);
  const requestedNodeIds = nodeIds && nodeIds.length > 0 ? new Set(nodeIds) : null;
  const plan = requestedNodeIds
    ? {
      ...fullPlan,
      steps: fullPlan.steps.filter((step) => requestedNodeIds.has(step.nodeId)),
      missingPromptNodeIds: fullPlan.missingPromptNodeIds.filter((id) => requestedNodeIds.has(id)),
    }
    : fullPlan;

  const logs: string[] = [];
  const failedNodeIds: string[] = [];
  const pushLog = (log: string) => {
    logs.push(log);
    onLog?.(log);
  };

  if (plan.warnings.some((warning) => warning.includes('循环'))) {
    plan.warnings.forEach(pushLog);
    return {
      ok: false,
      message: plan.warnings.join('\n'),
      logs,
      failedNodeIds,
    };
  }

  if (plan.missingPromptNodeIds.length > 0) {
    plan.warnings.forEach(pushLog);
    return {
      ok: false,
      message: '有节点缺少提示词，请先补充后再运行。',
      logs,
      failedNodeIds: plan.missingPromptNodeIds,
    };
  }

  if (plan.steps.length === 0) {
    plan.warnings.forEach(pushLog);
    return {
      ok: false,
      message: plan.warnings.join('\n') || '当前画布没有可运行的 AI 节点。',
      logs,
      failedNodeIds,
    };
  }

  for (const step of plan.steps) {
    if (signal?.aborted) {
      pushLog('已停止：用户取消后续节点运行');
      return {
        ok: false,
        message: '已停止工作流运行。',
        logs,
        failedNodeIds,
      };
    }

    const node = useCanvasStore.getState().nodes.find((item) => item.id === step.nodeId);
    if (!node) {
      continue;
    }

    pushLog(`开始：${step.label}`);
    onNodeStart?.(step.nodeId, step.label);
    updateNodeData(step.nodeId, { generationError: null });

    try {
      await runWorkflowNode(node);
      const waitResult = await waitForWorkflowNode(step.nodeId, signal);
      const latestNode = useCanvasStore.getState().nodes.find((item) => item.id === step.nodeId);
      const generationError = latestNode?.data && 'generationError' in latestNode.data
        ? latestNode.data.generationError
        : null;

      if (generationError) {
        failedNodeIds.push(step.nodeId);
        pushLog(`失败：${step.label} - ${String(generationError)}`);
        onNodeEnd?.(step.nodeId, step.label, 'failed');
        return {
          ok: false,
          message: `工作流已停止：${step.label} 运行失败。`,
          logs,
          failedNodeIds,
        };
      }

      if (waitResult === 'timeout') {
        failedNodeIds.push(step.nodeId);
        pushLog(`超时：${step.label} - 等待生成结果超时`);
        onNodeEnd?.(step.nodeId, step.label, 'timeout');
        return {
          ok: false,
          message: `工作流已停止：${step.label} 等待生成结果超时。`,
          logs,
          failedNodeIds,
        };
      }

      if (waitResult === 'aborted') {
        pushLog('已停止：用户取消后续节点运行');
        onNodeEnd?.(step.nodeId, step.label, 'skipped');
        return {
          ok: false,
          message: '已停止工作流运行。',
          logs,
          failedNodeIds,
        };
      }

      pushLog(waitResult === 'completed' ? `完成：${step.label}` : `已处理：${step.label}`);
      onNodeEnd?.(step.nodeId, step.label, 'completed');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failedNodeIds.push(step.nodeId);
      pushLog(`失败：${step.label} - ${message}`);
      onNodeEnd?.(step.nodeId, step.label, 'failed');
      return {
        ok: false,
        message: `工作流已停止：${step.label} 运行失败。`,
        logs,
        failedNodeIds,
      };
    }
  }

  return {
    ok: true,
    message: `已按连线顺序完成 ${plan.steps.length} 个短剧 AI 节点。`,
    logs,
    failedNodeIds,
  };
}

type WorkflowNodeWaitResult = 'completed' | 'no-async-job' | 'timeout' | 'aborted';

async function waitForWorkflowNode(
  nodeId: string,
  signal?: AbortSignal
): Promise<WorkflowNodeWaitResult> {
  const firstNode = useCanvasStore.getState().nodes.find((node) => node.id === nodeId);
  const firstData = firstNode?.data as Record<string, unknown> | undefined;
  if (!firstData?.isGenerating || typeof firstData.generationJobId !== 'string') {
    return 'no-async-job';
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < WORKFLOW_NODE_WAIT_TIMEOUT_MS) {
    if (signal?.aborted) {
      return 'aborted';
    }

    const currentNode = useCanvasStore.getState().nodes.find((node) => node.id === nodeId);
    const currentData = currentNode?.data as Record<string, unknown> | undefined;
    if (!currentNode || !currentData?.isGenerating) {
      return 'completed';
    }
    if (currentData.generationError) {
      return 'completed';
    }

    await delay(WORKFLOW_NODE_WAIT_INTERVAL_MS, signal);
  }

  return 'timeout';
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      window.clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}
