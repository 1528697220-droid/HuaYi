export interface DramaTemplate {
  id: string;
  name: string;
  instructions: string;
}

const KEY = 'huayi:drama-asset-templates';

function hasContent(value: unknown): value is Pick<DramaTemplate, 'name' | 'instructions'> {
  if (!value || typeof value !== 'object') return false;
  return 'name' in value && typeof value.name === 'string' && Boolean(value.name.trim())
    && 'instructions' in value && typeof value.instructions === 'string' && Boolean(value.instructions.trim());
}

export function readDramaTemplates(): DramaTemplate[] {
  const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown;
  return Array.isArray(raw) ? raw.filter((item) => hasContent(item) && 'id' in item && typeof item.id === 'string') : [];
}

export function addDramaTemplate(name: string, instructions: string): DramaTemplate[] {
  const items = readDramaTemplates();
  const template = { id: crypto.randomUUID(), name: name.trim(), instructions };
  localStorage.setItem(KEY, JSON.stringify([...items, template]));
  return [...items, template];
}

export async function importDramaTemplate(file: File): Promise<DramaTemplate[]> {
  const template: unknown = JSON.parse(await file.text());
  if (!hasContent(template)) throw new Error('Invalid template');
  return addDramaTemplate(template.name, template.instructions);
}

export function exportDramaTemplate(name: string, instructions: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ name, instructions }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*]/g, '_') + '.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
