import { getAgentNodeCatalog, type AgentNodeCatalogEntry } from './agentNodeCatalog';
import type { AgentCanvasContext, AgentConversationContext } from './types';

const TOOL_ARG_HINTS: Partial<Record<AgentNodeCatalogEntry['tool'], string>> = {
  create_upload_node: '把附件或本机素材放入画布（args.displayName、args.fileName 可选；附件用 args.attachmentIds 引入）。',
  create_text_node: '文本生成节点。args.prompt（必填，完整提示词/任务）、args.displayName、args.model 可选。',
  create_image_node: '图片生成节点。args.prompt（必填，完整画面提示词）、args.displayName、args.aspectRatio（如 16:9/9:16/1:1）、args.size（0.5K/1K/2K/4K）、args.model 可选。',
  create_video_node: '视频生成节点。args.prompt（必填，画面与动作/运镜的视频提示词）、args.displayName、args.aspectRatio、args.size、args.durationSeconds（秒）、args.model 可选。',
  create_audio_node: '音频/配音/音乐生成节点。args.prompt（必填，台词、旁白或音乐描述）、args.displayName、args.model 可选。',
  create_script_input_node: '剧本输入节点。args.scriptTitle、args.scriptText（完整剧本文本）、args.displayName、args.model 可选。',
  create_script_segment_node: '剧本分段（同时完成剧本分析）节点。args.scriptText（剧本原文，可留空沿用上游）、args.displayName、args.segmentMode（smart/fixed）、args.durationMode（smart/target）、args.targetDuration（如「2 分钟」）、args.fixedSegmentCount、args.model 可选。',
  create_subject_extract_node: '主体提取节点（角色/场景/道具）。args.scriptText（可留空沿用上游）、args.displayName、args.model 可选。',
  create_script_analysis_node: '独立剧本分析节点（仅通用任务可用，漫剧工作流不单独创建）。args.scriptText、args.displayName、args.model 可选。',
  create_director_desk_node: '3D 导演台节点。args.description（摆放或拍摄说明）、args.displayName 可选。',
  create_text_annotation_node: '文本标注节点（纯备注，不执行生成）。args.content（标注文本）、args.displayName 可选。',
  create_storyboard_gen_node: '故事板/分镜图批量生成节点。args.prompt（画面描述）、args.displayName、args.gridRows、args.gridCols、args.aspectRatio、args.size、args.model 可选。',
};

export const AGENT_WORKFLOW_GUIDE = [
  '【华艺画布的工作流逻辑】',
  '1. 画布由节点和有向连线组成，数据沿连线从上游流向下游。节点有唯一的 id、类型、显示名、参数（上下文里的 summary）和生成结果（hasImage/hasVideo/hasAudio）。上下文里的 upstream/downstream 是每个节点的上游/下游节点 id。',
  '2. 常见节点：uploadNode（上传/引入本机图片、视频、音频，作为下游参考素材或首帧）；textGenNode（文本生成）；imageNode（图片生成）；videoGenNode（视频生成，可把上游图片作为首帧/参考图）；audioGenNode（音频生成）；directorDeskNode（3D 导演台）；storyboardGenNode（批量故事板/分镜图生成）。storyboardNode 是内部的分镜拆分/导出节点，Agent 不能直接创建。',
  '3. 漫剧工作流（匹配 manju-workflow Skill 时优先按此）：scriptInputNode（剧本）→ scriptSegmentNode（分段+分析）→ subjectExtractNode（主体提取）→ imageNode（角色/场景设定图）→ storyboardPromptNode（分镜提示词，内部节点，Agent 不可直接创建）→ storyboardGenNode / videoGenNode → audioGenNode → exportImageNode。',
  '4. 能力与安全边界：Agent 只能新增节点；不能修改、删除、覆盖已有节点，不能清空画布、执行代码、访问文件系统、发送到 Photoshop 或输出 API Key。',
  '5. 连接规则：创建步骤只引用画布上下文里真实存在的节点 id；需要连接已有节点时，在对应创建步骤的 args.sourceNodeIds 里填写这些 id，系统会自动连边；不得单独规划 connect_nodes；不得引用本次计划尚未创建的节点 id。附件作为参考素材时，用 args.attachmentIds 引附件 ID（普通文件不能作媒体参考）。',
  '6. 执行逻辑：计划按步骤顺序执行；“run_workflow” 只运行本次计划新增的节点；大量图片、视频或音频要拆成独立步骤；先生成节点再运行工作流，不要创建后不执行。',
  '7. 对话连续性：用户后一句常是在补充、修改上一轮方案或追问，请结合【对话记忆】【上一轮计划】与当前画布状态理解“刚才/前面/它/这个”；已经创建且可复用的节点应直接作为上游节点引用，不要重复创建同样的节点；对已创建节点不能原地修改，需要调整时请新建上游基于它或引用它的节点。',
].join('\n');

/** 根据实际注册的节点目录生成工具清单，避免提示词和实现漂移。 */
export function buildAgentToolGuide() {
  const lines = getAgentNodeCatalog().map(entry => {
    const hint = TOOL_ARG_HINTS[entry.tool] ?? 'args.displayName、args.prompt/content 等字段按需填写。';
    return `- ${entry.tool}（${entry.label}）：${hint}`;
  });
  lines.push('- inspect_canvas：查看当前画布信息，通常不需要单独规划，因为上下文已经提供画布内容。');
  lines.push('- run_workflow：运行本次计划新增的工作流节点。args.nodeIds 可省略（默认执行本次新增节点）。');
  lines.push('- arrange_nodes：自动整理本次新增节点位置。args.nodeIds 可省略。');
  return lines.join('\n');
}

function clip(text: string, max: number) {
  const value = text.trim().replace(/\s+/g, ' ');
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function roleLabel(role: string) {
  return role === 'user' ? '用户' : role === 'assistant' ? '助手' : '系统';
}

/** 生成规划器的对话记忆块：最近消息、上一轮计划和更早会话摘要。 */
export function buildConversationPrompt(conversation?: AgentConversationContext) {
  if (!conversation) return '';
  const sections: string[] = [];
  const recent = (conversation.messages ?? [])
    .filter(message => message.content.trim())
    .slice(-12);
  if (recent.length) {
    sections.push('【对话记忆（本轮会话，按时间顺序）】\n' + recent
      .map(message => `${roleLabel(message.role)}：${clip(message.content, message.role === 'system' ? 300 : 500)}`)
      .join('\n'));
  }
  if (conversation.plan?.steps?.length) {
    const plan = conversation.plan;
    const lines = plan.steps.map((step, index) => {
      const error = step.error ? ` · 错误:${clip(step.error, 100)}` : '';
      return `${index + 1}. [${step.status}] ${step.title}（${step.tool}）${error}`;
    });
    const created = (plan.createdNodeIds ?? []).join('、') || '无';
    sections.push(`【上一轮计划：${clip(plan.task, 200)}】\n${lines.join('\n')}\n已创建节点 ID：${created}`);
  }
  const previous = (conversation.previousConversations ?? []).slice(0, 3);
  if (previous.length) {
    const lines = previous.map(item => {
      const picked = item.messages.filter(message => message.role !== 'system').slice(-4);
      return `- 《${item.title}》：` + picked
        .map(message => `${roleLabel(message.role)}：${clip(message.content, 160)}`)
        .join(' / ');
    });
    sections.push('【更早的历史会话摘要（可能相关，仅供参考）】\n' + lines.join('\n'));
  }
  return sections.join('\n\n');
}

/** 给提示词用的画布上下文说明，强调每个字段的含义与引用规则。 */
export function buildCanvasContextPrompt(context: AgentCanvasContext) {
  const project = context.projectName ? `项目「${context.projectName}」` : '当前项目';
  const canvas = context.canvasName ? `画布「${context.canvasName}」` : '当前画布';
  const count = context.canvasCount ? `（共 ${context.canvasCount} 个画布）` : '';
  return [
    `【当前${project}的${canvas}${count}】`,
    '字段说明：selectedNodeIds 是当前选中的节点；nodes[].summary 是节点参数与状态摘要；upstream/downstream 是上下游节点 id；edges 是连线；attachments 是本次对话附件。只可引用 JSON 中真实存在的节点 id。',
    JSON.stringify(context),
  ].join('\n');
}
