import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { RUNNING_SEASON_STATUSES } from '@/lib/redraft/seasonStatus'
import { resolveSpecialtyConceptKey } from './types'

/** Only native NFL crown checkpoints. No generic fan-out into elimination or waiver handlers. */
export async function runWeeklyCheckpoints(limit = 200) {
  const names = ['king_of_the_hill', 'king of the hill', 'king-of-the-hill', 'koth']
  const seasons = await prisma.redraftSeason.findMany({
    where: {
      sport: 'NFL', status: { in: [...RUNNING_SEASON_STATUSES, 'regular_season_complete', 'playoffs'] },
      league: {
        platform: { in: [...NATIVE_PLATFORM_VALUES] },
        OR: [
          { leagueType: { in: names, mode: 'insensitive' } },
          { leagueVariant: { in: names, mode: 'insensitive' } },
          { settings: { path: ['conceptRules', 'concept'], equals: 'king_of_the_hill' } },
        ],
      },
    },
    select: {
      leagueId: true, season: true, playoffStartWeek: true,
      league: { select: { season: true, status: true, settings: true, leagueType: true, leagueVariant: true,
        guillotineMode: true, survivorMode: true } },
      schedule: {
        where: { type: 'regular', isMedianMatchup: false },
        select: { week: true, status: true },
      },
    },
    take: Math.max(1, Math.min(200, Math.trunc(limit))),
    orderBy: { id: 'asc' },
  })
  const summary = { considered: seasons.length, recorded: 0, failed: 0, held: 0, duplicates: 0, failures: [] as string[] }
  for (const row of seasons) {
    const { league } = row
    if (league.season !== row.season || league.guillotineMode || league.survivorMode ||
        resolveSpecialtyConceptKey(league) !== 'king_of_the_hill') continue
    let week = 0
    for (let w = 1; w < row.playoffStartWeek && w <= 18; w++) {
      const games = row.schedule.filter(g => g.week === w)
      if (!games.length || games.some(g => g.status !== 'final')) break
      week = w
    }
    if (!week) continue
    try {
      const { dispatchSpecialtyAutomationTrigger } = await import('./triggerDispatcher')
      const run = await dispatchSpecialtyAutomationTrigger({
        trigger: 'onWeekFinalized', leagueId: row.leagueId, season: row.season, week,
        source: 'season-week-roll', expectedConcept: 'king_of_the_hill',
      })
      if (run.duplicate) summary.duplicates++
      else if (run.result.skipped) summary.held++
      else summary.recorded++
    } catch {
      summary.failed++
      if (summary.failures.length < 10) summary.failures.push(row.leagueId)
    }
  }
  return summary
}
