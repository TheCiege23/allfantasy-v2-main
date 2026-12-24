// @vitest-environment node
/**
 * King of the Hill leagues from the wizard to next season, in PostgreSQL: a whole season on a Keeper base,
 * and the season end and renewal of a Redraft base by both renewal paths (NBA has its own).
 *
 * `koth-full-season.test.ts` plays whole seasons in every sport on an in-memory database, which takes any
 * field and any query. This plays one season where the database is real: the league is created by the
 * wizard's own code, drafted pick by pick through the live draft engine, and each week is scored by the
 * scoring engine from stat rows before the crown run reads it, exactly in the order the scoring job runs
 * them (app/api/redraft/score-sync/route.ts). The postseason is closed by the week roller's own calls.
 *
 * What it proves that the in-memory seasons cannot:
 *   - the crown record, the bonus (a row lock on `leagues` in raw SQL), the releases to waivers and the
 *     chat posts are all written by queries PostgreSQL accepts;
 *   - a Keeper league's season end (champion, keeper window, next season) leaves it a King of the Hill
 *     league with last season's King remembered, and renewing it keeps the crown and its rules.
 *
 * Who is signed in, the clock, outbound notifications and Next's page-cache refresh are the only stubs.
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_CREATE_LEAGUE_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
      throw new Error(`${name} must point to the disposable local createleague database`)
    }
  }
}

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string } }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  getServerSession: async () => (session.user ? { user: session.user } : null),
}))
vi.mock('next/cache', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}))
vi.mock('@/lib/meta-capi', async (load) => ({ ...(await load<Record<string, unknown>>()), trackMetaServerEvent: async () => ({ ok: true, skipped: true }) }))
vi.mock('@/lib/draft-notifications', async (load) =>
  Object.fromEntries(Object.keys(await load<Record<string, unknown>>()).map((name) => [name, vi.fn(async () => undefined)])),
)
vi.mock('@/lib/draft-room/postDraftPickChatEvent', () => ({ postDraftPickChatEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())

const TEAMS = 4
type Sport = 'NFL' | 'NBA'
const DRAFT_DAY: Record<Sport, number> = { NFL: Date.UTC(2026, 7, 20, 16), NBA: Date.UTC(2026, 9, 1, 16) }
/** The order each team drafts positions in: the starting lineup first, then the bench. */
const BOARD: Record<Sport, string[]> = {
  NFL: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'DEF', 'WR', 'RB', 'QB', 'TE', 'WR', 'RB', 'WR', 'K', 'DEF', 'RB', 'WR'],
  NBA: ['PG', 'SG', 'SF', 'PF', 'C'],
}
const DAY = 86_400_000
/** The Tuesday after NFL week `week` of 2026 (week 1 kicks off Thursday 10 September). */
const afterWeek = (week: number) => new Date(Date.UTC(2026, 8, 15, 12) + (week - 1) * 7 * DAY)

/** A repeatable 0..1 number from a label, so every run plays the same season. */
function rngFor(label: string): () => number {
  let h = 2166136261
  for (const ch of label) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}
const int = (rng: () => number, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1))
function nflStats(position: string, rng: () => number, skill: number): Record<string, number> {
  switch (position) {
    case 'QB': return { pass_yds: int(rng, 150, 320) + skill * 4, pass_td: int(rng, 0, 3), pass_int: int(rng, 0, 2), rush_yds: int(rng, 0, 40) }
    case 'RB': return { rush_yds: int(rng, 20, 120) + skill * 2, rush_td: int(rng, 0, 2), rec: int(rng, 0, 6), rec_yds: int(rng, 0, 50) }
    case 'WR':
    case 'TE': return { rec: int(rng, 1, 9), rec_yds: int(rng, 10, 120) + skill * 2, rec_td: int(rng, 0, 2) }
    case 'K': return { fg_0_39: int(rng, 0, 3), fg_40_49: int(rng, 0, 2), xp_made: int(rng, 0, 5) }
    default: return { def_sack: int(rng, 0, 5), def_int: int(rng, 0, 2), def_fr: int(rng, 0, 1) }
  }
}
const round2 = (n: number) => Math.round(n * 100) / 100

/** Set KOTH_SEASON_REPORT to a file path to get the season as it was played: the draft, each week's crown, the champion. */
const REPORT = process.env.KOTH_SEASON_REPORT ?? ''
const report: Array<{ step: string; detail: unknown }> = []
const note = (step: string, detail: unknown) => { report.push({ step, detail }) }

describe.skipIf(!enabled)('King of the Hill: a season and the one after it, in a real database', () => {
  afterAll(async () => {
    if (REPORT) writeFileSync(REPORT, JSON.stringify(report, null, 2))
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await (await import('@/lib/prisma')).prisma.$disconnect()
  })

  /** The standings of a finished season mark its champion as King, and next season's table marks nobody yet. */
  async function expectChampionInStandings(leagueId: string, seasonYear: number, championId: string) {
    const { loadNativeSeasonStandings } = await import('@/server/services/nativeStandings')
    const { readStandingsKing } = await import('@/lib/king-of-the-hill/standingsKing')
    const table = async (year: number) => (await loadNativeSeasonStandings({ leagueId, platform: 'allfantasy', seasonYear: year, scoringMode: 'points' }))!.standings
    const played = await table(seasonYear)
    const king = await readStandingsKing(leagueId, seasonYear, played)
    expect(king).toMatchObject({ sinceWeek: null, champion: true })
    expect(played.find((r) => r.rosterId === king!.rosterId)!.seasonRosterId).toBe(championId)
    expect(await readStandingsKing(leagueId, seasonYear + 1, await table(seasonYear + 1))).toBeNull()
  }

  /** A league from the wizard, drafted to the last pick through the live draft engine. */
  async function createAndDraft(sport: Sport, base: 'redraft' | 'keeper', tag: string) {
    const { prisma } = await import('@/lib/prisma')
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const { submitCreateLeagueV2 } = await import('@/lib/create-league-v2/submit')
    const { analyzeCreateLeagueCompletion } = await import('@/lib/create-league-v2/form-completion')
    const { DEFAULT_V2_STATE } = await import('@/lib/create-league-v2/state')
    const wizard = await import('@/components/create-league-v2/CreateLeagueWizard')
    const { buildSessionSnapshot, startDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const { submitPick } = await import('@/lib/live-draft-engine/PickSubmissionService')
    const rules = await import('@/lib/king-of-the-hill/rules')
    const { kothStartingBonus } = await import('@/lib/king-of-the-hill/creation')

    // The league is made and drafted before its season starts, as most are.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(DRAFT_DAY[sport]))

    // ── 1. The wizard: the sport, the King of the Hill tile, the base. ──────────────────────────────────────────
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Create league test' }, update: {} })
    const user = await prisma.appUser.create({ data: { email: `kothseason-${tag}@createleague.invalid`, username: `kothseason-${tag}` } })
    session.user = { id: user.id, email: user.email! }
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
      if (path !== '/api/leagues') throw new Error(`unexpected request in test: ${path}`)
      return postCreateLeague(new Request('http://127.0.0.1/api/leagues', init))
    })
    let state = { ...DEFAULT_V2_STATE, ...wizard.nextStateForSport(DEFAULT_V2_STATE, sport as never) }
    state = { ...state, ...wizard.nextStateForKingOfTheHill(state), leagueTypeTouched: true }
    state = { ...state, ...wizard.nextStateForKingOfTheHill(state, base) }
    state = { ...state, name: `King ${sport} ${base} ${tag}`, nameTouched: true, draftScheduleLater: true, teamCount: TEAMS }
    expect(analyzeCreateLeagueCompletion(state).map((issue) => issue.code)).toEqual([])
    const created = await submitCreateLeagueV2(state)
    expect(created, JSON.stringify(created)).toMatchObject({ ok: true })
    const leagueId = (created as { leagueId: string }).leagueId
    const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    expect(league).toMatchObject({ sport, leagueType: base, leagueVariant: 'king_of_the_hill', leagueSize: TEAMS, waiverType: 'faab' })
    const crownRules = rules.readKingOfTheHillRules(league.settings)
    // The whole season is then played on the sport's own bonus.
    expect(crownRules).toEqual({ ...rules.KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: kothStartingBonus(sport) })
    const seasonYear = league.season!

    // ── 2. The draft, every pick, through the live draft engine. ────────────────────────────────────────
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    const started = await startDraftSession(leagueId)
    expect(started.ok, JSON.stringify(started)).toBe(true)
    const totalPicks = draft.rounds * draft.teamCount
    const pickedBy = new Map<string, number>()
    const seatOf = new Map<string, number>()
    const position = new Map<string, string>()
    for (let overall = 1; overall <= totalPicks; overall++) {
      const current = (await buildSessionSnapshot(leagueId, new Date(), null, { skipRepair: true }))?.currentPick
      expect(current?.overall, 'pick on the clock').toBe(overall)
      const rosterId = current!.rosterId
      if (!seatOf.has(rosterId)) seatOf.set(rosterId, seatOf.size + 1)
      const n = pickedBy.get(rosterId) ?? 0
      pickedBy.set(rosterId, n + 1)
      const pos = BOARD[sport][n % BOARD[sport].length]!
      const playerId = `kothseason-${tag}-t${seatOf.get(rosterId)}-p${n + 1}`
      position.set(playerId, pos)
      const result = await submitPick({
        leagueId, rosterId, playerId, playerName: `Team ${seatOf.get(rosterId)} ${pos} ${n + 1}`, position: pos, team: sport === 'NFL' ? 'KC' : 'BOS',
        madeByUserId: user.id, source: 'user', expectedOverall: overall,
      })
      expect(result.success, JSON.stringify({ overall, result })).toBe(true)
    }
    expect((await prisma.draftSession.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('completed')
    return { user, leagueId, crownRules, seasonYear, totalPicks, seatOf, position }
  }

  it('a Keeper league is created, drafted, played week by week, crowned, and ready for next season', async () => {
    const { prisma } = await import('@/lib/prisma')
    const { recalculateMatchupsForSeasonWeek, scoreRosterForWeek } = await import('@/lib/redraft/scoringEngine')
    const { updateStandings } = await import('@/lib/redraft/standingsEngine')
    const { advanceNflRedraftScheduleWeek } = await import('@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime')
    const { scoreActivePlayoffRound } = await import('@/lib/playoff-runtime/playoffRoundScoring')
    const { WEEK_ROLLER_ACTOR, rollPostseason } = await import('@/lib/season-week/rollSeasonWeek')
    const rules = await import('@/lib/king-of-the-hill/rules')
    const service = await import('@/lib/king-of-the-hill/service')
    const { KOTH_STATE_KEY } = await import('@/lib/king-of-the-hill/state')
    const { kothPositionGroup } = await import('@/lib/king-of-the-hill/crown')
    const { readScoreAdjustments } = await import('@/lib/score-adjustments/scoreAdjustments')
    const { loadLeagueTeams } = await import('@/lib/decision-os/trade/loadDealTeams')
    const { readCommissionerDropReleases } = await import('@/lib/waiver-wire/commissionerDropReleases')
    const { getRosterPlayerIds } = await import('@/lib/waiver-wire/roster-utils')
    type CrownState = import('@/lib/king-of-the-hill/state').KothSeasonState
    const db = prisma as any
    const tag = randomUUID().slice(0, 8)

    const { user, leagueId, crownRules, seasonYear, totalPicks, seatOf, position } = await createAndDraft('NFL', 'keeper', tag)

    // The finished draft built the season: a roster a team, every drafted player, and a schedule.
    const season = await db.redraftSeason.findFirstOrThrow({ where: { leagueId } })
    const seasonId = season.id as string
    const rosters = (await db.redraftRoster.findMany({ where: { seasonId }, orderBy: { id: 'asc' } })) as Array<{ id: string; teamName: string | null; ownerName: string | null }>
    expect(rosters).toHaveLength(TEAMS)
    expect(await db.redraftRosterPlayer.count({ where: { roster: { seasonId } } })).toBe(totalPicks)
    const generic = (await prisma.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true } })) as Array<{ id: string; redraftRosterId: string | null }>
    const genericOf = (redraftRosterId: string) => generic.find((g) => g.redraftRosterId === redraftRosterId)!.id
    const skill = new Map(rosters.map((r) => [r.id, int(rngFor(`skill:${seatOf.get(genericOf(r.id))}`), 0, 20)]))
    const nameOf = (id: string | null | undefined) => { const r = rosters.find((x) => x.id === id); return String(r?.teamName || r?.ownerName || '') }
    const lastRegularWeek = season.playoffStartWeek - 1
    expect(season.season).toBe(seasonYear)
    expect(lastRegularWeek).toBeGreaterThanOrEqual(10)
    expect(season.totalWeeks).toBeGreaterThanOrEqual(season.playoffStartWeek)
    const schedule = (await db.redraftMatchup.findMany({ where: { seasonId } })) as Array<{ week: number; homeRosterId: string; awayRosterId: string | null }>
    for (let week = 1; week <= lastRegularWeek; week++) {
      const games = schedule.filter((m) => m.week === week && m.awayRosterId)
      expect(games.length, `games in week ${week}`).toBe(TEAMS / 2)
      expect(new Set(games.flatMap((m) => [m.homeRosterId, m.awayRosterId])).size, `teams playing in week ${week}`).toBe(TEAMS)
    }
    note('drafted', { picks: totalPicks, season: seasonYear, regularWeeks: lastRegularWeek, playoffStartWeek: season.playoffStartWeek, totalWeeks: season.totalWeeks, status: season.status })

    /** Stat rows for everyone on a roster this week: the stat sync's work. */
    const writeStats = async (week: number) => {
      const players = (await db.redraftRosterPlayer.findMany({ where: { roster: { seasonId }, droppedAt: null }, select: { playerId: true, rosterId: true, position: true } })) as Array<{ playerId: string; rosterId: string; position: string }>
      await db.playerWeeklyScore.createMany({
        data: players.map((p) => ({
          playerId: p.playerId, week, season: seasonYear, sport: 'NFL', isFinalized: true,
          // The label is the seat and pick, not the random tag, so every run plays the same season.
          stats: nflStats(p.position, rngFor(`stats:${p.playerId.slice(p.playerId.indexOf('-t') + 1)}:${week}`), skill.get(p.rosterId) ?? 5),
        })),
      })
    }
    const crownState = async (): Promise<CrownState> =>
      ((await db.specialtyPhaseState.findUnique({ where: { leagueId } }))?.metadata?.[KOTH_STATE_KEY] ?? null) as CrownState
    const chatPosts = async () =>
      ((await db.leagueChatMessage.findMany({ where: { leagueId }, orderBy: { createdAt: 'asc' } })) as Array<{ userId: string; type: string; message: string; metadata: any }>)
        .filter((m) => m.metadata?.kothCrown === true)

    // ── 3. The regular season, a week at a time, in the scoring job's order. ───────────────────────────
    type WeekLog = {
      week: number; king: string | null; base: Map<string, number>; stored: Map<string, number>; opponent: Map<string, string>
      kingPlayers: Array<{ playerId: string; points: number }>
      /** Players on waivers under a release record once the week's crown run was done (the record keeps two weeks). */
      released: Array<{ playerId: string; rosterId: string }>
    }
    const weeks: WeekLog[] = []
    let king: string | null = null
    for (let week = 1; week <= lastRegularWeek; week++) {
      vi.setSystemTime(afterWeek(week))
      await writeStats(week)
      const scored = await recalculateMatchupsForSeasonWeek(seasonId, week)
      expect(scored.incomplete, `week ${week} games left unscored`).toBe(0)
      await updateStandings(seasonId, week)

      // What the stats alone are worth, read before the crown run changes any roster.
      const base = new Map<string, number>()
      for (const r of rosters) base.set(r.id, round2((await scoreRosterForWeek({ leagueId, rosterId: r.id, week, seasonYear })).points))
      const kingPlayers = king
        ? ((await scoreRosterForWeek({ leagueId, rosterId: king, week, seasonYear, includeBench: true, collectPlayerPoints: true })).playerPoints ?? []).map((p) => ({ playerId: p.playerId, points: p.points }))
        : []
      const games = (await db.redraftMatchup.findMany({ where: { seasonId, week } })) as Array<{ homeRosterId: string; awayRosterId: string | null; homeScore: number; awayScore: number; status: string }>
      const stored = new Map<string, number>()
      const opponent = new Map<string, string>()
      for (const g of games.filter((m) => m.awayRosterId)) {
        expect(g.status, `week ${week} game status`).toBe('final')
        stored.set(g.homeRosterId, Number(g.homeScore)); stored.set(g.awayRosterId!, Number(g.awayScore))
        opponent.set(g.homeRosterId, g.awayRosterId!); opponent.set(g.awayRosterId!, g.homeRosterId)
      }
      const log: WeekLog = { week, king, base, stored, opponent, kingPlayers, released: [] }
      weeks.push(log)

      const run = await service.runKingOfTheHillForSeason(seasonId)
      expect(run, `week ${week}`).toMatchObject({ outcome: 'ok', decided: 1, pending: 0 })
      // Asked again, as the job does every few minutes, it changes nothing.
      expect(await service.runKingOfTheHillForSeason(seasonId)).toMatchObject({ outcome: 'ok', decided: 0, announced: 0, dropped: 0 })
      king = (await crownState()).king
      log.released = readCommissionerDropReleases((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings)

      // A trade graded now: the crown is on the King's team alone, read from the weeks this database holds, and
      // off everyone's once the regular season is over (by default a dethroned King keeps his players then).
      const crowned = (await loadLeagueTeams(leagueId))!.teams.filter((t) => t.crown)
      expect(crowned.map((t) => t.rosterId), `week ${week} crown in the trade grade`).toEqual(week < lastRegularWeek ? [genericOf(king!)] : [])
      if (week < lastRegularWeek) {
        const { crown } = crowned[0]!
        expect(crown).toMatchObject({ kingRosterId: king, dropCount: crownRules.dropCount, sport: 'NFL' })
        expect(crown!.weeks).toHaveLength(week)
        for (const p of kingPlayers) expect(crown!.weeks[week - 1]!.get(p.playerId)?.points, `week ${week} ${p.playerId}`).toBeCloseTo(p.points, 2)
        expect(crown!.lose).toBeGreaterThan(0)
        expect(crown!.lose).toBeLessThan(1)
        expect([...crown!.held].sort()).toEqual([...new Set(crowned[0]!.ids)].sort())
      }

      const closed = await advanceNflRedraftScheduleWeek({ seasonId, action: 'advance_week', week, actorUserId: WEEK_ROLLER_ACTOR, commissionerOverride: false })
      expect(closed.ok, JSON.stringify(closed)).toBe(true)
    }

    const afterRegular = await crownState()
    expect(afterRegular.entries.map((e) => e.week)).toEqual(weeks.map((w) => w.week))
    const settingsAfterRegular = (await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).settings
    const adjustments = readScoreAdjustments(settingsAfterRegular).filter((a) => a.source === 'koth_crown')
    let dethronings = 0
    let defences = 0
    for (const [i, w] of weeks.entries()) {
      const entry = afterRegular.entries[i]!
      const leaders = (ids: string[]) => { const best = Math.max(...ids.map((id) => w.stored.get(id)!)); return ids.filter((id) => w.stored.get(id) === best) }
      // The King's bonus is in his score, and in nobody else's: every stored score is the stats plus it.
      for (const r of rosters) {
        const bonus = w.king === r.id ? crownRules.crownBonus : 0
        expect(w.stored.get(r.id), `week ${w.week} ${nameOf(r.id)}`).toBeCloseTo(w.base.get(r.id)! + bonus, 2)
        const recorded = adjustments.filter((a) => a.week === w.week && a.rosterId === r.id).reduce((n, a) => n + a.points, 0)
        expect(round2(recorded), `week ${w.week} ${nameOf(r.id)} recorded bonus`).toBe(bonus)
      }
      if (!w.king) {
        // Week 1: the highest scorer is the first King.
        expect(entry.outcome).toBe('first_crown')
        expect(leaders(rosters.map((r) => r.id))).toContain(entry.kingAfter)
        continue
      }
      // After that, the King keeps the crown unless he loses his own game, bonus included.
      const lost = w.stored.get(w.opponent.get(w.king)!)! > w.stored.get(w.king)!
      expect(entry.kingBefore).toBe(w.king)
      expect(entry.outcome, `week ${w.week}`).toBe(lost ? 'dethroned' : 'defended')
      if (!lost) {
        defences += 1
        expect(entry.kingAfter).toBe(w.king)
        expect(entry.drops).toEqual([])
        continue
      }
      dethronings += 1
      // The new King is the week's highest scorer among everyone else.
      expect(leaders(rosters.map((r) => r.id).filter((id) => id !== w.king))).toContain(entry.kingAfter)
      // He lost his best players, the best one at each position, and only players who scored.
      const bestAt = new Map<string, number>()
      for (const p of w.kingPlayers) {
        const group = kothPositionGroup('NFL', position.get(p.playerId)!)
        if (p.points > 0) bestAt.set(group, Math.max(bestAt.get(group) ?? 0, p.points))
      }
      const expectedPoints = [...bestAt.values()].sort((a, b) => b - a).slice(0, crownRules.dropCount)
      expect(entry.drops.map((d) => d.points).sort((a, b) => b - a), `week ${w.week} released`).toEqual(expectedPoints)
      const groups = entry.drops.map((d) => kothPositionGroup('NFL', d.position))
      expect(new Set(groups).size, `week ${w.week} positions ${groups.join(',')}`).toBe(groups.length)
      expect(entry.drops.every((d) => d.status === 'dropped')).toBe(true)
      for (const d of entry.drops) {
        expect(d.points).toBe(bestAt.get(kothPositionGroup('NFL', d.position)))
        // Off his season roster, off his roster page, and on waivers under the release record.
        expect(await db.redraftRosterPlayer.count({ where: { rosterId: w.king, playerId: d.playerId, droppedAt: null } })).toBe(0)
        expect(w.released.some((r) => r.playerId === d.playerId && r.rosterId === w.king), `week ${w.week} ${d.playerName} on waivers`).toBe(true)
      }
      // The roster page's copy, read the way the waiver wire reads it. (Its draft history still names him, as after any drop.)
      const page = (await prisma.roster.findUniqueOrThrow({ where: { id: genericOf(w.king) }, select: { playerData: true } })).playerData as { starters?: string[] }
      for (const d of entry.drops) {
        expect(getRosterPlayerIds(page), `week ${w.week} roster page`).not.toContain(d.playerId)
        expect(page.starters ?? [], `week ${w.week} lineup`).not.toContain(d.playerId)
      }
    }
    // This season has both: weeks the King held on, and weeks the crown moved with players released.
    expect(defences).toBeGreaterThan(0)
    expect(dethronings).toBeGreaterThan(0)
    expect(afterRegular.entries.some((e) => e.drops.length === crownRules.dropCount)).toBe(true)

    // League chat was told once a week, by the commissioner's account, with the King's name.
    const regularPosts = await chatPosts()
    expect(regularPosts.map((m) => m.metadata.week)).toEqual(weeks.map((w) => w.week))
    for (const [i, post] of regularPosts.entries()) {
      const entry = afterRegular.entries[i]!
      expect(post).toMatchObject({ userId: user.id, type: 'host_announcement' })
      expect(post.metadata).toMatchObject({ outcome: entry.outcome, kingRosterId: entry.kingAfter })
      expect(post.message).toContain('King of the Hill')
      expect(post.message).toContain(nameOf(entry.kingAfter))
      for (const d of entry.drops) expect(post.message).toContain(d.playerName)
    }
    note('regular season', afterRegular.entries.map((e) => ({
      week: e.week, outcome: e.outcome, king: nameOf(e.kingAfter), released: e.drops.map((d) => `${d.playerName} (${d.points})`),
    })))

    // ── 4. The playoffs: the bracket was built when the last week closed. ──────────────────────────────
    const inPlayoffs = await db.redraftSeason.findUniqueOrThrow({ where: { id: seasonId } })
    expect(inPlayoffs.status).toBe('playoffs')
    expect(await db.redraftPlayoffBracket.findUnique({ where: { seasonId } })).toBeTruthy()
    const kingIntoPlayoffs = afterRegular.king
    let finalized: { championRosterId?: string | null; offseasonEntered?: boolean } | null = null
    for (let week = season.playoffStartWeek; week <= season.totalWeeks && !finalized; week++) {
      vi.setSystemTime(afterWeek(week))
      await writeStats(week)
      const scored = await scoreActivePlayoffRound(
        { seasonId, calendarWeek: week },
        { finalizeWeek: (async () => ({ finalized: true, alreadyFinal: false })) as never },
      )
      expect(scored.matchupsScored, `playoff week ${week} ${scored.outcome}`).toBeGreaterThan(0)
      const run = await service.runKingOfTheHillForSeason(seasonId)
      expect(run.outcome).toBe('ok')
      for (let pass = 0; pass < 3 && !finalized; pass++) {
        const mine = (await rollPostseason({ limit: 200 })).outcomes.filter((o) => o.seasonId === seasonId)
        const done = mine.find((o) => o.step === 'finalized') as { championRosterId?: string | null; offseasonEntered?: boolean } | undefined
        if (done) finalized = done
        if (!mine.length || mine.some((o) => o.step === 'held')) break
      }
    }
    expect(finalized, 'the season was finalized').toBeTruthy()
    const championId = finalized!.championRosterId!
    expect(rosters.map((r) => r.id)).toContain(championId)

    // ── 5. The champion is the season's King of the Hill. ──────────────────────────────────────────────
    const ended = await crownState()
    expect(ended.seasonId).toBe(seasonId)
    expect(ended.champion).toMatchObject({ rosterId: championId, teamName: nameOf(championId) })
    expect(ended.king).toBe(championId)
    const playoffEntries = ended.entries.filter((e) => e.phase === 'playoffs')
    expect(playoffEntries.length).toBeGreaterThan(0)
    expect(playoffEntries[0]!.kingBefore).toBe(kingIntoPlayoffs)
    // By default nobody loses players in the playoffs.
    expect(playoffEntries.flatMap((e) => e.drops)).toEqual([])
    const allPosts = await chatPosts()
    // One weekly post per playoff round, then one post of its own for the champion.
    expect(allPosts.length).toBe(weeks.length + playoffEntries.length)
    const crowning = ((await db.leagueChatMessage.findMany({ where: { leagueId } })) as Array<{ userId: string; type: string; message: string; metadata: any }>)
      .filter((m) => m.metadata?.kothChampion === true)
    expect(crowning, 'the champion was announced in league chat, once').toHaveLength(1)
    expect(crowning[0]).toMatchObject({ userId: user.id, type: 'host_announcement' })
    expect(crowning[0]!.metadata).toMatchObject({ championRosterId: championId, season: seasonYear })
    expect(crowning[0]!.message).toContain(`${nameOf(championId)} wins the ${seasonYear} championship and is crowned King of the Hill`)
    // It tells a Keeper league what comes next for a Keeper league.
    expect(crowning[0]!.message).toContain('Next season starts with keepers')
    note('playoffs', { rounds: playoffEntries.map((e) => ({ week: e.week, outcome: e.outcome, king: nameOf(e.kingAfter) })), champion: nameOf(championId), posts: [...allPosts.slice(-2), crowning[0]!].map((m) => m.message) })

    // ── 6. A Keeper league: next season is open, with the keeper window, and it is still King of the Hill. ─
    const endedSeason = await db.redraftSeason.findUniqueOrThrow({ where: { id: seasonId } })
    expect(endedSeason.status).toBe('complete')
    const incoming = await db.redraftSeason.findFirstOrThrow({ where: { leagueId, NOT: { id: seasonId } } })
    expect(incoming.season).toBe(seasonYear + 1)
    expect(await db.redraftRoster.count({ where: { seasonId: incoming.id } })).toBe(TEAMS)
    const keeperWindow = await db.keeperSelectionSession.findFirstOrThrow({ where: { leagueId } })
    expect(keeperWindow).toMatchObject({ status: 'open', seasonId: incoming.id })
    const leagueAfter = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    expect(leagueAfter).toMatchObject({ leagueType: 'keeper', leagueVariant: 'king_of_the_hill' })
    expect(rules.readKingOfTheHillRules(leagueAfter.settings)).toEqual(crownRules)
    // The league page now shows the new season: nobody wears the crown yet, and last season's King is remembered.
    const status = await service.readKingOfTheHillStatus(leagueId)
    expect(status).toMatchObject({ season: seasonYear + 1, king: null, champion: null, history: [], rules: crownRules })
    await expectChampionInStandings(leagueId, seasonYear, championId)
    expect(status!.pastKings).toEqual([expect.objectContaining({ season: seasonYear, teamName: nameOf(championId) })])
    // The new season has no games yet, so there is nothing to decide and nothing is posted.
    expect(await service.runKingOfTheHillForSeason(incoming.id)).toMatchObject({ outcome: 'ok', decided: 0, announced: 0 })
    expect((await chatPosts()).length).toBe(allPosts.length)
    // And the finished season's record is untouched by that.
    expect((await crownState()).champion).toMatchObject({ rosterId: championId })

    // ── 7. The commissioner renews it for next season. ─────────────────────────────────────────────────
    const renew = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
    const { NextRequest } = await import('next/server')
    const renewUrl = `http://127.0.0.1/api/commissioner/leagues/${leagueId}/renew`
    const params = { params: Promise.resolve({ leagueId }) }
    const offered = await (await renew.GET(new NextRequest(renewUrl), params)).json()
    expect(offered.kingOfTheHillBase).toBe('keeper')
    // It renews as the league it is. Another format is refused, and nothing is changed by asking.
    const refused = await renew.POST(new NextRequest(renewUrl, { method: 'POST', body: JSON.stringify({ leagueType: 'dynasty' }) }), params)
    expect(await refused.json()).toMatchObject({ error: 'king_of_the_hill_format_locked' })
    expect(refused.status).toBe(400)
    expect(await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).toMatchObject({ leagueType: 'keeper', leagueVariant: 'king_of_the_hill', season: leagueAfter.season })
    const renewed = await renew.POST(new NextRequest(renewUrl, { method: 'POST', body: JSON.stringify({}) }), params)
    const renewedBody = await renewed.json()
    expect(renewed.status, JSON.stringify(renewedBody).slice(0, 400)).toBe(200)
    expect(renewedBody).toMatchObject({ ok: true, nextSeason: seasonYear + 1 })
    const leagueRenewed = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    expect(leagueRenewed).toMatchObject({ leagueType: 'keeper', leagueVariant: 'king_of_the_hill', season: seasonYear + 1, isDynasty: false })
    expect(rules.readKingOfTheHillRules(leagueRenewed.settings)).toEqual(crownRules)
    // Still one season played and one to come: renewing did not skip a year or build a third season.
    expect(await db.redraftSeason.count({ where: { leagueId } })).toBe(2)
    const statusRenewed = await service.readKingOfTheHillStatus(leagueId)
    expect(statusRenewed).toMatchObject({ season: seasonYear + 1, king: null, champion: null, rules: crownRules })
    expect(statusRenewed!.pastKings).toEqual([expect.objectContaining({ season: seasonYear, teamName: nameOf(championId) })])
    note('renewed', { nextSeason: renewedBody.nextSeason, leagueType: leagueRenewed.leagueType, leagueVariant: leagueRenewed.leagueVariant, pastKings: statusRenewed!.pastKings })
  }, 1_800_000)

  /*
   * A Redraft league starts next season with an empty roster and a new draft, and it gets there by one of
   * two renewals: NBA has its own (lib/redraft/offseason/renewNativeRedraft.ts), every other sport shares
   * the other (renewRedraftLeague.ts). Each rewrites `League.settings`, where the crown rules live. The
   * games here are scored by hand, the scoring job's work; everything that closes the season is the engine.
   */
  it.each(['NFL', 'NBA'] as const)('%s: a Redraft league crowns its champion and renews into a new draft, still King of the Hill', async (sport) => {
    const { prisma } = await import('@/lib/prisma')
    const { updateStandings } = await import('@/lib/redraft/standingsEngine')
    const { advanceNflRedraftScheduleWeek } = await import('@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime')
    const { WEEK_ROLLER_ACTOR, rollPostseason } = await import('@/lib/season-week/rollSeasonWeek')
    const { CURRENT_DRAFT_SESSION_ORDER } = await import('@/lib/draft-room/currentDraftSession')
    const { planKothRulesPatch, withKothRulesEdits } = await import('@/lib/king-of-the-hill/rulesPatch')
    const rules = await import('@/lib/king-of-the-hill/rules')
    const service = await import('@/lib/king-of-the-hill/service')
    const renew = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
    const { NextRequest } = await import('next/server')
    const db = prisma as any
    const tag = randomUUID().slice(0, 8)
    const { leagueId, crownRules, seasonYear, totalPicks } = await createAndDraft(sport, 'redraft', tag)

    // The commissioner raises the bonus to +15 before the season: next season must keep that, not the default.
    const plan = planKothRulesPatch(crownRules, { crownBonus: 15 })
    if (!plan.ok) throw new Error(plan.error)
    const saved = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    await prisma.league.update({ where: { id: leagueId }, data: { settings: withKothRulesEdits(saved.settings, plan.edits) as never } })
    const edited = { ...crownRules, crownBonus: 15 }

    const season = await db.redraftSeason.findFirstOrThrow({ where: { leagueId } })
    const seasonId = season.id as string
    const rosters = (await db.redraftRoster.findMany({ where: { seasonId }, orderBy: { id: 'asc' } })) as Array<{ id: string; teamName: string | null; ownerName: string | null }>
    const nameOf = (id: string) => { const r = rosters.find((x) => x.id === id)!; return String(r.teamName || r.ownerName || '') }
    const lastRegularWeek = season.playoffStartWeek - 1
    vi.useRealTimers()

    for (let week = 1; week <= lastRegularWeek; week++) {
      const games = (await db.redraftMatchup.findMany({ where: { seasonId, week } })) as Array<{ id: string; homeRosterId: string; awayRosterId: string | null }>
      const pts = (rosterId: string) => int(rngFor(`${rosters.findIndex((r) => r.id === rosterId)}:${week}`), 80, 160)
      // Added to what is there, because a King's bonus may already be on the row.
      for (const g of games) {
        await db.redraftMatchup.update({
          where: { id: g.id },
          data: { homeScore: { increment: pts(g.homeRosterId) }, ...(g.awayRosterId ? { awayScore: { increment: pts(g.awayRosterId) } } : {}), status: 'final' },
        })
      }
      await updateStandings(seasonId, week)
      expect(await service.runKingOfTheHillForSeason(seasonId), `week ${week}`).toMatchObject({ outcome: 'ok', decided: 1, pending: 0 })
      const closed = await advanceNflRedraftScheduleWeek({ seasonId, action: 'advance_week', week, actorUserId: WEEK_ROLLER_ACTOR, commissionerOverride: false })
      expect(closed.ok, JSON.stringify(closed)).toBe(true)
    }
    expect((await db.redraftSeason.findUniqueOrThrow({ where: { id: seasonId } })).status).toBe('playoffs')

    let championId: string | null = null
    for (let pass = 0; pass < 8 && !championId; pass++) {
      const open = await db.redraftPlayoffMatchup.findMany({ where: { seasonId, winnerRosterId: null, homeRosterId: { not: null }, awayRosterId: { not: null } } })
      for (const m of open) await db.redraftPlayoffMatchup.update({ where: { id: m.id }, data: { homeScore: 120, awayScore: 100, status: 'final' } })
      const mine = (await rollPostseason({ limit: 500 })).outcomes.filter((o) => o.seasonId === seasonId)
      expect(mine.filter((o) => o.step === 'held'), JSON.stringify(mine)).toEqual([])
      championId = (mine.find((o) => o.step === 'finalized') as { championRosterId?: string } | undefined)?.championRosterId ?? null
    }
    expect(championId, 'a champion was crowned').toBeTruthy()
    const atEnd = await service.readKingOfTheHillStatus(leagueId)
    expect(atEnd).toMatchObject({ season: seasonYear, rules: edited, king: { rosterId: championId }, champion: { rosterId: championId, teamName: nameOf(championId!) } })

    // The commissioner renews. A Redraft base starts over: next season, empty rosters, a new draft to schedule.
    const renewUrl = `http://127.0.0.1/api/commissioner/leagues/${leagueId}/renew`
    const params = { params: Promise.resolve({ leagueId }) }
    const res = await renew.POST(new NextRequest(renewUrl, { method: 'POST', body: JSON.stringify({}) }), params)
    const body = await res.json()
    expect(res.status, JSON.stringify(body).slice(0, 400)).toBe(200)
    expect(body).toMatchObject({ ok: true, nextSeason: seasonYear + 1 })

    const after = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
    expect(after).toMatchObject({ sport, leagueType: 'redraft', leagueVariant: 'king_of_the_hill', season: seasonYear + 1, waiverType: 'faab' })
    expect(rules.isKingOfTheHillLeague(after)).toBe(true)
    expect(rules.readKingOfTheHillRules(after.settings)).toEqual(edited)
    const next = await db.redraftSeason.findFirstOrThrow({ where: { leagueId, season: seasonYear + 1 } })
    expect(await db.redraftSeason.count({ where: { leagueId } })).toBe(2)
    expect(await db.redraftRosterPlayer.count({ where: { droppedAt: null, roster: { seasonId: next.id } } })).toBe(0)
    const draft = await prisma.draftSession.findFirstOrThrow({ where: { leagueId }, orderBy: CURRENT_DRAFT_SESSION_ORDER })
    expect(draft.status).toBe('pre_draft')
    expect(await prisma.draftPick.count({ where: { sessionId: draft.id } })).toBe(0)
    // Last season's rosters are history, not gone.
    expect(await db.redraftRosterPlayer.count({ where: { roster: { seasonId } } })).toBe(totalPicks)

    const status = await service.readKingOfTheHillStatus(leagueId)
    expect(status).toMatchObject({ season: seasonYear + 1, king: null, champion: null, history: [], rules: edited })
    await expectChampionInStandings(leagueId, seasonYear, championId!)
    expect(status!.pastKings).toEqual([expect.objectContaining({ season: seasonYear, teamName: nameOf(championId!) })])
    note(`${sport} redraft renewed`, { champion: nameOf(championId!), nextSeason: body.nextSeason, pastKings: status!.pastKings })

    // Pressing Renew again does not skip a season.
    await renew.POST(new NextRequest(renewUrl, { method: 'POST', body: JSON.stringify({ expectedSeason: seasonYear }) }), params)
    expect((await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })).season).toBe(seasonYear + 1)
    expect(await db.redraftSeason.count({ where: { leagueId } })).toBe(2)
  }, 1_800_000)

  /*
   * The scoring job can overlap itself: two worker replicas, or a retry while the first request is still
   * going. Three finished weeks are waiting and three runs start together. Each week must be decided,
   * paid and posted once.
   */
  it('decides, pays and posts each week once when several runs start at the same moment', async () => {
    const { prisma } = await import('@/lib/prisma')
    const { runKingOfTheHillForSeason, readKingOfTheHillStatus } = await import('@/lib/king-of-the-hill/service')
    const { isCrownBonusAdjustment, readScoreAdjustments } = await import('@/lib/score-adjustments/scoreAdjustments')
    const db = prisma as any
    const tag = randomUUID()
    await prisma.appUser.create({ data: { id: tag, email: `kothrace-${tag}@createleague.invalid`, username: `kothrace-${tag}` } })
    await db.league.create({
      data: {
        id: tag, userId: tag, platform: 'manual', platformLeagueId: tag, name: 'Crown race', sport: 'NFL', season: 2026,
        leagueType: 'redraft', leagueVariant: 'king_of_the_hill', settings: { conceptSetup: { kingOfTheHill: { baseFormat: 'redraft' } } },
      },
    })
    const season = await db.redraftSeason.create({ data: { leagueId: tag, sport: 'NFL', season: 2026, status: 'active', totalWeeks: 17, playoffStartWeek: 15, currentWeek: 4 } })
    const [a, b] = await Promise.all(['A', 'B'].map((name) =>
      db.redraftRoster.create({ data: { seasonId: season.id, leagueId: tag, ownerId: `${tag}-${name}`, ownerName: name, teamName: `Team ${name}` } })))
    // A wins week 1; 95 + 10 beats 98 in week 2; 80 + 10 loses to 110 in week 3. Week 4 is still to play.
    for (const [week, home, away] of [[1, 100, 80], [2, 95, 98], [3, 80, 110], [4, 0, 0]] as const) {
      await db.redraftMatchup.create({
        data: { leagueId: tag, seasonId: season.id, week, homeRosterId: a.id, awayRosterId: b.id, homeScore: home, awayScore: away, status: week === 4 ? 'scheduled' : 'final' },
      })
    }
    const runs = await Promise.all([1, 2, 3].map(() => runKingOfTheHillForSeason(season.id)))
    expect(runs.reduce((n, r) => n + r.decided, 0), JSON.stringify(runs)).toBe(3)
    expect(await runKingOfTheHillForSeason(season.id)).toMatchObject({ outcome: 'ok', decided: 0, announced: 0, pending: 0, king: b.id })

    const status = (await readKingOfTheHillStatus(tag))!
    expect(status.history.map((e) => [e.week, e.outcome, e.kingAfter])).toEqual([[1, 'first_crown', a.id], [2, 'defended', a.id], [3, 'dethroned', b.id]])
    const league = await prisma.league.findUniqueOrThrow({ where: { id: tag } })
    const bonuses = readScoreAdjustments(league.settings).filter(isCrownBonusAdjustment)
    expect(bonuses.map((x) => [x.week, x.rosterId, x.points]).sort()).toEqual([[2, a.id, 10], [3, a.id, 10], [4, b.id, 10]])
    const scores = await db.redraftMatchup.findMany({ where: { seasonId: season.id }, orderBy: { week: 'asc' } })
    expect(scores.map((m: { homeScore: number; awayScore: number }) => [m.homeScore, m.awayScore])).toEqual([[100, 80], [105, 98], [90, 110], [0, 10]])
    const posts = (await db.leagueChatMessage.findMany({ where: { leagueId: tag } })) as Array<{ metadata: { week: number } }>
    expect(posts.map((m) => m.metadata.week).sort()).toEqual([1, 2, 3])
  }, 120_000)
})
