// Fingerprints of the shipped 2.0.1 defaults only. Never migrate user edits by keyword.
const previous: Record<string, string> = {
  default: '2528:3809129414',
  scriptSegment: '969:1858085022', storyboardPrompt: '738:3238690418', storyboardImagePrompt: '786:740943827',
  videoPrompt: '949:1403554908', roleExtract: '486:304641534', sceneExtract: '330:1950089420',
  propExtract: '587:1942429840', assets: '1407:293897418',
  'role-three-view-face': '165:1183046323', 'role-analysis': '72:247046582', 'scene-four-view': '74:4124359125',
  'scene-layout': '70:3468289851', 'scene-atmosphere': '63:1584468340', 'asset-grid': '115:3063230645',
  'expression-grid': '60:3141024094', 'storyboard-grid': '786:740943827', 'smart-storyboard-grid': '468:2714602007',
  'grid-storyboard-4': '414:131652707', 'grid-storyboard-6': '414:1323300040', 'grid-storyboard-9': '414:312153116',
  'grid-storyboard-12': '423:877221233', 'grid-9-angle': '115:1046117118', 'grid-25-angle': '118:287059279',
};

const previousAssetRules: Record<string, string> = {
  roleExtract: '127:1569273417', sceneExtract: '95:2820774119',
  propExtract: '115:2026522827', assets: '341:1148302669',
};

export function isPreviousPrompt(key: string, value?: string | null) {
  if (!value || !previous[key]) return false;
  const text = value.trim().replace(/\r\n/g, '\n');
  const length = `${text.length}:`;
  if (!previous[key].startsWith(length) && !previousAssetRules[key]?.startsWith(length)) return false;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  const fingerprint = length + (hash >>> 0);
  return previous[key] === fingerprint || previousAssetRules[key] === fingerprint;
}
