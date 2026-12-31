// @vitest-environment node
/**
 * Whole Big Brother seasons on a real, disposable Postgres: the weekly scores, the rounds, the deadlines, the
 * evictions, the jury, the champion and the offseason, with the clock moved by hand.
 *
 * Run:  RUN_LEAGUE_READINESS_DB=1 DATABASE_URL=postgresql://…@127.0.0.1/readiness vitest run <this file>
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

const enabled = process.env.RUN_LEAGUE_READINESS_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/readiness') throw new Error('Season tests require the disposable local readiness database')
}

/** What the sport's feeds would have said. Everything the game itself does runs for real. */
const feed = vi.hoisted(() => ({
  start: { startWeek: 1, reason: 'sport_not_started' } as { startWeek: number; reason: string },
  refusal: null as string | null,
  points: (_rosterId: string, _week: number): { total: number; best: number } => ({ total: 0, best: 0 }),
}))
vi.mock('@/lib/realtime-events/realtimeEventService', () => ({ publishMatchupLiveTickDebounced: vi.fn() }))
vi.mock('@/lib/redraft/seasonStartWeek', () => ({ resolveSeasonStartWeek: vi.fn(async () => feed.start) }))
vi.mock('@/lib/redraft/weekFinalizer', () => ({ finalizeRedraftWeek: vi.fn(async () => ({ refusal: feed.refusal })) }))
vi.mock('@/lib/redraft/scoringEngine', () => ({
  scoreRosterForWeek: vi.fn(async ({ rosterId, week }: { rosterId: string; week: number }) => {
    const { total, best } = feed.points(rosterId, week)
    return { points: total, playerPoints: [{ playerId: `star-${rosterId}`, points: best, isStarter: true }, { playerId: `bench-${rosterId}`, points: 999, isStarter: false }] }
  }),
}))

import { prisma } from '@/lib/prisma'
import { runBigBrotherAdminAction } from '@/lib/big-brother/BigBrotherAdminService'
import { runAutomation } from '@/lib/big-brother/BigBrotherAutomationService'
import { getBigBrotherWeeklyScores } from '@/lib/big-brother/BigBrotherScores'
import { submitEvictionVote, getEligibleVoterRosterIds } from '@/lib/big-brother/BigBrotherVoteEngine'
import { submitFinaleVote } from '@/lib/big-brother/BigBrotherJuryEngine'
import { setNominations, getFinalNomineeRosterIds } from '@/lib/big-brother/BigBrotherNominationEngine'
import { applyBigBrotherVeto } from '@/lib/big-brother/BigBrotherVetoEngine'
import { transitionPhase } from '@/lib/big-brother/BigBrotherPhaseStateMachine'
import { runNativeBigBrotherWeek } from '@/lib/big-brother/nativeBigBrotherWeek'
import { ensureBigBrotherSeasonStarted } from '@/lib/big-brother/startBigBrotherSeason'
import { readBigBrotherSeasonPlan } from '@/lib/big-brother/seasonPlan'
import { runBigBrotherAutomationTick } from '@/lib/big-brother/automation/tick'

const SEASON = 2026
/** Tuesday 9 AM Eastern after week 1's games: every league week is played and final by its own Tuesday. */
const WEEK_ONE_FINAL = Date.parse('2026-09-15T13:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const leagueIds: string[] = []
const userIds: string[] = []

type House = Awaited<ReturnType<typeof house>>

async function house(size: number, options: { drafted?: boolean; totalWeeks?: number; config?: Record<string, unknown> } = {}) {
  const id = randomUUID()
  const user = await prisma.appUser.create({ data: { email: `${id}@readiness.invalid`, username: `house-${id}` } })
  userIds.push(user.id)
  await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Local integration tests' }, update: {} })
  const league = await prisma.league.create({
    data: { userId: user.id, platform: 'allfantasy', platformLeagueId: id, name: 'Season fixture', season: SEASON, sport: 'NFL', leagueType: 'big_brother', leagueVariant: 'big_brother', lifecycleState: 'in_season', settings: { keep_me: 'untouched' } },
  })
  leagueIds.push(league.id)
  const config = await prisma.bigBrotherLeagueConfig.create({ data: { leagueId: league.id, challengeMode: 'deterministic_score', autoNominationFallback: 'lowest_season_points', juryStartMode: 'after_eliminations', juryStartAfterEliminations: 3, finaleFormat: 'final_2', ...options.config } })
  await prisma.draftSession.create({ data: { leagueId: league.id, status: options.drafted === false ? 'pre_draft' : 'completed', teamCount: size } })
  const season = await prisma.redraftSeason.create({ data: { leagueId: league.id, sport: 'NFL', season: SEASON, status: options.drafted === false ? 'setup' : 'active', totalWeeks: options.totalWeeks ?? 17, playoffStartWeek: (options.totalWeeks ?? 17) + 1, currentWeek: 1 } })
  const teams: Array<{ id: string; redraftId: string; name: string }> = []
  for (let i = 0; i < size; i++) {
    const owner = i === 0 ? user.id : `fixture-${id}-${i}`
    const team = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId: league.id, ownerId: owner, ownerName: `Manager ${i + 1}`, teamName: `House Team ${i + 1}` } })
    const roster = await prisma.roster.create({ data: { leagueId: league.id, platformUserId: owner, redraftRosterId: team.id, waiverPriority: i + 1, playerData: { players: [`star-${team.id}`, `bench-${team.id}`], starters: [`star-${team.id}`] } } })
    await prisma.leagueTeam.create({ data: { leagueId: league.id, externalId: roster.id, teamName: `House Team ${i + 1}`, ownerName: `Manager ${i + 1}`, claimedByUserId: i === 0 ? user.id : null } })
    if (options.drafted !== false) await draftFor(team.id, i)
    teams.push({ id: roster.id, redraftId: team.id, name: `House Team ${i + 1}` })
  }
  return { league, config, season, teams, user }
}

async function draftFor(redraftId: string, i: number) {
  for (const kind of ['star', 'bench']) {
    await prisma.redraftRosterPlayer.create({ data: { rosterId: redraftId, playerId: `${kind}-${redraftId}`, playerName: kind === 'star' ? `Star Player ${i + 1}` : `Bench Player ${i + 1}`, position: 'RB', sport: 'NFL', slotType: kind === 'star' ? 'starter' : 'bench' } })
  }
}

const cycles = (h: House) => prisma.bigBrotherCycle.findMany({ where: { leagueId: h.league.id }, orderBy: { week: 'asc' } })
const planOf = async (h: House) => readBigBrotherSeasonPlan((await prisma.league.findUniqueOrThrow({ where: { id: h.league.id } })).settings)
const messages = async (h: House) => (await prisma.leagueChatMessage.findMany({ where: { leagueId: h.league.id }, orderBy: { createdAt: 'asc' } })).map((m) => m.message)
const at = (ms: number) => vi.setSystemTime(ms)
const tick = (h: House) => runBigBrotherAutomationTick({ forceLeagueId: h.league.id })

/** Week N's games end; the score job runs, then the house clock runs twice a day until the next week ends. */
async function playWeek(h: House, week: number, options: { days?: number; act?: (h: House) => Promise<void> } = {}) {
  const start = WEEK_ONE_FINAL + (week - 1) * 7 * DAY
  at(start)
  const scored = await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: week, currentWeekComplete: true })
  const errors: string[] = []
  for (let day = 0; day < (options.days ?? 7); day++) {
    for (const hour of [0.25, 3.25, 12.25]) {
      at(start + day * DAY + hour * HOUR)
      errors.push(...(await tick(h)).errors)
      await options.act?.(h)
    }
  }
  expect(errors).toEqual([])
  return scored
}

async function clean() {
  for (const id of leagueIds.splice(0)) {
    await prisma.transactionFact.deleteMany({ where: { leagueId: id } })
    await prisma.league.deleteMany({ where: { id } })
  }
  for (const id of userIds.splice(0)) await prisma.appUser.deleteMany({ where: { id } })
}

describe.runIf(enabled)('a Big Brother season on a real database', () => {
  beforeAll(async () => {
    await prisma.$connect()
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(async () => {
    feed.start = { startWeek: 1, reason: 'sport_not_started' }
    feed.refusal = null
    feed.points = () => ({ total: 0, best: 0 })
    await clean()
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma.$disconnect()
  })

  it('finishes by itself when no manager ever acts, and crowns the league champion', async () => {
    const h = await house(8, { totalWeeks: 10 })
    const seat = new Map(h.teams.map((t, i) => [t.redraftId, i]))
    // Team 8 always scores most, team 1 least, and the best single starter belongs to somebody else each week.
    feed.points = (id, week) => ({ total: 100 + seat.get(id)! * 5, best: (seat.get(id)! + week) % 8 })

    let finishedInWeek: number | null = null
    for (let week = 1; week <= 10; week++) {
      await playWeek(h, week)
      if (finishedInWeek == null && (await prisma.leagueChampionship.count({ where: { leagueId: h.league.id } }))) finishedInWeek = week
    }

    const rounds = await cycles(h)
    expect(rounds.map((r) => r.week)).toEqual([1, 2, 3, 4, 5, 6])
    expect(rounds.every((r) => r.evictedRosterId && r.closedAt && r.hohRosterId)).toBe(true)
    // Everybody evicted once, and nobody was evicted while Head of Household.
    expect(new Set(rounds.map((r) => r.evictedRosterId)).size).toBe(6)
    expect(rounds.every((r) => r.evictedRosterId !== r.hohRosterId)).toBe(true)
    // The last round is decided in week 8 of 10, so the jury votes in week 9, one week before the end.
    expect((await planOf(h))?.rounds.at(-1)).toBe(8)
    expect(finishedInWeek).toBe(8)

    const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: h.season.id } })
    expect(season.status).toBe('complete')
    const finale = await prisma.bigBrotherAuditLog.findFirstOrThrow({ where: { leagueId: h.league.id, eventType: 'finale_vote' } })
    const winner = (finale.metadata as { winnerRosterId: string }).winnerRosterId
    const champion = await prisma.leagueChampionship.findFirstOrThrow({ where: { leagueId: h.league.id } })
    expect(champion.teamName).toBe(h.teams.find((t) => t.id === winner)!.name)
    const league = await prisma.league.findUniqueOrThrow({ where: { id: h.league.id } })
    expect(['completed', 'offseason']).toContain(league.lifecycleState)
    expect((league.settings as Record<string, unknown>).keep_me).toBe('untouched')

    // Every evicted team's players are free in the table waivers read, and its own roster is empty.
    for (const round of rounds) {
      const team = h.teams.find((t) => t.id === round.evictedRosterId)!
      expect(await prisma.redraftRosterPlayer.count({ where: { rosterId: team.redraftId, droppedAt: null } })).toBe(0)
      expect((await prisma.redraftRoster.findUniqueOrThrow({ where: { id: team.redraftId } })).isEliminated).toBe(true)
      expect(((await prisma.roster.findUniqueOrThrow({ where: { id: team.id } })).playerData as { players: unknown[] }).players).toEqual([])
    }
    // An evicted team scores nothing after its eviction.
    const first = rounds[0]!.evictedRosterId!
    expect(await prisma.teamWeekResult.count({ where: { leagueId: h.league.id, rosterId: first } })).toBe(1)

    const said = await messages(h)
    expect(said.some((m) => m.startsWith('🏠 The house is open. 8 teams moved in'))).toBe(true)
    expect(said.filter((m) => m.startsWith('🚪')).length).toBe(6)
    expect(said.filter((m) => m.startsWith('🏆')).length).toBe(1)
    // No ids and no machine times in anything the house reads.
    expect(said.join('\n')).not.toMatch(/Roster [0-9a-f]{8}|\d{4}-\d\d-\d\dT/)
    expect(said.join('\n')).not.toMatch(/undefined|null|NaN/)
  }, 900_000)

  it('waits for the draft, and takes back a first round that opened before it', async () => {
    const h = await house(6, { drafted: false })
    at(WEEK_ONE_FINAL - 14 * DAY)
    await prisma.bigBrotherCycle.create({ data: { leagueId: h.league.id, configId: h.config.id, week: 1, phase: 'NOMINATION_OPEN', hohRosterId: h.teams[2]!.id } })
    expect((await tick(h)).errors).toEqual([])
    expect(await cycles(h)).toEqual([])
    expect((await messages(h)).filter((m) => m.includes('opened too early')).length).toBe(1)
    await tick(h)
    expect((await messages(h)).length).toBe(1)
    const refused = await runBigBrotherAdminAction({ leagueId: h.league.id, action: 'start_week_one' })
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('once this league has drafted') })

    await prisma.redraftSeason.update({ where: { id: h.season.id }, data: { status: 'active' } })
    for (const [i, team] of h.teams.entries()) await draftFor(team.redraftId, i)
    // Drafted, but the sport's week cannot be read: guessing week 1 would use games played before the draft.
    feed.start = { startWeek: 1, reason: 'week_unknown' }
    expect((await ensureBigBrotherSeasonStarted(h.league.id)).state).toBe('waiting_for_schedule')
    feed.start = { startWeek: 4, reason: 'week_in_progress' }
    expect(await ensureBigBrotherSeasonStarted(h.league.id)).toMatchObject({ state: 'playing', justStarted: true })
    expect(await ensureBigBrotherSeasonStarted(h.league.id)).toMatchObject({ state: 'playing', justStarted: false })
    const plan = await planOf(h)
    expect(plan).toMatchObject({ startWeek: 4, lastHohWeek: 15, finaleWeek: 16, teams: 6 })
    expect(plan!.rounds).toHaveLength(4)
    expect(plan!.rounds[0]).toBe(4)
    expect((await cycles(h)).map((c) => [c.week, c.phase])).toEqual([[1, 'HOH_OPEN']])
  }, 300_000)

  it('decides round 1 of a league drafted in week 6 on week 6, never on week 1', async () => {
    const h = await house(6)
    feed.start = { startWeek: 6, reason: 'week_in_progress' }
    const seat = new Map(h.teams.map((t, i) => [t.redraftId, i]))
    feed.points = (id) => ({ total: seat.get(id)!, best: 5 - seat.get(id)! })
    at(WEEK_ONE_FINAL + 5 * 7 * DAY)
    // Old scores that belong to nobody in this league's game must not decide anything.
    for (const t of h.teams) await prisma.teamWeekResult.create({ data: { leagueId: h.league.id, season: SEASON, week: 1, rosterId: t.id, totalPoints: t === h.teams[0] ? 500 : 1, status: 'final' } })
    expect((await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: 6 })).outcome).toBe('up_to_date')
    await tick(h)
    expect((await cycles(h))[0]!.hohRosterId).toBeNull()
    expect((await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: 6, currentWeekComplete: true }))).toMatchObject({ outcome: 'week_scored', week: 6 })
    expect((await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: 6, currentWeekComplete: true })).outcome).toBe('up_to_date')
    expect(await getBigBrotherWeeklyScores(h.league.id, 1)).toEqual(Object.fromEntries(h.teams.map((t, i) => [t.id, i])))
    await tick(h)
    expect((await cycles(h))[0]).toMatchObject({ hohRosterId: h.teams[5]!.id, phase: 'NOMINATION_OPEN' })
    expect((await messages(h)).join('\n')).toContain('House Team 6 won Head of Household with 5.0 points in Week 6')
  }, 300_000)

  it('does not score a week that is not final, or skip past it', async () => {
    const h = await house(4)
    at(WEEK_ONE_FINAL + 7 * DAY)
    feed.refusal = 'games_not_final'
    expect(await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: 3 })).toMatchObject({ outcome: 'waiting', week: 1, reason: 'games_not_final' })
    expect(await prisma.teamWeekResult.count({ where: { leagueId: h.league.id } })).toBe(0)
    feed.refusal = null
    expect(await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: 3 })).toMatchObject({ outcome: 'week_scored', week: 2 })
    expect((await prisma.redraftSeason.findUniqueOrThrow({ where: { id: h.season.id } })).currentWeek).toBe(3)
  }, 300_000)

  it('plays a round people take part in: their nominees, their Veto, their votes', async () => {
    const h = await house(8)
    const seat = new Map(h.teams.map((t, i) => [t.redraftId, i]))
    feed.points = (id) => ({ total: 10 * seat.get(id)!, best: seat.get(id) === 0 ? 40 : seat.get(id)! })
    const [a, b, c] = h.teams
    at(WEEK_ONE_FINAL)
    await runNativeBigBrotherWeek({ seasonId: h.season.id, currentFantasyWeek: 1, currentWeekComplete: true })
    await tick(h)
    const round = (await cycles(h))[0]!
    expect(round.hohRosterId).toBe(h.teams[7]!.id)
    expect((await setNominations(round.id, a!.id, b!.id)).ok).toBe(true)
    expect((await transitionPhase(round.id, 'NOMINATION_LOCKED')).ok).toBe(true)
    // The draw and the Veto need nobody, so both happen on the next sweep, and stop at the winner's decision.
    await tick(h)
    let now = (await cycles(h))[0]!
    expect(now.phase).toBe('VETO_DECISION_OPEN')
    // The Head of Household had the most points; the Veto goes to the best single starter instead.
    expect(now.vetoWinnerRosterId).toBe(a!.id)
    expect((await messages(h)).join('\n')).toContain('House Team 1 won the Veto')
    expect((await messages(h)).join('\n')).toContain("Star Player 1's 40.0 points")
    expect((await applyBigBrotherVeto(round.id, a!.id)).ok).toBe(true)
    await transitionPhase(round.id, 'REPLACEMENT_NOMINATION_OPEN')
    // The Head of Household forgets the replacement; the deadline picks the lowest season total that can go up.
    at(WEEK_ONE_FINAL + 2 * DAY)
    await tick(h)
    now = (await cycles(h))[0]!
    expect(now.phase).toBe('VOTING_OPEN')
    expect(new Set(await getFinalNomineeRosterIds(round.id))).toEqual(new Set([b!.id, c!.id]))
    expect(now.voteDeadlineAt!.getTime()).toBeGreaterThan(Date.now() + 11 * HOUR)
    const voters = await getEligibleVoterRosterIds(h.league.id, round.id, true)
    for (const v of voters) expect((await submitEvictionVote(round.id, v, c!.id)).ok).toBe(true)
    await tick(h)
    expect((await cycles(h))[0]!.evictedRosterId).toBeNull()
    at(now.voteDeadlineAt!.getTime() + 60_000)
    await tick(h)
    const after = await cycles(h)
    expect(after[0]!.evictedRosterId).toBe(c!.id)
    expect(after[1]).toMatchObject({ week: 2, phase: 'HOH_OPEN', hohRosterId: null })
    const said = (await messages(h)).find((m) => m.startsWith('🚪'))!
    expect(said).toContain('House Team 3 is evicted with 5 votes.')
    expect(said).toContain('House Team 8 was Head of Household and nominated House Team 1 and House Team 2.')
    expect(said).toContain('House Team 1 won the Veto and saved itself, and House Team 3 went up instead.')
    expect(said).toContain('7 teams left. The top score in Week')
  }, 300_000)

  it('undoes the last eviction with the whole roster, until another team has claimed from it', async () => {
    const h = await house(8)
    const seat = new Map(h.teams.map((t, i) => [t.redraftId, i]))
    feed.points = (id) => ({ total: seat.get(id)!, best: seat.get(id)! })
    await playWeek(h, 1)
    const [first] = await cycles(h)
    const gone = h.teams.find((t) => t.id === first!.evictedRosterId)!
    const undo = () => runBigBrotherAdminAction({ leagueId: h.league.id, action: 'undo_eviction' })

    const claimed = await prisma.redraftRosterPlayer.create({ data: { rosterId: h.teams[7]!.redraftId, playerId: `star-${gone.redraftId}`, playerName: 'Star Player 1', position: 'RB', sport: 'NFL', slotType: 'bench' } })
    expect(await undo()).toMatchObject({ ok: false, error: expect.stringContaining('already joined another team') })
    await prisma.redraftRosterPlayer.delete({ where: { id: claimed.id } })

    expect(await undo()).toMatchObject({ ok: true })
    const [reopened, ...later] = await cycles(h)
    expect(later).toEqual([])
    expect(reopened).toMatchObject({ phase: 'VOTING_OPEN', evictedRosterId: null, closedAt: null })
    expect(await prisma.redraftRosterPlayer.count({ where: { rosterId: gone.redraftId, droppedAt: null } })).toBe(2)
    expect((await prisma.redraftRoster.findUniqueOrThrow({ where: { id: gone.redraftId } })).isEliminated).toBe(false)
    expect(((await prisma.roster.findUniqueOrThrow({ where: { id: gone.id } })).playerData as { players: string[] }).players).toContain(`star-${gone.redraftId}`)
    expect((await messages(h)).some((m) => m.startsWith('↩️') && m.includes(gone.name))).toBe(true)

    // The vote runs again, and once the next Head of Household is decided it can no longer be undone.
    at(Date.now() + 3 * DAY)
    await tick(h)
    expect((await cycles(h))[0]!.evictedRosterId).toBeTruthy()
    const second = (await planOf(h))!.rounds[1]!
    await playWeek(h, second, { days: 1 })
    expect((await cycles(h))[1]!.hohRosterId).toBeTruthy()
    expect(await undo()).toMatchObject({ ok: false, error: expect.stringContaining('already decided') })
  }, 600_000)

  it('fits a season with more teams than weeks: two rounds in a week, then the lowest totals leave', async () => {
    const h = await house(8, { totalWeeks: 6 })
    // Weeks 3 and 4 can decide a round, so four of the six evictions fit and two have to be cuts.
    feed.start = { startWeek: 3, reason: 'week_in_progress' }
    const seat = new Map(h.teams.map((t, i) => [t.redraftId, i]))
    feed.points = (id, week) => ({ total: 50 + seat.get(id)! + week, best: seat.get(id)! })
    for (let week = 3; week <= 6; week++) await playWeek(h, week)
    const rounds = await cycles(h)
    expect(rounds).toHaveLength(6)
    expect(new Set(rounds.map((r) => r.evictedRosterId)).size).toBe(6)
    expect(await prisma.leagueChampionship.count({ where: { leagueId: h.league.id } })).toBe(1)
    const cuts = rounds.filter((r) => !r.hohRosterId)
    expect(cuts.length).toBeGreaterThan(0)
    expect((await messages(h)).filter((m) => m.includes('more teams than weeks left')).length).toBe(cuts.length)
  }, 900_000)

  it('lets the jury decide, and publishes as soon as every juror has voted', async () => {
    const h = await house(5, { totalWeeks: 8, config: { juryStartAfterEliminations: 1, publicVoteTotalsVisibility: 'exact' } })
    const seat = new Map(h.teams.map((t, i) => [t.redraftId, i]))
    feed.points = (id) => ({ total: seat.get(id)!, best: seat.get(id)! })
    let voted = false
    const act = async () => {
      if (voted) return
      const open = await prisma.bigBrotherAuditLog.findFirst({ where: { leagueId: h.league.id, eventType: 'finale_opened' } })
      if (!open) return
      const { finalistRosterIds, juryRosterIds } = open.metadata as { finalistRosterIds: string[]; juryRosterIds: string[] }
      expect(juryRosterIds).toHaveLength(3)
      // The finalist with fewer season points wins on the jury's votes alone.
      const underdog = h.teams.filter((t) => finalistRosterIds.includes(t.id))[0]!
      for (const juror of juryRosterIds) expect((await submitFinaleVote(h.league.id, juror, underdog.id)).ok).toBe(true)
      expect((await runAutomation({ leagueId: h.league.id })).actionTaken).toBe('finale_crowned')
      const champion = await prisma.leagueChampionship.findFirstOrThrow({ where: { leagueId: h.league.id } })
      expect(champion.teamName).toBe(underdog.name)
      expect((await messages(h)).at(-1)).toBe(`🏆 ${underdog.name} wins Big Brother and the league championship. The jury gave them 3 of 3 votes. Congratulations!`)
      voted = true
    }
    for (let week = 1; week <= 7; week++) await playWeek(h, week, { act })
    expect(voted).toBe(true)
  }, 900_000)
})
