// Match actual speech, not sound effects or a substring elsewhere in the scene.
function speech(text: string) {
  const entries: { key: string; text: string; body: string }[] = [];
  const pattern = /(?:@([^\s@，。；：:{}（）“”「」]+?)(?:\s*使用\s*@[^\s@，。；：:{}（）“”「」]+?音色)?\s*(说|旁白|内心独白|画外音)|(?:旁白|画外音))\s*[:：]\s*(?:[{｛]([^}｝]+)[}｝]|「([^」]+)」|“([^”]+)”)/gu;
  for (const match of text.matchAll(pattern)) {
    const body = (match[3] || match[4] || match[5]).replace(/\s+/g, '');
    const key = JSON.stringify([match[1] || '', match[2] === '说' ? 'speech' : 'voiceover', body]);
    entries.push({ key, text: match[0], body });
  }
  return entries;
}

export function editVideoText(text: string) {
  return { shots: text.split('\n'), videoPrompt: '', dialogue: speech(text).map(entry => entry.text).join('\n') || undefined };
}

export function missingDialogueLines(dialogue: string, shots: string): string {
  const available = speech(shots);
  const remaining: string[] = [];
  let plain = shots.replace(/\s+/g, '');
  for (const line of dialogue.split('\n').map(s => s.trim()).filter(Boolean)) {
    const parts = speech(line);
    if (!parts.length) {
      const content = line.replace(/\s+/g, '');
      if (plain.includes(content)) plain = plain.replace(content, '');
      else remaining.push(line);
      continue;
    }
    for (const part of parts) {
      const index = available.findIndex(item => item.key === part.key);
      if (index >= 0) available.splice(index, 1);
      else remaining.push(parts.length === 1 ? line : part.text);
    }
  }
  return remaining.length ? `台词：${remaining.join('\n')}` : '';
}
