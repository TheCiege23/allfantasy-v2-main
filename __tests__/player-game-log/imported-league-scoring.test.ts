/**
 * Two screens that put fantasy points beside a player's past games, for a league imported from Yahoo:
 * the player card's game log (`resolveStatScoring`) and the player comparison (`loadRecentGameLogs`).
 *
 * Both name the scoring they used. They must use the league's own, or say plainly that they could not.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ league: null as Record<string, unknown> | null, member: true, select: null as Record<string, boolean> | null }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/current-user', () => ({ resolvePlatformUser: vi.fn(async () => ({ appUserId: 'u1' })) }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: h.member })) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async (q: { select: Record<string, boolean> }) => {
      h.select = q.select
      // Only what was asked for comes back: a reader that forgets `platform` cannot know who hosts the league.
      return h.league && Object.fromEntries(Object.entries(h.league).filter(([key]) => q.select[key]))
    }) },
    playerIdentityMap: { findMany: vi.fn(async () => ['Alpha One', 'Beta Two'].map((canonicalName, i) => ({
      id: `id-${i}`, canonicalName, currentTeam: 'BOS', position: 'C', sleeperId: null, cfbdId: null }))) },
    playerGameStat: { findMany: vi.fn(async (q: { where: { playerId: { in: string[] } } }) => [{
      playerId: q.where.playerId.in[0], sportType: 'NBA', gameId: 'g1', providerGameId: 'g1', gameDate: new Date('2026-12-01T00:00:00Z'), season: 2026,
      weekOrRound: 6, normalizedStatMap: { stats: { points: 20, total_rebounds: 5 }, seasonType: 'regular' }, team: 'BOS', opponent: 'NYK', source: 'rolling_insights',
    }]) },
  },
}))

import { resolveStatScoring } from '@/lib/player-game-log/statScoring'
import { loadRecentGameLogs } from '@/lib/player-comparison-lab/recentGameLogs'

const yahoo = (stat: string, scoring_type = 'headpoint') => ({ yahoo_settings: { scoring_type,
  stat_categories: { stats: [{ stat: { stat_id: 1, name: stat } }] }, stat_modifiers: { stats: [{ stat: { stat_id: 1, value: '3' } }] } } })
const league = (settings: unknown, over: Record<string, unknown> = {}) => ({ name: 'Hoops', sport: 'NBA', settings, platform: 'yahoo', platformLeagueId: '466.l.424242',
  leagueType: null, leagueVariant: null, ...over })
const LINE = { pts: 20, reb: 5 }
/** AllFantasy's own NBA points for that line: 20 + 5 x 1.2. */
const DEFAULT = 26

beforeEach(() => {
  h.member = true
  h.league = league(yahoo('Points Scored'))
})

describe('the player card’s game log', () => {
  const read = async () => {
    const { scorer, key, info } = await resolveStatScoring('NBA', 'L1')
    return { points: scorer?.(LINE), key, info }
  }

  it('scores by the league’s own Yahoo rules and says so', async () => {
    expect(await read()).toEqual({ points: 60, key: 'L1', info: { kind: 'league', leagueName: 'Hoops' } })
    expect(h.select).toMatchObject({ platform: true, leagueType: true, leagueVariant: true })
  })

  it('🛑 falls back to the defaults, labelled as defaults, where the league has no points of its own', async () => {
    for (const settings of [yahoo('Points Scored', 'head'), yahoo('Points Scored', 'roto'), yahoo('Technical Fouls')]) {
      h.league = league(settings)
      // The key is the cache's: a league's id there would file default points under the league.
      expect(await read()).toEqual({ points: DEFAULT, key: 'default', info: { kind: 'default' } })
    }
  })

  it('shows a stranger the defaults', async () => {
    h.member = false
    expect(await read()).toMatchObject({ points: DEFAULT, key: 'default' })
  })
})

describe('the player comparison', () => {
  const compare = async (row: Record<string, unknown> | null) => {
    const out = await loadRecentGameLogs({ sport: 'NBA', scoringFormat: 'ppr', league: row as never,
      players: [{ name: 'Alpha One', team: 'BOS', position: 'C' }, { name: 'Beta Two', team: 'BOS', position: 'C' }] as never })
    return { label: out.scoringLabel, points: out.players.map((p) => p.games.map((g) => g.points)) }
  }

  it('scores by the league’s own Yahoo rules and names the league', async () => {
    expect(await compare(league(yahoo('Points Scored')))).toEqual({ label: 'Hoops scoring', points: [[60], [60]] })
  })

  it('🛑 shows box scores, with no points and no league’s name on them, when its rules cannot all be read', async () => {
    expect(await compare(league(yahoo('Technical Fouls')))).toEqual({ label: 'Box scores', points: [[null], [null]] })
    // Football-style rules lying in the settings score nothing here, so they earn no label either.
    expect(await compare(league({ ...yahoo('Technical Fouls'), scoring_settings: { rec: 1 } }))).toEqual({ label: 'Box scores', points: [[null], [null]] })
  })

  it('keeps the category wording for a category league, and the defaults with no league', async () => {
    expect(await compare(league(yahoo('Points Scored', 'head')))).toEqual({ label: 'Box scores · League categories unavailable', points: [[null], [null]] })
    expect(await compare(null)).toEqual({ label: 'NBA default points', points: [[DEFAULT], [DEFAULT]] })
  })
})
