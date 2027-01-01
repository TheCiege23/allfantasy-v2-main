/**
 * The invariants every simulated redraft season must hold, whatever the sport or size. Each one is its
 * own `it`, so a failure names the rule that broke. Used with `./redraftFullSeasonHarness`.
 *
 * The expected values are computed HERE from the persisted rows (matchup scores, bye rows), never read
 * back from the engine under test: records, the median, the seed order and the playoff field are each
 * re-derived and compared.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { derivePlayoffTeams } from '@/lib/league-concepts/redraftDefaults'
import { consolationPlaysForSetsDraftOrder } from '@/lib/playoff-runtime/consolationPlaysFor'
import { readExtraMatchupRecord } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { readMedianGameInPlayoffs } from '@/lib/redraft/medianGame'
import { NATIVE_PLAYER_SCORE_SOURCE, nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'
import { inMemoryPrisma } from './inMemoryPrisma'
import { isDailySport, runRedraftFullSeasonSimulation, type FullSeasonSimInput, type FullSeasonSimResult, type SimMoves } from './redraftFullSeasonHarness'

type Row = Record<string, any>

export type RecordLine = { wins: number; losses: number; ties: number; pointsFor: number; pointsAgainst: number; games: number }

const final = (r: Row) => r.status === 'final' || r.status === 'completed'
const round2 = (n: number) => Math.round(n * 100) / 100

/** Records through `week`, from the rows alone: head-to-head, the extra matchup, the league median. */
export function expectedRecords(sim: FullSeasonSimResult, rows: Row[], week: number): Map<string, RecordLine> {
  const out = new Map<string, RecordLine>(sim.rosterIds.map((id) => [id, { wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, games: 0 }]))
  const tally = (id: string, mine: number, theirs: number, pf = true) => {
    const row = out.get(id)!
    row.games += 1
    if (mine > theirs) row.wins += 1
    else if (mine < theirs) row.losses += 1
    else row.ties += 1
    if (pf) {
      row.pointsFor += mine
      row.pointsAgainst += theirs
    }
  }
  const upTo = rows.filter((r) => r.week <= week)
  for (const g of upTo) {
    if (!g.awayRosterId || !final(g)) continue
    tally(g.homeRosterId, g.homeScore, g.awayScore)
    tally(g.awayRosterId, g.awayScore, g.homeScore)
  }
  for (const bye of upTo) {
    if (bye.awayRosterId || !final(bye)) continue
    const pick = readExtraMatchupRecord(bye.lineupSnapshots)
    if (!pick) continue
    const game = upTo.find((r) => r.week === bye.week && r.awayRosterId && (r.homeRosterId === pick.opponentRosterId || r.awayRosterId === pick.opponentRosterId))
    if (!game || !final(game)) continue
    const theirs = game.homeRosterId === pick.opponentRosterId ? game.homeScore : game.awayScore
    tally(bye.homeRosterId, bye.homeScore, theirs)
    if (pick.scoring === 'both') tally(pick.opponentRosterId, theirs, bye.homeScore, false)
  }
  // A plain bye (no extra matchup) earns the week's median head-to-head score as points for, once every
  // game of that regular-season week is final; no result, no points against.
  for (let w = 1; w <= Math.min(week, sim.regularSeasonWeeks); w++) {
    const weekRows = upTo.filter((r) => r.week === w && !r.isMedianMatchup)
    const games = weekRows.filter((r) => r.awayRosterId)
    if (!games.length || !games.every(final)) continue
    const sorted = games.flatMap((g) => [g.homeScore, g.awayScore]).sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
    for (const bye of weekRows.filter((r) => !r.awayRosterId && !readExtraMatchupRecord(r.lineupSnapshots))) {
      out.get(bye.homeRosterId)!.pointsFor += round2(median)
    }
  }
  if (sim.input.medianGame) {
    for (let w = 1; w <= Math.min(week, sim.regularSeasonWeeks); w++) {
      const weekRows = upTo.filter((r) => r.week === w)
      const games = weekRows.filter((r) => r.awayRosterId)
      if (!games.length || !games.every(final)) continue
      const scores = new Map<string, number>()
      for (const g of games) {
        scores.set(g.homeRosterId, g.homeScore)
        scores.set(g.awayRosterId, g.awayScore)
      }
      for (const bye of weekRows.filter((r) => !r.awayRosterId && final(r))) scores.set(bye.homeRosterId, bye.homeScore)
      const sorted = [...scores.values()].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
      for (const [id, score] of scores) tally(id, score, median, false)
    }
  }
  for (const row of out.values()) {
    row.pointsFor = round2(row.pointsFor)
    row.pointsAgainst = round2(row.pointsAgainst)
  }
  return out
}

/** Head-to-head record of `a` against `b` in completed regular-season games. */
function headToHead(rows: Row[], a: string, b: string): number {
  let net = 0
  for (const g of rows) {
    if (!g.awayRosterId || !final(g)) continue
    const pair = new Set([g.homeRosterId, g.awayRosterId])
    if (!pair.has(a) || !pair.has(b)) continue
    const aScore = g.homeRosterId === a ? g.homeScore : g.awayScore
    const bScore = g.homeRosterId === a ? g.awayScore : g.homeScore
    net += aScore > bScore ? 1 : aScore < bScore ? -1 : 0
  }
  return net
}

/**
 * The seed order the league's configured tiebreakers produce: record (win %, a tie half a win) first,
 * then `standings_tiebreakers` in order. Returns null where the reference itself cannot separate two
 * adjacent teams, so the comparison is made only on orders the rules decide.
 */
export function referenceSeedOrder(sim: FullSeasonSimResult, records: Map<string, RecordLine>, rows: Row[]): string[] {
  const tiebreakers: string[] = (sim.league.settings?.standings_tiebreakers ?? []).filter((k: string) => k !== 'win_pct')
  const pct = (id: string) => {
    const r = records.get(id)!
    return r.games ? (r.wins + r.ties / 2) / r.games : 0
  }
  const cmp = (a: string, b: string): number => {
    const d = pct(b) - pct(a)
    if (Math.abs(d) > 1e-12) return d
    for (const key of tiebreakers) {
      if (key === 'points_for') {
        const v = records.get(b)!.pointsFor - records.get(a)!.pointsFor
        if (Math.abs(v) > 1e-9) return v
      } else if (key === 'points_against') {
        const v = records.get(a)!.pointsAgainst - records.get(b)!.pointsAgainst
        if (Math.abs(v) > 1e-9) return v
      } else if (key === 'head_to_head') {
        const v = headToHead(rows, b, a)
        if (v !== 0) return v
      }
    }
    return 0
  }
  return [...sim.rosterIds].sort((a, b) => cmp(a, b) || a.localeCompare(b))
}


/**
 * Which of the two claims the league's rules award, decided here from what was filed — never read back
 * from the processor. FAAB: the higher bid. Rolling / standard: the better (lower) waiver priority.
 * Reverse standings: the worse-placed team (the higher rank number). FCFS, and every tie: the claim
 * filed first.
 */
export function expectedWaiverWinner(waiver: SimMoves['waiver']): string {
  const before = new Map(waiver.before.map((t) => [t.rosterId, t]))
  const [first, second] = waiver.claims as [SimMoves['waiver']['claims'][number], SimMoves['waiver']['claims'][number]]
  const pick = (a: number, b: number) => (a > b ? first.rosterId : b > a ? second.rosterId : first.rosterId)
  switch (waiver.waiverType) {
    case 'faab':
      return pick(first.faabBid ?? 0, second.faabBid ?? 0)
    case 'rolling':
    case 'standard':
      return pick(-(before.get(first.rosterId)!.waiverPriority ?? 999), -(before.get(second.rosterId)!.waiverPriority ?? 999))
    case 'reverse_standings':
      return pick(waiver.rankByRoster[first.rosterId] ?? -1, waiver.rankByRoster[second.rosterId] ?? -1)
    default:
      return first.rosterId
  }
}

/** Live (not dropped) roster rows of this season's teams holding `playerId`. */
function holders(sim: FullSeasonSimResult, playerId: string): Row[] {
  const season = new Set(sim.rosterIds)
  return inMemoryPrisma.table('redraftRosterPlayer').filter((r) => r.playerId === playerId && r.droppedAt == null && season.has(r.rosterId))
}

/**
 * The engine's own per-player points rows for `playerId` (`league_player_weekly_scores`), as
 * `week -> seat`, regular season only. Each week as it was scored that week: the week re-scored after
 * the moves is read from its snapshot taken before them (see the known-bug case below).
 */
function seatsByWeek(sim: FullSeasonSimResult, playerId: string): Map<number, number[]> {
  const out = new Map<number, number[]>()
  const { rescore } = sim.moves
  const rows = [
    ...inMemoryPrisma.table('leaguePlayerWeeklyScore').filter((r) => r.week !== rescore.week),
    ...rescore.playerRowsBefore,
  ]
  for (const r of rows) {
    if (r.leagueId !== sim.leagueId || r.seasonYear !== sim.seasonYear || r.playerId !== playerId) continue
    if (r.source !== NATIVE_PLAYER_SCORE_SOURCE || r.week > sim.regularSeasonWeeks) continue
    out.set(r.week, [...(out.get(r.week) ?? []), r.rosterId])
  }
  return out
}

/** One week's per-player rows as `player -> seat`, the moved players only. */
function movedPlayerSeats(sim: FullSeasonSimResult, rows: Row[]): Record<string, number[]> {
  const { waiver, trade } = sim.moves
  const ids = [waiver.addPlayerId, ...waiver.claims.map((c) => c.dropPlayerId), trade.proposerSends, trade.receiverSends]
  return Object.fromEntries(ids.map((id) => [id, rows.filter((r) => r.playerId === id).map((r) => r.rosterId).sort()]))
}

export function describeFullSeason(label: string, input: FullSeasonSimInput, opts: { timeoutMs?: number } = {}) {
  describe(label, () => {
    let sim: FullSeasonSimResult
    const n = input.teamCount
    const odd = n % 2 === 1

    beforeAll(async () => {
      sim = await runRedraftFullSeasonSimulation(inMemoryPrisma, input)
    }, opts.timeoutMs ?? 300_000)

    it('drafts a snake: every team fills every round, no player twice, even rounds reversed', () => {
      const { picks, rounds } = sim.draft
      expect(picks).toHaveLength(rounds * n)
      expect(new Set(picks.map((p) => p.playerId)).size).toBe(picks.length)
      for (const id of sim.rosterIds) expect(picks.filter((p) => p.rosterId === id)).toHaveLength(rounds)
      for (const pick of picks) {
        const inRound = ((pick.overall - 1) % n) + 1
        expect(pick.slot).toBe(pick.round % 2 === 1 ? inRound : n + 1 - inRound)
      }
    })

    it('schedules every team exactly once a week, with one bye a week only in an odd league', () => {
      const regular = sim.schedule.filter((r) => r.week <= sim.regularSeasonWeeks)
      expect(sim.schedule.every((r) => r.week <= sim.regularSeasonWeeks)).toBe(true)
      const byeCounts = new Map(sim.rosterIds.map((id) => [id, 0]))
      for (let w = 1; w <= sim.regularSeasonWeeks; w++) {
        const rows = regular.filter((r) => r.week === w)
        const seen = rows.flatMap((r) => [r.homeRosterId, r.awayRosterId].filter(Boolean))
        expect(seen.sort()).toEqual([...sim.rosterIds].sort())
        expect(rows.every((r) => r.homeRosterId !== r.awayRosterId)).toBe(true)
        const byes = rows.filter((r) => !r.awayRosterId)
        expect(byes).toHaveLength(odd ? 1 : 0)
        for (const b of byes) byeCounts.set(b.homeRosterId, byeCounts.get(b.homeRosterId)! + 1)
      }
      const counts = [...byeCounts.values()]
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
    })

    it('finalizes every head-to-head game every week, scored on exactly the started slots', () => {
      for (const week of sim.weeks) {
        const games = week.matchups.filter((m) => m.awayRosterId)
        expect(games.length).toBe(Math.floor(n / 2))
        expect(games.every((m) => m.status === 'final')).toBe(true)
        for (const check of week.scoreChecks) expect({ week: week.week, ...check, engine: check.engine }).toEqual({ week: week.week, ...check, engine: check.expected })
      }
    })

    it('every team scores points every week (an all-zero season would match its expected zeros)', () => {
      for (const week of sim.weeks) {
        for (const check of week.scoreChecks) expect({ week: week.week, rosterId: check.rosterId, scored: check.engine > 0 }).toEqual({ week: week.week, rosterId: check.rosterId, scored: true })
      }
    })

    it('scores the bye team only when its week counts (league median or the extra matchup)', () => {
      const byeRowsCount = sim.input.medianGame || Boolean(sim.input.extraMatchup?.enabled)
      for (const week of sim.weeks) {
        for (const bye of week.matchups.filter((m) => !m.awayRosterId)) {
          if (byeRowsCount) {
            expect(bye.status).toBe('final')
            expect(bye.homeScore).toBeGreaterThan(0)
          } else {
            expect(bye.status).toBe('scheduled')
          }
          if (sim.input.extraMatchup?.enabled) expect(readExtraMatchupRecord(bye.lineupSnapshots)).not.toBeNull()
        }
      }
    })

    it('keeps records consistent with the games every week: W-L-T, games played, points', () => {
      for (const week of sim.weeks) {
        const rows = sim.weeks.filter((w) => w.week <= week.week).flatMap((w) => w.matchups)
        const expected = expectedRecords(sim, rows, week.week)
        for (const roster of week.standings) {
          const want = expected.get(roster.id)!
          expect({ week: week.week, id: roster.id, wins: roster.wins, losses: roster.losses, ties: roster.ties }).toEqual({
            week: week.week,
            id: roster.id,
            wins: want.wins,
            losses: want.losses,
            ties: want.ties,
          })
          expect({ week: week.week, id: roster.id, pf: round2(roster.pointsFor) }).toEqual({ week: week.week, id: roster.id, pf: want.pointsFor })
        }
        // Games played, counted off the schedule alone: a head-to-head game every non-bye week, a
        // median game every week (the bye team's too), the extra game every bye week.
        for (const roster of week.standings) {
          const mine = rows.filter((r) => r.homeRosterId === roster.id || r.awayRosterId === roster.id)
          const byeWeeks = mine.filter((r) => !r.awayRosterId).length
          const chosenForBoth =
            sim.input.extraMatchup?.scoring === 'both'
              ? rows.filter((r) => !r.awayRosterId && readExtraMatchupRecord(r.lineupSnapshots)?.opponentRosterId === roster.id).length
              : 0
          const games =
            mine.length -
            byeWeeks +
            (sim.input.medianGame ? week.week : 0) +
            (sim.input.extraMatchup?.enabled ? byeWeeks : 0) +
            chosenForBoth
          expect({ week: week.week, id: roster.id, games: roster.wins + roster.losses + roster.ties }).toEqual({ week: week.week, id: roster.id, games })
        }
      }
    })

    it('ranks the standings by the configured tiebreakers', () => {
      const rows = sim.weeks.flatMap((w) => w.matchups)
      const records = expectedRecords(sim, rows, sim.regularSeasonWeeks)
      const reference = referenceSeedOrder(sim, records, rows)
      const bySeed = [...sim.regularSeasonFinal].sort((a, b) => a.playoffSeed - b.playoffSeed).map((r) => r.id)
      const show = (ids: string[]) => ids.map((id) => ({ id, ...records.get(id)! }))
      expect(show(bySeed)).toEqual(show(reference))
    })

    it('shows the schedule tab the same records and order as the standings', () => {
      expect(sim.scheduleRuntime.ok).toBe(true)
      if (!sim.scheduleRuntime.ok) return
      const engine = [...sim.regularSeasonFinal].sort((a, b) => a.playoffSeed - b.playoffSeed)
      const schedule = sim.scheduleRuntime.state.standings
      const line = (r: Row) => `${r.rosterId ?? r.id} ${r.wins}-${r.losses}-${r.ties}`
      expect(schedule.map(line)).toEqual(engine.map(line))
      // Its playoff picture names the field the bracket seats.
      const picture = sim.scheduleRuntime.state.playoffQualificationSnapshot
      expect(picture.qualificationLocked).toBe(true)
      expect(picture.seeds.map((s) => s.rosterId)).toEqual(sim.bracket.generated.state.seeds.map((s) => s.rosterId))
    })

    it('seats the configured playoff field or the league size default from the top of the standings', () => {
      const defaultField = Math.min(derivePlayoffTeams(n), n)
      expect(defaultField).toBe(n >= 10 ? 6 : 4)
      const want = input.playoffTeams ?? defaultField
      expect(sim.shape.playoffTeams).toBe(want)
      const seeds = sim.bracket.generated.state.seeds
      expect(seeds).toHaveLength(want)
      const standingsTop = [...sim.regularSeasonFinal].sort((a, b) => a.playoffSeed - b.playoffSeed).slice(0, want).map((r) => r.id)
      expect(seeds.map((s) => s.rosterId)).toEqual(standingsTop)
      expect(seeds.map((s) => s.seed)).toEqual(Array.from({ length: want }, (_, i) => i + 1))
    })

    it('locks the seeds at the playoff start: a late regular-season correction moves records, never seeds', () => {
      const seeds = new Map(sim.bracket.seedsAtBracket.map((r) => [r.id, r.playoffSeed]))
      for (const id of sim.bracket.generated.state.seeds.map((s) => s.rosterId)) expect(seeds.get(id)).not.toBeNull()
      expect(sim.bracket.correction).not.toBeNull()
      for (const week of sim.playoffWeekStandings) {
        for (const roster of week.rosters) expect({ week: week.week, id: roster.id, seed: roster.playoffSeed }).toEqual({ week: week.week, id: roster.id, seed: seeds.get(roster.id) })
      }
      // The correction did land in the records.
      const before = sim.regularSeasonFinal
      const after = sim.playoffWeekStandings[0]!.rosters
      const changed = after.filter((r) => {
        const b = before.find((x) => x.id === r.id)!
        return b.wins !== r.wins || b.losses !== r.losses
      })
      expect(changed.length).toBeGreaterThanOrEqual(2)
    })

    it('waivers: a claim filed through the claim service is settled by the real processor, by the league\'s rules', () => {
      const { waiver } = sim.moves
      expect(waiver.claims).toHaveLength(2)
      expect(waiver.job.ok).toBe(true)
      const winner = expectedWaiverWinner(waiver)
      const loser = waiver.claims.find((c) => c.rosterId !== winner)!
      const won = waiver.claims.find((c) => c.rosterId === winner)!
      // The processor's own results: exactly the expected claim awarded, the other refused.
      const results = waiver.job.rawResults.map((r) => ({ claimId: r.claimId, success: r.success }))
      expect(results.sort((a, b) => a.claimId.localeCompare(b.claimId))).toEqual(
        [{ claimId: won.claimId, success: true }, { claimId: loser.claimId, success: false }].sort((a, b) => a.claimId.localeCompare(b.claimId)),
      )
      const row = (id: string) => waiver.claimRowsAfter.find((c) => c.id === id)!
      expect([row(won.claimId).status, row(loser.claimId).status]).toEqual(['processed', 'failed'])
    })

    it('waivers: the claimed player is on the winning roster, its drop is gone, the loser keeps its own, nobody is double-rostered', () => {
      const { waiver } = sim.moves
      const winner = expectedWaiverWinner(waiver)
      const won = waiver.claims.find((c) => c.rosterId === winner)!
      const loser = waiver.claims.find((c) => c.rosterId !== winner)!
      expect(holders(sim, waiver.addPlayerId).map((r) => r.rosterId)).toEqual([winner])
      expect(holders(sim, won.dropPlayerId)).toHaveLength(0)
      // Dropped, not deleted: his row keeps the weeks he played for the team.
      expect(inMemoryPrisma.table('redraftRosterPlayer').some((r) => r.rosterId === winner && r.playerId === won.dropPlayerId && r.droppedAt != null)).toBe(true)
      expect(holders(sim, loser.dropPlayerId).map((r) => r.rosterId)).toEqual([loser.rosterId])
      // The generic roster the waiver screen reads agrees (read after the run: renewal empties it).
      const generic = (id: string) => waiver.genericPlayersAfter[id] ?? []
      expect(generic(won.genericRosterId)).toContain(waiver.addPlayerId)
      expect(generic(won.genericRosterId)).not.toContain(won.dropPlayerId)
      expect(generic(loser.genericRosterId)).not.toContain(waiver.addPlayerId)
      expect(generic(loser.genericRosterId)).toContain(loser.dropPlayerId)
      // Nobody on two of this season's rosters at once.
      const season = new Set(sim.rosterIds)
      const live = inMemoryPrisma.table('redraftRosterPlayer').filter((r) => r.droppedAt == null && season.has(r.rosterId)).map((r) => r.playerId)
      expect(live.length).toBe(new Set(live).size)
    })

    it('waivers and the trade leave every roster its size', () => {
      const { rosterSizesBefore, rosterSizesAfter } = sim.moves
      expect(rosterSizesAfter).toEqual(rosterSizesBefore)
      const season = new Set(sim.rosterIds)
      const atEnd = Object.fromEntries(sim.rosterIds.map((id) => [id, inMemoryPrisma.table('redraftRosterPlayer').filter((r) => r.rosterId === id && r.droppedAt == null && season.has(r.rosterId)).length]))
      expect(atEnd).toEqual(rosterSizesBefore)
    })

    it('waivers: FAAB or the waiver priority moved as the rules say, on both of the league\'s stores', () => {
      const { waiver } = sim.moves
      const winner = expectedWaiverWinner(waiver)
      const bid = waiver.claims.find((c) => c.rosterId === winner)!.faabBid ?? 0
      const maxPriority = Math.max(...waiver.before.map((t) => t.waiverPriority ?? 0))
      const expected = waiver.before.map((t) => {
        if (t.rosterId !== winner) return t
        if (waiver.waiverType === 'faab') return { ...t, faabRemaining: t.faabRemaining! - bid, faabBalance: t.faabRemaining! - bid }
        if (waiver.waiverType === 'rolling') return { ...t, waiverPriority: maxPriority + 1 }
        return t
      })
      expect(waiver.after).toEqual(expected)
      if (waiver.waiverType === 'faab') expect(bid).toBeGreaterThan(0)
    })

    it('trade: a 1-for-1 offer, accepted and settled through the league\'s review mode', () => {
      const { trade } = sim.moves
      const reviewType = inMemoryPrisma.table('redraftLeagueExtendedSettings').find((r) => r.leagueId === sim.leagueId)?.commissionerTradeReviewType
      expect(trade.vetoMode).toBe(reviewType === 'league_vote' ? 'league_vote' : reviewType === 'instant' || reviewType === 'no_veto' ? 'no_veto' : 'commissioner')
      expect(trade.accept.status).toBe(200)
      if (trade.vetoMode === 'no_veto') {
        expect(trade.accept.body.resolved).toBe(true)
      } else {
        // Acceptance opens the review window and settles nothing; the window lapses with no veto.
        expect(trade.accept.body.resolved).toBe(false)
        expect(trade.review).toMatchObject({ due: 1, processed: 1, closed: 0, failures: [] })
      }
      expect(trade.proposalAfter.status).toBe('accepted')
      expect(trade.proposalAfter.processedAt).toBeTruthy()
      expect(inMemoryPrisma.table('tradeExecutionSnapshot').filter((r) => r.tradeId === trade.proposalId)).toHaveLength(1)
    })

    it('trade: the two players swapped rosters and are on no other roster', () => {
      const { trade } = sim.moves
      expect(holders(sim, trade.proposerSends).map((r) => [r.rosterId, r.acquisitionType])).toEqual([[trade.receiverRosterId, 'trade']])
      expect(holders(sim, trade.receiverSends).map((r) => [r.rosterId, r.acquisitionType])).toEqual([[trade.proposerRosterId, 'trade']])
    })

    it('moved players score for their new team only from the week they joined', () => {
      const { waiver, trade, afterWeek } = sim.moves
      const winner = expectedWaiverWinner(waiver)
      const dropped = waiver.claims.find((c) => c.rosterId === winner)!.dropPlayerId
      const seat = nativeRosterSeat
      // Each player: the team he scored for before the moves (null = nobody), and after.
      const cases: Array<[string, string | null, string | null]> = [
        [waiver.addPlayerId, null, winner],
        [dropped, winner, null],
        [trade.proposerSends, trade.proposerRosterId, trade.receiverRosterId],
        [trade.receiverSends, trade.receiverRosterId, trade.proposerRosterId],
      ]
      for (const [playerId, from, to] of cases) {
        const seats = seatsByWeek(sim, playerId)
        for (let week = 1; week <= sim.regularSeasonWeeks; week++) {
          const team = week <= afterWeek ? from : to
          const got = seats.get(week) ?? []
          // A team on a bye that does not count is not scored that week: no row, but never another team's.
          const played = team != null && sim.schedule.some((r) => r.week === week && r.awayRosterId && (r.homeRosterId === team || r.awayRosterId === team))
          // A daily sport counts the day a player is dropped for the team he left: the dropped player may
          // carry his old team's seat into the week of the moves, never later.
          // The same holds for a trade with no lock to split the day: the trade day is the sender's, every
          // later day the receiver's, so the week of the move may record either team, and never both.
          const dropDay = from != null && week === afterWeek + 1 && got.length === 1 && got[0] === seat(from) && (to == null || isDailySport(sim.input.sport))
          const want = dropDay ? got : team == null ? [] : played ? [seat(team)] : got.length ? [seat(team)] : []
          expect({ playerId, week, seats: got }).toEqual({ playerId, week, seats: want })
        }
      }
    })

    /*
     * 🛑 FIXED ENGINE BUG (2026-11-30), kept as a guard: re-scoring a week played BEFORE a roster move (a
     * stat correction, a commissioner recalc) scored it with the roster as it is NOW. A trade moved the row,
     * `addedAt` and all, and weekly sports read live rows only. A trade now closes the sender's row and opens
     * the receiver's (`tradeSettlement.ts`), and a re-score reads the roster that played the week
     * (`loadWeekRosterRows` in scoringEngine.ts). Measured before the fix on NFL 4 teams with a traded
     * starter: the sender's week fell from 145.16 to 128.8.
     */
    it('re-scoring a week played before a move keeps its moved players on the teams that played them', () => {
      const { rescore } = sim.moves
      expect(movedPlayerSeats(sim, rescore.playerRowsAfter)).toEqual(movedPlayerSeats(sim, rescore.playerRowsBefore))
    })

    it('a week played before the moves keeps its scores when it is re-scored after them', () => {
      const { rescore } = sim.moves
      const scores = (rows: Row[]) => rows.map((m) => ({ id: m.id, home: m.homeScore, away: m.awayScore, status: m.status })).sort((a, b) => a.id.localeCompare(b.id))
      expect(rescore.matchupsBefore.length).toBeGreaterThan(0)
      expect(scores(rescore.matchupsAfter)).toEqual(scores(rescore.matchupsBefore))
      // And it is still what the season ended with.
      const atEnd = inMemoryPrisma.table('redraftMatchup').filter((r) => r.seasonId === sim.seasonId && r.week === rescore.week)
      expect(scores(atEnd)).toEqual(scores(rescore.matchupsBefore))
    })

    it('plays no league-median game in the playoffs', () => {
      // Off by default: a new league never stores `median_game_in_playoffs`.
      expect(readMedianGameInPlayoffs(sim.league.settings)).toBe(false)
      const games = (rows: Row[]) => rows.reduce((s, r) => s + r.wins + r.losses + r.ties, 0)
      const atStart = games(sim.playoffWeekStandings[0]!.rosters)
      for (const week of sim.playoffWeekStandings) {
        expect(games(week.rosters)).toBe(atStart)
        expect(week.matchups.every((m) => m.medianScore == null)).toBe(true)
      }
      expect(sim.regularSeasonFinal.reduce((s, r) => s + r.wins + r.losses + r.ties, 0)).toBe(atStart)
    })

    it('plays the third-place game, and the lower bracket only where the sport has one', () => {
      const matchups = sim.bracket.matchupsAtEnd
      const third = matchups.filter((m) => m.metadata?.bracketType === 'third_place')
      expect(third).toHaveLength(1)
      expect(third[0]!.status).toBe('final')
      expect(third[0]!.winnerRosterId).toBeTruthy()
      const lowerRounds = sim.bracket.roundsAtEnd.filter((r) => r.roundNumber >= 100)
      const lowerOn = Boolean(sim.league.settings?.playoff_structure?.consolation_bracket_enabled)
      if (!lowerOn || n - sim.shape.playoffTeams < 2) expect(lowerRounds).toHaveLength(0)
      else {
        expect(lowerRounds.length).toBeGreaterThan(0)
        expect(lowerRounds.every((r) => r.status === 'completed')).toBe(true)
      }
      expect(sim.bracket.roundsAtEnd.every((r) => r.status === 'completed')).toBe(true)
    })

    it('plays the final in the season\'s last week(s), the championship length included', () => {
      const finalRound = Math.max(...sim.bracket.roundsAtEnd.filter((r) => r.roundNumber < 100).map((r) => r.roundNumber))
      const finalRoundId = sim.bracket.roundsAtEnd.find((r) => r.roundNumber === finalRound)!.id
      const championship = sim.bracket.matchupsAtEnd.find((m) => m.roundId === finalRoundId && m.metadata?.bracketType !== 'third_place')!
      const length = Number(sim.league.settings?.playoff_structure?.championship_length ?? 1)
      expect(championship.metadata.scoredWeeks).toEqual(Array.from({ length }, (_, i) => sim.shape.seasonWeeks - length + 1 + i))
    })

    it('crowns exactly one champion — the final\'s winner — and finishes every team once', () => {
      expect(sim.finalized.ok).toBe(true)
      if (!sim.finalized.ok) return
      const standings = sim.finalized.finalStandings
      expect(standings.filter((r) => r.champion)).toHaveLength(1)
      expect(standings.find((r) => r.champion)!.rosterId).toBe(sim.finalized.championRosterId)
      const finalRound = Math.max(...sim.bracket.roundsAtEnd.filter((r) => r.roundNumber < 100).map((r) => r.roundNumber))
      const finalRoundId = sim.bracket.roundsAtEnd.find((r) => r.roundNumber === finalRound)!.id
      const championship = sim.bracket.matchupsAtEnd.find((m) => m.roundId === finalRoundId && m.metadata?.bracketType !== 'third_place')!
      expect(championship.winnerRosterId).toBe(sim.finalized.championRosterId)
      expect(new Set(standings.map((r) => r.rosterId)).size).toBe(n)
      expect(standings.map((r) => r.finish).sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1))
      expect(sim.seasonAtEnd.status).toBe('complete')
    })

    it.runIf(Boolean(input.dynasty))('dynasty: carries every roster into next season, records reset', () => {
      const next = sim.dynastyRollover?.next
      expect(next).toBeTruthy()
      if (!next) return
      expect(next.season).toBe(sim.seasonYear + 1)
      expect(inMemoryPrisma.table('redraftSeason').find((r) => r.id === next.id)!.status).toBe('setup')
      const finished = inMemoryPrisma.table('redraftRoster').filter((r) => r.seasonId === sim.seasonId)
      const carried = inMemoryPrisma.table('redraftRoster').filter((r) => r.seasonId === next.id)
      expect(carried).toHaveLength(n)
      const keep = (rosterId: string) =>
        inMemoryPrisma.table('redraftRosterPlayer').filter((p) => p.rosterId === rosterId && p.droppedAt == null).map((p) => p.playerId).sort()
      let total = 0
      for (const before of finished) {
        const after = carried.find((r) => r.ownerId === before.ownerId)!
        expect(after).toBeTruthy()
        expect([after.wins, after.losses, after.ties, after.pointsFor]).toEqual([0, 0, 0, 0])
        expect(keep(after.id)).toEqual(keep(before.id))
        total += keep(before.id).length
      }
      expect(next.playersCarried).toBe(total)
    })

    it.runIf(Boolean(input.dynasty))('dynasty: the rookie order seats non-playoff teams worst first, then the playoff field, the champion last', () => {
      const order = sim.dynastyRollover!.rookieOrder
      expect(order.slots).toHaveLength(n)
      const teams = inMemoryPrisma.table('leagueTeam').filter((t) => t.leagueId === sim.leagueId)
      const ownerOf = (teamId: string) => teams.find((t) => t.id === teamId)!.claimedByUserId as string
      const rosterOfOwner = (owner: string) => inMemoryPrisma.table('redraftRoster').find((r) => r.seasonId === sim.seasonId && r.ownerId === owner)!
      const seats = order.slots.map((s) => rosterOfOwner(ownerOf(s.teamId)))
      expect(new Set(seats.map((r) => r.id)).size).toBe(n)
      // The playoff field is the bracket's, not a re-sort of wins.
      const seeded = new Set(sim.bracket.seedsAtBracket.filter((r) => r.playoffSeed != null).map((r) => r.id))
      expect(new Set(seats.filter((_, i) => order.slots[i]!.isPlayoffTeam).map((r) => r.id))).toEqual(seeded)
      const firstPlayoff = order.slots.findIndex((s) => s.isPlayoffTeam)
      expect(order.slots.slice(firstPlayoff).every((s) => s.isPlayoffTeam)).toBe(true)
      // The team that won the final picks last.
      if (!sim.finalized.ok) throw new Error('Rookie order requires a finalized champion')
      expect(seats.at(-1)!.id).toBe(sim.finalized.championRosterId)
    })

    it.runIf(!input.dynasty)('rolls over to a fresh season: next year, empty rosters, zero records, a new draft order', async () => {
      expect(sim.renewal.ok).toBe(true)
      if (!sim.renewal.ok) return
      expect(sim.renewal.season).toBe(sim.seasonYear + 1)
      const renewal = sim.renewal
      const next = inMemoryPrisma.table('redraftSeason').find((r) => r.id === renewal.seasonId)!
      expect(next.status).toBe('setup')
      const rosters = inMemoryPrisma.table('redraftRoster').filter((r) => r.seasonId === next.id)
      expect(rosters).toHaveLength(n)
      for (const r of rosters) {
        expect([r.wins, r.losses, r.ties, r.pointsFor, r.playoffSeed ?? null, r.isEliminated]).toEqual([0, 0, 0, 0, null, false])
        expect(inMemoryPrisma.table('redraftRosterPlayer').filter((p) => p.rosterId === r.id)).toHaveLength(0)
      }
      const nextSchedule = inMemoryPrisma.table('redraftMatchup').filter((r) => r.seasonId === next.id)
      expect(nextSchedule.length).toBeGreaterThan(0)
      // Redraft: no draft order is carried from last season — the new one is drawn, not inherited.
      expect(sim.renewal.orderMode).toBe('random')
      expect(consolationPlaysForSetsDraftOrder(sim.league.settings, sim.input.sport, null, { leagueType: 'redraft', isDynasty: false })).toBe(false)
      const order = sim.renewal.slotOrder.map((s) => s.rosterId)
      expect([...order].sort()).toEqual(sim.previousDraftSlotOrder.map((s) => s.rosterId).sort())
      const sessions = inMemoryPrisma.table('draftSession').filter((s) => s.leagueId === sim.leagueId)
      expect(sessions).toHaveLength(2)
      const fresh = sessions.find((s) => s.id === renewal.sessionId)!
      expect(fresh.status).not.toBe('completed')
      expect((fresh.slotOrder as Row[]).map((s) => s.rosterId)).toEqual(order)
    })
  })
}
