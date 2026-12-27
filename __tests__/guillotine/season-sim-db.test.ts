// @vitest-environment node
/**
 * Whole Guilly seasons, all seven sports, against a real PostgreSQL: the league made by the creation
 * wizard's own function, the draft run pick by pick through the draft engine, the season built by the
 * draft-to-season hand-off, and every week chopped by the pass score-sync runs.
 *
 * Only the edges are stubbed: the week finalizer (it reads the game slate and the stat feed), the
 * notification dispatcher, the AI recap writer, and the network (any outbound request fails the run).
 *
 * Runs only when RUN_GUILLOTINE_SEASON_SIM_DB=1 and DATABASE_URL names the disposable local `chopweek`
 * database; skipped everywhere else.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'

const enabled = process.env.RUN_GUILLOTINE_SEASON_SIM_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/chopweek') {
    throw new Error('The season simulation needs the disposable local chopweek database')
  }
}

const edges = vi.hoisted(() => ({
  lastStart: new Map<string, string>(),
  dispatched: [] as Array<{ type: string; userIds: string[] }>,
  network: [] as string[],
}))

vi.mock('@/lib/redraft/weekFinalizer', async (orig) => ({
  ...(await orig<typeof import('@/lib/redraft/weekFinalizer')>()),
  finalizeRedraftWeek: vi.fn(async ({ seasonId, week }: { seasonId: string; week: number }) => ({
    refusal: null,
    finalized: true,
    slate: { lastStartTime: edges.lastStart.get(`${seasonId}:${week}`) ?? null },
  })),
}))
// The roster engine loads its sport modules with a bare `require`, which the test runner cannot follow.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: { type: string; userIds: string[] }) => {
    edges.dispatched.push({ type: p.type, userIds: [...(p.userIds ?? [])] })
    return { ok: true }
  }),
}))
vi.mock('@/lib/ai/providerRouter', () => ({
  routeTextCall: vi.fn(async () => {
    throw new Error('no AI in the season simulation')
  }),
}))

import { prisma } from '@/lib/prisma'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { executeCanonicalLeagueCreation } from '@/lib/league-creation/canonical/executeCanonicalLeagueCreation'
import { getFallbackLeagueCreateOptionsCatalog, getAllowedScoringPresetsFromCatalog } from '@/lib/league-creation/options-catalog'
import { startDraftSession, completeDraftSession, getOrCreateDraftSession } from '@/lib/live-draft-engine/DraftSessionService'
import { submitPick } from '@/lib/live-draft-engine/PickSubmissionService'
import { resolveCurrentOnTheClock } from '@/lib/live-draft-engine/CurrentOnTheClockResolver'
import { resolvePickOwner } from '@/lib/live-draft-engine/PickOwnershipResolver'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { allowedPositionsForSlot } from '@/lib/redraft/lineupValidation'
import { runPostDraftFinalizationArtifacts } from '@/lib/live-draft-engine/postDraftFinalizeArtifacts'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'
import { runNativeGuillotineWeek } from '@/lib/guillotine/nativeGuillotineWeek'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { daysInWindow, dayKey, isDailyLineupScoringEnabled } from '@/lib/redraft/dailyLineups'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { guillotineByeDayKey } from '@/lib/guillotine/byeDayLoad'
import { nominatePlayer, placeBid, resolveAuctionWin } from '@/lib/live-draft-engine/auction/AuctionEngine'
import { fillAutoDraftBoard } from '@/lib/live-draft-engine/autoDraftFill'
import { getTeamMetadataForSport } from '@/lib/sport-teams/SportTeamMetadataRegistry'
import { saveGuillotineAdvanced } from '@/lib/guillotine/guillotineAdvancedSettings'
import { firstChopWeekAfterDraft } from '@/lib/guillotine/draftWeekFloor'
import { isBestBallGuillotine } from '@/lib/guillotine/guillotineBestBall'
import { convertImportedLeagueInPlace } from '@/lib/league/convertImportedLeagueInPlace'
import { renewRedraftLeague } from '@/lib/redraft/offseason/renewRedraftLeague'

const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const
type Sport = (typeof SPORTS)[number]
const out = (row: Record<string, unknown>) => appendFileSync(process.env.SIM_OUT ?? 'sim-out.jsonl', JSON.stringify(row) + '\n')

const made: { leagues: string[]; users: string[] } = { leagues: [], users: [] }

/**
 * The simulation's own players and stat lines, from this run or an earlier one that was stopped. The auto draft's
 * pool uses the same ids every run, so a stat line left behind would score for whoever drafts that player next.
 */
async function purgeSimulationPlayers() {
  const mine = { OR: [{ playerId: { startsWith: 'sim-' } }, { playerId: { startsWith: 'simauto-' } }] }
  await prisma.playerWeeklyScore.deleteMany({ where: mine })
  await prisma.playerDailyScore.deleteMany({ where: mine })
  await prisma.adpDataRecord.deleteMany({ where: { playerId: { startsWith: 'simauto-' } } })
  await prisma.sportsPlayer.deleteMany({ where: { id: { startsWith: 'simauto-' } } })
  await prisma.playerIdentityMap.deleteMany({ where: { sleeperId: { startsWith: 'sim-' } } })
}

/** A league is made and drafted before its season starts: a daily sport only counts a player on days he was rostered. */
const preseason = (sport: string) => new Date(sport === 'MLB' ? '2026-02-01T16:00:00Z' : '2026-08-01T16:00:00Z')

async function createLeague(sport: Sport, opts: { draftType?: string; teamCount?: number; conceptSetup?: Record<string, unknown>; at?: Date } = {}) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(opts.at ?? preseason(sport))
  const owner = 'sim-' + randomUUID()
  made.users.push(owner)
  await prisma.appUser.create({ data: { id: owner, username: owner, email: owner + '@example.invalid' } })
  const presets = getAllowedScoringPresetsFromCatalog(getFallbackLeagueCreateOptionsCatalog(), 'guillotine', sport) as unknown as Array<string | { id: string }>
  const scoringPreset = typeof presets[0] === 'string' ? presets[0] : presets[0]?.id
  const body = {
    concept: 'guillotine', sport, draftType: opts.draftType ?? 'snake', teamCount: opts.teamCount ?? 12, scoringPreset,
    leagueName: `Sim ${sport}`, language: 'en', tradeReviewMode: 'commissioner',
    ...(sport === 'SOCCER' ? { soccerPipeline: 'mls' } : {}),
    ...(opts.conceptSetup ? { conceptSetup: opts.conceptSetup } : {}),
  }
  const validated = validateCreatePayload(body as never, {})
  if (!validated.ok) throw Error(`${sport}: creation refused ` + JSON.stringify(validated.errors))
  // The whole creation flow the wizard's request runs: the league, then its after-create setup.
  const created = await executeCanonicalLeagueCreation({ appUserId: owner, body: validated.data })
  if (!created.ok) throw Error(`${sport}: creation failed ` + JSON.stringify(created.response))
  const leagueId = String((created.response as { league?: { id?: string } }).league?.id ?? '')
  if (!leagueId) throw Error(`${sport}: creation returned no league id ` + JSON.stringify(created.response).slice(0, 300))
  made.leagues.push(leagueId)
  return { leagueId, owner }
}

/** Starters first (one concrete position per starting spot), then the bench, cycling the same positions. */
function positionPlan(sport: string, settings: unknown, rounds: number): string[] {
  const cfg = resolveRedraftRosterConfig(sport, settings)
  const starters: string[] = []
  for (const [slot, count] of cfg.starterCapacities) {
    const allowed = allowedPositionsForSlot(sport, slot)
    for (let i = 0; i < count; i++) starters.push(allowed[i % Math.max(1, allowed.length)] ?? slot)
  }
  const distinct = [...new Set(starters)]
  const plan = [...starters]
  for (let i = 0; plan.length < rounds; i++) plan.push(distinct[i % distinct.length]!)
  return plan.slice(0, rounds)
}

/** The whole draft, one pick at a time, through the same call a manager's pick and the pick clock make. */
async function runDraft(leagueId: string, sport: Sport) {
  const started = await startDraftSession(leagueId)
  if (!started.ok) throw Error(`${sport}: the draft would not start: ${JSON.stringify(started)}`)
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
  // The newest draft: a renewed league has last season's on file too, and its players must not share ids with it.
  const first = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: { createdAt: 'desc' } })
  const plan = positionPlan(sport, league.settings, first.rounds)
  const tag = first.id.slice(0, 8)
  let made = 0
  for (;;) {
    const session = await prisma.draftSession.findUniqueOrThrow({ where: { id: first.id }, include: { picks: { orderBy: { overall: 'asc' } } } })
    // The engine closes the draft itself when the last pick lands.
    if (session.status === 'completed' && made > 0) break
    if (session.status !== 'in_progress') throw Error(`${sport}: the draft left in_progress at pick ${made + 1}: ${session.status}`)
    const slotOrder = session.slotOrder as never
    const current = resolveCurrentOnTheClock({
      totalPicks: session.rounds * session.teamCount,
      picks: session.picks.map((p) => ({ overall: p.overall, playerName: p.playerName, position: p.position, pickMetadata: p.pickMetadata ?? null })),
      teamCount: session.teamCount,
      draftType: session.draftType as 'snake' | 'linear' | 'auction',
      thirdRoundReversal: session.thirdRoundReversal,
      reversalRound: session.reversalRound ?? null,
      slotOrder,
    })
    if (!current) break
    const owner = resolvePickOwner(current.round, current.slot, slotOrder, (session.tradedPicks ?? []) as never)
    const rosterId = owner?.rosterId ?? current.rosterId
    const mine = session.picks.filter((p) => p.rosterId === rosterId).length
    const position = plan[mine] ?? plan[plan.length - 1]!
    const result = await submitPick({
      leagueId, rosterId, source: 'auto', expectedOverall: current.overall,
      playerId: `sim-${tag}-${current.overall}`, playerName: `Sim ${sport} ${current.overall}`, position, team: `T${(current.overall % 30) + 1}`,
    })
    if (!result.success) throw Error(`${sport}: pick ${current.overall} (${position}) refused: ${result.error} ${result.code ?? ''}`)
    made += 1
  }
  const completed = await completeDraftSession(leagueId)
  return { picks: made, completed, plan }
}

const STAT_KEYS = ['pass_yds', 'rush_yds', 'rec_yds', 'pts', 'points', 'reb', 'ast', 'goals', 'assists', 'shots', 'sog', 'saves', 'hits', 'runs', 'rbi', 'hr',
  'strikeouts', 'k', 'ip', 'innings_pitched', 'wins', 'fg_made', 'fgm', 'xp_made', 'tackles', 'sacks', 'ints', 'minutes', 'clean_sheets', 'tot_tackles',
  'def_td', 'pts_allow', 'fg', 'xpm', 'pat_made', 'tkl', 'solo', 'int', 'ff', 'blk', 'stl', 'threes', 'three_pm', 'sb', 'bb', 'so', 'w', 'sv', 'g', 'a']

type WeekLog = { week: number; outcome: string; reason?: string; chopped: string[]; expected?: string; scores?: Record<string, number>; note?: string; /** Teams alive that week, weakest first. */ rank?: string[] }

/**
 * Every week of the season through the pass score-sync runs. Team strength is fixed by draft slot (team 1 weakest),
 * so the harness knows which surviving team must be chopped each week before the engine says so.
 */
type SimSchedule = { steps: Array<{ fromWeek: number; chops: number }>; overrides: Record<number, number> }

/** `bestBall`: every team's points sit on a BENCH player, and its set starters score in the opposite order, so only the
 *  best possible lineup chops the right team. Read from the set lineup, the strongest team would go first. */
async function runSeason(leagueId: string, sport: Sport, opts: { byeDayTrap?: boolean; schedule?: SimSchedule; draftedAt?: Date; bestBall?: boolean } = {}) {
  // The harness's own reading of the schedule it set: an exact week wins, else the latest step, else one a week.
  const plannedChops = (week: number): number | null => {
    if (!opts.schedule) return null
    if (week in opts.schedule.overrides) return opts.schedule.overrides[week]!
    let n = 1
    for (const step of [...opts.schedule.steps].sort((a, b) => a.fromWeek - b.fromWeek)) if (step.fromWeek <= week) n = step.chops
    return n
  }
  const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId }, orderBy: { season: 'desc' } })
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { sport: true, settings: true } })
  const scorer = buildLeagueStatScorer({ ...league, season: season.season } as never)
  const daily = isDailyLineupScoringEnabled(league.settings, String(league.sport))
  const rosters = await prisma.redraftRoster.findMany({ where: { seasonId: season.id }, orderBy: { id: 'asc' } })
  await prisma.redraftRosterPlayer.updateMany({ where: { rosterId: { in: rosters.map((r) => r.id) } }, data: { addedAt: opts.draftedAt ?? preseason(sport) } })
  const players = await prisma.redraftRosterPlayer.findMany({ where: { rosterId: { in: rosters.map((r) => r.id) } } })
  // One scoring starter per team: the first starter whose position has a stat this league's rules pay for.
  const star = new Map<string, { playerId: string; sport: string; key: string; per: number }>()
  const decoy = new Map<string, { playerId: string; sport: string; key: string; per: number }>()
  const unpaid: string[] = []
  const onBench = (p: { slotType: string }) => ['BN', 'BENCH', 'IR', 'TAXI'].includes(String(p.slotType).toUpperCase())
  // A team defense or kicker is scored on its own stat lines, so the team's points go on a regular player.
  const special = (pos: string) => ['DEF', 'DST', 'K'].includes(String(pos).toUpperCase())
  const paid = (p: (typeof players)[number]) => {
    const key = special(p.position) ? undefined : STAT_KEYS.find((k) => (scorer ? scorer({ [k]: 10 }, p.position) : 0) > 0)
    return key ? { playerId: p.playerId, sport: p.sport, key, per: scorer!({ [key]: 10 }, p.position) / 10 } : null
  }
  for (const r of rosters) {
    if (opts.bestBall) {
      const team = players.filter((p) => p.rosterId === r.id)
      const benched = team.filter(onBench).map(paid).find(Boolean)
      const starting = team.filter((p) => !onBench(p)).map(paid).find(Boolean)
      if (benched && starting) { star.set(r.id, benched); decoy.set(r.id, starting) } else unpaid.push(r.id)
      continue
    }
    const mine = players.filter((p) => p.rosterId === r.id && !onBench(p))
    for (const p of [...mine.filter((x) => !special(x.position)), ...mine.filter((x) => special(x.position))]) {
      const key = STAT_KEYS.find((k) => (scorer ? scorer({ [k]: 10 }, p.position) : 0) > 0)
      if (key) { star.set(r.id, { playerId: p.playerId, sport: p.sport, key, per: scorer!({ [key]: 10 }, p.position) / 10 }); break }
    }
    if (!star.has(r.id)) unpaid.push(r.id)
  }
  const name = (id: string) => `team${rosters.findIndex((r) => r.id === id) + 1}`
  // In best ball a set starter may also make the best lineup, adding up to one point per team in the league. The gap
  // between two teams has to be wider than that, or a 12-team league can rightly chop the second weakest.
  const gap = opts.bestBall ? 2 * rosters.length : 10
  const strength = new Map(rosters.map((r, i) => [r.id, 100 + i * gap]))
  const log: WeekLog[] = []
  let stuck = 0
  // A league drafted mid-season: the app's own rule says which week it may first chop, and the season starts there.
  const firstWeek = opts.draftedAt ? (await firstChopWeekAfterDraft({ leagueId, sport: season.sport, season: season.season, redraftSeasonId: season.id })) ?? 1 : 1
  for (let week = firstWeek; week <= season.totalWeeks + 3 && stuck < 2; week++) {
    const alive = (await prisma.redraftRoster.findMany({ where: { seasonId: season.id, isEliminated: false }, select: { id: true } })).map((r) => r.id)
    const window = daily ? resolveDailySportWeekWindow(String(league.sport), season.season, week) : null
    const days = window ? daysInWindow(window) : []
    const byeKey = await guillotineByeDayKey({ leagueId, sport: league.sport, settings: league.settings, season: season.season, week }).catch(() => null)
    const playDay = [...days].reverse().find((d) => dayKey(d) !== byeKey) ?? null
    const byeDate = days.find((d) => dayKey(d) === byeKey) ?? null
    const ranked = [...alive].sort((a, b) => strength.get(a)! - strength.get(b)!)
    const weakest = ranked[0]!
    const planned = plannedChops(week)
    const expectedIds = planned == null ? [weakest] : ranked.slice(0, Math.min(planned, Math.max(0, alive.length - 1)))
    for (const id of opts.bestBall ? alive : []) {
      const d = decoy.get(id)
      if (!d) continue
      const stats = { [d.key]: Math.round((rosters.length - rosters.findIndex((r) => r.id === id)) / d.per) }
      await prisma.playerWeeklyScore.create({ data: { playerId: d.playerId, sport: d.sport, week, season: season.season, stats, isFinalized: true } })
      if (playDay) await prisma.playerDailyScore.create({ data: { playerId: d.playerId, sport: d.sport, season: season.season, week, scoringDay: playDay, stats, gamesPlayed: 1, gamesStarted: 1, isFinalized: true } })
    }
    for (const id of alive) {
      const st = star.get(id)
      if (!st) continue
      const stats = { [st.key]: Math.round(strength.get(id)! / st.per) }
      await prisma.playerWeeklyScore.upsert({
        where: { playerId_week_season_sport: { playerId: st.playerId, week, season: season.season, sport: st.sport } },
        create: { playerId: st.playerId, sport: st.sport, week, season: season.season, stats, isFinalized: true }, update: { stats },
      })
      if (playDay) {
        await prisma.playerDailyScore.create({ data: { playerId: st.playerId, sport: st.sport, season: season.season, week, scoringDay: playDay, stats, gamesPlayed: 1, gamesStarted: 1, isFinalized: true } })
      }
      // The bye day's games count for no one: a monster line there must not save the weakest team.
      if (opts.byeDayTrap && byeDate && id === weakest) {
        await prisma.playerDailyScore.create({ data: { playerId: st.playerId, sport: st.sport, season: season.season, week, scoringDay: byeDate, stats: { [st.key]: 100000 }, gamesPlayed: 1, gamesStarted: 1, isFinalized: true } })
      }
    }
    const lastStart = window ? new Date(window.end.getTime()) : new Date(Date.UTC(season.season, 8, 6 + week * 7, 17))
    edges.lastStart.set(`${season.id}:${week}`, lastStart.toISOString())
    const now = new Date(lastStart.getTime() + 9 * 86_400_000)
    // The calendar moves with the season: the engine reads the real clock for the stat-correction wait.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    let result: Awaited<ReturnType<typeof runNativeGuillotineWeek>> | null = null
    let thrown: string | undefined
    // Up to three passes a week, as the five-minute sync would make: a week may need one pass to seal and one to chop.
    for (let pass = 0; pass < 3; pass++) {
      try {
        result = await runNativeGuillotineWeek(
          { seasonId: season.id, currentFantasyWeek: week, currentWeekComplete: true },
          opts.draftedAt ? { now: () => now } : { now: () => now, firstChopWeekAfterDraft: async () => null },
        )
      } catch (e) {
        thrown = e instanceof Error ? e.message.slice(0, 400) : String(e)
        break
      }
      if (result.outcome !== 'waiting' && result.outcome !== 'locked') break
    }
    if (!result) { log.push({ week, outcome: 'threw', reason: thrown, chopped: [], expected: expectedIds.map(name).join(',') }); break }
    log.push({
      week, outcome: result.outcome, reason: result.reason, chopped: (result.choppedRedraftRosterIds ?? []).map(name),
      expected: expectedIds.map(name).join(','), note: [result.week != null && result.week !== week ? `engine week ${result.week}` : '', byeKey ? `bye ${byeKey}` : ''].filter(Boolean).join(' '),
      rank: ranked.map(name),
    })
    if (result.outcome === 'season_complete') break
    stuck = ['waiting', 'refused', 'locked'].includes(result.outcome) ? stuck + 1 : 0
  }
  vi.useRealTimers()
  const left = await prisma.redraftRoster.findMany({ where: { seasonId: season.id, isEliminated: false }, select: { id: true } })
  const after = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: season.id } })
  const champion = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { lifecycleState: true } as never })
  return { daily, unpaid: unpaid.length, statKeys: [...new Set([...star.values()].map((s) => s.key))], log, survivors: left.map((r) => name(r.id)), status: after.status, totalWeeks: season.totalWeeks, seasonYear: season.season, firstWeek, teams: rosters.length, league: champion }
}

/** The commissioner enters every pick of an offline draft; otherwise the same board as a live snake draft. */
async function runOfflineDraft(leagueId: string, sport: Sport, owner: string) {
  const before = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
  const started = before.status === 'pre_draft' ? await startDraftSession(leagueId) : { ok: true as const }
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
  const plan = positionPlan(sport, league.settings, before.rounds)
  const tag = leagueId.slice(0, 8)
  let made = 0
  let lastError = ''
  for (;;) {
    const session = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, include: { picks: { orderBy: { overall: 'asc' } } } })
    if (session.status === 'completed') break
    const slotOrder = session.slotOrder as never
    const current = resolveCurrentOnTheClock({
      totalPicks: session.rounds * session.teamCount,
      picks: session.picks.map((p) => ({ overall: p.overall, playerName: p.playerName, position: p.position, pickMetadata: p.pickMetadata ?? null })),
      teamCount: session.teamCount, draftType: session.draftType as 'snake', thirdRoundReversal: session.thirdRoundReversal,
      reversalRound: session.reversalRound ?? null, slotOrder,
    })
    if (!current) break
    const rosterId = resolvePickOwner(current.round, current.slot, slotOrder, (session.tradedPicks ?? []) as never)?.rosterId ?? current.rosterId
    const mine = session.picks.filter((p) => p.rosterId === rosterId).length
    const position = plan[mine] ?? plan[plan.length - 1]!
    const result = await submitPick({
      leagueId, rosterId, source: 'commissioner', madeByUserId: owner, expectedOverall: current.overall,
      playerId: `sim-${tag}-${current.overall}`, playerName: `Sim ${sport} ${current.overall}`, position, team: `T${(current.overall % 30) + 1}`,
    })
    if (!result.success) { lastError = `pick ${current.overall} (${position}) refused: ${result.error} ${result.code ?? ''}`; break }
    made += 1
  }
  const completed = await completeDraftSession(leagueId)
  return { picks: made, completed, started, statusBefore: before.status, lastError }
}

/** Nominate, sometimes a rival bid, sell: every lot through the auction engine's own calls. */
async function runAuctionDraft(leagueId: string, sport: Sport) {
  const started = await startDraftSession(leagueId)
  if (!started.ok) return { picks: 0, completed: false, started, lastError: 'the auction would not start' }
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
  const first = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
  const plan = positionPlan(sport, league.settings, first.rounds)
  const slots = (first.slotOrder as unknown as Array<{ rosterId: string }>).map((s) => s.rosterId)
  const total = first.rounds * first.teamCount
  const filled = new Map<string, number>()
  const tag = leagueId.slice(0, 8)
  let sold = 0
  let refusals = 0
  let rivalWins = 0
  let fullTeamNominations = 0
  const fullTeamBidRefusals: string[] = []
  let wonByFullTeam = 0
  let lastError = ''
  for (let lot = 0; lot < total * 2 && sold < total && refusals < 25; lot++) {
    const session = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
    if (session.status === 'completed') break
    const state = (session.auctionState ?? {}) as Record<string, unknown>
    void state
    // The turn rotates through every team, full or not (the engine skips nobody in a regular auction). A full team
    // nominates for the others: a team with room is the buyer, and bids over the nominator's opening dollar.
    const room = (r: string) => (filled.get(r) ?? 0) < first.rounds
    let nominator = ''
    let position = ''
    let buyer: string | undefined
    let nom: { success: boolean; error?: string; code?: string } = { success: false, error: 'no team could nominate' }
    for (const candidate of [...slots.filter(room), ...slots.filter((r) => !room(r))]) {
      buyer = room(candidate) ? candidate : slots.find(room)
      if (!buyer) break
      position = plan[filled.get(buyer) ?? 0] ?? plan[plan.length - 1]!
      nom = await nominatePlayer(leagueId, { playerName: `Sim ${sport} A${lot}`, position, team: `T${(lot % 30) + 1}`, playerId: `sim-${tag}-a${lot}` }, candidate, { autoMinimumBid: true })
      if (nom.success) { nominator = candidate; break }
      if (!/not the current nominator/i.test(String(nom.error))) break
    }
    if (!nom.success) { refusals += 1; lastError = `lot ${lot}: nomination of ${position} refused: ${nom.code ?? ''} ${nom.error ?? ''}`; continue }
    if (!room(nominator)) {
      fullTeamNominations += 1
      const bid = await placeBid(leagueId, buyer!, 2).catch((e: unknown) => ({ success: false, error: String(e) }))
      if (!bid.success) fullTeamBidRefusals.push(String(bid.error).slice(0, 120))
    }
    // A rival with the same next need outbids the nominator on some lots, so prices are set by bidding too.
    const rival = room(nominator) && lot % 5 === 0 ? slots.find((r) => r !== nominator && room(r) && plan[filled.get(r) ?? 0] === position) : undefined
    if (rival) await placeBid(leagueId, rival, 2).catch(() => undefined)
    const win = (await resolveAuctionWin(leagueId, { force: true })) as { success: boolean; winnerRosterId?: string; error?: string }
    if (!win.success || !win.winnerRosterId) { refusals += 1; lastError = `lot ${lot}: ${win.error ?? 'no winner'}`; continue }
    sold += 1
    if (win.winnerRosterId !== nominator) rivalWins += 1
    if (!room(win.winnerRosterId)) wonByFullTeam += 1
    filled.set(win.winnerRosterId, (filled.get(win.winnerRosterId) ?? 0) + 1)
  }
  const completed = await completeDraftSession(leagueId)
  const end = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
  return { picks: sold, total, completed, refusals, rivalWins, fullTeamNominations, wonByFullTeam, fullTeamBidRefusals: fullTeamBidRefusals.slice(0, 3), lastError, budgets: (end.auctionState as { budgets?: unknown } | null)?.budgets ?? null }
}

/** A player pool in the database, then the engine drafts every seat by itself (the "auto" draft type). */
async function runAutoDraft(leagueId: string, sport: Sport) {
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true, season: true, scoring: true } as never }) as unknown as { settings: unknown; season: number | null; scoring: string | null }
  const session = await prisma.draftSession.findFirstOrThrow({ where: { leagueId } })
  const plan = positionPlan(sport, league.settings, session.rounds)
  const positions = [...new Set(plan)]
  const teams = getTeamMetadataForSport(sport).map((t) => t.abbreviation.toUpperCase()).filter(Boolean)
  const perPosition = session.teamCount * 6
  const pool = positions.flatMap((position, pi) => Array.from({ length: perPosition }, (_, i) => ({
    id: `simauto-${sport.toLowerCase()}-${position.toLowerCase()}-${i + 1}`, name: `Auto ${position} Player${pi}x${i + 1}`, position,
    team: teams.length ? teams[(i * 7 + pi) % teams.length]! : 'FA', adp: i * positions.length + pi + 1,
  })))
  await prisma.sportsPlayer.createMany({
    skipDuplicates: true,
    data: pool.map((p) => ({ id: p.id, sport, externalId: p.id, name: p.name, position: p.position, team: p.team, ...(sport === 'NFL' ? { sleeperId: p.id } : {}), ...(sport === 'SOCCER' ? { age: 24 } : {}), source: sport === 'SOCCER' ? 'rolling_insights' : 'simulation', status: sport === 'SOCCER' ? 'ACT' : 'ACTIVE', fetchedAt: new Date(), expiresAt: new Date('2030-01-01T00:00:00Z') })) as never,
  })
  const year = Math.min(Number(league.season ?? new Date().getUTCFullYear()), new Date().getUTCFullYear())
  const scorings = [...new Set(['ppr', 'halfPPR', 'standard', String(league.scoring ?? '').trim()].filter(Boolean))]
  await prisma.adpDataRecord.createMany({
    skipDuplicates: true,
    data: (['redraft', 'dynasty'] as const).flatMap((format) => scorings.flatMap((scoring) => pool.map((p) => ({ sport, format, scoring, playerId: p.id, playerName: p.name, position: p.position, team: p.team, adp: p.adp, week: 1, season: year, source: 'sleeper' })))) as never,
  })
  const started = await startDraftSession(leagueId)
  let outcome: Awaited<ReturnType<typeof fillAutoDraftBoard>> | null = null
  let picks = 0
  for (let guard = 0; guard < 20; guard++) {
    outcome = await fillAutoDraftBoard(leagueId, { maxPicks: session.rounds * session.teamCount, deadlineAt: Date.now() + 600_000 })
    picks += outcome.picks
    if (outcome.completed || outcome.picks === 0) break
  }
  return { picks, completed: Boolean(outcome?.completed), started, stopped: outcome?.stopped, pool: pool.length }
}

/**
 * The live hand-off from a full board to the season (lib/live-draft-engine/finalizationJob.ts): completing the draft
 * queues one job and runs it; this runs it again the way recovery does, then says why when the season is not ready.
 */
async function finishDraft(leagueId: string) {
  await runPostDraftFinalizationArtifacts(leagueId)
  const session = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER, select: { id: true } })
  const job = await prisma.draftFinalization.findUnique({ where: { sessionId: session.id }, select: { state: true, step: true, issue: true, attempt: true } })
  expect(job).toMatchObject({ state: 'ready', issue: null })
  return job
}

/** The commissioner's "start next season", then its draft, in the August before it. */
async function renewAndDraft(leagueId: string, owner: string, seasonYear: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${seasonYear}-08-01T16:00:00Z`))
  const renewed = await renewRedraftLeague(leagueId, owner, { draftOrder: 'random' })
  if (!renewed.ok) throw Error('the next season would not start: ' + JSON.stringify(renewed))
  expect(renewed.season).toBe(seasonYear)
  const draft = await runDraft(leagueId, 'NFL')
  expect(draft.completed).toBe(true)
  await finishDraft(leagueId)
}

/**
 * An eight-team Sleeper best ball Guilly league the way an import leaves one: provider team ids, no draft on file, a
 * one-week season row still marked `in_season`, and (once finished) every team but the winner emptied and marked out.
 */
async function seedSleeperBestBallGuilly(status: 'complete' | 'pre_draft') {
  const owner = 'sim-' + randomUUID()
  const tag = randomUUID().slice(0, 8)
  made.users.push(owner)
  await prisma.appUser.create({ data: { id: owner, username: owner, email: owner + '@example.invalid' } })
  const league = await prisma.league.create({ data: {
    userId: owner, platform: 'sleeper', platformLeagueId: `sim-${tag}`, name: `Sim Sleeper ${tag}`, season: 2026, sport: 'NFL', leagueType: 'guillotine',
    bestBallMode: true, status, leagueSize: 8, playoffTeams: 0, lastSyncedAt: new Date(), syncStatus: 'synced',
    settings: {
      roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX', 'FLEX', 'SUPER_FLEX', 'BN', 'BN', 'BN', 'BN', 'BN'], reserve_slots: 0,
      best_ball: true, sleeper_league_type: 3, conceptRules: { concept: 'guillotine' },
      scoringSettings: { rules: { rec: 0.5, pass_td: 4, pass_yd: 0.04, rush_yd: 0.1, rush_td: 6, rec_yd: 0.1, rec_td: 6 } },
    },
  } })
  made.leagues.push(league.id)
  const season = await prisma.redraftSeason.create({ data: { leagueId: league.id, sport: 'NFL', season: 2026, status: 'in_season', totalWeeks: 1, playoffStartWeek: 0, currentWeek: 1 } })
  for (let seat = 1; seat <= 8; seat++) {
    const holds = status === 'complete' && seat === 1 ? [`sim-${tag}-held`] : []
    for (const id of holds) await prisma.playerIdentityMap.create({ data: { sport: 'NFL', sleeperId: id, canonicalName: 'Sim Held', normalizedName: 'sim held', position: 'QB', currentTeam: 'KC' } })
    await prisma.leagueTeam.create({ data: { leagueId: league.id, externalId: String(seat), platformUserId: `sl-${tag}-${seat}`, claimedByUserId: seat === 1 ? owner : null, teamName: `Team ${seat}`, ownerName: `provider ${seat}`, isCommissioner: seat === 1 } })
    const rr = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId: league.id, ownerId: `sl-${tag}-${seat}`, ownerName: `provider ${seat}`, teamName: `Team ${seat}`, isEliminated: status === 'complete' && seat > 1 } })
    await prisma.roster.create({ data: { leagueId: league.id, platformUserId: `sl-${tag}-${seat}`, redraftRosterId: rr.id, playerData: { source_provider: 'sleeper', source_team_id: String(seat), players: holds, starters: holds } } })
    await prisma.redraftRosterPlayer.createMany({ data: holds.map((playerId) => ({ rosterId: rr.id, playerId, playerName: 'Sim Held', position: 'QB', sport: 'NFL', slotType: 'starter', acquisitionType: 'imported' })) })
  }
  return { leagueId: league.id, owner }
}

/** One champion, a finished season, and every chop the team (or teams) the harness expected that week. */
function expectCleanSeason(run: Awaited<ReturnType<typeof runSeason>>, opts: { checkEachChop?: boolean | 'weakest' } = {}) {
  expect(run.survivors).toHaveLength(1)
  expect(run.status).toBe('complete')
  expect(run.log.filter((w) => ['refused', 'threw'].includes(w.outcome))).toEqual([])
  if (opts.checkEachChop === 'weakest') {
    // However many the league's own schedule chops that week, they are the lowest scorers still alive.
    const wrong = run.log.filter((w) => w.chopped.length > 0 && [...w.chopped].sort().join(',') !== [...(w.rank ?? [])].slice(0, w.chopped.length).sort().join(','))
    expect(wrong).toEqual([])
  } else if (opts.checkEachChop !== false) {
    const wrong = run.log.filter((w) => w.chopped.length > 0 && [...w.chopped].sort().join(',') !== String(w.expected ?? '').split(',').filter(Boolean).sort().join(','))
    expect(wrong).toEqual([])
  }
}

describe.runIf(enabled)('Guilly season simulation: creation, draft room, every weekly chop', () => {
  beforeAll(async () => {
    await prisma.$connect()
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Season sim' }, update: {} })
    await purgeSimulationPlayers()
    const real = globalThis.fetch
    vi.stubGlobal('fetch', async (input: unknown, init?: unknown) => {
      const url = String((input as { url?: string })?.url ?? input)
      if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) return real(input as never, init as never)
      edges.network.push(url.split('?')[0]!)
      throw new Error('the season simulation makes no outbound requests')
    })
  })
  afterAll(async () => {
    if (process.env.SIM_KEEP !== '1') {
      for (const id of made.leagues) await prisma.league.deleteMany({ where: { id } }).catch(() => undefined)
      for (const id of made.users) await prisma.appUser.deleteMany({ where: { id } }).catch(() => undefined)
      await purgeSimulationPlayers().catch(() => undefined)
    }
    await prisma.$disconnect()
  }, 300_000)

  it.each(SPORTS)('%s: a snake draft, then the season', async (sport) => {
    const { leagueId } = await createLeague(sport)
    const draft = await runDraft(leagueId, sport)
    const sync = await finishDraft(leagueId)
    const season = await prisma.redraftSeason.findFirst({ where: { leagueId } })
    const rosters = await prisma.redraftRoster.findMany({ where: { leagueId }, select: { id: true, isEliminated: true } })
    const players = await prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId } }, select: { slotType: true, rosterId: true } })
    const slotMix: Record<string, number> = {}
    for (const p of players) slotMix[p.slotType] = (slotMix[p.slotType] ?? 0) + 1
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { playoffStartWeek: true, playoffTeams: true, lifecycleState: true } as never })
    const created = (await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })).settings as Record<string, any>
    const bracket = {
      playoff_team_count: created.playoff_team_count, playoffSettings: { playoffTeams: created.playoffSettings?.playoffTeams, playoff_team_count: created.playoffSettings?.playoff_team_count, playoffStartWeek: created.playoffSettings?.playoffStartWeek, playoff_start_week: created.playoffSettings?.playoff_start_week },
      playoff_structure: { playoff_team_count: created.playoff_structure?.playoff_team_count, playoff_start_week: created.playoff_structure?.playoff_start_week, total_rounds: created.playoff_structure?.total_rounds },
    }
    out({ stage: 'S', what: `${sport} bracket in settings after creation`, bracket })
    out({
      stage: 'A', sport, draft: { picks: draft.picks, completed: draft.completed, plan: draft.plan.join(',') },
      sync, season: season && { status: season.status, totalWeeks: season.totalWeeks, playoffStartWeek: season.playoffStartWeek, currentWeek: season.currentWeek, sport: season.sport },
      rosters: rosters.length, players: players.length, slotMix, league, network: [...new Set(edges.network)],
    })
    expect(draft.completed).toBe(true)
    expect(season).toBeTruthy()
    const run = await runSeason(leagueId, sport, { byeDayTrap: true })
    out({ stage: 'B', sport, ...run })
    expectCleanSeason(run)
    // No playoffs: the bracket would open only after the last week of the season.
    expect(season!.playoffStartWeek).toBeGreaterThan(season!.totalWeeks)
    expect(rosters).toHaveLength(12)
    // No playoffs by default, in the settings as well as the columns.
    expect(Number(bracket.playoff_team_count ?? 0)).toBe(0)
    expect(Number(bracket.playoffSettings.playoffTeams ?? 0)).toBe(0)
    expect(Number(bracket.playoffSettings.playoff_team_count ?? 0)).toBe(0)
  }, 3_600_000)
  const ROOMS = SPORTS.flatMap((sport) => (['auction', 'offline', 'auto'] as const).map((kind) => [sport, kind] as const))
  it.each(ROOMS)('%s draft room: %s', async (sport, kind) => {
    const { leagueId, owner } = await createLeague(sport, { draftType: kind })
    const draft = kind === 'auction' ? await runAuctionDraft(leagueId, sport) : kind === 'offline' ? await runOfflineDraft(leagueId, sport, owner) : await runAutoDraft(leagueId, sport)
    const session = await prisma.draftSession.findFirst({ where: { leagueId }, select: { status: true, draftType: true, rounds: true, teamCount: true } })
    const sync = draft.completed ? await finishDraft(leagueId) : null
    const season = await prisma.redraftSeason.findFirst({ where: { leagueId } })
    const players = await prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId } }, select: { slotType: true, rosterId: true } })
    const perTeam: Record<string, number> = {}
    for (const p of players) perTeam[p.rosterId] = (perTeam[p.rosterId] ?? 0) + 1
    const sizes = Object.values(perTeam)
    out({ stage: 'D', sport, kind, draft, session, sync, season: season && { status: season.status, totalWeeks: season.totalWeeks, playoffStartWeek: season.playoffStartWeek }, players: players.length, teamSizes: [Math.min(...sizes, 999), Math.max(...sizes, 0)] })
    expect(draft.completed).toBe(true)
    expect(season).toBeTruthy()
    // Every team leaves the draft room with a full roster, however the players got there.
    expect(sizes).toHaveLength(12)
    expect(new Set(sizes).size).toBe(1)
    const run = await runSeason(leagueId, sport)
    out({ stage: 'B', sport: `${sport} ${kind}`, ...run })
    expectCleanSeason(run)
  }, 3_600_000)
  it('NFL chop schedule: a double chop, a pause week, a triple chop, then two a week', async () => {
    const { leagueId, owner } = await createLeague('NFL')
    const draft = await runDraft(leagueId, 'NFL')
    await finishDraft(leagueId)
    const schedule: SimSchedule = { overrides: { 2: 2, 4: 0, 6: 3 }, steps: [{ fromWeek: 8, chops: 2 }] }
    // The commissioner's own save. A custom schedule is a paid rule, so a free league is refused here; the
    // schedule is then written the way that save writes it, to exercise the weekly engine all the same.
    const saved = await saveGuillotineAdvanced(leagueId, owner, schedule)
    if (!saved.ok) {
      const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
      await prisma.league.update({ where: { id: leagueId }, data: { settings: { ...(league.settings as object), guillotine_advanced: { ...schedule, immunity: 'off', faab: { mode: 'unchanged', amount: 0 } } } as never } })
    }
    out({ stage: 'S', what: 'schedule save', saved, draftCompleted: draft.completed })
    const run = await runSeason(leagueId, 'NFL', { schedule })
    out({ stage: 'B', sport: 'NFL schedule', ...run })
    expectCleanSeason(run)
    // The pause week chopped nobody, and the double and triple weeks chopped two and three.
    expect(run.log.find((w) => w.week === 4)?.outcome).toBe('no_chop')
    expect(run.log.find((w) => w.week === 2)?.chopped).toHaveLength(2)
    expect(run.log.find((w) => w.week === 6)?.chopped).toHaveLength(3)
  }, 3_600_000)

  it.each([
    ['NFL', 12],
    ['NBA', 8],
    ['MLB', 8],
    ['NHL', 8],
    ['NCAAF', 8],
    ['NCAAB', 8],
    ['SOCCER', 8],
  ] as const)('%s best ball: every chop is decided by the best possible lineup', async (sport, teamCount) => {
    const { leagueId } = await createLeague(sport, { teamCount, conceptSetup: { guillotineBestBall: true } })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    expect(isBestBallGuillotine(league)).toBe(true)
    // A Guilly league keeps best ball in its settings: the column would make it a Best Ball league everywhere else.
    expect(league.bestBallMode).not.toBe(true)
    await runDraft(leagueId, sport)
    await finishDraft(leagueId)
    const run = await runSeason(leagueId, sport, { bestBall: true, byeDayTrap: true })
    out({ stage: 'B', sport: `${sport} best ball`, ...run })
    expect(run.unpaid).toBe(0)
    expectCleanSeason(run)
  }, 3_600_000)

  it('NFL best ball: a second season starts, and its chops land on the new season', async () => {
    const { leagueId, owner } = await createLeague('NFL', { teamCount: 8, conceptSetup: { guillotineBestBall: true } })
    await runDraft(leagueId, 'NFL')
    await finishDraft(leagueId)
    const first = await runSeason(leagueId, 'NFL', { bestBall: true })
    expectCleanSeason(first)
    const champions = await prisma.leagueChampionship.findMany({ where: { leagueId } })
    expect(champions).toHaveLength(1)
    await renewAndDraft(leagueId, owner, first.seasonYear + 1)
    const second = await runSeason(leagueId, 'NFL', { bestBall: true })
    out({ stage: 'B', sport: 'NFL best ball season 2', ...second })
    expect(second.seasonYear).toBe(first.seasonYear + 1)
    expectCleanSeason(second)
    expect(await prisma.leagueChampionship.count({ where: { leagueId } })).toBe(2)
  }, 3_600_000)

  it('a finished Sleeper best ball Guilly league switches here, starts its next season, and chops to a champion', async () => {
    const { leagueId, owner } = await seedSleeperBestBallGuilly('complete')
    await convertImportedLeagueInPlace(prisma, { leagueId, userId: owner })
    await renewAndDraft(leagueId, owner, 2027)
    const run = await runSeason(leagueId, 'NFL', { bestBall: true })
    out({ stage: 'B', sport: 'NFL best ball from Sleeper', ...run })
    expect(run).toMatchObject({ seasonYear: 2027, unpaid: 0, teams: 8 })
    expectCleanSeason(run)
    // Last season was won on Sleeper: the only champion AllFantasy records is this season's.
    expect((await prisma.leagueChampionship.findMany({ where: { leagueId } })).map((c) => c.season)).toEqual([2027])
  }, 3_600_000)

  it('a Sleeper best ball Guilly league that has not drafted switches here, drafts, and chops to a champion', async () => {
    const { leagueId, owner } = await seedSleeperBestBallGuilly('pre_draft')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(preseason('NFL'))
    await convertImportedLeagueInPlace(prisma, { leagueId, userId: owner })
    const { session } = await getOrCreateDraftSession(leagueId)
    // 10 starters and 5 bench spots: enough rounds to fill every spot.
    expect(session.rounds).toBe(15)
    expect((await runDraft(leagueId, 'NFL')).completed).toBe(true)
    await finishDraft(leagueId)
    expect(await prisma.redraftSeason.count({ where: { leagueId } })).toBe(1)
    const run = await runSeason(leagueId, 'NFL', { bestBall: true })
    out({ stage: 'B', sport: 'NFL best ball from Sleeper, undrafted', ...run })
    expect(run).toMatchObject({ seasonYear: 2026, unpaid: 0, teams: 8 })
    expectCleanSeason(run)
  }, 3_600_000)

  it('NFL with 20 teams: more teams than chop weeks', async () => {
    const { leagueId } = await createLeague('NFL', { teamCount: 20 })
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
    const draft = await runDraft(leagueId, 'NFL')
    await finishDraft(leagueId)
    out({ stage: 'S', what: '20 teams', advanced: (league.settings as Record<string, unknown>).guillotine_advanced ?? null, picks: draft.picks })
    const run = await runSeason(leagueId, 'NFL')
    out({ stage: 'B', sport: 'NFL 20 teams', ...run })
    // Creation plans the extra chops itself, so the harness checks only that the season reaches one champion.
    expectCleanSeason(run, { checkEachChop: false })
  }, 3_600_000)
  it.each([
    ['NBA, drafted six weeks in', 'NBA', '2026-12-01T16:00:00Z'],
    // Before 8 March, when a new NBA league starts next season instead (leagueCreationSeason.ts).
    ['NBA, drafted with six weeks left', 'NBA', '2027-02-23T16:00:00Z'],
    ['NHL, drafted mid-season', 'NHL', '2026-12-10T16:00:00Z'],
    // Before 23 August, MLB's own rollover day: two-week chop periods and a league sized to the weeks left.
    ['MLB, drafted in August', 'MLB', '2026-08-10T16:00:00Z'],
  ] as const)('late start: %s', async (_label, sport, date) => {
    const draftedAt = new Date(date)
    const { leagueId } = await createLeague(sport, { at: draftedAt })
    const seatsAtCreation = await prisma.roster.count({ where: { leagueId } })
    const draft = await runDraft(leagueId, sport)
    await finishDraft(leagueId)
    const season = await prisma.redraftSeason.findFirstOrThrow({ where: { leagueId } })
    const floor = await firstChopWeekAfterDraft({ leagueId, sport: season.sport, season: season.season, redraftSeasonId: season.id })
    // The five-minute sync runs within minutes of the draft, long before the next week opens. That first pass is what
    // saves the draft floor as the league's first chop week, which the bye day and every page then read.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(draftedAt)
    const firstPass = await runNativeGuillotineWeek({ seasonId: season.id, currentFantasyWeek: Math.max(1, (floor ?? 1) - 1), currentWeekComplete: false }, { now: () => draftedAt })
    const config = await prisma.guillotineLeagueConfig.findUnique({ where: { leagueId }, select: { eliminationStartWeek: true, eliminationEndWeek: true } })
    const run = await runSeason(leagueId, sport, { draftedAt, byeDayTrap: true })
    out({ stage: 'S', what: `late start ${sport} ${date.slice(0, 10)}`, seasonYear: season.season, seatsAtCreation, teamsDrafted: run.teams, picks: draft.picks, firstChopWeek: floor, firstPass: firstPass.outcome, savedFirstChopWeek: config?.eliminationStartWeek, lastChopWeek: config?.eliminationEndWeek, totalWeeks: season.totalWeeks })
    out({ stage: 'B', sport: `${sport} late ${date.slice(0, 10)}`, ...run })
    // Nobody is chopped on a week played before the draft, and the league still ends with one champion.
    expect(floor).toBeGreaterThan(1)
    expect(config?.eliminationStartWeek).toBe(floor)
    expect(run.log.filter((w) => w.chopped.length > 0).every((w) => w.week >= floor!)).toBe(true)
    expectCleanSeason(run, { checkEachChop: 'weakest' })
  }, 3_600_000)
})
