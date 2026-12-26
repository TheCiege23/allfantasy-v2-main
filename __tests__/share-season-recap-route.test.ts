import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { shareableMoment: { findFirst: vi.fn(), update: vi.fn() } } }))
vi.mock('@/lib/ai-protection/costGate', () => ({ evaluateAiCostGate: async () => ({ ok: true }) }))
const ai = vi.hoisted(() => ({ reply: '' as string }))
vi.mock('openai', () => ({
  default: class { chat = { completions: { create: async () => ({ choices: [{ message: { content: ai.reply } }] }) } } },
}))
vi.mock('@/lib/ai/aiSpendGuard', () => ({ isAiSpendEnabled: () => true }))

import { POST } from '@/app/api/share/generate-copy/route'

const ask = async (body: Record<string, unknown>) =>
  (await POST(new Request('http://x/api/share/generate-copy', { method: 'POST', body: JSON.stringify(body) }))).json()

const RECAP = { shareType: 'season_recap', leagueName: 'Dynasty Bros', season: 2026, record: '9-5', leagueRank: 2, language: 'es' }

describe('POST /api/share/generate-copy — season recap', () => {
  beforeEach(() => { delete process.env.GROK_API_KEY; delete process.env.XAI_API_KEY })

  it('with no writer configured, captions the season in the reader’s language', async () => {
    const out = await ask(RECAP)
    expect(out.fromGrok).toBe(false)
    expect(out.caption).toBe('Mi temporada 2026 en Dynasty Bros, en AllFantasy: récord de 9-5, puesto 2 en la clasificación.')
    expect(out.cta).toBe('Únete a la acción en AllFantasy')
    expect(JSON.stringify(out)).not.toMatch(/matchup|opponent/i)
  })

  it('a reply with no caption falls back to the recap’s own words, not a generic English line', async () => {
    process.env.GROK_API_KEY = 'test-only'
    ai.reply = JSON.stringify({ headline: 'x' })
    expect((await ask(RECAP)).caption).toContain('Mi temporada 2026')
    ai.reply = JSON.stringify({ caption: 'Escrito por Chimmy' })
    expect(await ask(RECAP)).toMatchObject({ caption: 'Escrito por Chimmy', fromGrok: true })
  })

  it('an unknown type still falls back to a matchup win, as before', async () => {
    expect((await ask({ shareType: 'nope' })).caption).toContain('I just won my matchup')
  })
})
