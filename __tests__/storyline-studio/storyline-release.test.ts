import { describe, expect, it, vi } from 'vitest'
import { buildWeeklyHooks, textIsSupportedByFacts } from '@/lib/storyline-studio/hookEngine'
import { loadStoryData } from '@/lib/storyline-studio/loadStoryData'
import { readStorylineRoleChanges, withStorylineRoleChanges } from '@/lib/storyline-studio/lineupChanges'
import { normalizeStoryTransactions, type TransactionRow } from '@/lib/storyline-studio/transactionStories'
import { resolveStoryWindow } from '@/lib/storyline-studio/storyWindow'
import { nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'

const now = new Date('2026-11-04T20:00:00Z')
const recent = new Date('2026-11-02T20:00:00Z')
const names = ['Hawks', 'Owls', 'Bears']
const roster = (id: number, season = 2026) => 'r-' + season + '-' + id

function native(over: { type?: string; sport?: string; status?: string; bestBall?: boolean; scoring?: string; chopped?: boolean } = {}) {
  const status = over.status ?? 'active'
  const sport = over.sport ?? 'NFL'
  const trade = (season: number, id: string, processedAt: Date, playerId: string) => ({
    id, seasonId: String(season), processedAt,
    assets: [{ assetType: 'player', playerId, playerName: playerId === '15' ? 'Patrick Mahomes' : 'Player B', fromRosterId: roster(1, season), toRosterId: roster(2, season) }],
  })
  return {
    league: { findUnique: vi.fn(async () => ({
      id: 'private-league', sport, platform: 'allfantasy', season: 2026, leagueType: over.type ?? 'dynasty',
      status: 'in_season', scoring: over.scoring, bestBallMode: over.bestBall ?? false, settings: {},
    })) },
    redraftSeason: { findMany: vi.fn(async () => [
      { id: '2026', season: 2026, currentWeek: 5, sport, status },
      { id: '2025', season: 2025, currentWeek: 17, sport, status: 'complete' },
    ]) },
    redraftRoster: { findMany: vi.fn(async () => [2026, 2025].flatMap((season) => names.map((teamName, index) => ({
      id: roster(index + 1, season), seasonId: String(season), ownerId: 'u' + index, teamName,
      wins: index === 1 ? 4 : 1, losses: index === 1 ? 0 : 3, ties: 0, pointsFor: index === 1 ? 40 : 30,
      playoffSeed: index === 1 ? 1 : index === 0 ? 2 : 3, isEliminated: over.chopped && index === 0,
    })))) },
    redraftMatchup: { findMany: vi.fn(async () => [
      { id: 'historic', seasonId: '2025', week: 4, status: 'final', homeRosterId: roster(1, 2025), awayRosterId: roster(2, 2025), homeScore: 104, awayScore: 92 },
      { id: 'future', seasonId: '2026', week: 5, status: 'scheduled', homeRosterId: roster(1), awayRosterId: roster(2), homeScore: 0, awayScore: 0 },
    ]) },
    redraftPlayoffMatchup: { findMany: vi.fn(async () => []) },
    leaguePlayerWeeklyScore: { findMany: vi.fn(async () => []) },
    roster: { findMany: vi.fn(async () => [{ id: 'generic-1', platformUserId: 'u0', redraftRosterId: roster(1), playerData: [] }]) },
    afLeagueTrade: { findMany: vi.fn(async () => []) },
    redraftTradeProposal: { findMany: vi.fn(async (_: unknown) => [
      trade(2026, 'trade-new', recent, '22'),
      trade(2025, 'trade-last-season', new Date('2025-11-01T20:00:00Z'), '15'),
      trade(2026, 'reversed', recent, '15'),
    ]) },
    tradeReversal: { findMany: vi.fn(async () => [{ tradeId: 'reversed' }]) },
    waiverTransaction: { findMany: vi.fn(async () => []) },
    redraftWaiverClaim: { findMany: vi.fn(async (_: unknown) => [{
      id: 'waiver', rosterId: roster(2), seasonId: '2026', addPlayerId: '33', addPlayerName: 'Player C', bidAmount: 39, processedAt: recent,
    }]) },
    redraftRosterMoveHistory: { findMany: vi.fn(async () => [{
      id: 'lineup', rosterId: roster(2), season: 2026, week: 5, createdAt: recent,
      metadata: { storylineRoleChanges: [{ playerId: '33', started: true }] },
    }]) },
    afRosterMoveHistory: { findMany: vi.fn(async () => []) },
    redraftRosterPlayer: { findMany: vi.fn(async () => [{ rosterId: roster(2), playerId: '15', playerName: 'Patrick Mahomes' }]) },
    sportsPlayer: { findMany: vi.fn(async () => []) },
    playerNewsRecord: { findMany: vi.fn(async (_: unknown) => [
      { id: 'news', playerId: '15', playerName: 'Patrick Mahomes', source: 'Wire', headline: 'Kansas City names Mahomes its starter', publishedAt: recent },
      { id: 'foreign', playerId: 'other', playerName: 'Someone Else', source: 'Wire', headline: 'Someone Else traded', publishedAt: recent },
    ]) },
    guillotineRosterState: { findMany: vi.fn(async () => over.chopped ? [
      { rosterId: 'generic-1', choppedAt: recent, choppedInPeriod: 4 },
    ] : []) },
  }
}

describe('storyline release through the league data loader', () => {
  it('builds a dynasty rivalry and trade rematch from completed history and cites both current records', async () => {
    const db = native()
    const { data } = (await loadStoryData(db as never, 'private-league', now))!
    const stories = buildWeeklyHooks(data)
    const pair = stories.byMatchup[0].hooks
    expect(pair.some((hook) => hook.kind === 'rivalry_record')).toBe(true)
    const rematch = pair.find((hook) => hook.kind === 'trade_rematch')!
    expect(rematch.matchup?.matchupId).toBe('future')
    expect(rematch.text).toContain('Hawks traded Patrick Mahomes to Owls in 2025')
    expect(rematch.text).toContain('Owls is 4-0 and Hawks is 1-3')
    expect(textIsSupportedByFacts(rematch.text, rematch.facts)).toBe(true)
    expect(stories.league.filter((hook) => hook.kind === 'completed_trade')).toHaveLength(1)
    expect(stories.league.some((hook) => hook.kind === 'lineup_change')).toBe(true)
    expect(stories.league.find((hook) => hook.kind === 'waiver_pickup')?.text).toContain('39 FAAB')
    expect(stories.league.find((hook) => hook.kind === 'player_news')?.text).toContain('From Wire')
    expect(stories.league.map((hook) => hook.text).join()).not.toContain('Someone Else')
    expect(db.redraftTradeProposal.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ leagueId: 'private-league', status: 'accepted' }),
    }))
    expect(db.redraftWaiverClaim.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ leagueId: 'private-league', status: 'approved' }),
    }))
    expect(db.playerNewsRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ playerId: { in: ['15'] }, fantasyRelevant: true }),
    }))
  })

  it('uses the latest final weekly result and a traded player’s recorded contribution to the receiving team', async () => {
    const db = native()
    const finals = await db.redraftMatchup.findMany()
    finals.push({ id: 'week-4', seasonId: '2026', week: 4, status: 'final', homeRosterId: roster(1), awayRosterId: roster(2), homeScore: 90, awayScore: 92 })
    vi.mocked(db.redraftMatchup.findMany).mockResolvedValue(finals)
    const scored = [{ seasonYear: 2026, week: 4, playerId: '15', rosterId: nativeRosterSeat(roster(2)), points: 25.5, isStarter: true }]
    const { data } = (await loadStoryData({ ...db, leaguePlayerWeeklyScore: { findMany: vi.fn(async () => scored) } } as never, 'private-league', now))!
    const stories = buildWeeklyHooks(data)
    expect(stories.league.find((hook) => hook.kind === 'weekly_result')?.text).toBe('Owls beat Hawks 92-90 in week 4.')
    expect(stories.byMatchup[0].hooks.find((hook) => hook.kind === 'trade_rematch')?.text).toContain('25.5 points as a starter for Owls')
    expect(stories.league.find((hook) => hook.kind === 'weekly_result')?.matchup).toBeNull()
  })

  it('keeps offseason stories about actual moves and relevant news when an old schedule is still populated', async () => {
    const db = native({ status: 'complete' })
    const { data } = (await loadStoryData(db as never, 'private-league', now))!
    for (const lang of ['en', 'es'] as const) {
      const stories = buildWeeklyHooks(data, lang)
      expect(data.window?.phase).toBe('offseason')
      expect(stories.week).toBeNull()
      expect(stories.byMatchup).toEqual([])
      expect(new Set(stories.league.map((hook) => hook.kind))).toEqual(new Set(['completed_trade', 'waiver_pickup', 'player_news']))
      expect(stories.league.every((hook) => textIsSupportedByFacts(hook.text, hook.facts))).toBe(true)
    }
    expect(db.redraftRosterMoveHistory.findMany).not.toHaveBeenCalled()
  })

  it('uses the recorded cut for guillotine and excludes the chopped team from current trade stories', async () => {
    const { data } = (await loadStoryData(native({ type: 'guillotine', chopped: true }) as never, 'private-league', now))!
    const stories = buildWeeklyHooks(data)
    expect(stories.byMatchup).toEqual([])
    expect(stories.league[0]).toMatchObject({ kind: 'elimination', text: 'Hawks was eliminated in week 4.' })
    expect(stories.league.find((hook) => hook.kind === 'completed_trade')).toBeUndefined()
    expect(stories.league.some((hook) => hook.kind === 'waiver_pickup')).toBe(true)
  })

  it('uses real rankings in MLB roto and keeps manual lineup decisions in play', async () => {
    const { data } = (await loadStoryData(native({ sport: 'MLB', scoring: 'roto', type: 'redraft' }) as never, 'private-league', now))!
    const stories = buildWeeklyHooks(data)
    expect(stories.byMatchup).toEqual([])
    expect(stories.league.find((hook) => hook.kind === 'table_leader')?.text).toContain('Owls is the current leader in the rotisserie standings')
    expect(stories.league.some((hook) => hook.kind === 'lineup_change')).toBe(true)
  })

  it('keeps NHL category matchups and leaves automatic NBA best-ball lineup changes out', async () => {
    const nhl = (await loadStoryData(native({ sport: 'NHL', type: 'head_to_head_categories' }) as never, 'private-league', now))!.data
    expect(nhl.window?.format).toBe('categories')
    expect(buildWeeklyHooks(nhl).byMatchup[0].hooks.some((hook) => hook.kind === 'rivalry_record')).toBe(true)
    expect(buildWeeklyHooks(nhl).byMatchup[0].hooks.some((hook) => hook.kind === 'biggest_blowout')).toBe(false)
    const nbaDb = native({ sport: 'NBA', type: 'best_ball', bestBall: true })
    const nba = (await loadStoryData(nbaDb as never, 'private-league', now))!.data
    expect(nbaDb.redraftRosterMoveHistory.findMany).not.toHaveBeenCalled()
    expect(buildWeeklyHooks(nba).league.map((hook) => hook.kind)).not.toContain('lineup_change')
    expect(resolveStoryWindow({ settings: { yahoo_settings: { scoring_type: 'roto' } }, status: 'in_season' }, null, now).format).toBe('roto')
  })
})

describe('transaction and lineup evidence', () => {
  const tx = (input: Partial<TransactionRow>): TransactionRow => ({
    transactionId: 'one', type: 'trade', season: 2025, weekOrPeriod: 7, playerId: null, rosterId: '1', createdAt: now,
    payload: { sleeperTransactionId: 't1', status: 'complete', adds: ['15'] },
    ...input,
  })
  it('groups Sleeper and ESPN sides, requires a completed transfer, and keeps the actual Sleeper resolution time', () => {
    const map = (_season: number, key: string) => key === '1' || key === '2' ? key : null
    const data = [
      tx({ payload: { sleeperTransactionId: 't1', status: 'complete', adds: ['15'], statusUpdatedAt: '2025-10-05T20:00:00Z' } }),
      tx({ transactionId: 'two', rosterId: '2', payload: { sleeperTransactionId: 't1', status: 'complete', drops: ['15'] } }),
      tx({ transactionId: 'pending', rosterId: '2', payload: { sleeperTransactionId: 't2', status: 'pending', adds: ['15'] } }),
      tx({ transactionId: 'drop', type: 'waiver', playerId: '22', payload: { status: 'complete', direction: 'drop' } }),
    ]
    expect(normalizeStoryTransactions(data, 'sleeper', map)).toEqual([expect.objectContaining({
      kind: 'trade', from: '2', team: '1', playerId: '15', at: Date.parse('2025-10-05T20:00:00Z'),
    })])
    const espn = [
      tx({ playerId: '15', payload: { espnTransactionId: 'espn', status: 'processed', direction: 'add' } }),
      tx({ rosterId: '2', playerId: '15', payload: { espnTransactionId: 'espn', status: 'processed', direction: 'drop' } }),
    ]
    expect(normalizeStoryTransactions(espn, 'espn', map)).toEqual([expect.objectContaining({ kind: 'trade', from: '2', team: '1' })])
    expect(normalizeStoryTransactions(espn, 'fantrax', map)).toEqual([])
  })

  it('credits the actual sender of a moved rookie pick and skips draft picks without a sender', () => {
    const map = (_season: number, key: string) => key
    const picks = [
      { season: '2027', round: 1, roster_id: 3, previous_owner_id: 1, owner_id: 2 },
      { season: '2027', round: 2, roster_id: 4, owner_id: 2 },
    ]
    expect(normalizeStoryTransactions([tx({
      payload: { sleeperTransactionId: 'picks', status: 'complete', draftPicks: picks },
    })], 'sleeper', map)).toEqual([expect.objectContaining({ kind: 'picks', from: '1', team: '2', pickYear: 2027, round: 1 })])
  })

  it('records real starter swaps and skips position-only changes, new players, and injured reserves', () => {
    const before = { p1: 'QB', p2: 'BENCH', p3: 'FLEX', p5: 'IR' }
    const after = { p1: 'BENCH', p2: 'QB', p3: 'WR', p4: 'RB', p5: 'QB' }
    const metadata = withStorylineRoleChanges({ week: 5 }, before, after, 'redraft')
    expect(metadata).toMatchObject({ week: 5 })
    expect(readStorylineRoleChanges(metadata)).toEqual([{ playerId: 'p1', started: false }, { playerId: 'p2', started: true }])
    const nativeBefore = { lineup_sections: { starters: [{ id: 'p1' }], bench: [{ id: 'p2' }] } }
    const nativeAfter = { lineup_sections: { starters: [{ id: 'p2' }], bench: [{ id: 'p1' }] } }
    expect(readStorylineRoleChanges(withStorylineRoleChanges({}, nativeBefore, nativeAfter, 'native'))).toEqual([
      { playerId: 'p1', started: false }, { playerId: 'p2', started: true },
    ])
  })
})
