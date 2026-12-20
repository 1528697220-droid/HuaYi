// Generation progress is transient. Keep the last successful media until replacement succeeds.
export function startImageGeneration(generationStartedAt: number, generationDurationMs: number) {
  return {
    isGenerating: true,
    generationStartedAt,
    generationDurationMs,
    generationError: null,
    generationErrorDetails: null,
  };
}

export function finishImageGeneration() {
  return {
    isGenerating: false,
    generationStartedAt: null,
    generationJobId: null,
    generationJobIds: [],
    generationExpectedResultCount: undefined,
    generationRetryPayload: undefined,
    generationRetryCount: undefined,
    generationProviderId: null,
    generationClientSessionId: null,
    generationStoryboardMetadata: undefined,
    generationError: null,
    generationErrorDetails: null,
    generationDebugContext: undefined,
  };
}
