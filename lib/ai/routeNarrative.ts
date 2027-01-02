import 'server-only'
import { routeTextCall } from './providerRouter'

/** Called inside existing per-feature gates, before each feature's validation or posting rules. */
export async function routeNarrative(input: Parameters<typeof routeTextCall>[0]) {
  const { userId, leagueId, feature, messages } = input
  if (process.env.HF_TOKEN?.trim() && userId && feature && !input.image) {
    const { economyWrite } = await import('./economyWriter')
    const result = await economyWrite({
      feature, messages, userId, leagueId,
      json: feature === 'storyline_rewrite',
      maxTokens: Math.min(input.maxTokens ?? 320, 600),
    }, !input.skipCache).catch(() => null)
    if (result) return { ...result, ok: true as const, truncated: false }
  }
  return routeTextCall({ ...input, profile: 'cheap' })
}
