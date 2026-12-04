/**
 * Best ball audit item F: `/api/draft/recommend` keeps the room's one pick and, in a best ball league, adds the best
 * ball notes and drops the redraft bye-coverage line. Outside best ball nothing changes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '@/__tests__/helpers/createMockNextRequest'

const getServerSessionMock = vi.fn()
const runDraftAIAssistMock = vi.fn()
const notesMock = vi.fn()

vi.mock('next-auth', () => ({ getServerSession: getServerSessionMock }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/draft-ai-engine', () => ({ runDraftAIAssist: runDraftAIAssistMock }))
vi.mock('@/lib/shared-services/draft/pickDecision', () => ({ sharedDraftPickForUser: async () => null }))
vi.mock('@/lib/bestball/draftRoomNotes', () => ({ bestBallNotesForLeague: notesMock }))

const PICK = { player: { name: 'Runner One', position: 'RB' }, reason: 'Best value', confidence: 80 }

async function post(body: Record<string, unknown>) {
  const { POST } = await import('@/app/api/draft/recommend/route')
  const res = await POST(
    createMockNextRequest('http://localhost/api/draft/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }) as never,
  )
  return { status: res.status, body: await res.json() }
}

const BODY = {
  leagueId: 'L1',
  available: [{ name: 'Runner One', position: 'RB', team: 'KC', adp: 4 }],
  teamRoster: [{ position: 'QB', team: 'BUF', byeWeek: 7 }],
  rosterSlots: ['QB', 'RB', 'WR', 'TE', 'K', 'BN'],
  totalRounds: 18,
}

describe('POST /api/draft/recommend: best ball notes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSessionMock.mockResolvedValue({ user: { id: 'u1' } })
    runDraftAIAssistMock.mockResolvedValue({
      recommendation: {
        recommendation: PICK, alternatives: [], reachWarning: null, valueWarning: null, scarcityInsight: null,
        stackInsight: null, correlationInsight: null, formatInsight: null,
        byeNote: 'Bye week 7; you already have 2 players on that bye, so add coverage depth.',
        explanation: '', evidence: [], caveats: [], uncertainty: null,
      },
      explanation: null,
      aiExplanationUsed: false,
    })
  })

  it('a best ball league gets the notes, the same pick, and no redraft bye line', async () => {
    notesMock.mockResolvedValue({ short: 'QB 1 of 2, RB 0 of 4', urgent: null })
    const { status, body } = await post(BODY)
    expect(status).toBe(200)
    expect(body.recommendation).toEqual(PICK)
    expect(body.bestBallNotes).toEqual({ short: 'QB 1 of 2, RB 0 of 4', urgent: null })
    expect(body.byeNote).toBeNull()
    expect(notesMock).toHaveBeenCalledWith({
      leagueId: 'L1',
      roster: BODY.teamRoster,
      available: [expect.objectContaining({ name: 'Runner One', position: 'RB', team: 'KC', adp: 4 })],
      rosterSlots: BODY.rosterSlots,
      totalRounds: 18,
    })
  })

  it('any other league keeps its bye line and gets no notes', async () => {
    notesMock.mockResolvedValue(null)
    const { body } = await post(BODY)
    expect(body.bestBallNotes).toBeNull()
    expect(body.byeNote).toBe('Bye week 7; you already have 2 players on that bye, so add coverage depth.')
  })
})
