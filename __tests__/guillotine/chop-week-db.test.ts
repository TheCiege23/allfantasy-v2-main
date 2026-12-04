// @vitest-environment node
/**
 * A Guilly season, chop week by chop week, against a real PostgreSQL — the chop the way score-sync
 * runs it (`runNativeGuillotineWeek`), with nothing in between mocked: the league config, the season
 * shell, scoring from the players' stat lines, the tiebreak, the elimination engine, the chop audit and
 * its row lock, the roster release, the standings flags, the automation locks and the season finish.
 *
 * Only the edges are stubbed: the week finalizer (it reads the game slate and the stat feed), the
 * notification dispatcher (it would push and email), and the AI recap writer.
 *
 * ⚠ WHY THIS EXISTS. Every other chop test mocks the database, so each one proves its own module
 * against the module it imagines next door. The bugs this league has actually had were BETWEEN
 * modules — two id spaces that did not line up, a score table nothing wrote, two replicas chopping the
 * same week, a duplicate elimination row with nothing to stop it. Here the modules meet for real.
 *
 * Runs only when RUN_GUILLOTINE_CHOP_WEEK_DB=1 and DATABASE_URL names the disposable local `chopweek`
 * database (.github/workflows/guillotine-chop-week-db.yml); skipped everywhere else.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

const enabled = process.env.RUN_GUILLOTINE_CHOP_WEEK_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/chopweek') {
    throw new Error('The chop-week test needs the disposable local chopweek database')
  }
}

const edges = vi.hoisted(() => ({
  lastKickoff: new Map<number, string>(),
  /** The week the sport is on, as the season-week service would say it (the manual run asks it). */
  fantasyWeek: 2,
  dispatched: [] as Array<{ type: string; userIds: string[]; title: string; dedupePrefix?: string }>,
}))

vi.mock('@/lib/redraft/weekFinalizer', async (orig) => ({
  ...(await orig<typeof import('@/lib/redraft/weekFinalizer')>()),
  // The week's games are final and its stats are in: what the finalizer decides from the slate.
  finalizeRedraftWeek: vi.fn(async ({ week }: { week: number }) => ({
    refusal: null,
    finalized: true,
    slate: { lastStartTime: edges.lastKickoff.get(week) ?? null },
  })),
}))
vi.mock('@/lib/season-week', async (orig) => ({
  ...(await orig<typeof import('@/lib/season-week')>()),
  // The sport's calendar is an edge: it reads the game slate. Only the manual run asks it here.
  resolveSeasonWeekForRedraftSeason: vi.fn(async () => ({ ok: true, phase: 'regular', fantasyWeek: edges.fantasyWeek, sportWeekComplete: false })),
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: { type: string; userIds: string[]; title: string; dedupePrefix?: string }) => {
    edges.dispatched.push({ type: p.type, userIds: [...p.userIds].sort(), title: p.title, dedupePrefix: p.dedupePrefix })
    return { ok: true }
  }),
}))
vi.mock('@/lib/ai/providerRouter', () => ({
  routeTextCall: vi.fn(async () => {
    throw new Error('no AI in the chop-week test')
  }),
}))

import { prisma } from '@/lib/prisma'
import { runNativeGuillotineWeek } from '@/lib/guillotine/nativeGuillotineWeek'
import { runElimination } from '@/lib/guillotine/GuillotineEliminationEngine'
import { releaseChoppedRosters } from '@/lib/guillotine/GuillotineRosterReleaseEngine'
import { upsertGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
import { runGuillotineHandler } from '@/lib/specialty-automation/handlers/guillotineHandler'
import { loadChopUndoState, undoLatestChop } from '@/lib/guillotine/chopUndoService'
import { redistributeChoppedFaab } from '@/lib/guillotine/faabOnChopApply'

const SEASON = 2026
/** Each week's Monday night kickoff; the chop waits a day past it for stat corrections. */
const KICKOFF: Record<number, string> = {
  1: '2026-09-15T00:15:00.000Z',
  2: '2026-09-22T00:15:00.000Z',
  3: '2026-09-29T00:15:00.000Z',
}
const afterWeek = (week: number) => new Date(new Date(KICKOFF[week]!).getTime() + 2 * 24 * 3600_000)

type Team = { name: string; starter: number[]; bench: number[] }
/**
 * Passing yards for each team's quarterback (starter) and its benched quarterback, per week. Points
 * come from the league's own scoring of those stat lines, not from this table.
 */
const TEAMS: Team[] = [
  { name: 'Axes', starter: [300, 280, 310], bench: [100, 100, 100] },
  { name: 'Blades', starter: [150, 290, 120], bench: [100, 100, 100] },
  { name: 'Cleavers', starter: [250, 160, 260], bench: [100, 100, 100] },
  { name: 'Daggers', starter: [200, 240, 200], bench: [100, 100, 100] },
]

const created = { leagueIds: [] as string[], userIds: [] as string[], playerIds: [] as string[] }

async function league(teams: Team[] = TEAMS, opts: { platform?: string; settings?: Record<string, unknown> } = {}) {
  const tag = randomUUID().slice(0, 8)
  const users = []
  for (let i = 0; i < teams.length; i++) {
    users.push(await prisma.appUser.create({ data: { email: `chop-${tag}-${i}@chopweek.invalid`, username: `chop-${tag}-${i}` } }))
  }
  created.userIds.push(...users.map((u) => u.id))
  await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Chop-week test' }, update: {} })
  const lg = await prisma.league.create({
    data: {
      userId: users[0]!.id, platform: opts.platform ?? 'allfantasy', platformLeagueId: `chop-${tag}`, name: `Chop Week ${tag}`,
      season: SEASON, sport: 'NFL', leagueType: 'guillotine', leagueVariant: 'guillotine', guillotineMode: true,
      ...(opts.settings ? { settings: opts.settings } : {}),
    },
  })
  created.leagueIds.push(lg.id)
  await prisma.guillotineLeagueConfig.create({
    data: {
      leagueId: lg.id, eliminationStartWeek: 1, eliminationEndWeek: 17, teamsPerChop: 1,
      correctionWindow: 'after_stat_corrections', statCorrectionHours: 24, rosterReleaseTiming: 'next_waiver_run',
    },
  })
  const season = await prisma.redraftSeason.create({
    data: { leagueId: lg.id, sport: 'NFL', season: SEASON, status: 'active', totalWeeks: 17, playoffStartWeek: 15, currentWeek: 1 },
  })
  const rosters: Array<{ redraftId: string; rosterId: string; userId: string; name: string }> = []
  for (let i = 0; i < teams.length; i++) {
    const t = teams[i]!
    const user = users[i]!
    const rr = await prisma.redraftRoster.create({
      data: { seasonId: season.id, leagueId: lg.id, ownerId: user.id, ownerName: user.username, teamName: t.name },
    })
    const qb = `chop-${tag}-qb-${i}`
    const backup = `chop-${tag}-qb2-${i}`
    created.playerIds.push(qb, backup)
    await prisma.redraftRosterPlayer.createMany({
      data: [
        { rosterId: rr.id, playerId: qb, playerName: `${t.name} QB`, position: 'QB', sport: 'NFL', slotType: 'QB' },
        { rosterId: rr.id, playerId: backup, playerName: `${t.name} QB2`, position: 'QB', sport: 'NFL', slotType: 'BN' },
      ],
    })
    for (let w = 0; w < t.starter.length; w++) {
      await prisma.playerWeeklyScore.createMany({
        data: [
          { playerId: qb, sport: 'NFL', week: w + 1, season: SEASON, stats: { pass_yds: t.starter[w]! }, isFinalized: true },
          { playerId: backup, sport: 'NFL', week: w + 1, season: SEASON, stats: { pass_yds: t.bench[w]! }, isFinalized: true },
        ],
      })
    }
    const roster = await prisma.roster.create({
      data: { leagueId: lg.id, platformUserId: user.id, redraftRosterId: rr.id, playerData: [qb, backup], waiverPriority: i + 1 },
    })
    await prisma.leagueTeam.create({
      data: { leagueId: lg.id, externalId: roster.id, teamName: t.name, ownerName: user.username, claimedByUserId: user.id },
    })
    rosters.push({ redraftId: rr.id, rosterId: roster.id, userId: user.id, name: t.name })
  }
  const byName = (name: string) => rosters.find((r) => r.name === name)!
  return { leagueId: lg.id, seasonId: season.id, rosters, byName }
}

type League = Awaited<ReturnType<typeof league>>

/** One score-sync pass over the league, as the route makes it: the calendar says `currentWeek`. */
const sync = (lg: League, currentWeek: number, now: Date) =>
  runNativeGuillotineWeek({ seasonId: lg.seasonId, currentFantasyWeek: currentWeek }, { now: () => now, firstChopWeekAfterDraft: async () => null })

/** What every page reads, straight from the tables. */
async function state(lg: League) {
  const [eliminations, roster, redraft, players, teams, gSeason, chopped] = await Promise.all([
    prisma.guillotineElimination.findMany({ where: { leagueId: lg.leagueId }, orderBy: { scoringPeriod: 'asc' } }),
    prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, playerData: true } }),
    prisma.redraftRoster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, isEliminated: true } }),
    prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId: lg.leagueId } }, select: { rosterId: true, droppedAt: true } }),
    prisma.leagueTeam.findMany({ where: { leagueId: lg.leagueId }, select: { externalId: true, eliminatedAt: true } }),
    prisma.guillotineSeason.findFirst({ where: { leagueId: lg.leagueId } }),
    prisma.guillotineRosterState.findMany({ where: { leagueId: lg.leagueId, choppedAt: { not: null } }, select: { rosterId: true, choppedInPeriod: true } }),
  ])
  const nameOfRoster = (id: string) => lg.rosters.find((r) => r.rosterId === id || r.redraftId === id)?.name ?? id
  return {
    eliminations,
    /** Chopped teams by week, from the engine's own record. */
    choppedByWeek: Object.fromEntries(chopped.map((c) => [nameOfRoster(c.rosterId), c.choppedInPeriod])),
    /** Teams the standings show as eliminated. */
    eliminated: redraft.filter((r) => r.isEliminated).map((r) => nameOfRoster(r.id)).sort(),
    /** Teams whose players were dropped to waivers. */
    released: [...new Set(players.filter((p) => p.droppedAt).map((p) => nameOfRoster(p.rosterId)))].sort(),
    /** Teams whose engine roster was emptied. */
    emptied: roster.filter((r) => Array.isArray(r.playerData) && r.playerData.length === 0).map((r) => nameOfRoster(r.id)).sort(),
    /** Teams marked eliminated on the league's team list. */
    teamsOut: teams.filter((t) => t.eliminatedAt).map((t) => nameOfRoster(t.externalId)).sort(),
    gSeason,
  }
}

async function clean() {
  for (const id of created.leagueIds.splice(0)) {
    await prisma.guillotineRosterState.deleteMany({ where: { leagueId: id } })
    await prisma.guillotinePeriodScore.deleteMany({ where: { leagueId: id } })
    await prisma.guillotineEventLog.deleteMany({ where: { leagueId: id } })
    await prisma.automationLock.deleteMany({ where: { lockKey: { contains: id } } })
    await prisma.league.delete({ where: { id } })
  }
  for (const id of created.userIds.splice(0)) await prisma.appUser.delete({ where: { id } }).catch(() => undefined)
  if (created.playerIds.length) await prisma.playerWeeklyScore.deleteMany({ where: { playerId: { in: created.playerIds.splice(0) } } })
}

describe.runIf(enabled)('a Guilly chop week against a real database', () => {
  beforeAll(async () => {
    for (const [w, k] of Object.entries(KICKOFF)) edges.lastKickoff.set(Number(w), k)
    await prisma.$connect()
  })
  beforeEach(() => {
    edges.dispatched.length = 0
  })
  afterEach(clean)
  afterAll(async () => {
    await prisma.$disconnect()
  })

  it('holds the chop until the stat-correction window closes, writing nothing', async () => {
    const lg = await league()
    // Monday night's game is final, but corrections can still land for a day.
    const r = await sync(lg, 2, new Date(new Date(KICKOFF[1]!).getTime() + 6 * 3600_000))
    expect(r).toMatchObject({ outcome: 'waiting', week: 1, reason: 'stat_correction_window' })
    const s = await state(lg)
    expect(s.eliminations).toHaveLength(0)
    expect(s.choppedByWeek).toEqual({})
    expect(await prisma.guillotinePeriodScore.count({ where: { leagueId: lg.leagueId } })).toBe(0)
    expect(edges.dispatched).toHaveLength(0)
  })

  it('chops the week’s lowest scorer — and every page that reads the league agrees', async () => {
    const lg = await league()
    const r = await sync(lg, 2, afterWeek(1))
    expect(r).toMatchObject({ outcome: 'chopped', week: 1, choppedRedraftRosterIds: [lg.byName('Blades').redraftId] })

    // The week's scores, from the players' stat lines, as the engine saved them.
    const scores = await prisma.guillotinePeriodScore.findMany({ where: { leagueId: lg.leagueId, weekOrPeriod: 1 } })
    const points = Object.fromEntries(scores.map((p) => [lg.rosters.find((x) => x.rosterId === p.rosterId)!.name, p.periodPoints]))
    expect(Object.keys(points).sort()).toEqual(['Axes', 'Blades', 'Cleavers', 'Daggers'])
    expect(points.Blades).toBeLessThan(points.Daggers!)
    expect(points.Daggers).toBeLessThan(points.Cleavers!)
    expect(points.Cleavers).toBeLessThan(points.Axes!)

    const s = await state(lg)
    expect(s.choppedByWeek).toEqual({ Blades: 1 })
    expect(s.eliminations.map((e) => [e.scoringPeriod, e.eliminatedTeamName])).toEqual([[1, 'Blades']])
    expect(s.eliminated).toEqual(['Blades'])
    expect(s.released).toEqual(['Blades'])
    expect(s.emptied).toEqual(['Blades'])
    expect(s.teamsOut).toEqual(['Blades'])
    expect(s.gSeason).toMatchObject({ status: 'active', currentScoringPeriod: 1, currentTeamsActive: 3, totalTeamsStarted: 4 })
    expect(await prisma.guillotineSurvivalLog.count({ where: { seasonId: s.gSeason!.id, scoringPeriod: 1 } })).toBe(4)

    // The chopped manager is told they are out; the other three that they survived.
    const out = edges.dispatched.find((d) => d.type === 'guillotine_chopped')
    const alive = edges.dispatched.find((d) => d.type === 'guillotine_survived')
    expect(out?.userIds).toEqual([lg.byName('Blades').userId])
    expect(alive?.userIds).toEqual(['Axes', 'Cleavers', 'Daggers'].map((n) => lg.byName(n).userId).sort())
  })

  it('a second score-sync pass, and two replicas at once, never chop a second team for the same week', async () => {
    const lg = await league()
    // score-sync runs every five minutes on two worker replicas: the first pass lands on both at once.
    const [a, b] = await Promise.all([sync(lg, 2, afterWeek(1)), sync(lg, 2, afterWeek(1))])
    expect([a.outcome, b.outcome].filter((o) => o === 'chopped')).toHaveLength(1)
    // …and five minutes later, again: week 1 is done, so it waits on week 2 rather than chop again.
    const again = await sync(lg, 2, new Date(afterWeek(1).getTime() + 5 * 60_000))
    expect(again).toMatchObject({ outcome: 'waiting', week: 2, reason: 'week_in_progress' })
    // Even a pass that is told week 1 again (a stale calendar) finds it already chopped.
    expect(await sync(lg, 1, afterWeek(1))).toMatchObject({ outcome: 'waiting', week: 2 })

    const s = await state(lg)
    expect(s.choppedByWeek).toEqual({ Blades: 1 })
    expect(s.eliminations).toHaveLength(1)
    expect(s.eliminated).toEqual(['Blades'])
    expect(s.gSeason).toMatchObject({ currentScoringPeriod: 1, currentTeamsActive: 3 })
    // One alert each, whichever replica sent it.
    expect(edges.dispatched.filter((d) => d.type === 'guillotine_chopped')).toHaveLength(1)
  })

  it('plays the season out: each week chops the lowest survivor, and the last chop crowns the champion', async () => {
    const lg = await league()
    expect(await sync(lg, 2, afterWeek(1))).toMatchObject({ outcome: 'chopped', week: 1 })
    // Week 2 has not finished yet: the calendar still says week 2.
    expect(await sync(lg, 2, afterWeek(1))).toMatchObject({ outcome: 'waiting', week: 2, reason: 'week_in_progress' })
    // Week 2: Blades would have scored well, but Blades is gone. Cleavers is the low survivor.
    expect(await sync(lg, 3, afterWeek(2))).toMatchObject({ outcome: 'chopped', week: 2, choppedRedraftRosterIds: [lg.byName('Cleavers').redraftId] })

    // The tiebreak's season total runs through every week a team has played.
    const cumul = await prisma.guillotinePeriodScore.findMany({ where: { leagueId: lg.leagueId, rosterId: lg.byName('Axes').rosterId }, orderBy: { weekOrPeriod: 'asc' } })
    expect(cumul.map((c) => c.weekOrPeriod)).toEqual([1, 2])
    expect(cumul[1]!.seasonPointsCumul).toBeCloseTo(cumul[0]!.periodPoints + cumul[1]!.periodPoints, 2)
    expect(await prisma.guillotinePeriodScore.count({ where: { leagueId: lg.leagueId, weekOrPeriod: 2, rosterId: lg.byName('Blades').rosterId } })).toBe(0)

    // Week 3: two teams left, Daggers the lower. The last chop ends the season.
    expect(await sync(lg, 4, afterWeek(3))).toMatchObject({ outcome: 'chopped', week: 3, choppedRedraftRosterIds: [lg.byName('Daggers').redraftId] })

    const s = await state(lg)
    expect(s.choppedByWeek).toEqual({ Blades: 1, Cleavers: 2, Daggers: 3 })
    expect(s.eliminations.map((e) => [e.scoringPeriod, e.eliminatedTeamName])).toEqual([[1, 'Blades'], [2, 'Cleavers'], [3, 'Daggers']])
    expect(s.eliminated).toEqual(['Blades', 'Cleavers', 'Daggers'])
    expect(s.gSeason).toMatchObject({ status: 'complete', currentTeamsActive: 1 })
    expect((await prisma.redraftSeason.findUniqueOrThrow({ where: { id: lg.seasonId } })).status).toBe('complete')
    const champion = await prisma.leagueChampionship.findFirst({ where: { leagueId: lg.leagueId } })
    expect(champion).not.toBeNull()

    // And the finished season stays finished.
    expect(await sync(lg, 5, afterWeek(3))).toMatchObject({ outcome: 'season_complete' })
    expect((await state(lg)).eliminations).toHaveLength(3)
  })

  it('a tie at the bottom goes to bench points, and the audit says a tiebreak decided it', async () => {
    // Cleavers and Daggers both start a 200-yard quarterback; Daggers' bench scored less.
    const lg = await league([
      { name: 'Axes', starter: [300], bench: [100] },
      { name: 'Blades', starter: [280], bench: [100] },
      { name: 'Cleavers', starter: [200], bench: [150] },
      { name: 'Daggers', starter: [200], bench: [50] },
    ])
    expect(await sync(lg, 2, afterWeek(1))).toMatchObject({ outcome: 'chopped', week: 1, choppedRedraftRosterIds: [lg.byName('Daggers').redraftId] })
    const [chop] = (await state(lg)).eliminations
    expect(chop).toMatchObject({ eliminatedTeamName: 'Daggers', wasTiebreaker: true })
  })

  describe('the commissioner’s manual run (lib/specialty-automation/handlers/guillotineHandler.ts)', () => {
    it('🛑 chops a week that is ready, through the same driver the score sync uses', async () => {
      // It used to call the engine with no period end time, which reads as "before the stat correction
      // cutoff": every manual run answered "no chop", and no period score was ever written for it.
      const lg = await league()
      edges.fantasyWeek = 2
      const out = await runGuillotineHandler({ leagueId: lg.leagueId, week: 1, season: SEASON, trigger: 'onManualRun' } as never)
      const after = await state(lg)
      expect(after.choppedByWeek).toEqual({ Blades: 1 })
      expect(after.emptied).toEqual(['Blades'])
      expect(after.eliminations).toHaveLength(1)
      expect(out.summary).toBe('Guilly: 1 chop(s) in week 1.')
      expect(out.actions).toHaveLength(1)
      expect(await prisma.guillotinePeriodScore.count({ where: { leagueId: lg.leagueId, weekOrPeriod: 1 } })).toBe(lg.rosters.length)

      // Pressed again: the week is done, nothing more is chopped, and the next week is still being played.
      const again = await runGuillotineHandler({ leagueId: lg.leagueId, week: 1, season: SEASON, trigger: 'onManualRun' } as never)
      expect(again.summary).toContain('Week 2 is still being played')
      expect((await state(lg)).eliminations).toHaveLength(1)
    })
  })

  describe('an imported league is never chopped here (lib/guillotine/importedLeagueGuard.ts)', () => {
    // Week 1's scores on file and its last game long final: everything the engine needs to chop someone.
    // Blades is the low score, so an engine that ran would chop Blades.
    async function seedWeekOne(lg: League) {
      const pts: Record<string, number> = { Axes: 12, Blades: 6, Cleavers: 10, Daggers: 8 }
      await prisma.guillotinePeriodScore.createMany({
        data: lg.rosters.map((r) => ({ leagueId: lg.leagueId, rosterId: r.rosterId, weekOrPeriod: 1, season: SEASON, periodPoints: pts[r.name]!, seasonPointsCumul: pts[r.name]! })),
      })
    }
    const chop = (lg: League) => runElimination({ leagueId: lg.leagueId, weekOrPeriod: 1, season: SEASON, periodEndedAt: new Date(KICKOFF[1]!), skipChat: true })

    it('the same calls chop a native league (the control: the data really is chop-ready)', async () => {
      const lg = await league()
      await seedWeekOne(lg)
      expect(await chop(lg)).toMatchObject({ choppedRosterIds: [lg.byName('Blades').rosterId] })
      expect((await state(lg)).emptied).toEqual(['Blades'])
    })

    it('a Sleeper league with a config row: the engine, the automation handler and the roster release all leave it untouched', async () => {
      const lg = await league(TEAMS, { platform: 'sleeper' })
      await seedWeekOne(lg)
      expect(await chop(lg)).toMatchObject({ choppedRosterIds: [], reason: expect.stringMatching(/imported/) })
      const handler = await runGuillotineHandler({ leagueId: lg.leagueId, week: 1, season: SEASON, trigger: 'onManualRun' } as never)
      expect(handler).toMatchObject({ skipped: true, skipReason: 'imported_league' })
      await releaseChoppedRosters({ leagueId: lg.leagueId, rosterIds: [lg.byName('Blades').rosterId], releaseTiming: 'immediate' })

      const after = await state(lg)
      expect(after.choppedByWeek).toEqual({})
      expect(after.eliminations).toHaveLength(0)
      expect(after.emptied).toEqual([])
      expect(after.eliminated).toEqual([])
      expect(after.teamsOut).toEqual([])
    })

    it('no config row is written for an imported league; a native league still gets one', async () => {
      const imported = await league(TEAMS, { platform: 'sleeper' })
      await prisma.guillotineLeagueConfig.delete({ where: { leagueId: imported.leagueId } })
      expect(await upsertGuillotineConfig(imported.leagueId, { teamsPerChop: 2 })).toBeNull()
      expect(await prisma.guillotineLeagueConfig.count({ where: { leagueId: imported.leagueId } })).toBe(0)

      const native = await league()
      await upsertGuillotineConfig(native.leagueId, { teamsPerChop: 2 })
      expect((await prisma.guillotineLeagueConfig.findUniqueOrThrow({ where: { leagueId: native.leagueId } })).teamsPerChop).toBe(2)
      })
    })

  describe('best ball Guilly (settings.best_ball, lib/guillotine/guillotineBestBall.ts)', () => {
    // Blades' starter had a bad week and its backup a big one: a lineup league chops Blades, a best
    // ball league starts the backup and chops Daggers instead.
    const SWAP: Team[] = [
      { name: 'Axes', starter: [300], bench: [100] },
      { name: 'Blades', starter: [150], bench: [280] },
      { name: 'Cleavers', starter: [250], bench: [100] },
      { name: 'Daggers', starter: [200], bench: [100] },
    ]

    it('scores every team on its best lineup, so the benched big week counts and a different team is chopped', async () => {
      const lg = await league(SWAP, { settings: { best_ball: true } })
      expect(await sync(lg, 2, afterWeek(1))).toMatchObject({ outcome: 'chopped', week: 1, choppedRedraftRosterIds: [lg.byName('Daggers').redraftId] })
      const scores = await prisma.guillotinePeriodScore.findMany({ where: { leagueId: lg.leagueId, weekOrPeriod: 1 } })
      const points = Object.fromEntries(scores.map((p) => [lg.rosters.find((x) => x.rosterId === p.rosterId)!.name, p.periodPoints]))
      // Blades scored its backup's line, not its starter's.
      const lineupLeague = await league(SWAP)
      await sync(lineupLeague, 2, afterWeek(1))
      const lineupScores = await prisma.guillotinePeriodScore.findMany({ where: { leagueId: lineupLeague.leagueId, weekOrPeriod: 1 } })
      const lineupPoints = Object.fromEntries(lineupScores.map((p) => [lineupLeague.rosters.find((x) => x.rosterId === p.rosterId)!.name, p.periodPoints]))
      expect(points.Blades).toBeGreaterThan(lineupPoints.Blades!)
      expect(points.Axes).toBe(lineupPoints.Axes)
      expect((await state(lineupLeague)).choppedByWeek).toEqual({ Blades: 1 })
      expect((await state(lg)).choppedByWeek).toEqual({ Daggers: 1 })
    })

    it('a tie at the bottom still goes to bench points: the players the best lineup left out', async () => {
      // Cleavers and Daggers both start 200 yards; Daggers' left-out quarterback scored less.
      const lg = await league([
        { name: 'Axes', starter: [300], bench: [100] },
        { name: 'Blades', starter: [280], bench: [100] },
        { name: 'Cleavers', starter: [200], bench: [150] },
        { name: 'Daggers', starter: [200], bench: [50] },
      ], { settings: { best_ball: true } })
      expect(await sync(lg, 2, afterWeek(1))).toMatchObject({ outcome: 'chopped', week: 1, choppedRedraftRosterIds: [lg.byName('Daggers').redraftId] })
      expect((await state(lg)).eliminations[0]).toMatchObject({ eliminatedTeamName: 'Daggers', wasTiebreaker: true })
    })
  })

  describe('undo a chop (lib/guillotine/chopUndo.ts)', () => {
    const owner = (lg: League) => lg.rosters[0]!.userId
    const players = (lg: League, name: string) =>
      prisma.redraftRosterPlayer.findMany({ where: { rosterId: lg.byName(name).redraftId }, select: { playerId: true, droppedAt: true } })

    it('brings the team back with its players, and every page that reads the league agrees', async () => {
      const lg = await league()
      await sync(lg, 2, afterWeek(1))
      expect((await state(lg)).choppedByWeek).toEqual({ Blades: 1 })
      expect(await prisma.guillotineWaiverRelease.count({ where: { leagueId: lg.leagueId } })).toBe(2)

      const view = await loadChopUndoState(lg.leagueId)
      expect(view).toMatchObject({ week: 1, blockers: [] })
      expect(view.chopped.map((t) => t.rosterId)).toEqual([lg.byName('Blades').rosterId])
      edges.dispatched.length = 0

      const out = await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })
      expect(out).toMatchObject({ ok: true, week: 1, playersRestored: 2, choppedInsteadRosterIds: [] })

      const s = await state(lg)
      expect(s.choppedByWeek).toEqual({})
      expect(s.eliminations).toHaveLength(0)
      expect(s.eliminated).toEqual([])
      expect(s.released).toEqual([])
      expect(s.emptied).toEqual([])
      expect(s.teamsOut).toEqual([])
      expect(s.gSeason).toMatchObject({ currentTeamsActive: 4, currentScoringPeriod: 1 })
      expect((await players(lg, 'Blades')).every((p) => p.droppedAt === null)).toBe(true)
      expect(await prisma.guillotineWaiverRelease.count({ where: { leagueId: lg.leagueId } })).toBe(0)
      const log = await prisma.guillotineSurvivalLog.findFirst({ where: { seasonId: s.gSeason!.id, rosterId: lg.byName('Blades').redraftId, scoringPeriod: 1 } })
      expect(log?.survivalStatus).toBe('survived')
      expect(await prisma.leagueAuditLog.count({ where: { leagueId: lg.leagueId, actionType: 'guillotine_chop_undone' } })).toBe(1)
      expect(edges.dispatched.find((d) => d.type === 'guillotine_chop_undone')?.userIds).toEqual([lg.byName('Blades').userId])

      // The season goes on from week 2 with all four teams; week 1 is not chopped again.
      expect(await sync(lg, 3, afterWeek(2))).toMatchObject({ outcome: 'chopped', week: 2 })
      expect((await state(lg)).choppedByWeek).toEqual({ Cleavers: 2 })
    })

    it('chops a different team instead, recorded and released like any chop', async () => {
      const lg = await league()
      await sync(lg, 2, afterWeek(1))
      edges.dispatched.length = 0

      const out = await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1, chopInstead: [lg.byName('Daggers').rosterId] })
      expect(out).toMatchObject({ ok: true, choppedInsteadRosterIds: [lg.byName('Daggers').rosterId] })

      const s = await state(lg)
      expect(s.choppedByWeek).toEqual({ Daggers: 1 })
      expect(s.eliminations.map((e) => [e.scoringPeriod, e.eliminatedTeamName])).toEqual([[1, 'Daggers']])
      expect(s.eliminated).toEqual(['Daggers'])
      expect(s.released).toEqual(['Daggers'])
      expect(s.emptied).toEqual(['Daggers'])
      expect(s.teamsOut).toEqual(['Daggers'])
      expect(s.gSeason).toMatchObject({ currentTeamsActive: 3 })
      expect((await players(lg, 'Blades')).every((p) => p.droppedAt === null)).toBe(true)
      expect(edges.dispatched.find((d) => d.type === 'guillotine_chopped')?.userIds).toEqual([lg.byName('Daggers').userId])
    })

    it('returns a split FAAB to the team it came from', async () => {
      const lg = await league(TEAMS, { settings: { guillotineFaabOnChop: 'split' } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      const faab = async () =>
        Object.fromEntries((await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, faabRemaining: true } })).map((r) => [lg.rosters.find((x) => x.rosterId === r.id)!.name, r.faabRemaining]))
      expect(await faab()).toEqual({ Axes: 120, Blades: 0, Cleavers: 120, Daggers: 120 })

      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: true })
      expect(await faab()).toEqual({ Axes: 90, Blades: 90, Cleavers: 90, Daggers: 90 })
    })

    /*
     * Who gets it, and how much (owner, 2026-11-25; lib/guillotine/faabOnChop.ts). Week 1: Axes 300 (the top score),
     * Cleavers 250, Daggers 200 (the lowest to survive), Blades 150 (chopped). Everyone starts on $90.
     */
    const faabByName = async (lg: League) =>
      Object.fromEntries((await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, faabRemaining: true } })).map((r) => [lg.rosters.find((x) => x.rosterId === r.id)!.name, r.faabRemaining]))
    const payouts = (lg: League) => prisma.guillotineEventLog.count({ where: { leagueId: lg.leagueId, eventType: 'faab_split' } })

    it('🛑 a share to the highest scorer is paid ONCE: a second pass over the same week takes nothing more', async () => {
      const lg = await league(TEAMS, { settings: { guillotineFaabOnChop: 'top_scorer', guillotineFaabOnChopPercent: 50 } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      // Half of Blades' $90 goes to Axes; the other half leaves with Blades.
      expect(await faabByName(lg)).toEqual({ Axes: 135, Blades: 45, Cleavers: 90, Daggers: 90 })
      expect(await payouts(lg)).toBe(1)
      // A second pass over the week is stopped by the chop's own audit before it reaches the payout.
      await sync(lg, 2, afterWeek(1))
      expect(await faabByName(lg)).toEqual({ Axes: 135, Blades: 45, Cleavers: 90, Daggers: 90 })
      expect(await payouts(lg)).toBe(1)
      // The path the audit does NOT stop: a chop whose state was written and whose audit failed runs its steps again
      // (GuillotineEliminationEngine's recovery branch), payout included. Blades still holds $45, so the balance no
      // longer proves the chop paid — the payout's own marker has to. This is that second call, against the marker
      // the first one wrote, in this database (the lookup is a JSON-path filter a mock cannot vouch for).
      const marker = await prisma.guillotineEventLog.findFirstOrThrow({ where: { leagueId: lg.leagueId, eventType: 'faab_split' }, select: { metadata: true } })
      const key = String((marker.metadata as { key?: unknown }).key)
      expect(key).toMatch(/:1$/)
      const again = await redistributeChoppedFaab({
        choppedRosterIds: [lg.byName('Blades').rosterId],
        survivorRosterIds: ['Axes', 'Cleavers', 'Daggers'].map((n) => lg.byName(n).rosterId),
        policy: 'top_scorer',
        percent: 50,
        weekPoints: new Map([[lg.byName('Axes').rosterId, 300], [lg.byName('Cleavers').rosterId, 250], [lg.byName('Daggers').rosterId, 200]]),
        record: { leagueId: lg.leagueId, key, weekOrPeriod: 1 },
      })
      expect(again).toBeNull()
      expect(await faabByName(lg)).toEqual({ Axes: 135, Blades: 45, Cleavers: 90, Daggers: 90 })
      expect(await payouts(lg)).toBe(1)
    })

    it('🛑 undo gives a share back exactly, and chopping a different team instead pays again', async () => {
      const lg = await league(TEAMS, { settings: { guillotineFaabOnChop: 'top_scorer', guillotineFaabOnChopPercent: 50 } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      expect(await faabByName(lg)).toEqual({ Axes: 135, Blades: 45, Cleavers: 90, Daggers: 90 })

      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1, chopInstead: [lg.byName('Daggers').rosterId] })).toMatchObject({ ok: true })
      // Blades has its $90 back and Axes gave its $45 back; then Daggers is chopped and half of ITS $90 goes to Axes.
      // The first payout's marker went with the undo, so the second chop of the same week is paid.
      expect(await faabByName(lg)).toEqual({ Axes: 135, Blades: 90, Cleavers: 90, Daggers: 45 })
      expect(await payouts(lg)).toBe(1)
    })

    it('a plain undo of a paid chop leaves every balance as it was and no payout on record', async () => {
      const lg = await league(TEAMS, { settings: { guillotineFaabOnChop: 'low_scorer' } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      // All of Blades' $90 to Daggers, the lowest score to survive the week.
      expect(await faabByName(lg)).toEqual({ Axes: 90, Blades: 0, Cleavers: 90, Daggers: 180 })
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: true })
      expect(await faabByName(lg)).toEqual({ Axes: 90, Blades: 90, Cleavers: 90, Daggers: 90 })
      expect(await payouts(lg)).toBe(0)
    })

    it('waiver order pays one team per chop, in turn', async () => {
      const lg = await league(TEAMS, { settings: { guillotineFaabOnChop: 'waiver_order' } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      // Cleavers is first in waiver order, then Daggers, then Axes.
      await prisma.roster.update({ where: { id: lg.byName('Cleavers').rosterId }, data: { waiverPriority: 1 } })
      await prisma.roster.update({ where: { id: lg.byName('Daggers').rosterId }, data: { waiverPriority: 2 } })
      await prisma.roster.update({ where: { id: lg.byName('Axes').rosterId }, data: { waiverPriority: 3 } })
      await sync(lg, 2, afterWeek(1))
      // Week 1 chops Blades: its $90 goes to Cleavers, first in line.
      expect(await faabByName(lg)).toEqual({ Axes: 90, Blades: 0, Cleavers: 180, Daggers: 90 })
      await sync(lg, 3, afterWeek(2))
      // Week 2 (Axes 280, Daggers 240, Cleavers 160) chops Cleavers: its $180 goes to Daggers, next in line.
      expect(await faabByName(lg)).toEqual({ Axes: 90, Blades: 0, Cleavers: 0, Daggers: 270 })
    })

    it('puts back a FAAB reset to each survivor, and a re-chop applies it again (owner, 2026-11-22)', async () => {
      const lg = await league(TEAMS, { settings: { guillotine_advanced: { steps: [], overrides: {}, immunity: 'off', faab: { mode: 'set', amount: 100 } } } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      const faab = async () =>
        Object.fromEntries((await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, faabRemaining: true } })).map((r) => [lg.rosters.find((x) => x.rosterId === r.id)!.name, r.faabRemaining]))
      const markers = () => prisma.guillotineEventLog.count({ where: { leagueId: lg.leagueId, eventType: 'faab_after_chop' } })
      // Blades is chopped and keeps its 90; every survivor is reset to 100.
      expect(await faab()).toEqual({ Axes: 100, Blades: 90, Cleavers: 100, Daggers: 100 })
      expect(await markers()).toBe(1)

      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1, chopInstead: [lg.byName('Daggers').rosterId] })).toMatchObject({ ok: true })
      // Every survivor back to 90, then the re-chop of Daggers applies the reset afresh to the new survivors.
      expect(await faab()).toEqual({ Axes: 100, Blades: 100, Cleavers: 100, Daggers: 90 })
      expect(await markers()).toBe(1)
    })

    it('puts back a FAAB reset on a plain undo', async () => {
      const lg = await league(TEAMS, { settings: { guillotine_advanced: { steps: [], overrides: {}, immunity: 'off', faab: { mode: 'add', amount: 25 } } } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      const faab = async () =>
        Object.fromEntries((await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, faabRemaining: true } })).map((r) => [lg.rosters.find((x) => x.rosterId === r.id)!.name, r.faabRemaining]))
      expect(await faab()).toEqual({ Axes: 115, Blades: 90, Cleavers: 115, Daggers: 115 })
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: true })
      expect(await faab()).toEqual({ Axes: 90, Blades: 90, Cleavers: 90, Daggers: 90 })
      expect(await prisma.guillotineEventLog.count({ where: { leagueId: lg.leagueId, eventType: 'faab_after_chop' } })).toBe(0)
    })

    it('pays the week’s top scorer a FAAB bonus once, after the reset, and undo takes it back (owner, 2026-11-25)', async () => {
      const lg = await league(TEAMS, { settings: { guillotine_advanced: { steps: [], overrides: {}, immunity: 'off', faab: { mode: 'set', amount: 100 }, topScorerBonus: 20 } } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      const faab = async () =>
        Object.fromEntries((await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, faabRemaining: true } })).map((r) => [lg.rosters.find((x) => x.rosterId === r.id)!.name, r.faabRemaining]))
      const bonuses = () => prisma.guillotineEventLog.count({ where: { leagueId: lg.leagueId, eventType: 'faab_bonus' } })
      // Every survivor reset to 100, then Axes (week 1's top score, 300 yards) gets $20 on top: the reset did not wipe it.
      expect(await faab()).toEqual({ Axes: 120, Blades: 90, Cleavers: 100, Daggers: 100 })
      expect(await bonuses()).toBe(1)
      // A second score-sync pass over the same chopped week pays nothing more.
      await sync(lg, 2, afterWeek(1))
      expect(await faab()).toEqual({ Axes: 120, Blades: 90, Cleavers: 100, Daggers: 100 })
      expect(await bonuses()).toBe(1)
      // Undo: the bonus first, then the reset; everyone is back to 90.
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: true })
      expect(await faab()).toEqual({ Axes: 90, Blades: 90, Cleavers: 90, Daggers: 90 })
      expect(await bonuses()).toBe(0)
    })

    it('"chop this team instead" pays the bonus again for the re-chop', async () => {
      const lg = await league(TEAMS, { settings: { guillotine_advanced: { steps: [], overrides: {}, immunity: 'off', faab: { mode: 'unchanged', amount: 0 }, topScorerBonus: 20 } } })
      for (const r of lg.rosters) await prisma.roster.update({ where: { id: r.rosterId }, data: { faabRemaining: 90 } })
      await sync(lg, 2, afterWeek(1))
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1, chopInstead: [lg.byName('Daggers').rosterId] })).toMatchObject({ ok: true })
      const faab = Object.fromEntries((await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { id: true, faabRemaining: true } })).map((r) => [lg.rosters.find((x) => x.rosterId === r.id)!.name, r.faabRemaining]))
      expect(faab).toEqual({ Axes: 110, Blades: 90, Cleavers: 90, Daggers: 90 })
      expect(await prisma.guillotineEventLog.count({ where: { leagueId: lg.leagueId, eventType: 'faab_bonus' } })).toBe(1)
    })

    it('a "when 4 teams remain, chop 2" rule chops two from a four-team field (owner, 2026-11-25)', async () => {
      const lg = await league(TEAMS, { settings: { guillotine_advanced: { steps: [], overrides: {}, immunity: 'off', faab: { mode: 'unchanged', amount: 0 }, remaining: [{ teamsLeft: 4, chops: 2 }] } } })
      await sync(lg, 2, afterWeek(1))
      // Week 1: Blades 150 and Daggers 200 are the two lowest.
      expect((await state(lg)).choppedByWeek).toEqual({ Blades: 1, Daggers: 1 })
    })

    it('trades (owner, 2026-11-25): the chop cancels the chopped team’s offers and closes trades at 3 left; undo reopens them', async () => {
      const lg = await league(TEAMS, { settings: { guillotineSettings: { tradesAllowed: true, tradesCloseAtTeamsLeft: 3 } } })
      const { guillotineTradeRefusal, CHOPPED_TEAM_TRADE_MESSAGE, tradesClosedMessage } = await import('@/lib/guillotine/guillotineTrades')
      const { resolveLeagueTradeSettings } = await import('@/lib/league-trade-engine/tradeSettingsResolver')
      const offer = (from: string, to: string) =>
        prisma.redraftTradeProposal.create({ data: { id: randomUUID(), leagueId: lg.leagueId, seasonId: lg.seasonId, proposerRosterId: lg.byName(from).redraftId, receiverRosterId: lg.byName(to).redraftId } })
      const status = async (id: string) => (await prisma.redraftTradeProposal.findUniqueOrThrow({ where: { id } })).status
      const allowed = async () => resolveLeagueTradeSettings(await prisma.league.findUniqueOrThrow({ where: { id: lg.leagueId } })).tradesAllowed
      const withBlades = await offer('Blades', 'Axes')
      const between = await offer('Cleavers', 'Axes')
      const ids = (...names: string[]) => names.map((n) => lg.byName(n).redraftId)
      // Four alive: trades are open.
      expect(await allowed()).toBe(true)
      expect(await guillotineTradeRefusal(lg.leagueId, ids('Cleavers', 'Axes'))).toBeNull()

      await sync(lg, 2, afterWeek(1))
      // Blades is chopped: its offer is cancelled, the other stays; three are left, so trades close.
      expect(await status(withBlades.id)).toBe('cancelled')
      expect(await status(between.id)).toBe('pending')
      expect(await guillotineTradeRefusal(lg.leagueId, ids('Blades', 'Axes'))).toBe(CHOPPED_TEAM_TRADE_MESSAGE)
      expect(await guillotineTradeRefusal(lg.leagueId, ids('Cleavers', 'Axes'))).toBe(tradesClosedMessage(3))
      expect(await allowed()).toBe(false)
      // A commissioner's approval forces past the closed window, never past a chopped team.
      expect(await guillotineTradeRefusal(lg.leagueId, ids('Cleavers', 'Axes'), { ignoreClosed: true })).toBeNull()
      expect(await guillotineTradeRefusal(lg.leagueId, ids('Blades', 'Axes'), { ignoreClosed: true })).toBe(CHOPPED_TEAM_TRADE_MESSAGE)

      // Undo: four alive again, trades reopen.
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: true })
      expect(await allowed()).toBe(true)
      expect(await guillotineTradeRefusal(lg.leagueId, ids('Blades', 'Axes'))).toBeNull()
    })

    it('[control] trades left off: a chop closes nothing it did not open', async () => {
      const lg = await league(TEAMS, { settings: { guillotineSettings: { tradesCloseAtTeamsLeft: 3 } } })
      await sync(lg, 2, afterWeek(1))
      const { readGuillotineTrades } = await import('@/lib/guillotine/guillotineTrades')
      expect(readGuillotineTrades((await prisma.league.findUniqueOrThrow({ where: { id: lg.leagueId } })).settings)).toEqual({ tradesAllowed: false, tradesCloseAtTeamsLeft: 3, tradesClosed: false })
    })

    it('trades switched off: every offer and accept is refused, a commissioner approval included', async () => {
      const lg = await league(TEAMS, { settings: {} })
      const { guillotineTradeRefusal, TRADES_OFF_MESSAGE } = await import('@/lib/guillotine/guillotineTrades')
      const ids = async (...names: string[]) => {
        const teams = await prisma.roster.findMany({ where: { leagueId: lg.leagueId }, select: { redraftRosterId: true } })
        return teams.slice(0, names.length).map((t) => t.redraftRosterId as string)
      }
      expect(await guillotineTradeRefusal(lg.leagueId, await ids('a', 'b'))).toBe(TRADES_OFF_MESSAGE)
      expect(await guillotineTradeRefusal(lg.leagueId, await ids('a', 'b'), { ignoreClosed: true })).toBe(TRADES_OFF_MESSAGE)
    })

    it('refuses once a waiver run has processed claims since the chop, and changes nothing', async () => {
      const lg = await league()
      await sync(lg, 2, afterWeek(1))
      await prisma.redraftWaiverClaim.create({
        data: {
          seasonId: lg.seasonId, leagueId: lg.leagueId, rosterId: lg.byName('Axes').redraftId, addPlayerId: 'someone-else', addPlayerName: 'Someone Else',
          status: 'approved', processedAt: new Date(Date.now() + 60_000),
        },
      })
      expect((await loadChopUndoState(lg.leagueId)).blockers.map((b) => b.code)).toEqual(['waivers_ran'])
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: false, status: 409, blockers: ['waivers_ran'] })
      const s = await state(lg)
      expect(s.choppedByWeek).toEqual({ Blades: 1 })
      expect(s.eliminated).toEqual(['Blades'])
      expect(s.released).toEqual(['Blades'])
    })

    it('refuses a chop that has been overtaken by a later one', async () => {
      const lg = await league()
      await sync(lg, 2, afterWeek(1))
      await sync(lg, 3, afterWeek(2))
      expect(await undoLatestChop({ leagueId: lg.leagueId, userId: owner(lg), week: 1 })).toMatchObject({ ok: false, status: 409 })
      expect((await state(lg)).choppedByWeek).toEqual({ Blades: 1, Cleavers: 2 })
    })
  })
})
