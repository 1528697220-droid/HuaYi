// Labels must follow the final upload arrays, including unnamed storyboard frames.
export function jikReferencePrompt(prompt: string, images: string[], videos: string[], audios: string[]) {
  const tokens = new Map<string, string>();
  for (const [kind, labels] of [['Image', images], ['Video', videos], ['Audio', audios]] as const) {
    labels.forEach((label, index) => {
      const name = label.trim();
      if (!name || /^(?:Image|Video|Audio)\d+$/.test(name)) return;
      const token = `@${kind}${index + 1}`;
      // Don't guess when two different references share a name.
      tokens.set(name, tokens.has(name) ? `@${name}` : token);
    });
  }
  if (!tokens.size) return prompt;
  const names = [...tokens.keys()].sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Match the voice before its role, and don't turn an unmatched voice into an image.
  const pattern = new RegExp(`@(${names.join('|')})(?!音色|[a-zA-Z0-9_])`, 'gu');
  return prompt.replace(pattern, (match, name) => tokens.get(name) ?? match);
}
