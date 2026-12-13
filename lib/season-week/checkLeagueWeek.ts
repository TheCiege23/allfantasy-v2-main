import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { isNonStarterSlot } from '@/lib/redraft/lineupValidation'
import { RUNNING_SEASON_STATUSES } from '@/lib/redraft/seasonStatus'
import { seasonSportToLeagueSport } from './standardSeasonScope'
import { resolveDailySportWeekWindow } from './dailySportSeasonStarts'
import { ensureDailySportSeasonStart } from './deriveDailySportSeasonStart'

export type WeekCheck =
  | { kind: 'period'; period: number; hosted: boolean; started: boolean; next: string | null }
  | { kind: 'unavailable' }
  | { kind: 'weekly'; week: number; teams: number; mismatched: number; noStarters: number | null
      games: number; unfinished: number; providerPending: number | null }

export function compareRosters(rows: {
  legacyRoster: { playerData: unknown } | null
  players: { playerId: string; slotType: string }[]
}[]) {
  let mismatched = 0
  let noStarters = 0
  for (const r of rows) {
    const saved = getRosterPlayerIds(r.legacyRoster?.playerData)
    const ids = new Set(saved)
    if (!r.players.length || ids.size !== saved.length || ids.size !== r.players.length ||
      new Set(r.players.map(p => p.playerId)).size !== r.players.length ||
      r.players.some(p => !p.playerId.trim() || !ids.has(p.playerId))) mismatched++
    if (!r.players.some(p => p.slotType && !isNonStarterSlot(p.slotType))) noStarters++
  }
  return { mismatched, noStarters }
}

// Read only, on demand. Never derive a historical lineup from current assignments.
export async function checkLeagueWeek(leagueId: string, userId: string): Promise<WeekCheck | null> {
  const league = await prisma.league.findFirst({
    where: { id: leagueId, userId, platform: { in: [...NATIVE_PLATFORM_VALUES] } },
    select: { season: true, leagueType: true, leagueVariant: true, bestBallMode: true },
  })
  if (!league) return null
  const formats = [league.leagueVariant, league.leagueType].map(v => v?.toLowerCase())
  if (formats.includes('survivor_guillotine')) {
    const sg = await prisma.survivorGuillotineLeague.findUnique({
      where: { leagueId }, select: { currentPeriod: true, periodCalendar: true, config: true, periodState: true, status: true },
    })
    if (!sg || sg.status !== 'active') return { kind: 'unavailable' }
    const period = sg.currentPeriod
    const next = (sg.periodCalendar as Record<string, { scoringStartsAt?: string }> | null)?.[period + 1]?.scoringStartsAt
    const state = sg.periodState as { ceremonyStarted?: boolean; period?: number } | null
    return { kind: 'period', period, hosted: (sg.config as { ceremonyMode?: string } | null)?.ceremonyMode === 'hosted',
      started: state?.period === period && state.ceremonyStarted === true,
      next: typeof next === 'string' && Number.isFinite(Date.parse(next)) ? next : null }
  }
  if (!league.season) return { kind: 'unavailable' }
  const season = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season: league.season } },
    select: { id: true, status: true, currentWeek: true, playoffStartWeek: true, sport: true },
  })
  if (!season || !RUNNING_SEASON_STATUSES.includes(season.status) ||
      season.currentWeek < 1 || season.currentWeek >= season.playoffStartWeek) return { kind: 'unavailable' }
  const week = season.currentWeek
  const sport = seasonSportToLeagueSport(season.sport)
  const [rosters, games] = await Promise.all([
    prisma.redraftRoster.findMany({ where: { leagueId, seasonId: season.id, isEliminated: false }, select: {
      legacyRoster: { select: { playerData: true } },
      players: { where: { droppedAt: null }, select: { playerId: true, slotType: true } },
    } }),
    prisma.redraftMatchup.findMany({ where: { leagueId, seasonId: season.id, week, type: 'regular',
      isMedianMatchup: false, awayRosterId: { not: null } }, select: { status: true } }),
  ])
  const { mismatched, noStarters } = compareRosters(rosters)
  const unfinished = games.filter(g => !['final', 'completed'].includes(g.status.toLowerCase())).length
  let providerPending: number | null = null
  if (unfinished && sport === 'NCAAB') {
    await ensureDailySportSeasonStart(sport, league.season, { db: prisma })
    const dates = resolveDailySportWeekWindow(sport, league.season, week)
    if (dates) {
      const { readWeekSlate } = await import('@/lib/redraft/weekFinalizer')
      const slate = await readWeekSlate(prisma, { sport, season: league.season, week, seasonType: 'regular',
        dateWindow: { start: new Date(dates.start), end: new Date(dates.end) } })
      if (slate.games) providerPending = slate.unfinished
    }
  }
  return { kind: 'weekly', week, teams: rosters.length, mismatched, games: games.length, unfinished, providerPending,
    noStarters: sport === 'NFL' && !league.bestBallMode && !formats.some(f => f === 'best_ball' || f === 'bestball')
      ? noStarters : null }
}
