import type { LlmTokenUsage } from './llm-usage'

/** Preserve unknowns. An absent usage block is different from a cache hit. */
export function providerTokens(usage?: {
  prompt_tokens?: number
  completion_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
} | null): LlmTokenUsage | undefined {
  if (usage?.prompt_tokens == null || usage.completion_tokens == null) return undefined
  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    cacheReadTokens: usage.prompt_tokens_details?.cached_tokens ?? null,
  }
}

export function measured(usage?: LlmTokenUsage | null, cacheHit?: boolean) {
  return {
    tokensUsed: (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0),
    ...(usage ? { usage } : {}),
    ...(cacheHit ? { cacheHit: true } : {}),
  }
}
