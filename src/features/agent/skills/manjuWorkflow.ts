export interface AgentSkillDefinition {
  id: string;
  title: string;
  name: string;
  description: string;
  triggers: string[];
  instructions: string;
}

function parseFrontmatter(source: string): {
  metadata: Record<string, string>;
  body: string;
} {
  const normalized = source.replace(/^\uFEFF/, '');
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    return { metadata: {}, body: normalized.trim() };
  }

  const metadata: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separatorIndex = line.indexOf(':');
    if (separatorIndex <= 0) continue;
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (key) metadata[key] = value;
  }

  return {
    metadata,
    body: normalized.slice(match[0].length).trim(),
  };
}

function parseTriggerList(value?: string): string[] {
  return (value ?? '')
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function createSkillDefinition(id: string, source: string): AgentSkillDefinition {
  const { metadata, body } = parseFrontmatter(source);
  return {
    id,
    title: metadata.title || metadata.name || id,
    name: metadata.name || id,
    description: metadata.description || '',
    triggers: parseTriggerList(metadata.triggers),
    instructions: body,
  };
}

const skillSources = import.meta.glob<string>('./*/SKILL.md', {
  eager: true,
  import: 'default',
  query: '?raw',
});

function resolveSkillDirectoryId(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 2] || path;
}

const AGENT_SKILLS: AgentSkillDefinition[] = Object.entries(skillSources)
  .map(([path, source]) => createSkillDefinition(resolveSkillDirectoryId(path), source))
  .sort((left, right) => left.name.localeCompare(right.name));

export function getAgentSkills(): AgentSkillDefinition[] {
  return AGENT_SKILLS;
}

export function getAgentSkill(skillId: string): AgentSkillDefinition | null {
  const normalizedSkillId = skillId.trim();
  if (!normalizedSkillId) return null;
  return AGENT_SKILLS.find((skill) => skill.id === normalizedSkillId) ?? null;
}

export function resolveAgentSkill(task: string): AgentSkillDefinition | null {
  const normalizedTask = task.trim().toLowerCase();
  if (!normalizedTask) return null;

  return (
    AGENT_SKILLS.find((skill) =>
      skill.triggers.some((trigger) => normalizedTask.includes(trigger.toLowerCase()))
    ) ?? null
  );
}
