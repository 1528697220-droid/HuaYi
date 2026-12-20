import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Play, Square, Trash2 } from 'lucide-react';

import { type CanvasNodeType } from '@/features/canvas/domain/canvasNodes';
import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { buildWorkflowPlan, type WorkflowPlanStep } from './workflow/workflowGraph';
import { runWorkflowPreview } from './workflow/runWorkflowPreview';
import { validateWorkflowConfig } from './workflow/workflowValidation';

type PipelineStepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'timeout' | 'skipped';

interface PipelineStepState {
  nodeId: string;
  nodeType: CanvasNodeType;
  label: string;
  status: PipelineStepStatus;
  startedAt: number | null;
  endedAt: number | null;
}

export function WorkflowToolbar() {
  const [isRunning, setIsRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [, setLogs] = useState<string[]>([]);
  const [runningNodeLabel, setRunningNodeLabel] = useState<string | null>(null);
  const [, setPipelineSteps] = useState<PipelineStepState[]>([]);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const clearCanvas = useCanvasStore((state) => state.clearCanvas);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const getCurrentProject = useProjectStore((state) => state.getCurrentProject);
  const saveCurrentProject = useProjectStore((state) => state.saveCurrentProject);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const abortControllerRef = useRef<AbortController | null>(null);

  const plan = useMemo(() => buildWorkflowPlan(nodes, edges), [edges, nodes]);
  const configValidation = useMemo(() => validateWorkflowConfig({
    plan,
    nodes,
    edges,
    apiKeys,
    customApiProviders,
    providerEnabled,
  }), [apiKeys, customApiProviders, edges, nodes, plan, providerEnabled]);
  const hasCycle = plan.warnings.some((warning) => warning.includes('循环'));
  const canRun = plan.steps.length > 0 && !hasCycle && !isRunning && configValidation.issues.length === 0;

  useEffect(() => {
    const issueMap = new Map(configValidation.issues.map((issue) => [issue.nodeId, issue] as const));
    const runnableIds = new Set(plan.steps.map((step) => step.nodeId));
    for (const node of nodes) {
      if (!runnableIds.has(node.id)) {
        if (typeof (node.data as Record<string, unknown>).workflowValidationIssue === 'string') {
          updateNodeData(node.id, {
            workflowValidationIssue: null,
            workflowValidationMessage: null,
          });
        }
        continue;
      }
      const issue = issueMap.get(node.id);
      const nextIssue = issue ? `${issue.kind}:${issue.message}` : null;
      const currentIssue = typeof (node.data as Record<string, unknown>).workflowValidationIssue === 'string'
        ? (node.data as { workflowValidationIssue?: string }).workflowValidationIssue ?? null
        : null;
      if (currentIssue !== nextIssue) {
        updateNodeData(node.id, {
          workflowValidationIssue: nextIssue,
          workflowValidationMessage: issue?.message ?? null,
        });
      }
    }
  }, [configValidation.issues, nodes, plan.steps, updateNodeData]);

  const handleRun = async () => {
    if (configValidation.issues.length > 0) {
      const firstIssue = configValidation.issues[0];
      setSelectedNode(firstIssue.nodeId);
      setMessage(`无法运行：${firstIssue.nodeLabel} ${firstIssue.message}`);
      setLogs(configValidation.issues.map((issue) => `${issue.nodeLabel}：${issue.message}`));
      return;
    }
    const project = getCurrentProject();
    if (project) {
      saveCurrentProject(
        useCanvasStore.getState().nodes,
        useCanvasStore.getState().edges,
        useCanvasStore.getState().currentViewport,
        useCanvasStore.getState().history
      );
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsRunning(true);
    setMessage(null);
    setLogs([]);
    setRunningNodeLabel(null);
    setPipelineSteps(createPipelineStepStates(plan.steps));
    writeWorkflowPlanStatus(plan.steps, updateNodeData, 'pending', {
      message: '已加入本次工作流队列，等待前置节点完成。',
    });
    try {
      const result = await runWorkflowPreview({
        signal: controller.signal,
        onLog: (log) => setLogs((currentLogs) => [...currentLogs, log].slice(-80)),
        onNodeStart: (_nodeId, label) => {
          setRunningNodeLabel(label);
          setPipelineSteps((current) => markPipelineStep(current, _nodeId, 'running'));
          writeWorkflowNodeStatus(_nodeId, updateNodeData, 'running', {
            message: `正在运行：${label}`,
          });
        },
        onNodeEnd: (_nodeId, label, status) => {
          setRunningNodeLabel(status === 'completed' ? null : label);
          setPipelineSteps((current) => markPipelineStep(current, _nodeId, status));
          writeWorkflowNodeStatus(_nodeId, updateNodeData, status, {
            message: `${resolvePipelineStatusLabel(status)}：${label}`,
          });
        },
      });
      setMessage(result.message);
      setLogs(result.logs);
      if (result.failedNodeIds[0]) {
        setSelectedNode(result.failedNodeIds[0]);
      }
      const latestProject = getCurrentProject();
      if (latestProject) {
        saveCurrentProject(
          useCanvasStore.getState().nodes,
          useCanvasStore.getState().edges,
          useCanvasStore.getState().currentViewport,
          useCanvasStore.getState().history
        );
      }
    } finally {
      setIsRunning(false);
      setRunningNodeLabel(null);
      abortControllerRef.current = null;
    }
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
    setMessage('正在停止工作流...');
    writeWorkflowUnfinishedAsSkipped(plan.steps, updateNodeData);
    setPipelineSteps((current) =>
      current.map((step) =>
        step.status === 'pending'
          ? { ...step, status: 'skipped', endedAt: Date.now() }
          : step
      )
    );
  };

  const handleClearCanvas = () => {
    if (!window.confirm('确定清空当前画布吗？此操作可用 Ctrl+Z 撤销。')) {
      return;
    }
    clearCanvas();
    setMessage('已清空画布。');
  };

  const compactStatus = isRunning
    ? `正在运行：${runningNodeLabel ?? '准备运行'}`
    : configValidation.issues.length > 0
      ? `待配置 ${configValidation.issues.length} 项`
      : plan.steps.length > 0
        ? `可运行 ${plan.steps.length} 个节点`
        : '连接节点后运行';

  return (
    <div className="pointer-events-auto absolute left-1/2 top-2 z-30 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-white/10 bg-[#14151a]/82 px-1 py-0.5 shadow-[0_10px_28px_rgba(0,0,0,0.42)] backdrop-blur-xl">
      {isRunning ? (
        <button
          type="button"
          onClick={handleStop}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-red-500/15 px-1.5 text-[10px] font-medium text-red-200 transition-colors hover:bg-red-500/25"
        >
          <Square className="h-3 w-3" />
          停止
        </button>
      ) : (
        <button
          type="button"
          disabled={!canRun}
          onClick={() => void handleRun()}
          className="inline-flex h-6 items-center gap-1 rounded-md bg-white px-2 text-[10px] font-semibold text-black transition-colors hover:bg-white/90 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/35"
          title={configValidation.issues[0]?.message ?? '运行工作流'}
        >
          <Play className="h-3 w-3" />
          运行
        </button>
      )}
      <button
        type="button"
        onClick={handleClearCanvas}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-white/10 hover:text-white"
        title="清空画布"
      >
        <Trash2 className="h-3 w-3" />
      </button>
      <div className="h-3.5 w-px bg-white/10" />
      <div className="max-w-[136px] truncate px-1 text-[9px] text-white/48" title={message ?? compactStatus}>
        {message ?? compactStatus}
      </div>
      {isRunning ? <Loader2 className="h-3 w-3 animate-spin text-accent" /> : null}
    </div>
  );
}

function createPipelineStepStates(steps: WorkflowPlanStep[]): PipelineStepState[] {
  return steps.map((step) => ({
    ...step,
    status: 'pending',
    startedAt: null,
    endedAt: null,
  }));
}

function markPipelineStep(
  steps: PipelineStepState[],
  nodeId: string,
  status: Exclude<PipelineStepStatus, 'pending'>
): PipelineStepState[] {
  const now = Date.now();
  return steps.map((step) => step.nodeId === nodeId
    ? {
      ...step,
      status,
      startedAt: status === 'running' ? now : step.startedAt,
      endedAt: status === 'running' ? null : now,
    }
    : step);
}

function writeWorkflowPlanStatus(
  steps: WorkflowPlanStep[],
  updateNodeData: ReturnType<typeof useCanvasStore.getState>['updateNodeData'],
  status: PipelineStepStatus,
  options?: { message?: string }
): void {
  const now = Date.now();
  steps.forEach((step, index) => {
    updateNodeData(step.nodeId, {
      workflowRunStatus: status,
      workflowRunLabel: step.label,
      workflowRunOrder: index + 1,
      workflowRunTotal: steps.length,
      workflowRunStartedAt: status === 'running' ? now : null,
      workflowRunEndedAt: ['completed', 'failed', 'timeout', 'skipped'].includes(status) ? now : null,
      workflowRunUpdatedAt: now,
      workflowRunMessage: options?.message ?? resolvePipelineStatusLabel(status),
    });
  });
}

function writeWorkflowNodeStatus(
  nodeId: string,
  updateNodeData: ReturnType<typeof useCanvasStore.getState>['updateNodeData'],
  status: PipelineStepStatus,
  options?: { message?: string }
): void {
  const now = Date.now();
  const currentNode = useCanvasStore.getState().nodes.find((node) => node.id === nodeId);
  const currentData = currentNode?.data as Record<string, unknown> | undefined;
  const previousStartedAt = typeof currentData?.workflowRunStartedAt === 'number'
    ? currentData.workflowRunStartedAt
    : null;
  updateNodeData(nodeId, {
    workflowRunStatus: status,
    workflowRunStartedAt: status === 'running' ? now : previousStartedAt,
    workflowRunEndedAt: status === 'running' || status === 'pending' ? null : now,
    workflowRunUpdatedAt: now,
    workflowRunMessage: options?.message ?? resolvePipelineStatusLabel(status),
  });
}

function writeWorkflowUnfinishedAsSkipped(
  steps: WorkflowPlanStep[],
  updateNodeData: ReturnType<typeof useCanvasStore.getState>['updateNodeData']
): void {
  const stepIds = new Set(steps.map((step) => step.nodeId));
  const unfinishedStatuses = new Set(['pending', 'running']);
  useCanvasStore.getState().nodes.forEach((node) => {
    if (!stepIds.has(node.id)) return;
    const data = node.data as Record<string, unknown>;
    const status = typeof data.workflowRunStatus === 'string' ? data.workflowRunStatus : '';
    if (!unfinishedStatuses.has(status)) return;
    writeWorkflowNodeStatus(node.id, updateNodeData, 'skipped', {
      message: '用户停止工作流，节点已跳过。',
    });
  });
}

function resolvePipelineStatusLabel(status: PipelineStepStatus): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'completed':
      return '完成';
    case 'failed':
      return '失败';
    case 'timeout':
      return '超时';
    case 'skipped':
      return '跳过';
    default:
      return '等待';
  }
}
