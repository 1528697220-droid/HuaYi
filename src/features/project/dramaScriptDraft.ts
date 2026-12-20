export interface DramaScriptDraft {
  title: string;
  text: string;
  model?: string;
  template?: string;
  instructions?: string;
  /** 正片之前的设定段落（角色/场景/道具特征提示词）；拆集时不会算进任何一集的剧情 */
  setup?: string;
}

const DRAFT_KEY = 'huayi:drama-script';

export function readDramaScriptDraft(): DramaScriptDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
    if (!value || typeof value.title !== 'string' || typeof value.text !== 'string') return null;
    return {
      title: value.title,
      text: value.text,
      model: typeof value.model === 'string' ? value.model : undefined,
      template: typeof value.template === 'string' ? value.template : undefined,
      instructions: typeof value.instructions === 'string' ? value.instructions : undefined,
    };
  } catch {
    return null;
  }
}

export function saveDramaScriptDraft(draft: DramaScriptDraft): void {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}
