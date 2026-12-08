import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getLiveScoresForSport = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/sports-live-scores-service', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/sports-live-scores-service')>(),
  getLiveScoresForSport,
}))

import { tryDeterministicAnswerDetailed } from '@/lib/ai/deterministic'
import { buildNflPrimetimeAnswer, hasNflPrimetimeName } from '@/lib/chimmy/nflPrimetimeScore'

const duringMnf = new Date('2026-12-08T03:20:00.000Z')
const kickoff = '2026-12-08T01:15:00.000Z'
const seattle = {
  startTime: kickoff, status: 'STATUS_IN_PROGRESS', completed: false,
  awayTeamFull: 'Dallas Cowboys', homeTeamFull: 'Seattle Seahawks', awayScore: 10, homeScore: 30,
}
const sunday = {
  ...seattle, startTime: '2026-12-07T01:20:00.000Z',
  awayTeamFull: 'Houston Texans', homeTeamFull: 'Pittsburgh Steelers', homeScore: 13, awayScore: 10, completed: true,
}

describe('Chimmy NFL primetime scoreboard answers', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(duringMnf)
    getLiveScoresForSport.mockReset()
    getLiveScoresForSport.mockResolvedValue({
      scores: [sunday, seattle], fetchedAt: '2026-12-08T03:19:00.000Z',
    })
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    "who is winning the MNF game tonight? what's the score?",
    "Who is winning Monday night Football tonight? What's the score?",
    "What's the M.N.F. score?",
  ])('routes %s to the Live Scores NFL reader and answers with the requested game', async (message) => {
    const result = await tryDeterministicAnswerDetailed(message, 'en')
    expect(getLiveScoresForSport).toHaveBeenCalledExactlyOnceWith({ sport: 'NFL', team: null })
    expect(result?.kind).toBe('answer')
    expect(result?.text).toContain('Dallas Cowboys 10–30 Seattle Seahawks')
    expect(result?.text).toContain('Seattle Seahawks lead')
    expect(result?.text).toContain('Live Scores updated at 10:19 PM ET')
    expect(result?.text).not.toContain('Pittsburgh')
  })

  it('answers the Sunday slate in Spanish and recognizes TNF', async () => {
    vi.setSystemTime(new Date('2026-12-07T03:20:00.000Z'))
    expect(hasNflPrimetimeName('TNF')).toBe(true)
    expect(await buildNflPrimetimeAnswer('¿Cuál es el marcador de SNF esta noche?', 'es')).toContain('Houston Texans 10–13 Pittsburgh Steelers')
  })

  it('keeps a late final on the preceding Eastern slate after midnight', async () => {
    vi.setSystemTime(new Date('2026-12-08T05:20:00.000Z'))
    getLiveScoresForSport.mockResolvedValue({
      scores: [{ ...seattle, status: 'STATUS_FINAL', completed: true }], fetchedAt: null,
    })
    expect(await buildNflPrimetimeAnswer('MNF score?', 'en')).toBe('Dallas Cowboys 10–30 Seattle Seahawks (Final).')
  })

  it('labels a stale score as last reported without claiming the current leader', async () => {
    getLiveScoresForSport.mockResolvedValue({ scores: [seattle], fetchedAt: '2026-12-08T03:00:00.000Z' })
    const answer = await buildNflPrimetimeAnswer('MNF score?', 'en')
    expect(answer).toContain('30 Seattle Seahawks')
    expect(answer).toContain('current score unverified')
    expect(answer).not.toContain('Seahawks lead')
  })

  it('shows kickoff for a scheduled game and never makes a missing score zero', async () => {
    getLiveScoresForSport.mockResolvedValue({
      scores: [{ ...seattle, status: 'STATUS_SCHEDULED', awayScore: null, homeScore: null }], fetchedAt: null,
    })
    vi.setSystemTime(new Date('2026-12-08T00:45:00.000Z'))
    const answer = await buildNflPrimetimeAnswer('MNF score tonight?', 'en')
    expect(answer).toContain('8:15 PM ET')
    expect(answer).toContain('No score yet')
    expect(answer).not.toContain('0–0')
  })

  it('does not replace tonight with a different game or turn a source error into a different sport', async () => {
    getLiveScoresForSport.mockResolvedValueOnce({ scores: [sunday], fetchedAt: null })
    expect(await tryDeterministicAnswerDetailed('MNF score tonight?', 'en')).toMatchObject({
      kind: 'answer', text: "Live Scores doesn't show a Monday Night Football game for that time.",
    })
    getLiveScoresForSport.mockRejectedValueOnce(new Error('scoreboard unavailable'))
    const down = await tryDeterministicAnswerDetailed('MNF score tonight?', 'en')
    expect(down?.text).toContain("couldn't read the Monday Night Football score from Live Scores")
  })

  it('leaves advice, fantasy scores and historical requests on their regular paths', async () => {
    expect(await buildNflPrimetimeAnswer('Should I start my RB on MNF?', 'en')).toBeNull()
    expect(await buildNflPrimetimeAnswer('MNF score last week?', 'en')).toBeNull()
    expect(await tryDeterministicAnswerDetailed('What is my fantasy score during MNF?', 'en')).toBeNull()
    expect(getLiveScoresForSport).not.toHaveBeenCalled()
  })
})
