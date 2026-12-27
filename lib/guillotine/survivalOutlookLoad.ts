import 'server-only'

/**
 * Server half of ./survivalOutlook.ts: for each team alive in a Guilly league, its starters this week, how
 * many games each still has, and the AF projection for those games. Two entry points, one core:
 *
 *   - `loadSurvivalOutlook` (native): starters from the season's redraft rosters and this week's lineups,
 *     keyed by the LEAGUE roster id the chop line (`dangerTiers`, `home.scores`) is keyed by — mapped from
 *     the redraft rosters exactly as the chop preview maps them (./chopPreviewLoad.ts).
 *   - `loadImportedSurvivalOutlook` (imported): starters from each team's stored `Roster` row, keyed by the
 *     provider roster id the imported view is keyed by (./importedGuillyView.ts), joined by the shared
 *     team↔roster resolver. The stored row is the last sync's lineup: the live Sleeper read would call the
 *     provider from a request path, which the DB-first boundary forbids.
 *
 * The core reads only what is stored: the league player board (`loadLeaguePlayerMetrics` — each starter's
 * weekly AF projection AND his club, in any roster id space) and the week's slate (`readWeekGames`, every
 * sport). No provider is called. Never throws: a part that cannot be read leaves the outlook null, and the
 * board then shows no odds rather than wrong ones.
 *
 * A BEST BALL league has no lineup to read — a stored starter there is only a player who has already played — so both
 * entry points hand its whole roster to ./bestBallOutlook.ts.
 *
 * Both kinds also read the points each player has this week (`LeaguePlayerWeeklyScore`, the same table for an imported
 * league and a native one): a player in a live game has part of his projection on the board already.
 */
import { prisma } from '@/lib/prisma'
import { readWeekGames } from '@/lib/redraft/weekGames'
import { loadWeekLineups, weekSlotType } from '@/lib/redraft/weekLineupSlots'
import { isNflRedraftScoringStarterSlot } from '@/lib/scoring-runtime/canonicalNflRedraftScoringRuntime'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { projectionTeamKey } from '@/lib/af-projections/leagueProjectionSchedule'
import { loadLeaguePlayerMetrics } from '@/lib/af-projections/leaguePlayerMetrics'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { resolveRostersForTeams } from '@/lib/leagues/rosterTeamIdentity'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { displayPosition } from '@/lib/core-app/positionLabels'
import { buildBestBallSlots, isBestBallCandidateSlot } from '@/lib/bestball/productionLineup'
import { loadBestBallWeekRosterRows } from '@/lib/redraft/bestBallWeekRoster'
import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import { bestBallTeamOutlook, importedBestBallSlots } from './bestBallOutlook'
import { lineupSetsItself } from './guillotineBestBall'
import { rosterIdForOwner } from './finishGuillotineSeason'
import { periodStarterGames, teamOutlook, type StarterGames, type TeamOutlook } from './survivalOutlook'
import { readPeriodWeeks, weeksInPeriod } from './eliminationPeriods'
import { guillotineByeDayKey } from './byeDayLoad'
import { easternDayKey } from '@/lib/redraft/lineupLock'
import { isDailyLineupScoringEnabled } from '@/lib/redraft/dailyLineups'

const DAILY = new Set(['NBA', 'NHL', 'MLB', 'NCAAB', 'SOCCER'])

type Lineup = { playerId: string; team?: string | null }

/** One week's slate and board: games per club (and how many are not over), each player's projection and club. */
async function readWeek(args: { leagueId: string; sport: string; season: number; week: number; ids: string[]; now: Date; tonight?: boolean }) {
  const window = DAILY.has(args.sport) ? resolveDailySportWeekWindow(args.sport, args.season, args.week) : null
  // A bye day's games count for no one (./byeDay.ts): they are never "left to play", even before they are over.
  const byeLeague = DAILY.has(args.sport)
    ? await prisma.league.findUnique({ where: { id: args.leagueId }, select: { settings: true } }).catch(() => null)
    : null
  const byeDay = byeLeague
    ? await guillotineByeDayKey({ leagueId: args.leagueId, sport: args.sport, settings: byeLeague.settings, season: args.season, week: args.week }).catch(() => null)
    : null
  const [games, board] = await Promise.all([
    readWeekGames(prisma, { sport: args.sport, season: args.season, week: args.week, seasonType: 'regular', dateWindow: window, now: args.now }),
    args.ids.length
      ? loadLeaguePlayerMetrics({ leagueId: args.leagueId, week: args.week, rosterIds: args.ids, limit: args.ids.length, includeTradeValues: false }).catch(() => null)
      : Promise.resolve(null),
  ])
  const pointBoard = board?.season === args.season && board.unit === 'fantasy points'
  const projection = new Map<string, number>()
  const clubOf = new Map<string, string>()
  for (const row of board?.rows ?? []) {
    if (!row.rosterPlayerId) continue
    if (pointBoard && row.weekly != null && Number.isFinite(row.weekly)) projection.set(row.rosterPlayerId, row.weekly)
    if (row.team) clubOf.set(row.rosterPlayerId, row.team)
  }
  // Tonight: today's Eastern date, the key `game_date` and the lock use. Only counted when asked for.
  const todayKey = args.tonight && DAILY.has(args.sport) ? easternDayKey(args.now) : null
  const byClub = new Map<string, { total: number; left: number; leftToday: number }>()
  for (const g of games) {
    const state = normalizeGameStatus(g.status)
    if (state === 'postponed' || state === 'cancelled') continue
    const day = g.startTime ? easternDayKey(g.startTime) : null
    for (const club of [g.homeTeam, g.awayTeam]) {
      const key = projectionTeamKey(args.sport, club)
      if (!key) continue
      const cur = byClub.get(key) ?? { total: 0, left: 0, leftToday: 0 }
      cur.total += 1
      if (state !== 'final' && !(byeDay && day === byeDay)) {
        cur.left += 1
        if (todayKey && day === todayKey) cur.leftToday += 1
      }
      byClub.set(key, cur)
    }
  }
  return { gamesRead: games.length > 0, projection, clubOf, byClub, tonight: todayKey != null }
}

type WeekRead = Awaited<ReturnType<typeof readWeek>>

/** One player's week: his projection, and his club's games (how many are not over). */
function playerWeek(sport: string, read: readonly WeekRead[], w: WeekRead, p: Lineup) {
  const key = projectionTeamKey(sport, p.team ?? w.clubOf.get(p.playerId) ?? read.find((x) => x.clubOf.has(p.playerId))?.clubOf.get(p.playerId) ?? null)
  const sched = key ? w.byClub.get(key) : undefined
  return {
    projection: w.projection.get(p.playerId) ?? null,
    games: sched?.total ?? 0,
    left: sched?.left ?? 0,
    ...(w.tonight ? { leftToday: sched?.leftToday ?? 0 } : {}),
  }
}

/**
 * Each player's points so far, by `week:playerId`. `scoreLeagueId` is what the table is keyed by: the provider's league
 * id for an imported league, ours for a native one.
 */
async function readScored(args: { scoreLeagueId: string; season: number; weeks: readonly number[]; ids: string[] }): Promise<Scored> {
  const rows = await prisma.leaguePlayerWeeklyScore.findMany({
    where: { leagueId: args.scoreLeagueId, seasonYear: args.season, week: { in: [...args.weeks] }, playerId: { in: args.ids } },
    select: { week: true, playerId: true, points: true, updatedAt: true },
  })
  return {
    points: new Map(rows.map((r) => [`${r.week}:${r.playerId}`, r.points])),
    savedAt: new Map(rows.map((r) => [`${r.week}:${r.playerId}`, r.updatedAt])),
  }
}

type Scored = { points: Map<string, number>; savedAt: Map<string, Date> }

/** The scores on an imported league's board, and when they were last read from the platform. */
type BoardTotals = { points: ReadonlyMap<string, number>; readAt: Date }

/**
 * Points a lineup has that its score on the board does not show yet. On a game day the platform's player points are
 * saved more often than its team totals (2026-12-27: 18 minutes old against 30, at the median), and a point in between
 * is off "still to come" and not on the score, so the team was projected to finish without it. Only player points saved
 * after the totals count: a gap that outlives the next read is a score the commissioner set by hand.
 */
function aheadOfBoard(keys: readonly string[], scored: Scored, total: number | undefined, readAt: Date): number {
  if (total == null || !keys.some((k) => (scored.savedAt.get(k)?.getTime() ?? 0) > readAt.getTime())) return 0
  return Math.max(0, keys.reduce((sum, k) => sum + (scored.points.get(k) ?? 0), 0) - total)
}

/**
 * The shared core: each team's lineup → its outlook over `weeks` (one week, or both weeks of a two-week period,
 * ./eliminationPeriods.ts). Null when no week's slate can be read.
 */
async function outlookForLineups(args: {
  leagueId: string
  /** What `LeaguePlayerWeeklyScore` is keyed by: see `readScored`. */
  scoreLeagueId: string
  sport: string
  season: number
  weeks: readonly number[]
  lineups: ReadonlyMap<string, readonly Lineup[]>
  /** An imported league's board: see `aheadOfBoard`. A native league's score and its players' points are one read. */
  board?: BoardTotals | null
  now: Date
  tonight?: boolean
}): Promise<Record<string, TeamOutlook> | null> {
  const sport = args.sport.toUpperCase()
  const ids = [...new Set([...args.lineups.values()].flat().map((p) => p.playerId))]
  const [read, scored] = await Promise.all([
    Promise.all(args.weeks.map((week) => readWeek({ leagueId: args.leagueId, sport, season: args.season, week, ids, now: args.now, tonight: args.tonight }))),
    // Points only change what is still to come; without them the outlook is the one shown before a game starts.
    readScored({ ...args, ids }).catch((): Scored => ({ points: new Map(), savedAt: new Map() })),
  ])
  // A slate we cannot read would put every starter at "no games left" and every team at 100%.
  if (read.some((w) => !w.gamesRead)) return null

  const out: Record<string, TeamOutlook> = {}
  for (const [teamId, lineup] of args.lineups) {
    const starters: StarterGames[] = lineup.map((p) =>
      periodStarterGames(read.map((w, i) => ({ ...playerWeek(sport, read, w, p), scored: scored.points.get(`${args.weeks[i]}:${p.playerId}`) }))),
    )
    const outlook = teamOutlook(starters)
    const keys = lineup.flatMap((p) => args.weeks.map((week) => `${week}:${p.playerId}`))
    const ahead = args.board ? aheadOfBoard(keys, scored, args.board.points.get(teamId), args.board.readAt) : 0
    out[teamId] = ahead > 0 && outlook.remainingProjection != null
      ? { ...outlook, remainingProjection: Math.round((outlook.remainingProjection + ahead) * 10) / 10 }
      : outlook
  }
  return out
}

/** A player who can count for a best ball team. `weeks`: the weeks of the period he counts in; absent = all of them. */
type BestBallCandidate = Lineup & { position: string | null; weeks?: ReadonlySet<number> }

/** The best ball core: every player who can count, what he has scored, and what he has left (./bestBallOutlook.ts). */
async function outlookForBestBall(args: {
  leagueId: string
  /** What `LeaguePlayerWeeklyScore` is keyed by (`readScored`). */
  scoreLeagueId: string
  sport: string
  season: number
  weeks: readonly number[]
  teams: ReadonlyMap<string, readonly BestBallCandidate[]>
  slots: readonly LineupSlotSpec[]
  /** Each team's score on the board, when the caller has it. */
  current?: ReadonlyMap<string, number>
  now: Date
  tonight?: boolean
}): Promise<Record<string, TeamOutlook> | null> {
  if (args.slots.length === 0) return null
  const sport = args.sport.toUpperCase()
  const ids = [...new Set([...args.teams.values()].flat().map((p) => p.playerId))]
  const [read, scored] = await Promise.all([
    Promise.all(args.weeks.map((week) => readWeek({ leagueId: args.leagueId, sport, season: args.season, week, ids, now: args.now, tonight: args.tonight }))),
    readScored({ ...args, ids }),
  ])
  if (read.some((w) => !w.gamesRead)) return null

  const out: Record<string, TeamOutlook> = {}
  for (const [teamId, players] of args.teams) {
    const current = args.current?.get(teamId) ?? null
    const outlook = bestBallTeamOutlook(
      players.map((p) => ({
        playerId: p.playerId,
        position: p.position,
        weeks: args.weeks.map((week, i) =>
          p.weeks && !p.weeks.has(week)
            ? { banked: 0, projection: null, games: 0, left: 0 }
            : { banked: scored.points.get(`${week}:${p.playerId}`) ?? 0, ...playerWeek(sport, read, read[i]!, p) }),
      })),
      args.slots,
      { current, tonight: read.some((w) => w.tonight) },
    )
    // Points on the board with no player's points behind them: who scored them is unknown, so is what a finish adds.
    const unexplained = (current ?? 0) > 0 && !players.some((p) => args.weeks.some((week) => scored.points.has(`${week}:${p.playerId}`)))
    out[teamId] = unexplained ? { ...outlook, remainingProjection: null } : outlook
  }
  return out
}

/**
 * Native Guilly league: keyed by league roster id. `opts.tonight` (a daily-lineup league's "What you need tonight",
 * ./tonightNeed.ts) also counts each starter's games left on today's Eastern date.
 *
 * `week` is the chop's key week; in a two-week league that is the
 * period's last week, and the outlook covers both of its weeks, with the lineup of the week being played.
 */
export async function loadSurvivalOutlook(
  leagueId: string,
  week: number,
  now: Date = new Date(),
  opts: { tonight?: boolean } = {},
): Promise<Record<string, TeamOutlook> | null> {
  try {
    const [league, season, rosters] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, settings: true, platform: true, bestBallMode: true, leagueVariant: true, leagueType: true, guillotineMode: true } }),
      prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { id: true, season: true, currentWeek: true } }),
      prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true } }),
    ])
    if (!league || !season) return null
    const active = await prisma.redraftRoster.findMany({ where: { seasonId: season.id, isEliminated: false }, select: { id: true, ownerId: true } })
    const leagueRosterOf = new Map<string, string>()
    for (const r of active) {
      const id = rosters.find((x) => x.redraftRosterId === r.id)?.id ?? rosterIdForOwner(r.ownerId, rosters)
      if (id) leagueRosterOf.set(r.id, id)
    }
    const redraftIds = [...leagueRosterOf.keys()]
    if (redraftIds.length === 0) return null
    const weeks = weeksInPeriod(week, readPeriodWeeks(league.settings))
    // Tonight is a daily-lineup league's question only: a weekly lineup has no "tonight" to set.
    const tonight = opts.tonight === true && isDailyLineupScoringEnabled(league.settings, league.sport)
    if (lineupSetsItself(league)) {
      const sport = String(league.sport ?? 'NFL')
      const teams = new Map<string, Map<string, BestBallCandidate & { weeks: Set<number> }>>()
      for (const leagueRosterId of leagueRosterOf.values()) teams.set(leagueRosterId, new Map())
      await Promise.all(weeks.map(async (w) => {
        // Who counts is scoring's own rule: held at his first game of the week, and not on IR or taxi in it.
        const [rows, saved] = await Promise.all([
          loadBestBallWeekRosterRows(prisma, { rosterIds: redraftIds, sport, season: season.season, week: w, platform: league.platform, settings: league.settings }),
          loadWeekLineups(prisma, { redraftRosterIds: redraftIds, season: season.season, week: w }),
        ])
        for (const p of rows) {
          if (!isBestBallCandidateSlot(weekSlotType(p, saved))) continue
          const team = teams.get(leagueRosterOf.get(p.rosterId)!)
          const seen = team?.get(p.playerId)
          if (seen) seen.weeks.add(w)
          else team?.set(p.playerId, { playerId: p.playerId, team: p.team, position: p.position, weeks: new Set([w]) })
        }
      }))
      return await outlookForBestBall({
        leagueId, scoreLeagueId: leagueId, sport, season: season.season, weeks, now, tonight,
        teams: new Map([...teams].map(([id, players]) => [id, [...players.values()]])),
        slots: buildBestBallSlots(sport, league.settings),
      })
    }
    // The lineup that is set now: the calendar week, held inside the period.
    const lineupWeek = Math.min(Math.max(season.currentWeek ?? week, weeks[0]!), week)
    const [players, weekLineups] = await Promise.all([
      prisma.redraftRosterPlayer.findMany({
        where: { rosterId: { in: redraftIds }, droppedAt: null },
        select: { rosterId: true, playerId: true, team: true, slotType: true, position: true },
      }),
      loadWeekLineups(prisma, { redraftRosterIds: redraftIds, season: season.season, week: lineupWeek }),
    ])
    const lineups = new Map<string, Lineup[]>()
    for (const leagueRosterId of leagueRosterOf.values()) lineups.set(leagueRosterId, [])
    for (const p of players) {
      if (!isNflRedraftScoringStarterSlot(weekSlotType(p, weekLineups))) continue
      lineups.get(leagueRosterOf.get(p.rosterId)!)?.push({ playerId: p.playerId, team: p.team })
    }
    return await outlookForLineups({ leagueId, scoreLeagueId: leagueId, sport: String(league.sport ?? 'NFL'), season: season.season, weeks, lineups, now, tonight })
  } catch {
    return null
  }
}

/** A stored lineup's starter ids: an empty slot ('0') and an unresolved `name:` entry are not players. */
function storedStarters(playerData: unknown): string[] {
  if (!playerData || typeof playerData !== 'object') return []
  const s = (playerData as Record<string, unknown>).starters
  return Array.isArray(s) ? s.map(String).filter((id) => id && id !== '0' && !id.startsWith('name:')) : []
}

/** An imported best ball team's players who can count (not on IR or taxi), with the position and club its sync recorded. */
function storedBestBallCandidates(playerData: unknown): BestBallCandidate[] {
  if (!playerData || typeof playerData !== 'object') return []
  const data = playerData as Record<string, unknown>
  const list = (key: string) => (Array.isArray(data[key]) ? (data[key] as unknown[]).map(String) : [])
  const resting = new Set([...list('reserve'), ...list('taxi')])
  const meta = (data.player_metadata && typeof data.player_metadata === 'object' ? data.player_metadata : {}) as Record<string, { position?: unknown; team?: unknown } | undefined>
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return [...new Set(list('players'))]
    .filter((id) => id && id !== '0' && !id.startsWith('name:') && !resting.has(id))
    .map((playerId) => ({ playerId, position: displayPosition(text(meta[playerId]?.position)), team: text(meta[playerId]?.team) }))
}

/** When the week's team totals were last read from the platform; null when that is not known. */
async function boardReadAt(platformLeagueId: string, season: number, week: number): Promise<Date | null> {
  return Promise.resolve()
    .then(() => prisma.weeklyMatchup.aggregate({ where: { leagueId: platformLeagueId, seasonYear: season, week }, _max: { updatedAt: true } }))
    .then((r) => r._max.updatedAt)
    .catch(() => null)
}

/**
 * Imported Guilly league: keyed by provider roster id, for the teams in `aliveRosterIds` (the imported
 * view's standings). Null when the league has no season or no team can be joined to a stored roster.
 *
 * `opts.current`: each of those teams' score this week, as the board shows it.
 */
export async function loadImportedSurvivalOutlook(
  leagueId: string,
  week: number | null,
  aliveRosterIds: readonly string[],
  now: Date = new Date(),
  opts: { current?: ReadonlyMap<string, number> } = {},
): Promise<Record<string, TeamOutlook> | null> {
  if (week == null || aliveRosterIds.length === 0) return null
  try {
    const [league, teams, rosters] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, season: true, platformLeagueId: true, settings: true, bestBallMode: true, leagueVariant: true, leagueType: true } }),
      prisma.leagueTeam.findMany({ where: { leagueId }, select: { externalId: true, platformUserId: true } }),
      prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, playerData: true } }),
    ])
    if (!league?.season) return null
    const alive = new Set(aliveRosterIds)
    const wanted = teams.filter((t) => alive.has(String(t.externalId))).map((t) => ({ externalId: String(t.externalId), platformUserId: t.platformUserId }))
    const rowOf = resolveRostersForTeams(wanted, rosters)
    if (isBestBallLeagueRow(league)) {
      const teams = new Map(wanted.flatMap((t) => {
        const row = rowOf.get(t.externalId)
        return row ? [[t.externalId, storedBestBallCandidates(row.playerData)] as const] : []
      }))
      const slots = importedBestBallSlots(league.settings, league.sport)
      if (teams.size === 0 || !slots || !league.platformLeagueId) return null
      return await outlookForBestBall({ leagueId, scoreLeagueId: league.platformLeagueId, sport: String(league.sport ?? 'NFL'), season: league.season, weeks: [week], teams, slots, current: opts.current, now })
    }
    const lineups = new Map<string, Lineup[]>()
    for (const t of wanted) {
      const row = rowOf.get(t.externalId)
      if (row) lineups.set(t.externalId, storedStarters(row.playerData).map((playerId) => ({ playerId })))
    }
    // Odds need every team alive; a team we cannot join has no outlook, and the board then shows none.
    if (lineups.size === 0) return null
    const readAt = opts.current ? await boardReadAt(league.platformLeagueId, league.season, week) : null
    const board = opts.current && readAt ? { points: opts.current, readAt } : null
    return await outlookForLineups({ leagueId, scoreLeagueId: league.platformLeagueId, sport: String(league.sport ?? 'NFL'), season: league.season, weeks: [week], lineups, board, now })
  } catch {
    return null
  }
}
