import i18n from '@/i18n';
import { isRetryProhibited } from '@/features/canvas/application/generationOutcome';

const STATUS_HINTS: Record<string, string> = {
  '400': '请求参数有误',
  '401': '密钥无效或未授权',
  '403': '密钥没有该接口的调用权限',
  '404': '接口地址不存在',
  '408': '请求超时',
  '413': '提交内容过大',
  '429': '请求过于频繁，已触发限流',
  '500': '供应商内部错误',
  '502': '网关错误',
  '503': '服务暂不可用',
  '504': '网关超时',
};

const MAX_PLAIN_LENGTH = 600;

/** 后端已把重试结果和可执行建议写进错误里时，不要再压成模板句，原样显示更有用。 */
const ACTIONABLE_HINT = /已自动重试|请稍后重试|请检查密钥|缩短单次|减少同时|更换文本模型|更换供应商/;

/**
 * 供应商报错经常直接回一整页 HTML（502/504 网关页），原样丢到状态栏既看不懂又撑爆布局。
 * 这里把它压成一句能看懂的话：状态码 + 人话原因 + 建议，其余情况只做长度截断。
 */
export function humanizeDramaError(message: string): string {
  const text = message.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (/^JIK\b/i.test(text) && isRetryProhibited(text)) return i18n.t('dramaStudio.jikNoRetry');
  if (/^Grsai HTTP 400\b/i.test(text)) {
    return i18n.t(/Parameter data type error/i.test(text)
      ? 'dramaStudio.grsaiTypeError' : 'dramaStudio.grsaiBadRequest');
  }
  const htmlAt = text.search(/<(!doctype|html|head|body|title)/i);
  const head = (htmlAt >= 0 ? text.slice(0, htmlAt) : text).replace(/[:：]\s*$/, '').trim();
  if (ACTIONABLE_HINT.test(head)) {
    return head.length > MAX_PLAIN_LENGTH ? `${head.slice(0, MAX_PLAIN_LENGTH)}…` : head;
  }
  const code = /(?:API error|接口错误|error)\D{0,6}(\d{3})/i.exec(head)?.[1]
    || /\b(4\d{2}|5\d{2})\b/.exec(head)?.[1]
    || '';
  if (htmlAt < 0 && !code) {
    return text.length > MAX_PLAIN_LENGTH ? `${text.slice(0, MAX_PLAIN_LENGTH)}…` : text;
  }
  const title = /<title>([^<]{1,80})<\/title>/i.exec(text)?.[1]?.trim() || '';
  const effectiveCode = code || /^(\d{3})\b/.exec(title)?.[1] || '';
  const reason = STATUS_HINTS[effectiveCode] || title || (htmlAt >= 0 ? '网关返回了网页错误' : '请求失败');
  const transient = effectiveCode.startsWith('5') || effectiveCode === '429';
  const advice = transient
    ? effectiveCode === '504'
      ? '通常是上游临时抖动或长请求超过网关时限；请稍后再试、缩短单次分析内容（如分镜分析），或更换供应商 / 模型。'
      : '通常是上游临时问题，请稍后重试，或更换供应商 / 模型。'
    : '请检查密钥与模型配置，或更换供应商 / 模型。';
  return `供应商接口 ${effectiveCode ? `${effectiveCode} ` : ''}${reason}。${advice}`;
}
