import type { GenerationJobStatus } from '@/commands/ai';

export function isRetryProhibited(message: unknown) {
  return /"do_not_retry"\s*:\s*true\b/.test(String(message));
}

// A transport failure or a local restart doesn't establish whether the provider accepted a job.
export function isUncertainError(message: unknown) {
  if (isRetryProhibited(message)) return false;
  const text = String(message);
  if (/视频(?:提交结果|查询)待核实|error sending request for url/i.test(text)) return true;
  if (/未收到 Grsai 的(?:完整)?提交确认|无法读取 Grsai 的提交确认|Grsai 任务 .+ 已提交|Grsai: missing task ID or result URL|JIK returned no task ID|JIK .+ completed without result URL|JIK .+ query unconfirmed|JIK submission unconfirmed/i.test(text)) return true;
  // 「断开」曾被用来覆盖「请在画布中断开参考图后使用文字生成」这类请求体校验错误：
  // 这类错误是供应商明确拒绝（4xx），不是提交结果未知，套上「提交结果待核实」
  // 会把真实原因藏起来，用户只看到“点了没反应”。这里先排除明确的参数/模型类错误。
  if (/不支持参考图|断开参考图|移除参考图|模型未授权|型号与接口类型不符|画幅或尺寸与该型号不匹配|额度不足|Model name not specified|invalid_request_error|Bad Request|Unprocessable|参数|提示词|令牌/i.test(text)
    && /^\s*(?:Custom provider|供应商)|\b(?:4\d{2})\b|不支持|未授权|不匹配|不足|无效|暂不支持/.test(text)) return false;
  return /timeout|timed out|network|connection|fetch failed|failed to fetch|interrupted by app restart|missing external task id|超时|网络|连接中断|已断开连接|连接被断开/i
    .test(text);
}

export function isUncertainJob(status: GenerationJobStatus | null) {
  if (status?.uncertain !== undefined) return status.uncertain;
  return status?.status === 'not_found'
    || (status?.status === 'failed' && isUncertainError(status.error))
    || (status?.status === 'succeeded' && !status.result?.trim());
}
