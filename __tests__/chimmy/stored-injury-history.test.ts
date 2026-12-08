// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  playerIdentityMap: { findMany: vi.fn() },
  sportsInjury: { findMany: vi.fn() },
  injuryReportRecord: { findMany: vi.fn() },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { buildStoredInjuryAnswer, parseStoredInjuryQuestion } from '@/lib/chimmy/storedInjuryHistory'

const athlete = { id: 'identity-1', canonicalName: 'Sample Runner', sport: 'NFL',
  currentTeam: 'WAS', position: 'RB', rollingInsightsId: '70', espnId: '71', apiSportsId: null, clearSportsId: null }
const now = new Date('2026-12-08T15:00:00Z')

beforeEach(() => {
  vi.resetAllMocks()
  db.playerIdentityMap.findMany.mockResolvedValue([athlete])
  db.sportsInjury.findMany.mockResolvedValue([])
  db.injuryReportRecord.findMany.mockResolvedValue([])
})

describe('Chimmy historical injury answers', () => {
  it('recognizes explicit history requests in English and Spanish without taking over live questions', () => {
    expect(parseStoredInjuryQuestion("What's Sample Runner's injury history in 2024?"))
      .toEqual({ player: 'Sample Runner', sport: null, year: 2024 })
    expect(parseStoredInjuryQuestion('Dame el historial de lesiones de Sample Runner en NFL en 2024'))
      .toEqual({ player: 'Sample Runner', sport: 'NFL', year: 2024 })
    expect(parseStoredInjuryQuestion('Is Sample Runner playing tonight?')).toBeNull()
    expect(parseStoredInjuryQuestion('Injury history for my roster')).toBeNull()
    expect(parseStoredInjuryQuestion('Injury history for Sample Runner and will he start?')).toBeNull()
  })

  it('disambiguates namesakes before reading reports', async () => {
    db.playerIdentityMap.findMany.mockResolvedValue([athlete, { ...athlete, id: 'second', sport: 'MLB' }])
    const text = await buildStoredInjuryAnswer({ player: 'Sample Runner', sport: null, year: null }, 'en', now)
    expect(text).toMatch(/multiple players/)
    expect(text).toMatch(/MLB/)
    expect(db.sportsInjury.findMany).not.toHaveBeenCalled()
    expect(db.injuryReportRecord.findMany).not.toHaveBeenCalled()
  })

  it('scopes dated records to the verified provider and calendar year, and labels partial coverage', async () => {
    db.sportsInjury.findMany.mockResolvedValue([{
      date: new Date('2024-11-02T18:00:00Z'), status: 'Out', type: 'Ankle', team: 'WAS', source: 'rolling_insights',
    }])
    const text = await buildStoredInjuryAnswer({ player: 'Sample Runner', sport: 'NFL', year: 2024 }, 'en', now)
    expect(text).toMatch(/2024-11-02 · Out · Ankle · WAS · rolling insights/)
    expect(text).toMatch(/partial coverage/)
    const lookup = db.sportsInjury.findMany.mock.calls[0][0]
    expect(lookup.where).toMatchObject({
      sport: 'NFL', date: { gte: new Date('2024-01-01T00:00:00.000Z'), lte: new Date('2024-12-31T23:59:59.999Z') },
      OR: [{ playerId: 'identity-1' }, { source: 'rolling_insights', playerId: '70' }, { source: 'espn', playerId: '71' }],
    })
  })

  it('reports the absence of verified records without making a health claim', async () => {
    const text = await buildStoredInjuryAnswer({ player: 'Sample Runner', sport: 'NFL', year: null }, 'es', now)
    expect(text).toMatch(/No encontré informes fechados/)
  })
})
