/**
 * Plays a whole King of the Hill season on the in-memory database and keeps a record of every week, so a
 * test can check the crown against the league's own numbers.
 *
 * The redraft full-season harness (`redraftFullSeasonHarness.ts`) plays the league: draft, every
 * regular-season week, the week-2 waiver claim and trade, playoffs, champion, renewal. This helper turns
 * that league into a King of the Hill league and, after every week, runs the crown the way the score sync
 * does (`runKingOfTheHillForSeason`), then crowns the champion through the real season-finalize chain.
 *
 * WHAT IT RECORDS, BEFORE THE CROWN RUNS: the week's stored scores, each team's own score worked out
 * without the crown (`scoreRosterForWeek`), the King's roster and every player's points. Those are the
 * inputs a test needs to decide the week for itself and compare.
 *
 * 🛑 The test file must mock `@/lib/prisma` with the in-memory client, as for the harness itself.
 */
import { vi } from 'vitest'
import type { InMemoryPrisma } from './inMemoryPrisma'
import {
  runRedraftFullSeasonSimulation,
  type FullSeasonSimInput,
  type FullSeasonSimResult,
  type SimHookContext,
} from './redraftFullSeasonHarness'
import {
  crownKingOfTheHillChampion,
  readKingOfTheHillHome,
  readKingOfTheHillStatus,
  runKingOfTheHillForSeason,
  type KothHomeView,
  type KothRunResult,
  type KothStatusView,
} from '@/lib/king-of-the-hill/service'
import { readStandingsKing, type StandingsKing } from '@/lib/king-of-the-hill/standingsKing'
import type { KingTradeRisk } from '@/lib/king-of-the-hill/tradeRisk'
import { loadKingTradeRisk } from '@/lib/king-of-the-hill/tradeRiskLoader'
import { KOTH_STATE_KEY, type KothLedgerEntry, type KothSeasonState } from '@/lib/king-of-the-hill/state'
import { readKingOfTheHillRules, type KingOfTheHillRules } from '@/lib/king-of-the-hill/rules'
import { planKothRulesPatch, withKothRulesEdits } from '@/lib/king-of-the-hill/rulesPatch'
import { scoreRosterForWeek, weekRosterAsOf } from '@/lib/redraft/scoringEngine'
import { finalizeSeasonAndEnterOffseason } from '@/lib/redraft/offseason/finalizeSeasonAndEnterOffseason'
import { createClaim } from '@/lib/waiver-wire/claim-service'
import { processLeagueWaiversJob } from '@/lib/automation/jobs/waivers/processLeagueWaiversJob'
import { loadDroppedPlayerHolds, loadDroppedPlayerHoldPolicy } from '@/lib/waiver-wire/dropped-player-waivers'
import { getEffectiveLeagueWaiverSettings } from '@/lib/waiver-wire/settings-service'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'

type Row = Record<string, any>

export type KothPlayerLine = {
  playerId: string; playerName: string; position: string; points: number; isStarter: boolean
  /** He was on this team for the week, not picked up once it was over. */
  played: boolean
}

export type KothWeekLog = {
  week: number
  /** The King while this week was played: the crown as it stood before this week was decided. */
  kingGoingIn: string | null
  /** The week's matchup rows as the league stored them, read before the crown ran. */
  games: Row[]
  /** Each team's score for the week WITHOUT the crown: stat points only, worked out here. */
  baseScores: Record<string, number>
  /** The King's players that week, starters and bench, with their points (the release is chosen from these). */
  kingPlayers: KothPlayerLine[]
  /** The King's player ids on the roster page's copy of his team (`Roster.playerData`), before the crown ran. */
  kingGenericBefore: string[]
  run: KothRunResult
  /** A second run straight after: must decide nothing and change nothing. */
  rerun: KothRunResult
  stateUnchangedByRerun: boolean
  entry: KothLedgerEntry | null
  /** The King going in, right after the crown ran: his active players in both roster copies. */
  kingRosterAfter: { active: string[]; generic: string[] } | null
  /**
   * League home once the week was over: as the King sees it, and where it puts the King's next opponent and
   * someone who runs no team here.
   */
  home: { king: KothHomeView; foe: KothHomeView['viewer']; outsider: KothHomeView['viewer'] }
  /** The team the standings mark as King once the week was over. */
  standings: StandingsKing | null
  /** What a trade graded once the week was over counts against the King. Null: the crown can cost no players. */
  risk: KingTradeRisk | null
}

export type KothPlayoffLog = KothWeekLog & {
  /**
   * Title-bracket games that finished this week, with each side's score without the crown, summed over
   * every week of the round (a round can run two weeks).
   */
  titleGames: Array<{ id: string; roundNumber: number; homeRosterId: string; awayRosterId: string; homeScore: number; awayScore: number; winnerRosterId: string | null; homeBase: number; awayBase: number }>
  /** Teams in the title bracket this round with no game to play: resting on a bye. */
  resting: string[]
}

export type KothBidLog = {
  week: number
  oldKing: string
  /** Players on hold right after the release, with who the hold says dropped them. */
  holds: Array<{ playerId: string; droppedByRosterId: string; until: Date }>
  holdHours: number
  waiverType: string
  claims: Array<{ rosterId: string; genericRosterId: string; addPlayerId: string; dropPlayerId: string | null; faabBid: number }>
  /** FAAB by season-roster id, before any bid and after the run that settles them. */
  faabBefore: Record<string, number>
  faabAfter: Record<string, number>
  /** A waiver run while the hold is still on: nobody may be awarded. */
  ownersWhileHeld: Record<string, string | null>
  /** After the hold has ended and waivers have run. */
  ownersAfter: Record<string, string | null>
  claimRows: Row[]
  /** What each waiver run reported: the one during the hold, then the one after it. */
  jobs: unknown[]
}

export type KothSeasonInput = Omit<FullSeasonSimInput, 'leagueVariant' | 'afterRegularWeek' | 'afterBracketDrawn' | 'afterPlayoffWeek' | 'afterSeasonFinalized'> & {
  /** Creation choices saved on the league (`settings.conceptSetup.kingOfTheHill`). Unset = the format's defaults. */
  setup?: Partial<KingOfTheHillRules>
  /** Run the FAAB scenario on the first dethroning that released at least two players. */
  bidOnReleases?: boolean
  /**
   * Hand the crown to the top seed once the regular season is decided, by rewriting the crown record.
   * A top seed rests in the first playoff round, and no season can be relied on to end with him as King,
   * so this is how the "King on a playoff bye" case is played for certain.
   */
  crownTopSeedForPlayoffs?: boolean
  /**
   * The commissioner saves new rules in League Settings once this week's crown has been decided: the same
   * check and the same write the settings route makes (lib/king-of-the-hill/rulesPatch.ts).
   */
  changeRulesAfterWeek?: { week: number; edits: Record<string, unknown> }
}

export type KothSeasonRun = {
  result: FullSeasonSimResult
  regular: KothWeekLog[]
  playoffs: KothPlayoffLog[]
  /** League home with the bracket drawn and no playoff game played. */
  homeAtBracket: KothWeekLog['home'] | null
  bid: KothBidLog | null
  champion: {
    rosterId: string | null
    finalize: Awaited<ReturnType<typeof finalizeSeasonAndEnterOffseason>>
    /** Asking again must say it is already done and post nothing new. */
    again: Awaited<ReturnType<typeof crownKingOfTheHillChampion>>
    stateAtCrowning: KothSeasonState | null
  } | null
  /** The crown record as it stood when the season ended, before the league was renewed. */
  finalState: KothSeasonState | null
  /** What the league page reads, when the season ended and again after the league was renewed. */
  statusAtEnd: KothStatusView | null
  end: {
    chat: Row[]
    league: Row
    rosters: Row[]
    statusAfterRenewal: KothStatusView | null
    /** The King the standings mark once the league is renewed: in the season just played, and in the new one. */
    standingsAfterRenewal: { played: StandingsKing | null; next: StandingsKing | null }
    /** The crown run on the renewed league's new season, which has not started. */
    newSeasonRun: KothRunResult | null
  }
}

const HOUR_MS = 3_600_000

export async function playKingOfTheHillSeason(db: InMemoryPrisma, input: KothSeasonInput): Promise<KothSeasonRun> {
  const { setup, bidOnReleases, crownTopSeedForPlayoffs, changeRulesAfterWeek, ...sim } = input
  const regular: KothWeekLog[] = []
  const playoffs: KothPlayoffLog[] = []
  let bid: KothBidLog | null = null
  let homeAtBracket: KothWeekLog['home'] | null = null
  let champion: KothSeasonRun['champion'] = null
  let finalState: KothSeasonState | null = null
  let statusAtEnd: KothStatusView | null = null
  /** Title games already seen final, so each playoff week records only the games it scored. */
  const seenFinal = new Set<string>()
  /** Each playoff week's crown-free scores, kept so a round of several weeks can be added up. */
  const playoffBase = new Map<number, Record<string, number>>()

  const state = (leagueId: string): KothSeasonState | null => {
    const row = db.table('specialtyPhaseState').find((r) => r.leagueId === leagueId)
    const raw = row?.metadata?.[KOTH_STATE_KEY]
    return raw ? (JSON.parse(JSON.stringify(raw)) as KothSeasonState) : null
  }
  const activePlayers = (rosterId: string) =>
    db.table('redraftRosterPlayer').filter((r) => r.rosterId === rosterId && r.droppedAt == null)
  const genericOf = (rosterId: string) => db.table('roster').find((r) => r.redraftRosterId === rosterId)!
  const ownerOf = (seasonId: string, playerId: string): string | null => {
    const seasonRosters = new Set(db.table('redraftRoster').filter((r) => r.seasonId === seasonId).map((r) => r.id))
    return db.table('redraftRosterPlayer').find((r) => seasonRosters.has(r.rosterId) && r.playerId === playerId && r.droppedAt == null)?.rosterId ?? null
  }
  const base = async (ctx: SimHookContext, rosterId: string, week: number) =>
    (await scoreRosterForWeek({ leagueId: ctx.leagueId, rosterId, week, seasonYear: ctx.seasonYear })).points

  /** Everything a test needs about the week, read BEFORE the crown runs. */
  const snapshot = async (ctx: SimHookContext, week: number) => {
    const before = state(ctx.leagueId)
    const kingGoingIn = before?.seasonId === ctx.seasonId ? before.king : null
    const games = db.table('redraftMatchup').filter((r) => r.seasonId === ctx.seasonId && r.week === week).map((r) => ({ ...r }))
    const baseScores: Record<string, number> = {}
    for (const rosterId of ctx.rosterIds) baseScores[rosterId] = await base(ctx, rosterId, week)
    let kingPlayers: KothPlayerLine[] = []
    if (kingGoingIn) {
      const scored = await scoreRosterForWeek({
        leagueId: ctx.leagueId, rosterId: kingGoingIn, week, seasonYear: ctx.seasonYear, includeBench: true, collectPlayerPoints: true,
        // The roster that played the week: a player he picked up once it was over scored nothing for him.
        rosterAsOf: weekRosterAsOf(games.find((g) => !g.isMedianMatchup && (g.homeRosterId === kingGoingIn || g.awayRosterId === kingGoingIn)) ?? {}),
      })
      const points = new Map((scored.playerPoints ?? []).map((p) => [p.playerId, p]))
      kingPlayers = activePlayers(kingGoingIn).map((p) => ({
        playerId: p.playerId,
        playerName: p.playerName,
        position: p.position,
        points: points.get(p.playerId)?.points ?? 0,
        isStarter: points.get(p.playerId)?.isStarter ?? false,
        played: points.has(p.playerId),
      }))
    }
    const kingGenericBefore = kingGoingIn ? getRosterPlayerIds(genericOf(kingGoingIn).playerData) : []
    return { kingGoingIn, games, baseScores, kingPlayers, kingGenericBefore }
  }

  /** The season's standings rows, as the endpoint has them: the league page's id beside the season's own. */
  const standingsKing = (leagueId: string, seasonId: string, year: number) =>
    readStandingsKing(leagueId, year, db.table('redraftRoster').filter((r) => r.seasonId === seasonId).map((r) => ({ rosterId: `page-${r.id}`, seasonRosterId: String(r.id) })))

  const readHome = async (ctx: SimHookContext): Promise<KothWeekLog['home']> => {
    const ownerOfTeam = (rosterId: string | null | undefined) => String(db.table('redraftRoster').find((r) => r.id === rosterId)?.ownerId ?? 'no-such-team')
    const king = (await readKingOfTheHillHome(ctx.leagueId, ownerOfTeam(state(ctx.leagueId)?.king)))!
    const foe = king.next?.opponent ? (await readKingOfTheHillHome(ctx.leagueId, ownerOfTeam(king.next.opponent.rosterId)))!.viewer : null
    return { king, foe, outsider: (await readKingOfTheHillHome(ctx.leagueId, 'someone-else'))!.viewer }
  }

  const runTwice = async (ctx: SimHookContext, week: number) => {
    const run = await runKingOfTheHillForSeason(ctx.seasonId)
    const after = JSON.stringify(state(ctx.leagueId))
    const chatAfter = db.table('leagueChatMessage').length
    const rerun = await runKingOfTheHillForSeason(ctx.seasonId)
    const stateUnchangedByRerun = JSON.stringify(state(ctx.leagueId)) === after && db.table('leagueChatMessage').length === chatAfter
    const entry = state(ctx.leagueId)?.entries.find((e) => e.week === week) ?? null
    const kingBefore = entry?.kingBefore ?? null
    const kingRosterAfter = kingBefore
      ? { active: activePlayers(kingBefore).map((p) => p.playerId as string), generic: getRosterPlayerIds(genericOf(kingBefore).playerData) }
      : null
    return { run, rerun, stateUnchangedByRerun, entry, kingRosterAfter }
  }

  /**
   * The released players go to waivers, and the old King may bid like anyone else. Two players, two
   * outcomes: the old King outbids a rival for the first and is outbid for the second.
   */
  const bidOnReleasedPlayers = async (ctx: SimHookContext, week: number, entry: KothLedgerEntry): Promise<KothBidLog> => {
    const oldKing = entry.kingBefore!
    const released = entry.drops.filter((d) => d.status === 'dropped').map((d) => d.playerId)
    const [first, second] = released as [string, string]
    const rivals = ctx.rosterIds.filter((id) => id !== oldKing && id !== entry.kingAfter)
    const [rivalA, rivalB] = rivals as [string, string]
    const settings = await getEffectiveLeagueWaiverSettings(ctx.leagueId)
    const policy = await loadDroppedPlayerHoldPolicy(ctx.leagueId, settings)
    const holds = [...(await loadDroppedPlayerHolds(ctx.leagueId, policy, { playerIds: released })).values()]
      .map((h) => ({ playerId: h.playerId, droppedByRosterId: h.droppedByRosterId, until: h.until }))
    const faab = () => Object.fromEntries(ctx.rosterIds.map((id) => [id, Number(genericOf(id).faabRemaining ?? 0)]))
    const faabBefore = faab()
    const benchOf = (rosterId: string) => activePlayers(rosterId).filter((p) => p.slotType === 'BN').map((p) => p.playerId)
    const plan = [
      { rosterId: oldKing, addPlayerId: first, dropPlayerId: null as string | null, faabBid: 40 },
      { rosterId: rivalA, addPlayerId: first, dropPlayerId: benchOf(rivalA)[0] ?? null, faabBid: 25 },
      { rosterId: oldKing, addPlayerId: second, dropPlayerId: null as string | null, faabBid: 5 },
      { rosterId: rivalB, addPlayerId: second, dropPlayerId: benchOf(rivalB)[0] ?? null, faabBid: 30 },
    ]
    const start = Date.now()
    const holdEnd = Math.max(start, ...holds.map((h) => h.until.getTime()))
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(start + 60_000)
      // The day's roster sync has run: the pool is fresh at the moment of the moves.
      const sport = String(db.table('league').find((r) => r.id === ctx.leagueId)?.sport)
      await db.client.sportsPlayer.updateMany({ where: { sport, source: 'rolling_insights' }, data: { fetchedAt: new Date() } })
      const claims: KothBidLog['claims'] = []
      for (const [i, c] of plan.entries()) {
        vi.setSystemTime(start + (i + 1) * 60_000)
        const generic = genericOf(c.rosterId)
        await createClaim(ctx.leagueId, generic.id, {
          addPlayerId: c.addPlayerId, dropPlayerId: c.dropPlayerId, faabBid: c.faabBid,
          userId: db.table('redraftRoster').find((r) => r.id === c.rosterId)!.ownerId,
        })
        claims.push({ ...c, genericRosterId: generic.id })
      }
      vi.setSystemTime(start + 10 * 60_000)
      const jobs: unknown[] = [await processLeagueWaiversJob({ leagueId: ctx.leagueId, trigger: 'cron', scheduledFor: new Date() })]
      const ownersWhileHeld = Object.fromEntries(released.map((id) => [id, ownerOf(ctx.seasonId, id)]))
      vi.setSystemTime(holdEnd + HOUR_MS)
      jobs.push(await processLeagueWaiversJob({ leagueId: ctx.leagueId, trigger: 'cron', scheduledFor: new Date() }))
      return {
        jobs,
        week,
        oldKing,
        holds,
        holdHours: holds.length ? Math.round((holds[0]!.until.getTime() - start) / HOUR_MS) : 0,
        waiverType: String(settings.normalizedWaiverType),
        claims,
        faabBefore,
        faabAfter: faab(),
        ownersWhileHeld,
        ownersAfter: Object.fromEntries(released.map((id) => [id, ownerOf(ctx.seasonId, id)])),
        claimRows: db.table('waiverClaim').filter((c) => c.leagueId === ctx.leagueId && released.includes(c.addPlayerId)).map((c) => ({ ...c })),
      }
    } finally {
      vi.useRealTimers()
    }
  }

  /**
   * Football weeks here are played on the real clock, moments apart, while the moves between them run on a
   * pretend clock hours or days ahead. Bring what they stamped back to now, so a player added after one week
   * is on the roster before the next is final, as in a real season. (The daily sports date both by the calendar.)
   */
  const settleClock = () => {
    if (sim.sport !== 'NFL' && sim.sport !== 'NCAAF') return
    const now = new Date()
    for (const row of db.table('redraftRosterPlayer')) {
      if (row.addedAt && row.addedAt > now) row.addedAt = now
      if (row.droppedAt && row.droppedAt > now) row.droppedAt = now
    }
  }

  const result = await runRedraftFullSeasonSimulation(db, {
    ...sim,
    beforeSeason: async (ctx) => {
      // `League.waiverHours` defaults to 24 in the schema; the in-memory database applies no defaults.
      await db.client.league.update({ where: { id: ctx.leagueId }, data: { waiverHours: 24 } })
      if (sim.beforeSeason) await sim.beforeSeason(ctx)
    },
    leagueVariant: 'king_of_the_hill',
    extraSettings: {
      ...(sim.extraSettings ?? {}),
      conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', ...(setup ?? {}) } },
    },
    afterRegularWeek: async (ctx) => {
      settleClock()
      const snap = await snapshot(ctx, ctx.week)
      const ran = await runTwice(ctx, ctx.week)
      const log = { week: ctx.week, ...snap, ...ran } as KothWeekLog
      regular.push(log)
      const releasedCount = ran.entry?.drops.filter((d) => d.status === 'dropped').length ?? 0
      if (bidOnReleases && !bid && ran.entry?.outcome === 'dethroned' && releasedCount >= 2) {
        bid = await bidOnReleasedPlayers(ctx, ctx.week, ran.entry)
        settleClock()
      }
      if (changeRulesAfterWeek && ctx.week === changeRulesAfterWeek.week) {
        const league = db.table('league').find((r) => r.id === ctx.leagueId)!
        const plan = planKothRulesPatch(readKingOfTheHillRules(league.settings), changeRulesAfterWeek.edits)
        if (!plan.ok) throw new Error(`rules change refused: ${plan.error}`)
        await db.client.league.update({ where: { id: ctx.leagueId }, data: { settings: withKothRulesEdits(league.settings, plan.edits) } })
      }
      if (crownTopSeedForPlayoffs && ctx.week === ctx.regularSeasonWeeks) {
        const topSeed = db.table('redraftRoster').find((r) => r.seasonId === ctx.seasonId && r.playoffSeed === 1)!.id as string
        const row = db.table('specialtyPhaseState').find((r) => r.leagueId === ctx.leagueId)!
        const record = row.metadata[KOTH_STATE_KEY] as KothSeasonState
        const last = record.entries[record.entries.length - 1]!
        last.kingAfter = topSeed
        if (last.bonus) last.bonus.rosterId = topSeed
        record.king = topSeed
      }
      log.home = await readHome(ctx)
      log.standings = await standingsKing(ctx.leagueId, ctx.seasonId, ctx.seasonYear)
      log.risk = await loadKingTradeRisk(ctx.leagueId)
    },
    afterBracketDrawn: async (ctx) => { homeAtBracket = await readHome(ctx) },
    afterPlayoffWeek: async (ctx) => {
      const snap = await snapshot(ctx, ctx.week)
      playoffBase.set(ctx.week, snap.baseScores)
      const rounds = new Map(db.table('redraftPlayoffRound').filter((r) => r.seasonId === ctx.seasonId).map((r) => [r.id, r]))
      const titleGames: KothPlayoffLog['titleGames'] = []
      for (const m of db.table('redraftPlayoffMatchup').filter((r) => r.seasonId === ctx.seasonId)) {
        const round = rounds.get(m.roundId)
        const type = String(m.metadata?.bracketType ?? 'championship').toLowerCase().replace('-', '_')
        if (!round || round.roundNumber >= 100 || type === 'third_place' || type === 'consolation') continue
        if (!m.homeRosterId || !m.awayRosterId || m.homeScore == null || m.awayScore == null || !m.winnerRosterId || seenFinal.has(m.id)) continue
        seenFinal.add(m.id)
        titleGames.push({
          id: m.id, roundNumber: round.roundNumber, homeRosterId: m.homeRosterId, awayRosterId: m.awayRosterId,
          homeScore: m.homeScore, awayScore: m.awayScore, winnerRosterId: m.winnerRosterId,
          homeBase: snap.baseScores[m.homeRosterId]!, awayBase: snap.baseScores[m.awayRosterId]!,
        })
      }
      const playedRounds = new Set(titleGames.map((g) => g.roundNumber))
      const playing = new Set(titleGames.flatMap((g) => [g.homeRosterId, g.awayRosterId]))
      const resting = [...new Set(db.table('redraftPlayoffMatchup')
        .filter((m) => {
          const round = rounds.get(m.roundId)
          const type = String(m.metadata?.bracketType ?? 'championship').toLowerCase().replace('-', '_')
          return m.seasonId === ctx.seasonId && round && playedRounds.has(round.roundNumber) && type !== 'third_place' && type !== 'consolation'
        })
        .flatMap((m) => [m.homeRosterId, m.awayRosterId])
        .filter((id): id is string => Boolean(id) && !playing.has(id)))]
      const ran = await runTwice(ctx, ctx.week)
      // The round's weeks, as the crown record names them once the round is decided.
      const weeks = ran.entry?.weeks?.length ? ran.entry.weeks : [ctx.week]
      const over = (rosterId: string) => Math.round(weeks.reduce((n, w) => n + (playoffBase.get(w)?.[rosterId] ?? 0), 0) * 100) / 100
      for (const g of titleGames) {
        g.homeBase = over(g.homeRosterId)
        g.awayBase = over(g.awayRosterId)
      }
      playoffs.push({ week: ctx.week, ...snap, ...ran, home: await readHome(ctx), standings: await standingsKing(ctx.leagueId, ctx.seasonId, ctx.seasonYear), risk: await loadKingTradeRisk(ctx.leagueId), titleGames, resting })
    },
    afterSeasonFinalized: async (ctx) => {
      // The production chain: it settles the last round's crown, crowns the champion and opens the offseason.
      const finalize = await finalizeSeasonAndEnterOffseason({ seasonId: ctx.seasonId, leagueId: ctx.leagueId, actorUserId: 'user-1' })
      const stateAtCrowning = state(ctx.leagueId)
      const again = await crownKingOfTheHillChampion({ seasonId: ctx.seasonId, championRosterId: ctx.championRosterId ?? '' })
      champion = { rosterId: ctx.championRosterId, finalize, again, stateAtCrowning }
      finalState = state(ctx.leagueId)
      statusAtEnd = await readKingOfTheHillStatus(ctx.leagueId)
    },
  })

  const newSeason = db.table('redraftSeason').filter((r) => r.leagueId === result.leagueId).sort((a, b) => b.season - a.season)[0]
  const newSeasonRun = newSeason && newSeason.id !== result.seasonId ? await runKingOfTheHillForSeason(newSeason.id) : null
  const end = {
    chat: db.table('leagueChatMessage').filter((m) => m.leagueId === result.leagueId).map((m) => ({ ...m })),
    league: { ...db.table('league').find((r) => r.id === result.leagueId)! },
    rosters: db.table('redraftRoster').filter((r) => r.seasonId === result.seasonId).map((r) => ({ ...r })),
    statusAfterRenewal: await readKingOfTheHillStatus(result.leagueId),
    standingsAfterRenewal: {
      played: await standingsKing(result.leagueId, result.seasonId, result.seasonYear),
      next: newSeason ? await standingsKing(result.leagueId, String(newSeason.id), result.seasonYear + 1) : null,
    },
    newSeasonRun,
  }
  return { result, regular, playoffs, homeAtBracket, bid, champion, finalState, statusAtEnd, end }
}

/** A roster's generic `Roster` player ids (the copy the waiver wire and the roster page read). */
export function genericPlayerIds(db: InMemoryPrisma, redraftRosterId: string): string[] {
  const generic = db.table('roster').find((r) => r.redraftRosterId === redraftRosterId)
  return generic ? getRosterPlayerIds(generic.playerData) : []
}
