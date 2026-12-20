import { apiRequest, jsonBody } from './http';

export interface ScriptAnalysisScene {
  sceneId: string;
  duration: string;
  sceneCoreFunction: string;
  sceneSetting: string;
  characterInScene: string;
  shotInherit: string;
  visualContentAnalysis: string;
  dialogueAnalysis: string;
  endingBeatAnalysis: string;
}

export interface ScriptAnalysisResult {
  scriptTitle: string;
  overallNarrativeAnalysis: string;
  sceneListAnalysis: ScriptAnalysisScene[];
  characterImageAnalysis: string;
  rhythmDesignAnalysis: string;
  foreshadowLayout: string;
  audioDesign: string;
  visualSymbol: string;
  extensibilitySuggestion: string;
}

export interface ScriptAnalysisRequest {
  scriptText: string;
}

export function analyzeScriptApi(scriptText: string): Promise<ScriptAnalysisResult> {
  return apiRequest('/api/script-analysis/analyze', {
    method: 'POST',
    body: jsonBody({ scriptText } satisfies ScriptAnalysisRequest),
  });
}
