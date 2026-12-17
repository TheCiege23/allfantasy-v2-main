import { describe, expect, it } from 'vitest'
import { sampleMatchup, samplePlayoffBoard } from '@/app/e2e/dynasty-review/samples'
import { buildMatchupSeries, playerStatusTag, statusTone, weatherIsBad } from '@/lib/core-app/matchupExtrasModel'
import { lineupHoles } from '@/lib/core-app/matchupInsights'
import { assembleBracket, type BoardTeam } from '@/lib/core-app/playoffBoardModel'
import { buildWarPlan, type WarPlanInput } from '@/lib/core-app/warPlanModel'
import { matchupCenterFromMatchupData } from '@/lib/matchup-center/importedMatchupCenter'

describe('the whole series against one manager', () => {
  const base = {
    mine: 'me',
    exclude: { season: 2026, week: 15 },
    seasonsOnFile: [2022, 2023, 2024, 2025, 2026],
    matchedBy: 'managers' as const,
  }

  it('counts every season, newest first, and says which years it covers', () => {
    const s = buildMatchupSeries({
      ...base,
      facts: [
        { season: 2025, weekOrPeriod: 3, teamA: 'them', teamB: 'me', scoreA: 90, scoreB: 110 },
        { season: 2023, weekOrPeriod: 15, teamA: 'me', teamB: 'them', scoreA: 80, scoreB: 100 },
      ],
      weekly: [{ season: 2026, week: 4, you: 120, them: 119 }],
      playoffStartBySeason: new Map([[2023, 15]]),
    })
    expect([s.wins, s.losses, s.ties]).toEqual([2, 1, 0])
    expect(s.seasons.map((x) => x.season)).toEqual([2026, 2025, 2023])
    expect([s.firstSeason, s.lastSeason]).toEqual([2022, 2026])
    // Stored with them as team A: your score is still yours.
    expect(s.seasons[1]!.games[0]).toMatchObject({ you: 110, them: 90 })
    expect(s.seasons[2]!.games[0]!.playoff).toBe(true)
  })

  it('leaves out the week being played and a game nobody has scored, and never counts a week twice', () => {
    const s = buildMatchupSeries({
      ...base,
      facts: [
        { season: 2026, weekOrPeriod: 4, teamA: 'me', teamB: 'them', scoreA: 1, scoreB: 2 },
        { season: 2026, weekOrPeriod: 15, teamA: 'me', teamB: 'them', scoreA: 50, scoreB: 60 },
        { season: 2026, weekOrPeriod: 16, teamA: 'me', teamB: 'them', scoreA: 0, scoreB: 0 },
      ],
      weekly: [{ season: 2026, week: 4, you: 120, them: 119 }],
    })
    expect(s.seasons.flatMap((x) => x.games)).toEqual([{ season: 2026, week: 4, you: 120, them: 119, playoff: false }])
  })
})

describe('why a starter may not play', () => {
  it('keeps injured reserve, out, questionable and a game-time call apart', () => {
    expect(playerStatusTag('Injured Reserve', 'Knee')).toEqual({ code: 'IR', detail: 'Knee' })
    expect(playerStatusTag('Out', 'Hamstring')).toEqual({ code: 'OUT', detail: 'Hamstring' })
    expect(playerStatusTag('Questionable', 'questionable')).toEqual({ code: 'Q', detail: null })
    expect(playerStatusTag('Game-time decision')?.code).toBe('GTD')
    expect(playerStatusTag('Active')).toBeNull()
    expect(statusTone({ code: 'IR', detail: null })).toBe('out')
    expect(statusTone({ code: 'Q', detail: null })).toBe('risk')
  })

  it('names injured reserve in the lineup check', () => {
    expect(lineupHoles(sampleMatchup(), 'upcoming' as never)).toEqual([{ slot: 'TE', name: 'Grady Kolb', reason: 'ir' }])
  })

  it('flags wind, rain and cold, never a dome', () => {
    const w = { indoors: false, symbol: '☀', conditionLabel: null, temperatureF: 60, windSpeedMph: 4, precipChancePct: 0 }
    expect(weatherIsBad(w)).toBe(false)
    expect(weatherIsBad({ ...w, windSpeedMph: 18 })).toBe(true)
    expect(weatherIsBad({ ...w, windSpeedMph: 18, indoors: true })).toBe(false)
  })
})

describe('the preview and the league page show one matchup', () => {
  it('carries the status, slot, rank, forecast, reserve list and history across', () => {
    const data = sampleMatchup()
    const payload = matchupCenterFromMatchupData(data, { leagueId: 'L', sport: 'NFL', season: 2026, conceptOverlay: null })!
    const te = payload.left.starters.find((p) => p.name === 'Grady Kolb')!
    expect(te.status).toEqual({ code: 'IR', detail: 'Knee' })
    const qb = payload.left.starters[0]!
    expect(qb.outlook?.opponentRank?.rank).toBe(24)
    expect(qb.outlook?.weather?.temperatureF).toBe(24)
    expect(payload.left.starters.map((p) => p.slotLabel)).toContain('FLEX')
    expect(payload.reserve).toEqual(data.reserve)
    expect(payload.series).toEqual(data.series)
  })
})

describe('the playoff bracket', () => {
  const teams = new Map<string, BoardTeam>(['1', '2', '3', '4'].map((id) => [id, { id, name: `Team ${id}`, avatarUrl: null, record: null, seed: Number(id), isYou: id === '2' }]))
  const games = [
    { key: '1', round: 1, weeks: [15], a: '1', b: '4' },
    { key: '2', round: 1, weeks: [15], a: '2', b: '3' },
    { key: '3', round: 2, weeks: [16], a: null, b: null, fromA: { kind: 'winner' as const, game: '1' }, fromB: { kind: 'winner' as const, game: '2' }, place: 1 },
    { key: '4', round: 2, weeks: [16], a: null, b: null, fromA: { kind: 'loser' as const, game: '1' }, fromB: { kind: 'loser' as const, game: '2' }, place: 3 },
  ]
  const build = (week15: 'final' | 'live') =>
    assembleBracket({ games, teams, weekState: (w) => (w === 15 ? week15 : 'upcoming'), scoreOf: (id) => 100 + Number(id), advanceFromScores: true })!

  it('moves a winner on only once the game is final', () => {
    const live = build('live').rounds[1]!.games[0]!
    expect([live.a.team, live.b.team]).toEqual([null, null])
    const done = build('final').rounds[1]!.games[0]!
    expect([done.a.team?.id, done.b.team?.id]).toEqual(['4', '3'])
  })

  it('never draws the third-place game as the final', () => {
    const b = build('final')
    expect(b.rounds[1]!.games.map((g) => g.key)).toEqual(['3'])
    expect(b.placements.map((g) => g.place)).toEqual([3])
  })

  it('knows a team that missed the playoffs is in the consolation bracket', () => {
    expect(samplePlayoffBoard('missed').you).toMatchObject({ in: 'consolation', status: 'playing' })
    expect(samplePlayoffBoard('playoffs').you).toMatchObject({ in: 'championship', status: 'playing', winsToTitle: 3 })
    expect(samplePlayoffBoard('bye').you).toMatchObject({ in: 'championship', status: 'waiting' })
  })
})

describe('the War Room plan', () => {
  const plan = (over: Partial<WarPlanInput>) =>
    buildWarPlan({ board: null, card: null, nextSeason: null, horizon: 'carries_over', week: 15, opponent: null, tradeDeadlineWeek: 12, hrefs: { matchup: '/m', myTeam: '/t', trades: '/tr', standings: '/s' }, ...over })

  it('made the playoffs: win this game, then check the lineup', () => {
    const p = plan({ board: samplePlayoffBoard('playoffs') })!
    expect(p.situation).toBe('title_run')
    expect(p.steps.map((s) => s.kind)).toEqual(['win_game', 'best_lineup'])
  })

  it('never asks a best ball manager to set a lineup', () => {
    expect(plan({ board: samplePlayoffBoard('playoffs'), bestBall: true })!.steps.map((s) => s.kind)).toEqual(['win_game'])
  })

  it('missed them: play it out, with no trade to make after the deadline', () => {
    const p = plan({ board: samplePlayoffBoard('missed') })!
    expect(p.situation).toBe('consolation')
    expect(p.tradesClosed).toBe(true)
    expect(p.steps[0]).toMatchObject({ kind: 'play_it_out', opponent: 'Sample Rival', week: 15 })
    expect(p.steps.some((s) => s.kind === 'trade_now')).toBe(false)
  })

  it('a bye has no game this week, and a champion has none left', () => {
    expect(plan({ board: samplePlayoffBoard('bye') })).toMatchObject({ situation: 'bye', hasGame: false })
    // This week is the bye; next week's game is not "Now".
    expect(plan({ board: samplePlayoffBoard('bye') })!.track.map((t) => t.state)).toEqual(['bye', 'ahead', 'ahead'])
    expect(plan({ board: samplePlayoffBoard('playoffs') })!.track[0]!.state).toBe('now')
    expect(plan({ board: samplePlayoffBoard('won') })).toMatchObject({ situation: 'won', hasGame: false })
  })

  it('says nothing rather than guess when it knows nothing', () => {
    expect(plan({})).toBeNull()
  })
})
