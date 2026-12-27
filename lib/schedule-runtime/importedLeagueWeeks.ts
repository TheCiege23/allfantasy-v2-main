/**
 * The weekly games of a league that is played on another platform, for the Schedule tab to show (2026-12-25).
 *
 * An imported season has no `RedraftMatchup` rows: its games are in `WeeklyMatchup`, copied from the platform under
 * the platform's own league id. The schedule runtime looked only at the first table, found nothing, and made up a
 * round robin, so managers saw opponents their league never gave them.
 *
 * Read-only, and all or nothing. A pairing this cannot be sure of (a team with no link to one here, several games a
 * week) answers null, and the tab then says where the schedule is instead of showing part of it as the whole.
 */
import { prisma } from '@/lib/prisma'
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { importedPlayoffStartWeek } from '@/lib/league/nativeLeagueNavigation'
import { buildRosterIdMap } from '@/lib/core-app/rosterIdMatch'
import { pairPlatformWeeks } from '@/lib/league/switching/takeOverSchedule'
import { resolveEffectiveRedraftWeek } from '@/lib/season-week/effectiveRedraftWeek'
import { storedFantraxPeriod } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'
import type { ScheduleRuntimeMatchupInput } from './canonicalScheduleRuntime'

type ImportedSeason = { id: string; leagueId: string; season: number; status: string; currentWeek: number; playoffStartWeek: number }
type ImportedLeague = {
  platform?: string | null
  platformLeagueId?: string | null
  playoffTeams?: number | null
  playoffStartWeek?: number | null
  /** With `settings`: which season they describe, and Fantrax's own week dates. */
  season?: number | null
  settings?: unknown
}

export type ImportedLeagueWeeks = {
  matchups: ScheduleRuntimeMatchupInput[]
  currentWeek: number
  regularSeasonWeeks: number
  /** Null when the league says it has no playoffs, or never said when they start. */
  playoffStartWeek: number | null
}

const sourceTeamId = (playerData: unknown): string => {
  const data = playerData && typeof playerData === 'object' ? (playerData as Record<string, unknown>) : {}
  return String(data.source_team_id ?? '')
}

/**
 * A start week or team count of 0 is how a platform says "no playoffs" (`leagueHasNoPlayoffs` in playoffShape.ts).
 *
 * 🛑 The season's own week is only real for a Sleeper or Yahoo import. For the rest it is a default of 14 that nobody
 * chose, and it stopped every long NBA and NHL season at week 13 (2026-12-27).
 */
function firstPlayoffWeek(season: ImportedSeason, league: ImportedLeague): number | null {
  if (league.playoffStartWeek === 0 || league.playoffTeams === 0) return null
  const host = importedPlayoffStartWeek(league)
  if (host !== undefined) return host != null && host >= 2 ? host : null
  return season.playoffStartWeek >= 2 ? season.playoffStartWeek : null
}

export async function loadImportedLeagueWeeks(season: ImportedSeason, league: ImportedLeague): Promise<ImportedLeagueWeeks | null> {
  if (!isImportedPlatform(league.platform) || !league.platformLeagueId) return null
  try {
    const playoffStartWeek = firstPlayoffWeek(season, league)
    const rows = await prisma.weeklyMatchup.findMany({
      where: { leagueId: league.platformLeagueId, seasonYear: season.season, ...(playoffStartWeek ? { week: { lt: playoffStartWeek } } : {}) },
      select: { week: true, rosterId: true, matchupId: true, game: true, pointsFor: true },
    })
    const regular = rows.filter((row) => playoffStartWeek == null || row.week < playoffStartWeek)
    const paired = pairPlatformWeeks(regular)
    if (!paired.ok || paired.pairs.length === 0) return null

    const links = await prisma.roster.findMany({
      where: { leagueId: season.leagueId, redraftRosterId: { not: null } },
      select: { redraftRosterId: true, playerData: true },
    })
    const rosterOf = buildRosterIdMap(links, (link) => sourceTeamId(link.playerData), (link) => link.redraftRosterId as string)
    if (paired.pairs.some((pair) => !rosterOf.has(pair.home.rosterId) || !rosterOf.has(pair.away.rosterId))) return null

    // An imported season's stored week is never advanced, so a calendar says which week it is. These games are numbered by
    // the platform, and Fantrax counts its own periods: a league that started late is behind the sport's week.
    const over = season.status === 'complete' || season.status === 'completed'
    const ownWeek = storedFantraxPeriod({ platform: league.platform ?? null, season: league.season ?? null, settings: league.settings }, season.season)
    const currentWeek = over ? season.currentWeek : ownWeek ?? await resolveEffectiveRedraftWeek(season, league.platform)
    return {
      currentWeek,
      playoffStartWeek,
      regularSeasonWeeks: playoffStartWeek ? playoffStartWeek - 1 : Math.max(...paired.pairs.map((pair) => pair.week)),
      matchups: paired.pairs.map((pair) => {
        const final = over || pair.week < currentWeek
        // The platform stores 0-0 for a game with no points yet. That is not a score.
        const scored = (final || pair.week === currentWeek) && (pair.home.points !== 0 || pair.away.points !== 0)
        return {
          id: `platform:${season.id}:${pair.week}:${pair.home.rosterId}`,
          week: pair.week,
          type: 'regular',
          homeRosterId: rosterOf.get(pair.home.rosterId)!,
          awayRosterId: rosterOf.get(pair.away.rosterId)!,
          homeScore: scored ? pair.home.points : null,
          awayScore: scored ? pair.away.points : null,
          status: final ? 'final' : scored ? 'in progress' : 'scheduled',
        }
      }),
    }
  } catch (error) {
    console.warn('[schedule-runtime] platform schedule not read', {
      leagueId: season.leagueId,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
