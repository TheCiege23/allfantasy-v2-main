import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { POST } from '@/app/api/leagues/[leagueId]/draft/recap/route'

const provider = vi.hoisted(() => vi.fn())
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'manager' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: async () => true }))
vi.mock('@/lib/openai-client', () => ({ openaiChatText: provider }))
vi.mock('@/lib/ai-protection/costGate', () => ({ aiWriteUpLimit: async () => null }))
vi.mock('@/lib/provider-config', () => ({ getProviderStatus: () => ({ anyAi: true }) }))
vi.mock('@/lib/post-draft', () => ({
  buildDeterministicPostDraftRecap: async () => ({
    leagueId: 'league',
    sections: { leagueNarrativeRecap: 'Saved draft', teamGradeExplanations: [] },
  }),
}))
vi.mock('@/lib/api-performance', () => ({
  API_CACHE_TTL: { SHORT: 1000 },
  getApiCached: () => null,
  setApiCached: vi.fn(),
  dedupeInFlight: (_key: string, fn: () => Promise<unknown>) => fn(),
}))

it.each(['reject', 'error'])('serves the persisted recap on provider %s', async mode => {
  if (mode === 'reject') provider.mockRejectedValueOnce(new Error('offline'))
  else provider.mockResolvedValueOnce({ ok: false })
  const response = await POST(new NextRequest('http://localhost/recap', {
    method: 'POST', body: JSON.stringify({ includeAiExplanation: true }),
  }), { params: Promise.resolve({ leagueId: 'league' }) })
  expect(provider).toHaveBeenCalled()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ fallback: true, recap: 'Saved draft' })
})
