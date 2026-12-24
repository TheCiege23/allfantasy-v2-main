/**
 * Aggregates league hub Matchup tab payload: scores, lineups, standings context, light AI copy.
 * Does not mutate scoring rules — read-only assembly from Prisma + optional media resolution.
 */

import { conceptOverlayLabel } from '@/lib/matchup-center/conceptOverlay'
import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'
import { buildRosterLabelMap } from '@/lib/scoring-engine/resolveTeamLabels'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { attachPlayerMediaBatch } from '@/lib/player-media'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { MatchupCenterPayload, MatchupGameStatus, MatchupPlayerSlot, MatchupSidePayload } from '@/lib/matchup-center/types'
import { buildMatchupInsightsBlock } from '@/lib/matchup-center/matchupAiInsights'
import { computeMatchupWinProbability } from '@/lib/matchup-center/winProbability'
import { applyMatchupCommandCenterMeta } from '@/lib/matchup-center/matchupAggregation'
import { sanitizeStarterRow } from '@/lib/matchup-center/validateMatchupPayload'
import { afSideTotal, loadMatchupAfProjections } from '@/lib/matchup-center/afProjections'
import { buildNativeMatchupCenterPayload } from './nativeMatchupCenter'
import { resolveCurrentWeekForLeague } from '@/lib/core-app/currentWeek'
import { storedFantraxPeriod } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import { getMatchupData } from '@/lib/core-app/matchup'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { matchupCenterFromMatchupData } from '@/lib/matchup-center/importedMatchupCenter'

type PlayerWeekScore = { points: number; statLine: unknown }

function buildPlayerWeekMap(rows: { playerId: string; points: number; statLine: unknown }[]): Map<string, PlayerWeekScore> {
  const m = new Map<string, PlayerWeekScore>()
  for (const r of rows) {
    m.set(r.playerId, { points: r.points, statLine: r.statLine ?? null })
  }
  return m
}

function projectionFromStatLine(statLine: unknown): number | null {
  if (!statLine || typeof statLine !== 'object' || Array.isArray(statLine)) return null
  const o = statLine as Record<string, unknown>
  for (const k of ['projectedPoints', 'projected_fantasy_points', 'projection', 'proj', 'pprProjection', 'halfPprProjection']) {
    const v = o[k]
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string') {
      const n = parseFloat(v)
      if (Number.isFinite(n)) return n
    }
  }
  return null
}

function readStatLineString(statLine: unknown, keys: string[]): string | null {
  if (!statLine || typeof statLine !== 'object' || Array.isArray(statLine)) return null
  const o = statLine as Record<string, unknown>
  for (const k of keys) {
    const v = o[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

function positionProjectionFallback(position: string): number {
  const p = position.toUpperCase()
  if (p === 'QB') return 17
  if (p === 'RB') return 12
  if (p === 'WR' || p === 'TE') return 10
  if (p === 'K') return 8
  if (p === 'DST' || p === 'DEF') return 9
  if (p === 'FLEX' || p === 'SUPER_FLEX' || p === 'SFLX' || p === 'SFLEX') return 11
  return 10
}

function resolveProjectedPoints(
  pts: number,
  statLine: unknown,
  position: string,
): { points: number; isReal: boolean } {
  const fromLine = projectionFromStatLine(statLine)
  if (fromLine != null) return { points: Math.max(pts, fromLine), isReal: true }
  return { points: Math.max(pts, positionProjectionFallback(position)), isReal: false }
}

function slotAiInsight(pts: number, proj: number, injury: string | null, hasRealProjection: boolean): string | null {
  if (injury && /out|doubtful|ir\b|nfi\b|pup\b/i.test(injury)) return 'Injury flag — verify active status before lock.'
  if (!hasRealProjection) return null
  if (proj - pts >= 8) return 'Ceiling game — still room to spike vs current score.'
  if (pts > proj + 5) return 'Outperforming projection — momentum is on your side.'
  return null
}

/** The week the league's settings state, or null when they state none (never a guessed 1). */
function weekFromSettings(settings: unknown): number | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null
  const w = (settings as Record<string, unknown>).currentWeek ?? (settings as Record<string, unknown>).current_week
  if (typeof w === 'number' && Number.isFinite(w)) return Math.max(1, Math.floor(w))
  if (typeof w === 'string') {
    const n = parseInt(w, 10)
    return Number.isFinite(n) ? Math.max(1, n) : null
  }
  return null
}

function recordWinPct(w: number, l: number, t: number): number {
  const denom = w + l + t
  if (denom <= 0) return 0
  return (w + t * 0.5) / denom
}

function parseStarterRows(playerData: unknown): Array<{ id: string; position: string; name?: string; team?: string }> {
  const sections = getNormalizedLineupSections(playerData)
  const starters = sections.starters ?? []
  return starters.map((row) => {
    const o = row as Record<string, unknown>
    const id = String(o.id ?? o.player_id ?? '').trim()
    return {
      id,
      position: String(o.position ?? 'FLEX').toUpperCase(),
      name: typeof o.name === 'string' ? o.name : undefined,
      team: typeof o.team === 'string' ? o.team : typeof o.team_abbr === 'string' ? o.team_abbr : undefined,
    }
  })
}

function inferGameStatus(totalPoints: number, weekStatus: string): MatchupGameStatus {
  const ws = String(weekStatus).toLowerCase()
  if (ws === 'final' || ws === 'complete') return 'final'
  if (ws === 'live' || ws === 'in_progress') return 'live'
  return 'upcoming'
}

export async function buildMatchupCenterPayload(params: {
  leagueId: string
  viewerUserId: string
  season?: number
  week?: number
  /** A league that plays more than one game a week: which of the viewer's games to show (1-based). */
  game?: number
}): Promise<MatchupCenterPayload | { error: string; status: number; code?: string }> {
  const league = await prisma.league.findFirst({
    where: { id: params.leagueId },
    select: {
      id: true,
      season: true,
      sport: true,
      settings: true,
      leagueVariant: true,
      userId: true,
      platform: true,
      platformLeagueId: true,
      playoffWeeksPerRound: true,
      // Whether the lineup sets itself: a best ball team's starters are the lineup scoring counts.
      bestBallMode: true,
      leagueType: true,
      guillotineMode: true,
    },
  })
  if (!league) return { error: 'League not found', status: 404 }

  // Membership gate — the ONE canonical predicate (lib/league-access.ts).
  //
  // This used to build `memberIds` from `LeagueTeam.platformUserId`, which is `String?` and, more
  // importantly, covers a different population than `Roster`. Measured against production
  // 2026-07-20 that gate rejected 98 of 176 real Roster-backed members (55.7%) — a live 403 for
  // over half the members of this surface. The giveaway was three lines below: the very next query
  // reads `Roster.platformUserId`, the NOT NULL column, for the same viewer.
  const membership = await resolveLeagueMembership(params.leagueId, params.viewerUserId)
  if (!membership.ok) {
    return { error: 'Forbidden', status: 403 }
  }

  /*
   * 🛑 A LEAGUE THAT PLAYS HERE IS READ FROM ITS OWN SEASON. Its schedule and scores live in
   * `RedraftMatchup` and its bracket in `RedraftPlayoffMatchup`; the `teamWeekResult` rows read below
   * are never written for it on a schedule, so this tab showed "No opponent" and 0.0 for a league with
   * a scored week (lib/matchup-center/nativeMatchupModel.ts). Null means it has no season yet.
   */
  const native = await buildNativeMatchupCenterPayload({
    league,
    viewerUserId: params.viewerUserId,
    season: params.season,
    week: params.week,
    game: params.game,
  })
  if (native) return native

  /*
   * 🛑 AN IMPORTED LEAGUE'S WEEK LIVES IN `WeeklyMatchup`, NOT `TeamWeekResult` (found live 2026-11-23).
   * Nothing writes `TeamWeekResult` for an imported league, so the read below answered "No opponent, 0.0"
   * for every Sleeper, Fantrax and ESPN league while the dashboard strip showed the real game. Read the
   * same stored week the core Matchup screen reads; fall through only when it has no head-to-head on file.
   */
  if (league.platformLeagueId && !isNativePlatform(league.platform)) {
    const data = await getMatchupData(params.leagueId, params.viewerUserId, params.week ?? null, null, params.game ?? null).catch(() => null)
    const imported = data
      ? matchupCenterFromMatchupData(data, {
          leagueId: params.leagueId,
          sport: String(league.sport),
          season: params.season ?? league.season,
          conceptOverlay: conceptOverlayLabel(league.leagueVariant),
        })
      : null
    if (imported) {
      return applyMatchupCommandCenterMeta({
        ...imported,
        insights: buildMatchupInsightsBlock({ left: imported.left, right: imported.right, sport: String(league.sport) }),
      })
    }
  }

  const season = params.season ?? league.season
  /*
   * 🛑 "NO WEEK GIVEN" WAS WEEK 1 (2026-11-19). An imported Fantrax league states no current week in its settings, so
   * this tab opened on week 1 in week 11 while My Team showed week 11. The week the league is actually in is the one
   * every core screen uses (`resolveCurrentWeekForLeague`: the earliest unplayed week of its schedule); 1 is the last
   * resort, for a league with no schedule on file at all.
   */
  const week =
    params.week ??
    // A Fantrax league's own period dates outlast its last sync; the week in its settings does not.
    storedFantraxPeriod(league, league.season) ??
    weekFromSettings(league.settings) ??
    (league.platformLeagueId ? (await resolveCurrentWeekForLeague(league.platformLeagueId).catch(() => null))?.week : null) ??
    1

  /*
   * ⚠ `Roster.platformUserId` IS THE PLATFORM'S ID, NOT OURS, ON AN IMPORTED
   * LEAGUE. Matching it against the AllFantasy user id works on native leagues
   * and can never match on an imported one — ESPN stores its own account id
   * there, Sleeper stores a Sleeper id. Measured on the first ESPN league ever
   * imported (10 teams, 10 rosters, all present): this lookup found nothing and
   * the whole Matchup Center answered "League not found."
   *
   * Resolved the way every other league surface resolves identity: the claimed
   * LeagueTeam first, because a claim is an explicit statement about THIS
   * league; then the linked Sleeper id; then the AF id itself, which is the
   * native case and the one that already worked.
   */
  const identityIds = await (async () => {
    const ids = new Set<string>([params.viewerUserId])
    const claimed = await prisma.leagueTeam
      .findFirst({
        where: { leagueId: params.leagueId, claimedByUserId: params.viewerUserId },
        select: { platformUserId: true },
      })
      .catch(() => null)
    if (claimed?.platformUserId) ids.add(claimed.platformUserId)
    const profile = await prisma.userProfile
      .findUnique({ where: { userId: params.viewerUserId }, select: { sleeperUserId: true } })
      .catch(() => null)
    if (profile?.sleeperUserId) ids.add(profile.sleeperUserId)
    return [...ids]
  })()

  const myRoster = await prisma.roster.findFirst({
    where: { leagueId: params.leagueId, platformUserId: { in: identityIds } },
    select: { id: true, playerData: true },
  })
  /*
   * ⚠ A DISTINCT CODE, BECAUSE THIS IS A DIFFERENT PROBLEM FROM A MISSING
   * LEAGUE. The league is right there and the manager simply has no team in it
   * yet — which they can fix in one click, and never will if the screen tells
   * them the league does not exist.
   */
  if (!myRoster) return { error: 'Roster not found', status: 404, code: 'NO_CLAIMED_TEAM' }

  const [myResult, labels, standings, myScores] = await Promise.all([
    prisma.teamWeekResult.findUnique({
      where: {
        leagueId_season_week_rosterId: {
          leagueId: params.leagueId,
          season,
          week,
          rosterId: myRoster.id,
        },
      },
    }),
    buildRosterLabelMap(params.leagueId),
    prisma.fantasyStanding.findMany({
      where: { leagueId: params.leagueId, season },
    }),
    prisma.weeklyScore.findMany({
      where: { leagueId: params.leagueId, season, week, rosterId: myRoster.id, isStarter: true },
    }),
  ])

  const tw = myResult
  const oppRosterId = tw?.opponentRosterId ?? null
  if (!oppRosterId) {
    const byeLeft: MatchupSidePayload = {
      rosterId: myRoster.id,
      teamName: labels.get(myRoster.id) ?? 'My team',
      avatarUrl: null,
      record: { wins: 0, losses: 0, ties: 0 },
      winPct: 0,
      totalPoints: 0,
      projectedTotal: 0,
      projectedTotalIncludesFallback: false,
      starters: [],
      remainingStarters: 0,
    }
    const byeRight: MatchupSidePayload = {
      rosterId: 'bye',
      teamName: 'No opponent',
      avatarUrl: null,
      record: { wins: 0, losses: 0, ties: 0 },
      winPct: 0,
      totalPoints: 0,
      projectedTotal: 0,
      projectedTotalIncludesFallback: false,
      starters: [],
      remainingStarters: 0,
    }
    return applyMatchupCommandCenterMeta({
      leagueId: params.leagueId,
      season,
      week,
      sport: String(league.sport),
      matchupStatus: 'upcoming',
      conceptOverlay: conceptOverlayLabel(league.leagueVariant),
      left: byeLeft,
      right: byeRight,
      winProbabilityLeft: null,
      insights: buildMatchupInsightsBlock({ left: byeLeft, right: byeRight, sport: String(league.sport) }),
      partialData: true,
    })
  }

  const [oppRoster, oppResult, oppScores] = await Promise.all([
    prisma.roster.findFirst({
      where: { id: oppRosterId },
      select: { id: true, playerData: true },
    }),
    prisma.teamWeekResult.findUnique({
      where: {
        leagueId_season_week_rosterId: {
          leagueId: params.leagueId,
          season,
          week,
          rosterId: oppRosterId,
        },
      },
    }),
    prisma.weeklyScore.findMany({
      where: { leagueId: params.leagueId, season, week, rosterId: oppRosterId, isStarter: true },
    }),
  ])

  if (!oppRoster) return { error: 'Opponent roster missing', status: 404 }

  const myScoreByPlayer = buildPlayerWeekMap(
    myScores.map((r) => ({ playerId: r.playerId, points: r.points, statLine: r.statLine })),
  )
  const oppScoreByPlayer = buildPlayerWeekMap(
    oppScores.map((r) => ({ playerId: r.playerId, points: r.points, statLine: r.statLine })),
  )

  const myStarters = parseStarterRows(myRoster.playerData)
  const oppStarters = parseStarterRows(oppRoster.playerData)

  const sport = normalizeToSupportedSport(String(league.sport)) ?? 'NFL'
  const mediaInputs = [...myStarters, ...oppStarters].map((p) => ({
    playerId: p.id,
    teamAbbr: p.team ?? null,
    sport: sport.toLowerCase(),
  }))
  let mediaMap: Awaited<ReturnType<typeof attachPlayerMediaBatch>> | null = null
  try {
    mediaMap = await attachPlayerMediaBatch(mediaInputs)
  } catch {
    mediaMap = null
  }

  const toSlot = (
    row: { id: string; position: string; name?: string; team?: string },
    pointsMap: Map<string, PlayerWeekScore>,
    weekStatus: string,
  ): MatchupPlayerSlot => {
    const rowScore = pointsMap.get(row.id)
    const pts = rowScore?.points ?? 0
    const statLine = rowScore?.statLine ?? null
    const proj = resolveProjectedPoints(pts, statLine, row.position)
    const headshot = mediaMap?.get(row.id)?.media.headshotUrl ?? null
    const opponent =
      readStatLineString(statLine, ['opponent', 'opp', 'opponentAbbr', 'vs', 'opponentTeam']) ?? null
    const injuryStatus =
      readStatLineString(statLine, ['injuryStatus', 'injury', 'injury_status', 'injury_designation']) ?? null
    const newsBlurb =
      readStatLineString(statLine, ['newsBlurb', 'news', 'headline', 'trendingNews']) ?? null
    let weatherSummary =
      readStatLineString(statLine, ['weatherSummary', 'weather', 'weatherImpact']) ?? null
    if (!weatherSummary && (sport === 'NFL' || sport === 'NCAAF')) {
      const icon = readStatLineString(statLine, ['weatherIcon', 'conditions'])
      if (icon) weatherSummary = icon
    }
    return sanitizeStarterRow({
      playerId: row.id,
      name: row.name ?? row.id,
      position: row.position,
      team: row.team ?? null,
      opponent,
      headshotUrl: headshot,
      currentPoints: pts,
      projectedPoints: proj.points,
      hasRealProjection: proj.isReal,
      injuryStatus,
      newsBlurb,
      weatherSummary,
      gameStatus: inferGameStatus(pts, weekStatus),
      gameLabel: pts > 0 ? 'Scoring' : 'Scheduled',
      aiInsight: slotAiInsight(pts, proj.points, injuryStatus, proj.isReal),
    })
  }

  // AF's own projection beside the provider's, in this league's scoring. Empty when the engine has
  // nothing for the week — the UI then shows no AF line rather than a substitute.
  const afByPlayer = await loadMatchupAfProjections({
    leagueId: league.id,
    playerIds: [...myStarters, ...oppStarters].map((p) => p.id),
    season,
    week,
    sport: String(league.sport),
    platform: league.platform ?? null,
    leagueSettings: league.settings,
  })
  const withAf = (slot: MatchupPlayerSlot): MatchupPlayerSlot => {
    const forecast = afByPlayer.get(slot.playerId)
    return { ...slot, projectedPoints: forecast ?? slot.currentPoints, hasRealProjection: forecast != null,
      afProjectedPoints: forecast ?? null, aiInsight: slotAiInsight(slot.currentPoints, forecast ?? slot.currentPoints, slot.injuryStatus, forecast != null) }
  }

  const leftSlots = myStarters.map((r) => withAf(toSlot(r, myScoreByPlayer, tw?.status ?? 'upcoming')))
  const rightSlots = oppStarters.map((r) => withAf(toSlot(r, oppScoreByPlayer, oppResult?.status ?? 'upcoming')))
  const leftAf = afSideTotal(leftSlots)
  const rightAf = afSideTotal(rightSlots)

  const stLeft = standings.find((s) => s.rosterId === myRoster.id)
  const stRight = standings.find((s) => s.rosterId === oppRosterId)

  const left: MatchupSidePayload = {
    rosterId: myRoster.id,
    teamName: labels.get(myRoster.id) ?? 'My team',
    avatarUrl: null,
    record: {
      wins: stLeft?.wins ?? 0,
      losses: stLeft?.losses ?? 0,
      ties: stLeft?.ties ?? 0,
    },
    winPct: recordWinPct(stLeft?.wins ?? 0, stLeft?.losses ?? 0, stLeft?.ties ?? 0),
    totalPoints: tw?.totalPoints ?? leftSlots.reduce((s, x) => s + x.currentPoints, 0),
    projectedTotal: leftSlots.reduce((s, x) => s + x.projectedPoints, 0),
    afProjectedTotal: leftAf.total,
    afProjectedFrom: leftAf.from,
    projectedTotalIncludesFallback: leftSlots.some((s) => !s.hasRealProjection),
    starters: leftSlots,
    remainingStarters: leftSlots.filter((s) => s.gameStatus !== 'final').length,
  }

  const right: MatchupSidePayload = {
    rosterId: oppRoster.id,
    teamName: labels.get(oppRoster.id) ?? 'Opponent',
    avatarUrl: null,
    record: {
      wins: stRight?.wins ?? 0,
      losses: stRight?.losses ?? 0,
      ties: stRight?.ties ?? 0,
    },
    winPct: recordWinPct(stRight?.wins ?? 0, stRight?.losses ?? 0, stRight?.ties ?? 0),
    totalPoints: oppResult?.totalPoints ?? rightSlots.reduce((s, x) => s + x.currentPoints, 0),
    projectedTotal: rightSlots.reduce((s, x) => s + x.projectedPoints, 0),
    afProjectedTotal: rightAf.total,
    afProjectedFrom: rightAf.from,
    projectedTotalIncludesFallback: rightSlots.some((s) => !s.hasRealProjection),
    starters: rightSlots,
    remainingStarters: rightSlots.filter((s) => s.gameStatus !== 'final').length,
  }

  const ms =
    tw?.status === 'final' && oppResult?.status === 'final'
      ? 'final'
      : tw?.status === 'live' || oppResult?.status === 'live'
        ? 'live'
        : 'upcoming'

  const winProb = computeMatchupWinProbability(left, right)

  return applyMatchupCommandCenterMeta({
    leagueId: params.leagueId,
    season,
    week,
    sport: String(league.sport),
    matchupStatus: ms,
    conceptOverlay: conceptOverlayLabel(league.leagueVariant, 'Concept'),
    left,
    right,
    winProbabilityLeft: winProb,
    insights: buildMatchupInsightsBlock({ left, right, sport: String(league.sport) }),
    partialData: !mediaMap,
  })
}
