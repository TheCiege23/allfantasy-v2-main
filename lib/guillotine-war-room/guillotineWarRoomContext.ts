/**
 * GUILLOTINE AF WAR ROOM — canonical context builder.
 *
 * The ONLY file in the guillotine War Room that performs DB I/O. It assembles a
 * deterministic, serializable `GuillotineWarRoomContext` from the REAL guillotine layer:
 *  - `getGuillotineConfig` (elimination cadence + danger margin + tiebreaker),
 *  - `getDangerTiers` (chop_zone/danger/safe + pointsFromChopZone — the elimination line),
 *  - `GuillotineRosterState` (eliminated teams) + `GuillotinePeriodScore` (scores),
 *  - legacy `Roster` (lineup + FAAB), enriched via `SportsPlayer`,
 *  - `GuillotineWaiverRelease` (dropped-player pool from eliminated rosters),
 *  - redraft ADP + projections + injuries for player signals.
 *
 * SURVIVAL-FIRST and NO fabrication: it NEVER calls OpenAI and NEVER invents eliminated
 * teams, scores, the elimination line, FAAB, projections, or the dropped pool. When a source
 * is empty it sets the matching `availability` flag and records a `missingDataFlags` entry.
 */

import { prisma } from '@/lib/prisma'
import { isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { resolveLeagueAccess } from '@/lib/league-access'
import { getEffectiveLeagueRosterTemplate } from '@/lib/league/getEffectiveLeagueRosterTemplate'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { buildPlayerKey } from '@/lib/adp/computeAllFantasyAdp'
import { getGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
import { resolveGuillotineLiveWeek, resolveGuillotineWeekState } from '@/lib/guillotine/guillotineCurrentWeek'
import { getLiveDangerTiers } from '@/lib/guillotine/chopWatchLoad'
import { claimedPlayerIds } from '@/lib/guillotine/choppedReleases'
import { fetchAdpByPlayerKey } from '@/lib/redraft-war-room/redraftFreeAgentPool'
import { fetchRedraftInjuryNews, injuryNameKey } from '@/lib/redraft-war-room/redraftInjuryNews'
import { readGuillotineBestBall } from '@/lib/guillotine/guillotineBestBall'
import { usesGuillotineRecords } from '@/lib/guillotine/nativeGuillotineScreens'
import { readGuillotineTrades } from '@/lib/guillotine/guillotineTradeRules'
import { readGuillotineMode } from '@/lib/guillotine/wipeout'
import { acceptedCoOwnerRosterId } from '@/lib/team-coowners/access'
import type {
  DangerTier,
  DataState,
  GuillotineDataAvailability,
  GuillotineDroppedPlayer,
  GuillotinePlayerFact,
  GuillotineRosterSettings,
  GuillotineStandingRow,
  GuillotineTeamSummary,
  GuillotineWarRoomContext,
} from './types'

export interface BuildGuillotineWarRoomContextInput {
  leagueId: string
  userId: string | null | undefined
}

export type BuildGuillotineWarRoomContextResult =
  | { ok: true; context: GuillotineWarRoomContext }
  | { ok: false; status: 401 | 403 | 404; error: string }

const FLEX_RE = /FLEX|^UTIL$|^SUPER_UTIL$/i

function isStarterSlotType(slotType: string | null | undefined): boolean {
  const s = String(slotType ?? '').toLowerCase()
  return s !== 'bench' && s !== 'taxi' && s !== 'devy' && s !== 'ir' && s !== 'reserve'
}

function pickStr(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

export async function buildGuillotineWarRoomContext(
  input: BuildGuillotineWarRoomContextInput,
): Promise<BuildGuillotineWarRoomContextResult> {
  const { leagueId, userId } = input
  if (!userId) return { ok: false, status: 401, error: 'Unauthorized' }

  const access = await resolveLeagueAccess(leagueId, userId)
  if (!access?.isMember) return { ok: false, status: 403, error: 'Forbidden' }

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      sport: true,
      season: true,
      platform: true,
      guillotineMode: true,
      leagueVariant: true,
      leagueType: true,
      settings: true,
      rosters: { select: { id: true, platformUserId: true, playerData: true, faabRemaining: true } },
      teams: { select: { teamName: true, ownerName: true, platformUserId: true } },
    },
  })
  if (!league) return { ok: false, status: 404, error: 'League not found' }
  if (!usesGuillotineRecords(league)) return { ok: false, status: 404, error: 'Not a Guilly league' }

  const sport = String(league.sport ?? 'NFL')
  const season = Number(league.season ?? new Date().getFullYear())
  const settingsRecord = (league.settings as Record<string, unknown> | null) ?? {}

  const config = await getGuillotineConfig(leagueId)
  const configState: DataState = config ? 'available' : 'missing'

  // Current period = latest GuillotinePeriodScore week, else config start, else 1 (shared rule).
  const { week: scoredWeek, latestScoredAt } = await resolveGuillotineWeekState(leagueId, config)
  /*
   * The war room is about the week being PLAYED: its danger tiers, projections and week label.
   * It used the latest scored week for all of them, and a week is scored only when it is chopped, so
   * from week 2 on it ranked the field on a week already settled and its tiers could never be live
   * (`getLiveDangerTiers` previews the week still to chop). Settled season totals still come from the
   * last scored week, which is what "scores as of" names.
   */
  const currentWeek = await resolveGuillotineLiveWeek(leagueId, config).catch(() => scoredWeek)

  // --- roster template → required starters ---
  const requiredByPosition: Record<string, number> = {}
  let totalStarterSlots = 0
  let benchSlots = 0
  let flexCount = 0
  let rosterRulesState: DataState = 'available'
  try {
    const tmpl = await getEffectiveLeagueRosterTemplate(leagueId)
    for (const s of tmpl.template.slots) {
      const starter = s.starterCount ?? 0
      if (starter > 0) {
        totalStarterSlots += starter
        const name = String(s.slotName ?? '')
        if (FLEX_RE.test(name) || s.isFlexibleSlot) flexCount += starter
        else {
          const pos = (s.allowedPositions?.length ?? 0) === 1 ? s.allowedPositions[0].toUpperCase() : name.toUpperCase()
          requiredByPosition[pos] = (requiredByPosition[pos] ?? 0) + starter
        }
      }
      benchSlots += s.benchCount ?? 0
    }
  } catch {
    rosterRulesState = 'missing'
  }
  // The RB/WR/TE flex split only means anything for football; for NBA/MLB/NHL a UTIL slot
  // takes any position, so it adds no positional requirement rather than fake RB/WR/TE needs.
  const isFootball = /^(NFL|NCAAF|NCAAFB|CFB)$/i.test(sport)
  if (flexCount > 0 && isFootball) {
    requiredByPosition.RB = (requiredByPosition.RB ?? 0) + Math.ceil(flexCount * 0.4)
    requiredByPosition.WR = (requiredByPosition.WR ?? 0) + Math.ceil(flexCount * 0.4)
    requiredByPosition.TE = (requiredByPosition.TE ?? 0) + Math.ceil(flexCount * 0.2)
  }
  const roster: GuillotineRosterSettings = { totalStarterSlots, benchSlots, requiredByPosition }

  // --- elimination state + danger tiers ---
  type RosterStateRow = { rosterId: string; choppedAt: Date | null; choppedInPeriod: number | null }
  const rosterStates = (await prisma.guillotineRosterState
    .findMany({ where: { leagueId }, select: { rosterId: true, choppedAt: true, choppedInPeriod: true } })
    .catch(() => [])) as RosterStateRow[]
  const stateByRoster = new Map(rosterStates.map((s) => [s.rosterId, s]))

  // Live while the week is played (lib/guillotine/chopWatch.ts): the engine's tiers ranked on last week's totals.
  const { rows: dangerRows, live: dangerLive } = await getLiveDangerTiers({ leagueId, weekOrPeriod: currentWeek }).catch(() => ({ rows: [], live: false }))
  const dangerByRoster = new Map(dangerRows.map((d) => [d.rosterId, d]))

  type PeriodScoreRow = { rosterId: string; periodPoints: number; seasonPointsCumul: number }
  const periodScores = (await prisma.guillotinePeriodScore
    .findMany({ where: { leagueId, weekOrPeriod: scoredWeek }, select: { rosterId: true, periodPoints: true, seasonPointsCumul: true } })
    .catch(() => [])) as PeriodScoreRow[]
  const periodByRoster = new Map(periodScores.map((s) => [s.rosterId, s]))

  const teamByUser = new Map<string, { teamName: string; ownerName: string }>()
  for (const t of league.teams) if (t.platformUserId) teamByUser.set(t.platformUserId, { teamName: t.teamName, ownerName: t.ownerName })

  // --- player providers ---
  const adpByKey = await fetchAdpByPlayerKey(sport, season)
  const injuryNews = await fetchRedraftInjuryNews(sport)

  // parse rosters
  type RawPlayer = { rosterId: string; playerId: string; playerName: string; position: string; team: string | null; slotType: string }
  const rawByRoster = new Map<string, RawPlayer[]>()
  for (const r of league.rosters) {
    const sections = getNormalizedLineupSections(r.playerData)
    const arr: RawPlayer[] = []
    for (const sec of ['starters', 'bench', 'ir'] as const) {
      for (const item of sections[sec]) {
        const id = pickStr(item, ['id', 'playerId', 'player_id'])
        if (!id) continue
        arr.push({
          rosterId: r.id,
          playerId: id,
          playerName: pickStr(item, ['name', 'full_name', 'fullName', 'playerName', 'displayName']) ?? id,
          position: (pickStr(item, ['position', 'pos']) ?? 'UNK').toUpperCase(),
          team: pickStr(item, ['team', 'nflTeam', 'proTeam', 'teamAbbr'])?.toUpperCase() ?? null,
          slotType: sec === 'starters' ? 'starter' : sec,
        })
      }
    }
    rawByRoster.set(r.id, arr)
  }

  const allIds = [...rawByRoster.values()].flat().map((p) => p.playerId)
  type ProjRow = { playerId: string; projectedPoints: number }
  const projRows = allIds.length
    ? ((await prisma.fantasyProjection
        .findMany({ where: { sport, season: String(season), week: currentWeek, playerId: { in: allIds } }, select: { playerId: true, projectedPoints: true } })
        .catch(() => [])) as ProjRow[])
    : []
  const projByPlayer = new Map(projRows.map((p) => [p.playerId, p.projectedPoints]))

  function toPlayerFact(p: RawPlayer): GuillotinePlayerFact {
    const adp = adpByKey.get(buildPlayerKey(p.playerName, p.position)) ?? null
    const proj = projByPlayer.get(p.playerId)
    return {
      playerId: p.playerId,
      playerName: p.playerName,
      position: p.position,
      team: p.team,
      slotType: p.slotType,
      isStarterSlot: isStarterSlotType(p.slotType),
      injuryStatus: injuryNews.injuryByName.get(injuryNameKey(p.playerName))?.status ?? null,
      adp,
      weekProjection: typeof proj === 'number' ? Math.round(proj * 100) / 100 : null,
      seasonAvgActual: null,
      hasNoValueSignal: adp == null && proj == null,
    }
  }

  type LeagueRosterRow = { id: string; platformUserId: string | null; playerData: unknown; faabRemaining: number | null }
  /*
   * 🛑 A CO-OWNER HAD NO TEAM HERE. The viewer's team was matched on the roster's owner alone, so an accepted
   * co-owner opened the War Room to "no team": no risk, no plan, no tools. Every other Guilly surface already
   * finds a co-owner's team (lib/guillotine/guillotineCurrentWeek.ts `findViewerRosterId`); this now does the same.
   * Read only when the viewer owns no roster, and a read that fails leaves the viewer with no team, as before.
   */
  const ownsRoster = (league.rosters as LeagueRosterRow[]).some((r) => r.platformUserId === userId)
  const coOwnedRosterId = ownsRoster ? null : await acceptedCoOwnerRosterId(leagueId, userId).catch(() => null)
  const teams: GuillotineTeamSummary[] = (league.rosters as LeagueRosterRow[]).map((r) => {
    const meta = r.platformUserId ? teamByUser.get(r.platformUserId) : undefined
    const st = stateByRoster.get(r.id)
    return {
      rosterId: r.id,
      ownerId: r.platformUserId ?? r.id,
      // An orphan's key is a placeholder, not a name.
      ownerName: meta?.ownerName ?? (isSeatPlaceholderUserId(r.platformUserId ?? '') ? null : r.platformUserId) ?? 'Team',
      teamName: meta?.teamName ?? null,
      isUserTeam: r.platformUserId === userId || (coOwnedRosterId != null && r.id === coOwnedRosterId),
      eliminated: Boolean(st?.choppedAt),
      faabRemaining: r.faabRemaining ?? null,
      players: (rawByRoster.get(r.id) ?? []).map(toPlayerFact),
    }
  })
  const userRosterId = teams.find((t) => t.isUserTeam)?.rosterId ?? null

  // --- survival standings (active ranked safest-first by cumulative, + eliminated) ---
  const standings: GuillotineStandingRow[] = teams.map((t) => {
    const danger = dangerByRoster.get(t.rosterId)
    const score = periodByRoster.get(t.rosterId)
    const tier: DangerTier = t.eliminated ? 'unknown' : ((danger?.tier as DangerTier) ?? 'unknown')
    return {
      rosterId: t.rosterId,
      ownerName: t.ownerName,
      teamName: t.teamName,
      isUserTeam: t.isUserTeam,
      eliminated: t.eliminated,
      choppedInPeriod: stateByRoster.get(t.rosterId)?.choppedInPeriod ?? null,
      rank: t.eliminated ? null : (danger?.rank ?? null),
      seasonPointsCumul: danger?.seasonPointsCumul ?? score?.seasonPointsCumul ?? 0,
      // This week's score is not saved until the chop; a live row carries it.
      // A live row carries this week's score so far. The saved score is last week's unless the week
      // on screen is itself the last one scored (a finished season), so it is used only then.
      periodPoints: dangerLive && danger ? danger.projectedPoints : scoredWeek === currentWeek ? score?.periodPoints ?? null : null,
      tier,
      pointsFromChopZone: t.eliminated ? null : (danger?.pointsFromChopZone ?? null),
    }
  })
  // Active teams sorted safest-first (higher rank number from danger engine = safer; rank 1 = chop zone).
  standings.sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1
    return (b.rank ?? 0) - (a.rank ?? 0)
  })

  const activeTeamCount = teams.filter((t) => !t.eliminated).length
  const eliminatedTeamCount = teams.filter((t) => t.eliminated).length

  // --- dropped-player pool (eliminated rosters' released players) ---
  type ReleaseRow = { playerId: string; playerName: string; position: string; team: string | null; eliminatedRosterId: string; availableAt: Date | null }
  const releases = (await prisma.guillotineWaiverRelease
    .findMany({
      where: { leagueId, releaseStatus: { in: ['pending', 'available'] } },
      select: { playerId: true, playerName: true, position: true, team: true, eliminatedRosterId: true, availableAt: true },
      orderBy: { availableAt: 'asc' },
      take: 60,
    })
    .catch(() => [])) as ReleaseRow[]
  // The pool is who is still out there: a released player on a team again has been claimed.
  const claimedReleases = await claimedPlayerIds(leagueId, releases.map((r) => r.playerId)).catch(() => new Set<string>())
  const droppedPlayers: GuillotineDroppedPlayer[] = releases.filter((r) => !claimedReleases.has(r.playerId)).map((r) => ({
    playerId: r.playerId,
    playerName: r.playerName,
    position: (r.position || 'UNK').toUpperCase(),
    team: r.team?.toUpperCase() ?? null,
    fromEliminatedRosterId: r.eliminatedRosterId ?? null,
    availableAt: r.availableAt ? r.availableAt.toISOString() : null,
    adp: adpByKey.get(buildPlayerKey(r.playerName, r.position)) ?? null,
  }))

  // --- availability contract ---
  const eliminationLineState: DataState = dangerRows.length > 0 ? 'available' : 'missing'
  const periodScoresState: DataState = periodScores.length > 0 ? 'available' : 'missing'
  const faabState: DataState = teams.some((t) => t.faabRemaining != null) ? 'available' : 'missing'
  const allPlayers = teams.flatMap((t) => t.players)
  const availability: GuillotineDataAvailability = {
    config: configState,
    rosters: league.rosters.length > 0 ? 'available' : 'missing',
    periodScores: periodScoresState,
    eliminationLine: eliminationLineState,
    rosterStates: rosterStates.length > 0 ? 'available' : 'missing',
    playerValues: adpByKey.size > 0 ? 'available' : 'missing',
    projections: projByPlayer.size > 0 ? 'available' : 'missing',
    injuries: injuryNews.injuryByName.size > 0 || allPlayers.some((p) => p.injuryStatus) ? 'available' : 'missing',
    news: injuryNews.newsCount > 0 ? 'available' : 'missing',
    faab: faabState,
    droppedPlayerPool: droppedPlayers.length > 0 ? 'available' : 'missing',
  }

  const missingDataFlags: string[] = []
  if (availability.config === 'missing') missingDataFlags.push('Guilly config not found — elimination cadence unknown.')
  if (availability.eliminationLine === 'missing')
    missingDataFlags.push('No projected/period scores yet — the elimination line and survival margin cannot be computed (limited).')
  if (availability.periodScores === 'missing')
    missingDataFlags.push('No period scores recorded yet for the current week.')
  if (availability.projections === 'missing')
    missingDataFlags.push('No weekly projections — survival risk uses scores/standings only.')
  if (availability.faab === 'missing') missingDataFlags.push('FAAB budgets unavailable — FAAB plan is qualitative only.')
  if (availability.droppedPlayerPool === 'missing')
    missingDataFlags.push('No eliminated-team dropped-player pool available yet.')
  if (availability.injuries === 'missing') missingDataFlags.push('No injury data available.')

  const settings = {
    eliminationStartWeek: config?.eliminationStartWeek ?? 1,
    eliminationEndWeek: config?.eliminationEndWeek ?? null,
    teamsPerChop: config?.teamsPerChop ?? 1,
    dangerMarginPoints: config?.dangerMarginPoints ?? 10,
    tiebreaker: config?.tiebreakerOrder?.[0] ?? 'season_points',
    rosterReleaseTiming: config?.rosterReleaseTiming ?? 'next_waiver_run',
    // The commissioner's switch lives at settings.guillotineSettings (lib/guillotine/guillotineTradeRules.ts); the
    // top-level keys this read before are never written for a guillotine league, so the war room always said "off".
    tradesEnabled: (() => { const t = readGuillotineTrades(settingsRecord); return t.tradesAllowed && !t.tradesClosed })(),
    // Wipeout (lib/guillotine/wipeout.ts): the lowest team loses its players and plays on. Nobody leaves the league.
    wipeout: readGuillotineMode(settingsRecord) === 'wipeout',
  }

  const survivalAvailable = eliminationLineState === 'available'

  const context: GuillotineWarRoomContext = {
    leagueId,
    leagueType: 'guillotine',
    sport,
    season,
    currentWeek,
    scoring: { sport, scoringPreset: String((settingsRecord.scoringSettings as Record<string, unknown> | undefined)?.preset ?? 'PPR').toUpperCase() },
    roster,
    guillotine: settings,
    userRosterId,
    isCommissioner: access.isCommissioner,
    standings,
    activeTeamCount,
    eliminatedTeamCount,
    teams,
    droppedPlayers,
    availability,
    freshness: {
      generatedAt: new Date().toISOString(),
      scoresAsOf: latestScoredAt ? latestScoredAt.toISOString() : null,
      injuriesAsOf: injuryNews.injuriesAsOf ? injuryNews.injuriesAsOf.toISOString() : null,
    },
    missingDataFlags,
    bestBallLineups: readGuillotineBestBall(league.settings),
    featureAvailability: {
      survivalRisk: survivalAvailable,
      rosterRisk: availability.rosters === 'available',
      // A best ball Guilly league sets its own lineups (lib/guillotine/guillotineBestBall.ts): nothing to make safe.
      lineupSafety: !readGuillotineBestBall(league.settings) && availability.rosters === 'available' && rosterRulesState === 'available',
      waivers: availability.rosters === 'available',
      faabPlan: availability.rosters === 'available',
      droppedPlayers: availability.droppedPlayerPool === 'available',
      tradeAnalyze: settings.tradesEnabled,
      weeklyPlan: availability.rosters === 'available',
    },
  }

  return { ok: true, context }
}
