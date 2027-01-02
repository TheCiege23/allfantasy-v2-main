import { describe, expect, it, vi } from 'vitest'
import { rewriteHookInTone } from '@/lib/league-story-creator/OneBrainNarrativeComposer'

const route = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai/providerRouter', () => ({ routeTextCall: route }))
vi.mock('@/lib/openai-client', () => ({}))
vi.mock('@/lib/deepseek-client', () => ({}))
vi.mock('@/lib/ai-external/grok', () => ({}))

const input = {
  text: 'Falcons vs Owls', facts: [{ key: 'teamA', value: 'Falcons' }, { key: 'teamB', value: 'Owls' }],
  tone: 'announcer' as const, language: 'en' as const, leagueId: 'league_123', userId: 'user_456',
}

describe('Chimmy storyline writer', () => {
  it('meters the routed call without putting internal identifiers in the prompt', async () => {
    route.mockResolvedValueOnce({ ok: true, provider: 'anthropic', text: '```json\n{"text":"Falcons or Owls?"}\n```' })
    expect(await rewriteHookInTone(input)).toBe('Falcons or Owls?')
    const request = route.mock.calls.at(-1)?.[0]
    expect(request).toMatchObject({ feature: 'storyline_rewrite', leagueId: input.leagueId, userId: input.userId, skipCache: true })
    expect(JSON.stringify(request.messages)).not.toMatch(/league_123|user_456/)
  })

  it.each([
    { ok: false }, { ok: true, text: 'not JSON' }, { ok: true, text: '{"text":"@everyone"}' },
    { ok: true, text: '{"text":"Falcons"}', truncated: true }, { ok: true, text: '{"text":5}' },
  ])('leaves the verified copy in place for unusable replies', async response => {
    route.mockResolvedValueOnce(response)
    expect(await rewriteHookInTone(input)).toBeNull()
  })
})
