export function isNovelScriptNodeName(displayName: unknown): boolean {
  return typeof displayName === 'string' && displayName.includes('小说剧本');
}

export function buildNovelScriptStructuredPrompt(input: string): string {
  return [
    '你是专业短剧编剧和分镜导演。请把用户提供的小说/剧情内容改写成短剧分镜脚本。',
    '',
    '必须输出 JSON，不能输出 Markdown，不能用代码块包裹。',
    'JSON 结构必须为：',
    '{',
    '  "title": "短剧标题",',
    '  "summary": "剧情摘要",',
    '  "characters": [',
    '    { "name": "角色名", "description": "外貌和性格", "voice": "声音建议" }',
    '  ],',
    '  "scenes": [',
    '    { "name": "场景名", "description": "场景描述" }',
    '  ],',
    '  "shots": [',
    '    {',
    '      "index": 1,',
    '      "scene": "场景名",',
    '      "characters": ["角色名"],',
    '      "visual_prompt": "用于 AI 绘图的画面提示词",',
    '      "action": "人物动作和镜头运动",',
    '      "dialogue": "角色台词",',
    '      "narration": "旁白",',
    '      "emotion": "情绪",',
    '      "duration_seconds": 4',
    '    }',
    '  ]',
    '}',
    '',
    '要求：',
    '1. shots 至少 6 个，适合短视频短剧节奏。',
    '2. visual_prompt 要适合后续文生分镜节点直接生成画面。',
    '3. dialogue 和 narration 适合后续 AI 配音。',
    '4. 角色外貌描述要稳定，便于后续角色一致性生成。',
    '',
    '用户内容：',
    input,
  ].join('\n');
}
