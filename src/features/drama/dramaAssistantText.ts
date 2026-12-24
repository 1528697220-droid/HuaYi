import i18n from '@/i18n';
import { validDramaTimeline } from './dramaTimeline';

const timing = /^(?:镜头\s*\d+\s*[:：]?\s*)?[(（【\[]?\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*(?:->|[-~～—–至到])\s*(\d+(?:\.\d+)?)\s*(?:s|秒)\s*[】）\])：:]?\s*(.+)$/iu;
const planning = /^(?:the user\b|user (?:asks|says|wants|just)\b|i (?:need to|should|must|will now)\b|we need to\b|(?:用户|使用者)(?:刚刚?|只)?(?:说|输入|提到|发来|想要|要求我|希望我|问)|我(?:首先)?需要(?:先|根据|分析|理解|给出|回答))/iu;

export function cleanAssistantReply(raw: string) {
  let text = raw.replace(/<(think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '')
    .replace(/<(think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*$/iu, '')
    .replace(/^[\s\S]*?<\/(?:think|thinking|analysis|reasoning)\s*>/iu, '').trim();
  if (planning.test(text)) {
    const start = text.search(/^(?:#{1,4}\s+|(?:最终答复|最终回答|Final answer)\s*[:：]|[{\s]*"reply"\s*:)/imu);
    text = start < 0 ? '' : text.slice(start).replace(/^(?:最终答复|最终回答|Final answer)\s*[:：]/iu, '').trim();
  }
  const unique = new Set<string>();
  return text.split(/\n\s*\n/u).filter(block => {
    const key = block.trim();
    if (!key || unique.has(key)) return false;
    unique.add(key);
    return true;
  }).join('\n\n');
}

export function assistantAnswer(raw: string) {
  const text = cleanAssistantReply(raw).replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu, '').trim();
  if (!text.startsWith('{')) return { reply: text, draft: '', memory: '' };
  try {
    const result = JSON.parse(text);
    const reply = typeof result.reply === 'string' ? cleanAssistantReply(result.reply) : '';
    const memory = typeof result.memory === 'string' ? cleanAssistantReply(result.memory).slice(0, 800) : '';
    const rows = result.shots ?? (result.scenes?.length === 1 ? result.scenes[0]?.shots : undefined);
    if (!Array.isArray(rows) || !rows.length) return { reply, draft: '', memory };
    if (!rows.every(row => typeof row === 'string' && !row.trim().includes('\n') && timing.test(row.trim()))) {
      throw new Error(i18n.t('dramaStudio.assistantNoPrompt'));
    }
    return { reply, draft: rows.join('\n') as string, memory };
  } catch {
    throw new Error(i18n.t('dramaStudio.assistantNoPrompt'));
  }
}

function readRow(line: string) {
  const match = timing.exec(line.trim());
  if (!match) return null;
  return { start: Number(match[1]), end: Number(match[2]), body: match[3].trim() };
}

export function cleanExtractedShotText(raw: string) {
  const { draft, reply } = assistantAnswer(raw);
  if (draft) return draft;
  const lines = reply.split('\n').map(line => line.replace(/^\s*(?:[-*•]\s+|#+\s*)/u, '')
    .replace(/\*\*|__|\x60/gu, '').trim()).filter(Boolean);
  if (!lines.length || !lines.every(line => readRow(line))) return '';
  return lines.join('\n');
}

function invalid(): never {
  throw new Error(i18n.t('dramaStudio.assistantInvalidTiming'));
}

function rowsOf(text: string) {
  return text.trim().split(/\n+/u).map(line => readRow(line) ?? invalid());
}

function render(rows: ReturnType<typeof rowsOf>, total: number) {
  const ticks = Math.round(total * 10);
  if (!Number.isSafeInteger(ticks) || ticks < rows.length || ticks / 10 !== total) invalid();
  const weight = rows.reduce((sum, row) => sum + row.end - row.start, 0);
  let elapsed = 0;
  let cursor = 0;
  const result = rows.map(row => {
    elapsed += row.end - row.start;
    const end = Math.round(elapsed * ticks / weight);
    if (end <= cursor || end > ticks) invalid();
    const line = (cursor / 10) + '-' + (end / 10) + 's ' + row.body;
    cursor = end;
    return line;
  });
  if (!validDramaTimeline(result, total, true)) invalid();
  return result.join('\n');
}

function continuous(text: string) {
  const rows = rowsOf(text);
  let cursor = 0;
  for (const row of rows) {
    if (Math.abs(row.start - cursor) > 0.00001 || row.end <= row.start || !row.body
      || !Number.isFinite(row.end) || timing.test(row.body)) invalid();
    cursor = row.end;
  }
  return rows;
}

export function fitShotTimeline(text: string, total: number) {
  return render(continuous(text), total);
}

const signature = (line: string) => line.replace(/[\s\p{P}]/gu, '');

export function appendShots(original: string, extra: string, total: number) {
  const rows = continuous(original);
  const existing = new Set(rows.map(row => signature(row.body)));
  const more = continuous(extra).filter(row => !existing.has(signature(row.body)));
  if (!more.length) return original;
  const spoken = Array.from(original.matchAll(/[{｛]([^}｝]+)[}｝]/gu), match => match[1]);
  if (more.some(row => spoken.some(line => row.body.includes('{' + line + '}')))) invalid();
  return render([...rows, ...more], total);
}

export function recoverDuplicateTail(lines: string[], total: number) {
  if (!lines.length || validDramaTimeline(lines, total)) return '';
  const rows = lines.map(readRow);
  const split = rows.findIndex(row => row?.end === total) + 1;
  const tail = rows.slice(split);
  const prefix = lines.slice(0, split);
  if (!split || tail.length < 2 || tail.length > split || !validDramaTimeline(prefix, total, true)) return '';
  const previous = rows.slice(split - tail.length, split);
  if (!tail.every((row, index) => {
    const prior = previous[index];
    if (!row || !prior || row.start < total) return false;
    const left = signature(row.body);
    const right = signature(prior.body);
    if (left === right) return true;
    if (left.length < 25 || JSON.stringify(row.body.match(/\{[^}]+\}/gu)) !== JSON.stringify(prior.body.match(/\{[^}]+\}/gu))) return false;
    const pairs = new Set(Array.from(left, (_, i) => left.slice(i, i + 2)));
    const shared = Array.from(right, (_, i) => pairs.has(right.slice(i, i + 2))).filter(Boolean).length;
    return shared >= Math.max(left.length, right.length) * 0.9;
  })) return '';
  return prefix.join('\n');
}
